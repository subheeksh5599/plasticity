//! Plasticity pool: a constant-product pool for two tokens whose swap fee is set, per
//! trade, by a neural network that runs inside this contract and learns on-chain.
//!
//! * `swap` reads the network's inputs from contract state, the trade itself and the
//!   oracle, runs the network, charges the fee its score sets, and records the trade
//!   together with the hidden units it lit.
//! * `settle` may be called by anyone once `settle_ledgers` have passed. It prices the
//!   trade at the oracle's price at the trade's maturity time (swap time + the settle
//!   delay, read with Reflector's historical `price(asset, timestamp)`), not at whatever
//!   price is current when someone gets round to settling, so a late or picky keeper
//!   cannot change the label. If the trader came out ahead at the pool's expense the
//!   label is toxic (+1), otherwise benign (-1). The network learns from that label in
//!   the same transaction, using the hidden units stored at swap time.
//!
//! No admin, no owner, no upgrade entry point. The network's weights change only through
//! `settle`, and only from a label the contract computes itself.
#![no_std]

use plasticity_net::{encode, forward, Inputs, Weights, FROZEN_SHA256, H1, H2, N_IN, X_MASK};
// Pool 8 is this crate built as is: fee = 30 + score/2. Pool 9 is the same contract built with
// `--features surcharge`: the same network, charging 30, or 30 + 70 on trades it scores >= 28.
// Pool 10 is the same contract built with `--features side`: it also keeps, for each side of the
// market, decayed counts of its settled trades and toxic ones, and adds a surcharge when the
// trade's side has been toxic lately (`plasticity_net::side_fee_bps`).
#[cfg(all(feature = "surcharge", feature = "side"))]
compile_error!("pick one fee rule: `surcharge` (pool 9) or `side` (pool 10)");
#[cfg(not(any(feature = "surcharge", feature = "side")))]
use plasticity_net::fee_bps;
#[cfg(feature = "surcharge")]
use plasticity_net::surcharge_fee_bps as fee_bps;
#[cfg(feature = "side")]
mod side {
    use plasticity_net::{side_decay, SIDE_ONE};
    use soroban_sdk::{contracttype, Env};

    /// One side's decayed counts, in `SIDE_ONE` units per trade, as of `ledger`.
    #[contracttype]
    #[derive(Clone, Debug, Default, Eq, PartialEq)]
    pub struct SideCounts {
        pub toxic: i128,
        pub all: i128,
        pub ledger: u32,
    }

    #[contracttype]
    enum SideKey {
        /// true: trades selling token A; false: trades buying it
        Side(bool),
    }

    /// A side's counts decayed to the current ledger. Reads only.
    pub fn now(env: &Env, a_in: bool) -> SideCounts {
        let c: SideCounts = env.storage().instance().get(&SideKey::Side(a_in)).unwrap_or_default();
        let l = env.ledger().sequence();
        let dl = l.saturating_sub(c.ledger);
        SideCounts { toxic: side_decay(c.toxic, dl), all: side_decay(c.all, dl), ledger: l }
    }

    /// Add one settled trade to its side.
    pub fn record(env: &Env, a_in: bool, toxic: bool) {
        let mut c = now(env, a_in);
        c.toxic += toxic as i128 * SIDE_ONE;
        c.all += SIDE_ONE;
        env.storage().instance().set(&SideKey::Side(a_in), &c);
    }
}
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, Address, Env,
    Symbol, Vec,
};

/// Prices are fixed point with 14 decimals: one unit of token B per unit of token A.
pub const PRICE_ONE: i128 = 100_000_000_000_000;
const BPS: i128 = 10_000;
const DAY: u32 = 17_280;
const TTL_BUMP: u32 = 30 * DAY;
const TTL_FLOOR: u32 = 7 * DAY;
/// Nominal ledger close time. A trade's maturity is `settle_ledgers` of these after the swap.
pub const LEDGER_SECONDS: u64 = 5;

// ---------------------------------------------------------------------------
// Oracle interface (Reflector's)
// ---------------------------------------------------------------------------

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "OracleClient")]
pub trait Oracle {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    /// The record for `timestamp` (seconds). Reflector rounds it down to its resolution
    /// (5 minutes) and returns the record stored there, or None.
    fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    BadAmount = 1,
    UnknownToken = 2,
    NoLiquidity = 3,
    Slippage = 4,
    NoOraclePrice = 5,
    StaleOraclePrice = 6,
    NoSuchTrade = 7,
    AlreadySettled = 8,
    TooEarly = 9,
    NotEnoughShares = 10,
    SameToken = 11,
    /// The oracle has no record yet (or no longer) for this trade's maturity time.
    NoMaturityPrice = 12,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub token_a: Address,
    pub token_b: Address,
    pub oracle: Address,
    /// The oracle asset whose price is token A in units of token B.
    pub oracle_asset: Asset,
    pub oracle_decimals: u32,
    /// Ledgers between a swap and its settlement.
    pub settle_ledgers: u32,
    /// Oracle prices older than this many seconds are refused.
    pub max_price_age: u64,
    /// Ledgers between price checkpoints used for the volatility input.
    pub vol_window: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Trade {
    /// Pool-wide sequence number, for display and ordering.
    pub id: u64,
    pub trader: Address,
    /// This trader's own trade number: with `trader` it is the trade's storage key.
    pub n: u32,
    pub a_in: bool,
    pub amount_in: i128,
    pub amount_out: i128,
    pub fee_bps: u32,
    pub score: i32,
    /// Layer 1: the 64 hidden units the network lit for this trade, bit j = unit j.
    pub hidden: u64,
    /// Layer 2: the 32 units the output layer reads; settle learns on these.
    pub h2: u32,
    pub ledger: u32,
    /// Ledger timestamp of the swap, in seconds. The trade is priced at maturity:
    /// `timestamp + settle_ledgers * LEDGER_SECONDS`.
    pub timestamp: u64,
    pub settled: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TradeRef {
    pub id: u64,
    pub trader: Address,
    pub n: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub amount_out: i128,
    pub fee_bps: u32,
    pub score: i32,
    /// The 64 encoded input bits the network saw.
    pub x: u64,
    pub hidden: u64,
    pub h2: u32,
    pub size_bps: u32,
    pub dev_bps: u32,
    pub vol_bps: u32,
    pub edge_bps: u32,
    pub trader_trades: u32,
    pub trader_toxic: u32,
    pub away: bool,
}

/// One run of the network: every layer's output, as the contract computed it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Inference {
    /// The 64 input bits.
    pub x: u64,
    /// Layer 1, 64 units.
    pub h1: u64,
    /// Layer 2, 32 units.
    pub h2: u32,
    /// The output: bias plus the learned weights over layer 2.
    pub score: i32,
    pub fee_bps: u32,
    /// Learning steps the output layer had taken when this ran.
    pub steps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ModelInfo {
    pub n_in: u32,
    pub h1: u32,
    pub h2: u32,
    /// sha256 of the frozen layers compiled into this contract (hex).
    pub frozen_sha256: soroban_sdk::String,
    pub steps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq, Default)]
pub struct TraderStats {
    pub trades: u32,
    pub toxic: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Net {
    pub w: Vec<i32>,
    pub bias: i32,
    pub steps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Settlement {
    pub id: u64,
    pub trader: Address,
    pub n: u32,
    /// The pool's result on this trade at the oracle price now, in token B units (negative = the pool lost).
    pub pool_pnl: i128,
    pub label: i32,
    pub learned: bool,
    pub bias: i32,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Config,
    Reserves,
    Net,
    NextId,
    Checkpoint,
    TotalShares,
    Shares(Address),
    /// Trades are keyed per trader, so concurrent swaps from different traders never
    /// touch the same storage entry and never invalidate each other's footprint.
    Trade(Address, u32),
    TraderNext(Address),
    Trader(Address),
}

#[contractevent(topics = ["swap"], data_format = "map")]
pub struct Swapped {
    #[topic]
    pub id: u64,
    #[topic]
    pub trader: Address,
    pub n: u32,
    pub a_in: bool,
    pub amount_in: i128,
    pub amount_out: i128,
    pub fee_bps: u32,
    pub score: i32,
    pub x: u64,
    pub hidden: u64,
    pub h2: u32,
}

#[contractevent(topics = ["settle"], data_format = "map")]
pub struct Settled {
    #[topic]
    pub id: u64,
    #[topic]
    pub trader: Address,
    pub n: u32,
    pub pool_pnl: i128,
    pub label: i32,
    pub learned: bool,
    pub bias: i32,
    pub w_before: Vec<i32>,
    pub w_after: Vec<i32>,
}

#[contractevent(topics = ["infer"], data_format = "map")]
pub struct Inferred {
    #[topic]
    pub caller: Address,
    pub x: u64,
    pub h1: u64,
    pub h2: u32,
    pub score: i32,
    pub fee_bps: u32,
}

#[contractevent(topics = ["liquidity"], data_format = "map")]
pub struct Liquidity {
    #[topic]
    pub provider: Address,
    pub amount_a: i128,
    pub amount_b: i128,
    pub shares: i128,
    pub added: bool,
}

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_FLOOR, TTL_BUMP);
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

fn reserves(env: &Env) -> (i128, i128) {
    env.storage().instance().get(&Key::Reserves).unwrap_or((0, 0))
}

fn load_net(env: &Env) -> Weights {
    let n: Net = env.storage().instance().get(&Key::Net).unwrap();
    let mut w = Weights { w: [0; H2], bias: n.bias };
    for (j, v) in n.w.iter().enumerate() {
        w.w[j] = v;
    }
    w
}

fn to_vec(env: &Env, w: &Weights) -> Vec<i32> {
    let mut v = Vec::new(env);
    for x in w.w {
        v.push_back(x);
    }
    v
}

fn persistent_get<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: &Key) -> Option<T> {
    let s = env.storage().persistent();
    let v = s.get(k);
    if v.is_some() {
        s.extend_ttl(k, TTL_FLOOR, TTL_BUMP);
    }
    v
}

fn persistent_set<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, k: &Key, v: &T) {
    let s = env.storage().persistent();
    s.set(k, v);
    s.extend_ttl(k, TTL_FLOOR, TTL_BUMP);
}

fn trader_stats(env: &Env, trader: &Address) -> TraderStats {
    persistent_get(env, &Key::Trader(trader.clone())).unwrap_or_default()
}

/// Oracle price of token A in token B, as 14-decimal fixed point.
fn oracle_price(env: &Env, cfg: &Config) -> i128 {
    let p = OracleClient::new(env, &cfg.oracle)
        .lastprice(&cfg.oracle_asset)
        .unwrap_or_else(|| panic_with_error!(env, Error::NoOraclePrice));
    let now = env.ledger().timestamp();
    if p.price <= 0 || now.saturating_sub(p.timestamp) > cfg.max_price_age {
        panic_with_error!(env, Error::StaleOraclePrice);
    }
    to_fixed(cfg, p.price)
}

/// A trade's maturity time: the swap's timestamp plus the settle delay.
fn maturity(cfg: &Config, t: &Trade) -> u64 {
    t.timestamp + cfg.settle_ledgers as u64 * LEDGER_SECONDS
}

/// Oracle price of token A in token B at a trade's maturity, as 14-decimal fixed point.
///
/// Reflector's `price(asset, ts)` returns the record for `ts` rounded down to its
/// resolution. That record must be from at or after the swap (so the label never uses a
/// price the trader already saw) and at most `max_price_age` before maturity. Otherwise
/// the record isn't there yet, or no longer: refuse, and the keeper tries again later.
fn oracle_price_at_maturity(env: &Env, cfg: &Config, t: &Trade) -> i128 {
    let at = maturity(cfg, t);
    let p = OracleClient::new(env, &cfg.oracle)
        .price(&cfg.oracle_asset, &at)
        .unwrap_or_else(|| panic_with_error!(env, Error::NoMaturityPrice));
    if p.timestamp < t.timestamp || p.timestamp > at || at - p.timestamp > cfg.max_price_age {
        panic_with_error!(env, Error::NoMaturityPrice);
    }
    if p.price <= 0 {
        panic_with_error!(env, Error::StaleOraclePrice);
    }
    to_fixed(cfg, p.price)
}

/// An oracle price at the oracle's decimals, as 14-decimal fixed point.
fn to_fixed(cfg: &Config, price: i128) -> i128 {
    let d = cfg.oracle_decimals;
    if d == 14 {
        price
    } else if d < 14 {
        price * 10i128.pow(14 - d)
    } else {
        price / 10i128.pow(d - 14)
    }
}

fn pool_price(ra: i128, rb: i128) -> i128 {
    rb * PRICE_ONE / ra
}

fn bps_between(x: i128, reference: i128) -> u32 {
    if reference <= 0 {
        return 0;
    }
    let d = (x - reference).abs() * BPS / reference;
    d.min(u32::MAX as i128) as u32
}

fn amount_out(amount_in: i128, fee: u32, r_in: i128, r_out: i128) -> i128 {
    let in_after_fee = amount_in * (BPS - fee as i128) / BPS;
    r_out * in_after_fee / (r_in + in_after_fee)
}

fn isqrt(n: i128) -> i128 {
    if n < 2 {
        return n;
    }
    let mut x = n;
    let mut y = (x + 1) / 2;
    while y < x {
        x = y;
        y = (x + n / x) / 2;
    }
    x
}

/// Everything the network sees about a trade, and what it decides. Shared by `quote` and `swap`.
fn evaluate(env: &Env, cfg: &Config, trader: &Address, a_in: bool, amount_in: i128) -> Quote {
    if amount_in <= 0 {
        panic_with_error!(env, Error::BadAmount);
    }
    let (ra, rb) = reserves(env);
    if ra <= 0 || rb <= 0 {
        panic_with_error!(env, Error::NoLiquidity);
    }
    let (r_in, r_out) = if a_in { (ra, rb) } else { (rb, ra) };
    let oracle = oracle_price(env, cfg);
    let p_now = pool_price(ra, rb);
    let checkpoint: (i128, u32) = env.storage().instance().get(&Key::Checkpoint).unwrap_or((p_now, env.ledger().sequence()));
    let stats = trader_stats(env, trader);

    // where the pool price would land without the fee, to tell the direction of the push
    let gross_out = amount_out(amount_in, 0, r_in, r_out);
    let (ra2, rb2) = if a_in { (ra + amount_in, rb - gross_out) } else { (ra - gross_out, rb + amount_in) };
    let away = ra2 > 0 && rb2 > 0 && (pool_price(ra2, rb2) - oracle).abs() > (p_now - oracle).abs();

    // the trader's gain against the oracle price, before the fee, in B
    let (value_in, value_out) =
        if a_in { (amount_in * oracle / PRICE_ONE, gross_out) } else { (amount_in, gross_out * oracle / PRICE_ONE) };
    let edge_bps = if value_in > 0 && value_out > value_in {
        ((value_out - value_in) * BPS / value_in).min(u32::MAX as i128) as u32
    } else {
        0
    };

    let inputs = Inputs {
        size_bps: (amount_in * BPS / r_in).min(u32::MAX as i128) as u32,
        dev_bps: bps_between(p_now, oracle),
        vol_bps: bps_between(p_now, checkpoint.0),
        edge_bps,
        trader_trades: stats.trades,
        trader_toxic: stats.toxic,
        away,
    };
    let x = encode(&inputs);
    let (h, h2) = forward(x);
    let score = load_net(env).score(h2);
    #[cfg(not(feature = "side"))]
    let fee = fee_bps(score);
    #[cfg(feature = "side")]
    let fee = {
        let c = side::now(env, a_in);
        plasticity_net::side_fee_bps(score, plasticity_net::side_hits(c.toxic, c.all))
    };
    Quote {
        amount_out: amount_out(amount_in, fee, r_in, r_out),
        fee_bps: fee,
        score,
        x,
        hidden: h,
        h2,
        size_bps: inputs.size_bps,
        dev_bps: inputs.dev_bps,
        vol_bps: inputs.vol_bps,
        edge_bps,
        trader_trades: inputs.trader_trades,
        trader_toxic: inputs.trader_toxic,
        away,
    }
}

fn side(env: &Env, cfg: &Config, token_in: &Address) -> bool {
    if *token_in == cfg.token_a {
        true
    } else if *token_in == cfg.token_b {
        false
    } else {
        panic_with_error!(env, Error::UnknownToken)
    }
}

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

#[contract]
pub struct Pool;

#[contractimpl]
impl Pool {
    pub fn __constructor(
        env: Env,
        token_a: Address,
        token_b: Address,
        oracle: Address,
        oracle_asset: Asset,
        settle_ledgers: u32,
        max_price_age: u64,
        vol_window: u32,
    ) {
        if token_a == token_b {
            panic_with_error!(&env, Error::SameToken);
        }
        let oracle_decimals = OracleClient::new(&env, &oracle).decimals();
        let cfg = Config { token_a, token_b, oracle, oracle_asset, oracle_decimals, settle_ledgers, max_price_age, vol_window };
        let w = Weights::default();
        env.storage().instance().set(&Key::Config, &cfg);
        env.storage().instance().set(&Key::Net, &Net { w: to_vec(&env, &w), bias: w.bias, steps: 0 });
        env.storage().instance().set(&Key::NextId, &0u64);
        bump_instance(&env);
    }

    /// Add liquidity. The first deposit sets the price; later ones mint shares at the current ratio.
    pub fn deposit(env: Env, provider: Address, amount_a: i128, amount_b: i128) -> i128 {
        provider.require_auth();
        if amount_a <= 0 || amount_b <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        let cfg = config(&env);
        let (ra, rb) = reserves(&env);
        let total: i128 = env.storage().instance().get(&Key::TotalShares).unwrap_or(0);
        let shares = if total == 0 { isqrt(amount_a * amount_b) } else { (amount_a * total / ra).min(amount_b * total / rb) };
        if shares <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        let here = env.current_contract_address();
        token::Client::new(&env, &cfg.token_a).transfer(&provider, &here, &amount_a);
        token::Client::new(&env, &cfg.token_b).transfer(&provider, &here, &amount_b);
        env.storage().instance().set(&Key::Reserves, &(ra + amount_a, rb + amount_b));
        env.storage().instance().set(&Key::TotalShares, &(total + shares));
        let key = Key::Shares(provider.clone());
        let mine: i128 = persistent_get(&env, &key).unwrap_or(0);
        persistent_set(&env, &key, &(mine + shares));
        if total == 0 {
            env.storage().instance().set(&Key::Checkpoint, &(pool_price(amount_a, amount_b), env.ledger().sequence()));
        }
        bump_instance(&env);
        Liquidity { provider, amount_a, amount_b, shares, added: true }.publish(&env);
        shares
    }

    /// Remove liquidity: burn shares for a pro-rata slice of both reserves.
    pub fn withdraw(env: Env, provider: Address, shares: i128) -> (i128, i128) {
        provider.require_auth();
        let key = Key::Shares(provider.clone());
        let mine: i128 = persistent_get(&env, &key).unwrap_or(0);
        if shares <= 0 || shares > mine {
            panic_with_error!(&env, Error::NotEnoughShares);
        }
        let cfg = config(&env);
        let (ra, rb) = reserves(&env);
        let total: i128 = env.storage().instance().get(&Key::TotalShares).unwrap();
        let (a, b) = (ra * shares / total, rb * shares / total);
        persistent_set(&env, &key, &(mine - shares));
        env.storage().instance().set(&Key::TotalShares, &(total - shares));
        env.storage().instance().set(&Key::Reserves, &(ra - a, rb - b));
        let here = env.current_contract_address();
        token::Client::new(&env, &cfg.token_a).transfer(&here, &provider, &a);
        token::Client::new(&env, &cfg.token_b).transfer(&here, &provider, &b);
        bump_instance(&env);
        Liquidity { provider, amount_a: a, amount_b: b, shares, added: false }.publish(&env);
        (a, b)
    }

    /// What the network would charge this trader for this trade, and why. Read-only.
    pub fn quote(env: Env, trader: Address, token_in: Address, amount_in: i128) -> Quote {
        let cfg = config(&env);
        let a_in = side(&env, &cfg, &token_in);
        evaluate(&env, &cfg, &trader, a_in, amount_in)
    }

    /// Swap `amount_in` of `token_in` for the other token. The fee is the network's decision.
    pub fn swap(env: Env, trader: Address, token_in: Address, amount_in: i128, min_out: i128) -> TradeRef {
        trader.require_auth();
        let cfg = config(&env);
        let a_in = side(&env, &cfg, &token_in);
        let q = evaluate(&env, &cfg, &trader, a_in, amount_in);
        if q.amount_out <= 0 || q.amount_out < min_out {
            panic_with_error!(&env, Error::Slippage);
        }

        let (ra, rb) = reserves(&env);
        let (ra2, rb2) = if a_in { (ra + amount_in, rb - q.amount_out) } else { (ra - q.amount_out, rb + amount_in) };
        env.storage().instance().set(&Key::Reserves, &(ra2, rb2));

        // roll the volatility checkpoint once per window
        let seq = env.ledger().sequence();
        let cp: (i128, u32) = env.storage().instance().get(&Key::Checkpoint).unwrap_or((pool_price(ra, rb), seq));
        if seq.saturating_sub(cp.1) >= cfg.vol_window {
            env.storage().instance().set(&Key::Checkpoint, &(pool_price(ra, rb), seq));
        }

        let id: u64 = env.storage().instance().get(&Key::NextId).unwrap();
        env.storage().instance().set(&Key::NextId, &(id + 1));
        let next_key = Key::TraderNext(trader.clone());
        let n: u32 = persistent_get(&env, &next_key).unwrap_or(0);
        persistent_set(&env, &next_key, &(n + 1));
        let trade = Trade {
            id,
            n,
            trader: trader.clone(),
            a_in,
            amount_in,
            amount_out: q.amount_out,
            fee_bps: q.fee_bps,
            score: q.score,
            hidden: q.hidden,
            h2: q.h2,
            ledger: seq,
            timestamp: env.ledger().timestamp(),
            settled: false,
        };
        // A trade only has to live until it is settled (settle_ledgers, minutes). It keeps the
        // network's minimum persistent lifetime and is never extended, which keeps swap rent low.
        env.storage().persistent().set(&Key::Trade(trader.clone(), n), &trade);

        let (tin, tout) = if a_in { (&cfg.token_a, &cfg.token_b) } else { (&cfg.token_b, &cfg.token_a) };
        let here = env.current_contract_address();
        token::Client::new(&env, tin).transfer(&trader, &here, &amount_in);
        token::Client::new(&env, tout).transfer(&here, &trader, &q.amount_out);

        bump_instance(&env);
        Swapped { id, trader: trader.clone(), n, a_in, amount_in, amount_out: q.amount_out, fee_bps: q.fee_bps, score: q.score, x: q.x, hidden: q.hidden, h2: q.h2 }
            .publish(&env);
        TradeRef { id, trader, n }
    }

    /// Settle a trade once its delay has passed, and let the network learn from it. Anyone may call.
    pub fn settle(env: Env, trader: Address, n: u32) -> Settlement {
        let cfg = config(&env);
        let key = Key::Trade(trader, n);
        let mut t: Trade = env.storage().persistent().get(&key).unwrap_or_else(|| panic_with_error!(&env, Error::NoSuchTrade));
        if t.settled {
            panic_with_error!(&env, Error::AlreadySettled);
        }
        if env.ledger().sequence() < t.ledger + cfg.settle_ledgers {
            panic_with_error!(&env, Error::TooEarly);
        }
        let p = oracle_price_at_maturity(&env, &cfg, &t);
        // the pool's result on this trade, in token B, at the oracle price at maturity
        let pool_pnl = if t.a_in {
            t.amount_in * p / PRICE_ONE - t.amount_out
        } else {
            t.amount_in - t.amount_out * p / PRICE_ONE
        };
        let label = if pool_pnl < 0 { 1 } else { -1 };

        let mut w = load_net(&env);
        let before = to_vec(&env, &w);
        let learned = w.learn(t.h2, label);
        let n: Net = env.storage().instance().get(&Key::Net).unwrap();
        let after = to_vec(&env, &w);
        env.storage().instance().set(&Key::Net, &Net { w: after.clone(), bias: w.bias, steps: n.steps + learned as u32 });

        #[cfg(feature = "side")]
        side::record(&env, t.a_in, label == 1);

        let mut stats = trader_stats(&env, &t.trader);
        stats.trades += 1;
        stats.toxic += (label == 1) as u32;
        persistent_set(&env, &Key::Trader(t.trader.clone()), &stats);

        t.settled = true;
        env.storage().persistent().set(&key, &t);
        bump_instance(&env);
        Settled { id: t.id, trader: t.trader.clone(), n: t.n, pool_pnl, label, learned, bias: w.bias, w_before: before, w_after: after }
            .publish(&env);
        Settlement { id: t.id, trader: t.trader, n: t.n, pool_pnl, label, learned, bias: w.bias }
    }

    /// Run the network on inputs of your choice, with the pool's current learned weights.
    /// Free when simulated; sent as a transaction, it is recorded on-chain as an `infer` event.
    /// Changes no state.
    #[allow(clippy::too_many_arguments)]
    pub fn run_model(
        env: Env,
        caller: Address,
        size_bps: u32,
        dev_bps: u32,
        vol_bps: u32,
        edge_bps: u32,
        trader_trades: u32,
        trader_toxic: u32,
        away: bool,
    ) -> Inference {
        let x = encode(&Inputs { size_bps, dev_bps, vol_bps, edge_bps, trader_trades, trader_toxic, away });
        Self::infer(env, caller, x)
    }

    /// Run the network on raw input bits.
    pub fn infer(env: Env, caller: Address, x: u64) -> Inference {
        let x = x & X_MASK;
        let (h1, h2) = forward(x);
        let score = load_net(&env).score(h2);
        // run_model and infer see no trade, so no side: pool 10 reports the fee without the surcharge
        #[cfg(not(feature = "side"))]
        let fee = fee_bps(score);
        #[cfg(feature = "side")]
        let fee = plasticity_net::side_fee_bps(score, false);
        let n: Net = env.storage().instance().get(&Key::Net).unwrap();
        Inferred { caller, x, h1, h2, score, fee_bps: fee }.publish(&env);
        Inference { x, h1, h2, score, fee_bps: fee, steps: n.steps }
    }

    /// The network's shape and the hash of the trained layers compiled into this contract.
    pub fn model(env: Env) -> ModelInfo {
        let n: Net = env.storage().instance().get(&Key::Net).unwrap();
        ModelInfo {
            n_in: N_IN,
            h1: H1 as u32,
            h2: H2 as u32,
            frozen_sha256: soroban_sdk::String::from_str(&env, FROZEN_SHA256),
            steps: n.steps,
        }
    }

    pub fn net(env: Env) -> Net {
        env.storage().instance().get(&Key::Net).unwrap()
    }

    pub fn trade(env: Env, trader: Address, n: u32) -> Option<Trade> {
        env.storage().persistent().get(&Key::Trade(trader, n))
    }

    /// How many trades this trader has made: their trades are numbered 0..count.
    pub fn trader_trades(env: Env, trader: Address) -> u32 {
        env.storage().persistent().get(&Key::TraderNext(trader)).unwrap_or(0)
    }

    pub fn trades(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextId).unwrap_or(0)
    }

    pub fn trader(env: Env, trader: Address) -> TraderStats {
        env.storage().persistent().get(&Key::Trader(trader)).unwrap_or_default()
    }

    pub fn reserves(env: Env) -> (i128, i128) {
        reserves(&env)
    }

    pub fn shares(env: Env, provider: Address) -> i128 {
        env.storage().persistent().get(&Key::Shares(provider)).unwrap_or(0)
    }

    pub fn total_shares(env: Env) -> i128 {
        env.storage().instance().get(&Key::TotalShares).unwrap_or(0)
    }

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    pub fn price(env: Env) -> (i128, i128) {
        let cfg = config(&env);
        let (ra, rb) = reserves(&env);
        (if ra > 0 { pool_price(ra, rb) } else { 0 }, oracle_price(&env, &cfg))
    }
}

/// Pool 9 only: the fee curve this build charges, so anyone can read it from the chain.
#[cfg(feature = "surcharge")]
#[contractimpl]
impl Pool {
    /// (base fee bps, score threshold, surcharge bps): a trade scored at or above the threshold
    /// pays base + surcharge, every other trade pays the base.
    pub fn fee_curve(_env: Env) -> (u32, i32, u32) {
        (plasticity_net::BASE_FEE_BPS, plasticity_net::SURCHARGE_SCORE, plasticity_net::SURCHARGE_BPS)
    }
}

/// Pool 10 only: the fee rule and what the pool has learned about each side, readable on chain.
#[cfg(feature = "side")]
#[contractimpl]
impl Pool {
    /// (base fee bps, half-life in ledgers, toxic-rate threshold %, minimum score, surcharge bps)
    pub fn fee_rule(_env: Env) -> (u32, u32, u32, i32, u32) {
        use plasticity_net::*;
        (BASE_FEE_BPS, SIDE_HALF_LIFE, SIDE_THETA_PCT, SIDE_MIN_SCORE, SIDE_SURCHARGE_BPS)
    }

    /// Each side's decayed counts now, and whether its toxic rate is at the threshold:
    /// (selling token A, buying token A).
    pub fn sides(env: Env) -> ((side::SideCounts, bool), (side::SideCounts, bool)) {
        let f = |a| {
            let c = side::now(&env, a);
            let hit = plasticity_net::side_hits(c.toxic, c.all);
            (c, hit)
        };
        (f(true), f(false))
    }
}

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_reflector;
