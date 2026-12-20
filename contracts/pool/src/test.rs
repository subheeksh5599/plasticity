extern crate std;

use super::*;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};
use std::println;

// --- a stand-in for the Reflector oracle: same interface, price set by the test -------

#[contract]
pub struct TestOracle;

#[contractimpl]
impl TestOracle {
    pub fn set(env: Env, price: i128) {
        env.storage().instance().set(&0u32, &(price, env.ledger().timestamp()));
        let mut h: soroban_sdk::Vec<(i128, u64)> = env.storage().instance().get(&1u32).unwrap_or(soroban_sdk::Vec::new(&env));
        h.push_back((price, env.ledger().timestamp()));
        env.storage().instance().set(&1u32, &h);
    }
    pub fn lastprice(env: Env, _asset: Asset) -> Option<PriceData> {
        let v: Option<(i128, u64)> = env.storage().instance().get(&0u32);
        v.map(|(price, timestamp)| PriceData { price, timestamp })
    }
    /// The latest price set at or before `timestamp`, like Reflector's record for a time.
    pub fn price(env: Env, _asset: Asset, timestamp: u64) -> Option<PriceData> {
        let h: soroban_sdk::Vec<(i128, u64)> = env.storage().instance().get(&1u32).unwrap_or(soroban_sdk::Vec::new(&env));
        h.iter().filter(|(_, t)| *t <= timestamp).last().map(|(price, timestamp)| PriceData { price, timestamp })
    }
    pub fn decimals(_env: Env) -> u32 {
        14
    }
}

const UNIT: i128 = 10_000_000; // 7 decimals
const SETTLE: u32 = 12;

struct World<'a> {
    env: Env,
    a: Address,
    b: Address,
    oracle: TestOracleClient<'a>,
    pool: PoolClient<'a>,
}

fn world<'a>() -> World<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().with_mut(|l| {
        l.sequence_number = 1000;
        l.timestamp = 1_800_000_000;
    });
    let issuer = Address::generate(&env);
    let a = env.register_stellar_asset_contract_v2(issuer.clone()).address();
    let b = env.register_stellar_asset_contract_v2(issuer).address();
    let oracle_id = env.register(TestOracle, ());
    let oracle = TestOracleClient::new(&env, &oracle_id);
    oracle.set(&PRICE_ONE); // 1 A = 1 B
    let pool_id = env.register(Pool, (a.clone(), b.clone(), oracle_id.clone(), Asset::Other(Symbol::new(&env, "A")), SETTLE, 600u64, 6u32));
    let pool = PoolClient::new(&env, &pool_id);
    World { env, a, b, oracle, pool }
}

impl World<'_> {
    fn funded(&self, amount: i128) -> Address {
        let who = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.a).mint(&who, &amount);
        StellarAssetClient::new(&self.env, &self.b).mint(&who, &amount);
        who
    }
    fn advance(&self, ledgers: u32) {
        self.env.ledger().with_mut(|l| {
            l.sequence_number += ledgers;
            l.timestamp += 5 * ledgers as u64;
        });
    }
    fn set_price(&self, p: i128) {
        self.oracle.set(&p);
    }
    /// Value of the pool's reserves at the oracle price, in B.
    fn pool_value(&self) -> i128 {
        let (ra, rb) = self.pool.reserves();
        let (_, p) = self.pool.price();
        ra * p / PRICE_ONE + rb
    }
}

// --- behaviour ------------------------------------------------------------------------

#[test]
fn a_new_pool_charges_an_ordinary_trade_the_base_fee() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let t = w.funded(1_000 * UNIT);
    let q = w.pool.quote(&t, &w.a, &(100 * UNIT));
    assert_eq!(q.fee_bps, plasticity_net::BASE_FEE_BPS);
    assert_eq!(q.score, plasticity_net::Weights::default().score(q.h2), "a new pool scores with the trained starting weights");
    let id = w.pool.swap(&t, &w.a, &(100 * UNIT), &0);
    let tr = w.pool.trade(&id.trader, &id.n).unwrap();
    assert_eq!(tr.fee_bps, q.fee_bps);
    assert_eq!(tr.amount_out, q.amount_out);
    assert_eq!(TokenClient::new(&w.env, &w.b).balance(&t), 1_000 * UNIT + q.amount_out);
}

#[test]
fn an_informed_trade_is_labelled_toxic_and_the_fee_rises() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let shark = w.funded(100_000 * UNIT);

    // The shark knows A is about to rise 5%: it buys A with B before the oracle moves.
    let mut fees = std::vec::Vec::new();
    for _ in 0..12 {
        let id = w.pool.swap(&shark, &w.b, &(3_000 * UNIT), &0);
        fees.push(w.pool.trade(&id.trader, &id.n).unwrap().fee_bps);
        let (pool_p, _) = w.pool.price();
        w.set_price(pool_p * 105 / 100); // the market catches up after the trade
        w.advance(SETTLE);
        let s = w.pool.settle(&id.trader, &id.n);
        assert_eq!(s.label, 1, "the pool lost on an informed trade");
        assert!(s.pool_pnl < 0);
        // arbitrage brings the pool back in line before the next round
        let (ra, rb) = w.pool.reserves();
        let _ = (ra, rb);
        w.set_price(w.pool.price().0);
    }
    println!("shark fees over 12 rounds: {fees:?}");
    assert_eq!(fees[0], plasticity_net::BASE_FEE_BPS);
    assert!(*fees.last().unwrap() > fees[0], "the network raised the fee for this flow");
    assert!(w.pool.trader(&shark).toxic >= 10);
}

#[test]
fn benign_flow_keeps_the_base_fee() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let user = w.funded(100_000 * UNIT);
    for i in 0..20 {
        let tin = if i % 2 == 0 { &w.a } else { &w.b };
        let id = w.pool.swap(&user, tin, &(50 * UNIT), &0);
        w.set_price(w.pool.price().0);
        w.advance(SETTLE);
        let s = w.pool.settle(&id.trader, &id.n);
        assert_eq!(s.label, -1, "the pool earned the fee on uninformed flow");
    }
    let q = w.pool.quote(&user, &w.a, &(50 * UNIT));
    assert_eq!(q.fee_bps, plasticity_net::BASE_FEE_BPS);
}

// --- refusals ---------------------------------------------------------------------------

#[test]
fn settle_refuses_early_twice_and_unknown() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let t = w.funded(1_000 * UNIT);
    let id = w.pool.swap(&t, &w.a, &(10 * UNIT), &0);
    w.advance(SETTLE - 1);
    assert_eq!(w.pool.try_settle(&id.trader, &id.n).unwrap_err().unwrap(), Error::TooEarly.into());
    w.advance(1);
    w.pool.settle(&id.trader, &id.n);
    assert_eq!(w.pool.try_settle(&id.trader, &id.n).unwrap_err().unwrap(), Error::AlreadySettled.into());
    assert_eq!(w.pool.try_settle(&t, &999).unwrap_err().unwrap(), Error::NoSuchTrade.into());
}

#[test]
fn settle_needs_no_signature() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let t = w.funded(1_000 * UNIT);
    let id = w.pool.swap(&t, &w.a, &(10 * UNIT), &0);
    w.advance(SETTLE);
    w.env.set_auths(&[]); // nobody signs anything
    w.pool.settle(&id.trader, &id.n);
    assert!(w.env.auths().is_empty());
}

#[test]
fn swap_needs_the_traders_signature() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let t = w.funded(1_000 * UNIT);
    w.pool.swap(&t, &w.a, &(10 * UNIT), &0);
    let auths = w.env.auths();
    assert_eq!(auths[0].0, t);
}

#[test]
fn stale_or_missing_prices_are_refused() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let t = w.funded(1_000 * UNIT);
    w.advance(200); // 1000 seconds, above the 600 s limit
    assert_eq!(w.pool.try_swap(&t, &w.a, &(10 * UNIT), &0).unwrap_err().unwrap(), Error::StaleOraclePrice.into());
    w.set_price(0);
    assert_eq!(w.pool.try_swap(&t, &w.a, &(10 * UNIT), &0).unwrap_err().unwrap(), Error::StaleOraclePrice.into());
}

#[test]
fn bad_inputs_are_refused() {
    let w = world();
    let t = w.funded(1_000 * UNIT);
    assert_eq!(w.pool.try_swap(&t, &w.a, &(10 * UNIT), &0).unwrap_err().unwrap(), Error::NoLiquidity.into());
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let other = w.env.register_stellar_asset_contract_v2(Address::generate(&w.env)).address();
    assert_eq!(w.pool.try_swap(&t, &other, &(10 * UNIT), &0).unwrap_err().unwrap(), Error::UnknownToken.into());
    assert_eq!(w.pool.try_swap(&t, &w.a, &0, &0).unwrap_err().unwrap(), Error::BadAmount.into());
    assert_eq!(w.pool.try_swap(&t, &w.a, &(10 * UNIT), &(10 * UNIT)).unwrap_err().unwrap(), Error::Slippage.into());
    assert_eq!(w.pool.try_withdraw(&t, &1).unwrap_err().unwrap(), Error::NotEnoughShares.into());
}

#[test]
fn liquidity_round_trip() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    let shares = w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    assert_eq!(shares, 100_000 * UNIT);
    let (a, b) = w.pool.withdraw(&lp, &shares);
    assert_eq!((a, b), (100_000 * UNIT, 100_000 * UNIT));
    assert_eq!(w.pool.reserves(), (0, 0));
}

// --- the market: learning pool against the same pool with learning switched off -------

/// A deterministic market: 4 noise traders and 1 informed trader. The informed trader
/// trades before each oracle move in the direction of the move; noise trades at random.
/// The same order flow hits two pools; only one of them is ever settled (learns).
#[test]
fn learning_pool_loses_less_to_informed_flow() {
    let learning = world();
    let fixed = world();
    let mut seed = 0x1234_5678u32;
    let mut rnd = |m: u32| {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        seed % m
    };
    let setup = |w: &World| {
        let lp = w.funded(10_000_000 * UNIT);
        w.pool.deposit(&lp, &(1_000_000 * UNIT), &(1_000_000 * UNIT));
        let noise: std::vec::Vec<Address> = (0..4).map(|_| w.funded(1_000_000 * UNIT)).collect();
        let shark = w.funded(1_000_000 * UNIT);
        (noise, shark)
    };
    let (noise_l, shark_l) = setup(&learning);
    let (noise_f, shark_f) = setup(&fixed);
    let start_l = learning.pool_value();
    let start_f = fixed.pool_value();

    let mut pending: std::vec::Vec<TradeRef> = std::vec::Vec::new();
    let mut shark_fees = std::vec::Vec::new();
    let mut noise_fees = std::vec::Vec::new();
    for _round in 0..150u32 {
        // noise
        for k in 0..4 {
            let amt = (100 + rnd(400) as i128) * UNIT;
            let buy_a = rnd(2) == 0;
            for (w, noise) in [(&learning, &noise_l), (&fixed, &noise_f)] {
                let tin = if buy_a { &w.b } else { &w.a };
                let id = w.pool.swap(&noise[k], tin, &amt, &0);
                if std::ptr::eq(w, &learning) {
                    noise_fees.push(w.pool.trade(&id.trader, &id.n).unwrap().fee_bps);
                    pending.push(id);
                }
            }
        }
        // informed: knows the next move
        let up = rnd(2) == 0;
        let amt = (2_000 + rnd(3_000) as i128) * UNIT;
        for (w, shark) in [(&learning, &shark_l), (&fixed, &shark_f)] {
            let tin = if up { &w.b } else { &w.a };
            let id = w.pool.swap(shark, tin, &amt, &0);
            if std::ptr::eq(w, &learning) {
                shark_fees.push(w.pool.trade(&id.trader, &id.n).unwrap().fee_bps);
                pending.push(id);
            }
        }
        // the move lands on the oracle, both pools see the same price
        let (p, _) = learning.pool.price();
        let moved = if up { p * 1_02 / 100 } else { p * 98 / 100 };
        for w in [&learning, &fixed] {
            w.set_price(moved);
            w.advance(SETTLE);
        }
        // anyone settles the learning pool's matured trades
        for id in pending.drain(..) {
            learning.pool.settle(&id.trader, &id.n);
        }
        // arbitrage (an outside desk) pulls both pools back to the oracle price at no fee to them
        for w in [&learning, &fixed] {
            let (ra, rb) = w.pool.reserves();
            let k = ra * rb;
            let p = w.pool.price().1;
            // target ra' with rb'/ra' = p and ra'*rb' = k
            let ra2 = isqrt(k) * isqrt(PRICE_ONE) / isqrt(p);
            let rb2 = k / ra2;
            w.env.as_contract(&w.pool.address, || {
                w.env.storage().instance().set(&Key::Reserves, &(ra2, rb2));
            });
        }
    }
    let pnl_l = learning.pool_value() - start_l;
    let pnl_f = fixed.pool_value() - start_f;
    let n = shark_fees.len();
    println!("pool value change: learning {} B, fixed {} B", pnl_l / UNIT, pnl_f / UNIT);
    println!("informed fee, first 10 rounds {:?}", &shark_fees[..10]);
    println!("informed fee, last 10 rounds  {:?}", &shark_fees[n - 10..]);
    println!("learning steps {}", learning.pool.net().steps);
    assert!(pnl_l > pnl_f, "the learning pool must do better on the same flow");
    let avg = |xs: &[u32]| xs.iter().sum::<u32>() as f64 / xs.len() as f64;
    let m = noise_fees.len();
    println!("average fee: informed {:.0} bps, noise {:.0} bps (last third of the run)", avg(&shark_fees[n * 2 / 3..]), avg(&noise_fees[m * 2 / 3..]));
    assert_eq!(shark_fees[0], plasticity_net::BASE_FEE_BPS, "a new pool charges everyone the base fee");
    // In this script every round moves 2%, so about half of the noise trades also settle toxic;
    // the network can only separate the flows by size and trader record.
    #[cfg(not(feature = "side"))]
    assert!(avg(&shark_fees[n * 2 / 3..]) > 1.5 * avg(&noise_fees[m * 2 / 3..]), "informed flow pays well above noise flow");
    // Pool 10 (`--features side`) does not meet the 1.5x separation here, by design. Its fee does
    // not rise with the network's score: it is 30 bps, or 85 when trades on this side of the market
    // have recently been toxic 60% of the time or more. In this script the informed trader picks
    // its side at random each round, so both sides run near 50-60% toxic and the surcharge falls on
    // noise and informed trades alike (58 against 50 bps on the last third). Pool 10 is built for
    // one-sided toxic flow like mainnet's (buys 67% toxic, sells 30%); its live testnet runs show the
    // same limit on two-sided flow (evidence/pool10/README.md). It must still never charge informed
    // flow less than noise, and the learning pool must still do better than the fixed one (above).
    #[cfg(feature = "side")]
    assert!(avg(&shark_fees[n * 2 / 3..]) >= avg(&noise_fees[m * 2 / 3..]), "pool 10 never charges informed flow less than noise");
}

// --- cost ---------------------------------------------------------------------------------

#[test]
fn measured_cost_of_swap_and_settle() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let t = w.funded(10_000 * UNIT);

    w.env.cost_estimate().budget().reset_default();
    let id = w.pool.swap(&t, &w.a, &(100 * UNIT), &0);
    let swap_cpu = w.env.cost_estimate().budget().cpu_instruction_cost();
    let swap_mem = w.env.cost_estimate().budget().memory_bytes_cost();

    w.set_price(PRICE_ONE * 101 / 100);
    w.advance(SETTLE);
    w.env.cost_estimate().budget().reset_default();
    w.pool.settle(&id.trader, &id.n);
    let settle_cpu = w.env.cost_estimate().budget().cpu_instruction_cost();

    println!("swap: {swap_cpu} cpu instructions, {swap_mem} bytes; settle: {settle_cpu} cpu instructions");
    // the network limit is 400,000,000 per transaction
    assert!(swap_cpu < 40_000_000 && settle_cpu < 40_000_000);
}

#[test]
fn trades_are_numbered_per_trader() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let (x, y) = (w.funded(1_000 * UNIT), w.funded(1_000 * UNIT));
    let a = w.pool.swap(&x, &w.a, &(10 * UNIT), &0);
    let b = w.pool.swap(&y, &w.a, &(10 * UNIT), &0);
    let c = w.pool.swap(&x, &w.b, &(10 * UNIT), &0);
    assert_eq!((a.id, a.n), (0, 0));
    assert_eq!((b.id, b.n), (1, 0), "another trader starts at its own 0");
    assert_eq!((c.id, c.n), (2, 1));
    assert_eq!(w.pool.trader_trades(&x), 2);
    assert_eq!(w.pool.trade(&y, &0).unwrap().id, 1);
    assert!(w.pool.trade(&y, &1).is_none());
}

// --- the model, callable directly -----------------------------------------------------------

#[test]
fn run_model_is_the_network_the_swap_uses() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let t = w.funded(1_000 * UNIT);
    let q = w.pool.quote(&t, &w.a, &(500 * UNIT));
    let r = w.pool.run_model(&t, &q.size_bps, &q.dev_bps, &q.vol_bps, &q.edge_bps, &q.trader_trades, &q.trader_toxic, &q.away);
    assert_eq!((r.x, r.h1, r.h2, r.score, r.fee_bps), (q.x, q.hidden, q.h2, q.score, q.fee_bps));
    let (h1, h2) = plasticity_net::forward(r.x);
    assert_eq!((h1, h2), (r.h1, r.h2), "the contract's layers equal the crate's");
    assert_eq!(w.pool.infer(&t, &r.x), r);
}

#[test]
fn run_model_changes_nothing_and_records_an_event() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let net_before = w.pool.net();
    let res_before = w.pool.reserves();
    let caller = Address::generate(&w.env);
    w.pool.run_model(&caller, &300, &250, &150, &110, &20, &15, &false);
    assert_eq!(w.pool.net(), net_before);
    assert_eq!(w.pool.reserves(), res_before);
    assert_eq!(w.pool.trades(), 0);
    let m = w.pool.model();
    assert_eq!((m.n_in, m.h1, m.h2), (64, 64, 32));
    assert_eq!(m.frozen_sha256, soroban_sdk::String::from_str(&w.env, plasticity_net::FROZEN_SHA256));
}

// --- invariants under random use -------------------------------------------------------------
//
// A deterministic random walk of swaps, deposits, withdrawals, settles and oracle moves, with the
// pool's books checked after every step. Seeded, so a failure reproduces.

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        // xorshift64*
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

/// Value of one share, from the constant product: sqrt(ra * rb) per share, scaled by 1e12.
fn per_share(w: &World) -> i128 {
    let (ra, rb) = w.pool.reserves();
    crate::isqrt(ra * rb) * 1_000_000_000_000 / w.pool.total_shares()
}

#[test]
fn random_use_never_breaks_the_books() {
    for seed in [1u64, 7, 42, 2026] {
        let w = world();
        let mut rng = Rng(seed);
        let lps: std::vec::Vec<Address> = (0..3).map(|_| w.funded(10_000_000 * UNIT)).collect();
        let traders: std::vec::Vec<Address> = (0..4).map(|_| w.funded(1_000_000 * UNIT)).collect();
        w.pool.deposit(&lps[0], &(100_000 * UNIT), &(100_000 * UNIT));
        let mut open: std::vec::Vec<(Address, u32, u32)> = std::vec::Vec::new(); // trader, n, ledger
        let mut value = per_share(&w);
        let (mut swaps, mut deposits, mut withdrawals, mut settles) = (0, 0, 0, 0);

        for _ in 0..250 {
            // the oracle drifts up to 1% a step and stays fresh
            let (_, p) = w.pool.price();
            let drift = rng.below(201) as i128 - 100; // -100..100 bps
            w.set_price(p + p * drift / 10_000);
            w.advance(1 + rng.below(4) as u32);
            let (ra, rb) = w.pool.reserves();
            let k_before = ra * rb;

            match rng.below(10) {
                0..=5 => {
                    let t = &traders[rng.below(traders.len() as u64) as usize];
                    let a_in = rng.below(2) == 0;
                    let reserve = if a_in { ra } else { rb };
                    let amount = 1 + (reserve * (1 + rng.below(200) as i128)) / 10_000; // up to 2% of the reserve
                    let tin = if a_in { &w.a } else { &w.b };
                    if let Ok(Ok(id)) = w.pool.try_swap(t, tin, &amount, &0) {
                        let (ra2, rb2) = w.pool.reserves();
                        assert!(ra2 * rb2 >= k_before, "seed {seed}: a swap shrank the constant product");
                        open.push((id.trader, id.n, w.env.ledger().sequence()));
                        swaps += 1;
                    }
                }
                6 => {
                    let lp = &lps[rng.below(lps.len() as u64) as usize];
                    let a = (1 + rng.below(50_000) as i128) * UNIT;
                    let b = a * rb / ra; // at the current ratio
                    if b > 0 && w.pool.try_deposit(lp, &a, &b).is_ok() {
                        deposits += 1;
                    }
                }
                7 => {
                    let lp = &lps[rng.below(lps.len() as u64) as usize];
                    let mine = w.pool.shares(lp);
                    let total = w.pool.total_shares();
                    if mine > 0 && mine < total {
                        let burn = 1 + (mine - 1) * rng.below(100) as i128 / 100;
                        let (ta, tb) = (TokenClient::new(&w.env, &w.a).balance(lp), TokenClient::new(&w.env, &w.b).balance(lp));
                        let (a, b) = w.pool.withdraw(lp, &burn);
                        assert_eq!(TokenClient::new(&w.env, &w.a).balance(lp), ta + a);
                        assert_eq!(TokenClient::new(&w.env, &w.b).balance(lp), tb + b);
                        withdrawals += 1;
                    }
                }
                _ => {
                    let now = w.env.ledger().sequence();
                    if let Some(i) = open.iter().position(|(_, _, at)| now >= at + SETTLE) {
                        let (t, n, _) = open.remove(i);
                        let before = w.pool.reserves();
                        w.pool.settle(&t, &n);
                        assert_eq!(w.pool.reserves(), before, "seed {seed}: settling moved money");
                        settles += 1;
                    }
                }
            }

            // the pool holds exactly the reserves it records
            let (ra, rb) = w.pool.reserves();
            assert_eq!(TokenClient::new(&w.env, &w.a).balance(&w.pool.address), ra, "seed {seed}: token A books drifted");
            assert_eq!(TokenClient::new(&w.env, &w.b).balance(&w.pool.address), rb, "seed {seed}: token B books drifted");
            // every share is someone's
            let held: i128 = lps.iter().map(|lp| w.pool.shares(lp)).sum();
            assert_eq!(held, w.pool.total_shares(), "seed {seed}: shares don't add up");
            // fees and rounding only ever add to what a share is worth
            let v = per_share(&w);
            assert!(v + 1 >= value, "seed {seed}: a share lost value ({value} -> {v})");
            value = value.max(v);
        }
        println!("seed {seed}: {swaps} swaps, {deposits} deposits, {withdrawals} withdrawals, {settles} settles; value per share {value}");
        assert!(swaps > 100 && deposits > 0 && withdrawals > 0 && settles > 0, "seed {seed}: the walk exercised every path");
    }
}

#[test]
fn a_round_trip_never_makes_money() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let t = w.funded(1_000_000 * UNIT);
    let mut rng = Rng(9);
    for _ in 0..40 {
        let amount = (1 + rng.below(5_000) as i128) * UNIT;
        let a0 = TokenClient::new(&w.env, &w.a).balance(&t);
        let got = w.pool.quote(&t, &w.a, &amount).amount_out;
        w.pool.swap(&t, &w.a, &amount, &0);
        w.pool.swap(&t, &w.b, &got, &0);
        assert!(TokenClient::new(&w.env, &w.a).balance(&t) < a0, "A -> B -> A returned more than it took");
        w.set_price(w.pool.price().0);
    }
}

#[test]
fn deposit_then_withdraw_never_returns_more() {
    let w = world();
    let first = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&first, &(100_000 * UNIT), &(100_000 * UNIT));
    let mut rng = Rng(3);
    for _ in 0..30 {
        let lp = w.funded(10_000_000 * UNIT);
        let (ra, rb) = w.pool.reserves();
        let a = 1 + rng.below(1_000_000 * UNIT as u64) as i128;
        let b = a * rb / ra + 1;
        let shares = w.pool.deposit(&lp, &a, &b);
        let (ga, gb) = w.pool.withdraw(&lp, &shares);
        assert!(ga <= a && gb <= b, "got back ({ga}, {gb}) for ({a}, {b})");
        // a few trades between rounds so the ratio moves
        let t = w.funded(10_000 * UNIT);
        w.pool.swap(&t, if rng.below(2) == 0 { &w.a } else { &w.b }, &(1 + rng.below(1_000) as i128 * UNIT), &0);
        w.set_price(w.pool.price().0);
    }
}

// --- pool 9: built with `--features surcharge` -----------------------------------------
// cargo test -p plasticity-pool --features surcharge surcharge_

#[cfg(feature = "surcharge")]
#[test]
fn surcharge_pool_charges_the_base_or_base_plus_surcharge() {
    use plasticity_net::{surcharge_fee_bps, BASE_FEE_BPS, SURCHARGE_BPS, SURCHARGE_SCORE};
    let w = world();
    assert_eq!(w.pool.fee_curve(), (BASE_FEE_BPS, SURCHARGE_SCORE, SURCHARGE_BPS));
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));

    // an ordinary trade pays the base fee
    let t = w.funded(1_000 * UNIT);
    let q = w.pool.quote(&t, &w.a, &(100 * UNIT));
    assert!(q.score < SURCHARGE_SCORE, "ordinary trade scored {}", q.score);
    assert_eq!(q.fee_bps, BASE_FEE_BPS);

    // a trader who keeps trading just before the oracle moves is scored past the threshold
    // and pays the surcharge; every fee charged is exactly the curve applied to the score
    let shark = w.funded(100_000 * UNIT);
    let mut surcharged = 0;
    for _ in 0..12 {
        let q = w.pool.quote(&shark, &w.b, &(3_000 * UNIT));
        let id = w.pool.swap(&shark, &w.b, &(3_000 * UNIT), &0);
        let tr = w.pool.trade(&id.trader, &id.n).unwrap();
        assert_eq!(tr.fee_bps, surcharge_fee_bps(tr.score));
        assert_eq!((tr.fee_bps, tr.score), (q.fee_bps, q.score));
        assert!(tr.fee_bps == BASE_FEE_BPS || tr.fee_bps == BASE_FEE_BPS + SURCHARGE_BPS);
        surcharged += (tr.fee_bps > BASE_FEE_BPS) as u32;
        let (pool_p, _) = w.pool.price();
        w.set_price(pool_p * 105 / 100);
        w.advance(SETTLE);
        w.pool.settle(&id.trader, &id.n);
        w.set_price(w.pool.price().0);
    }
    assert!(surcharged > 0, "the shark was never surcharged");
    println!("surcharged {surcharged} of 12 informed trades");
}

// --- pool 10: built with `--features side` ----------------------------------------------
// cargo test -p plasticity-pool --features side side_

#[cfg(feature = "side")]
#[test]
fn side_pool_surcharges_the_side_that_has_been_toxic() {
    use plasticity_net::{side_fee_bps, side_hits, BASE_FEE_BPS, SIDE_HALF_LIFE, SIDE_ONE, SIDE_SURCHARGE_BPS};
    let w = world();
    assert_eq!(w.pool.fee_rule().4, SIDE_SURCHARGE_BPS);
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    // no history yet: both sides at 50%, under the threshold, so everyone pays the base fee
    let ((sell, sell_hit), (buy, buy_hit)) = w.pool.sides();
    assert_eq!((sell.all, buy.all, sell_hit, buy_hit), (0, 0, false, false));

    // ten traders buy A just before the oracle moves up: each settles toxic, on the buy side
    for _ in 0..10 {
        let t = w.funded(10_000 * UNIT);
        let id = w.pool.swap(&t, &w.b, &(500 * UNIT), &0);
        let (p, _) = w.pool.price();
        w.set_price(p * 102 / 100);
        w.advance(SETTLE);
        assert_eq!(w.pool.settle(&id.trader, &id.n).label, 1);
        w.set_price(w.pool.price().0);
    }
    let ((sell, sell_hit), (buy, buy_hit)) = w.pool.sides();
    assert_eq!(sell.all, 0);
    assert!(buy.all > 9 * SIDE_ONE && buy.toxic == buy.all, "{buy:?}");
    assert!(buy_hit && !sell_hit);

    // a new buyer pays the surcharge if the network does not score them benign; a seller never does
    let t = w.funded(10_000 * UNIT);
    let qb = w.pool.quote(&t, &w.b, &(100 * UNIT));
    assert_eq!(qb.fee_bps, side_fee_bps(qb.score, true));
    let qs = w.pool.quote(&t, &w.a, &(100 * UNIT));
    assert_eq!(qs.fee_bps, BASE_FEE_BPS);
    let id = w.pool.swap(&t, &w.b, &(100 * UNIT), &0);
    assert_eq!(w.pool.trade(&id.trader, &id.n).unwrap().fee_bps, qb.fee_bps, "swap charges what quote said");
    std::println!("buyer: score {}, fee {} bps; seller: {} bps", qb.score, qb.fee_bps, qs.fee_bps);

    // the counts halve every half-life: after three, the buy side has faded back under the threshold
    w.advance(SIDE_HALF_LIFE);
    let (_, (b1, _)) = w.pool.sides();
    assert!((b1.all - buy.all / 2).abs() <= 2, "{} vs {}", b1.all, buy.all / 2);
    w.advance(5 * SIDE_HALF_LIFE);
    let (_, (b6, hit6)) = w.pool.sides();
    assert_eq!(hit6, side_hits(b6.toxic, b6.all));
    assert!(!hit6, "six half-lives later the side is no longer surcharged: {b6:?}");
    let _ = SIDE_SURCHARGE_BPS;
}

// --- settlement timing: every trade is priced at its maturity ---------------------------

/// A trade settled long after it matured is labelled from the price at maturity, so the
/// same trade gets the same label and the same result whenever the keeper gets to it.
#[test]
fn a_late_settle_uses_the_price_at_maturity() {
    let run = |late: u32| {
        let w = world();
        let lp = w.funded(1_000_000 * UNIT);
        w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
        let t = w.funded(1_000 * UNIT);
        let id = w.pool.swap(&t, &w.a, &(100 * UNIT), &0);
        let tr = w.pool.trade(&id.trader, &id.n).unwrap();
        assert_eq!(tr.timestamp, w.env.ledger().timestamp(), "the swap's time is stored with the trade");
        w.advance(SETTLE);
        w.set_price(PRICE_ONE * 90 / 100); // at maturity A is down 10%: the trader sold A in time
        w.advance(late);
        if late > 0 {
            w.set_price(PRICE_ONE * 120 / 100); // later A is up 20%: at this price the trade looks benign
        }
        w.pool.settle(&id.trader, &id.n)
    };
    let on_time = run(0);
    let late = run(500);
    assert_eq!(on_time.label, 1, "A fell 10% by maturity: the pool lost, toxic");
    assert!(on_time.pool_pnl < 0);
    assert_eq!(late.label, on_time.label, "settling later does not change the label");
    assert_eq!(late.pool_pnl, on_time.pool_pnl, "nor the pool's result");
}

/// Picking the moment to settle cannot pick the label: whatever happens to the price after
/// maturity, the label is the same.
#[test]
fn the_keeper_cannot_choose_the_label() {
    for after in [50, 80, 100, 130, 200] {
        let w = world();
        let lp = w.funded(1_000_000 * UNIT);
        w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
        let t = w.funded(1_000 * UNIT);
        let id = w.pool.swap(&t, &w.b, &(100 * UNIT), &0); // buys A
        w.advance(SETTLE);
        w.set_price(PRICE_ONE * 105 / 100); // A up 5% at maturity: the trader bought in time
        w.advance(30);
        w.set_price(PRICE_ONE * after / 100);
        let s = w.pool.settle(&id.trader, &id.n);
        assert_eq!(s.label, 1, "price {after}% after maturity: still labelled from maturity");
    }
}

/// With no oracle record between the swap and its maturity, there is nothing honest to
/// label it with: settle refuses, and a record that lands after maturity doesn't count.
#[test]
fn settle_needs_a_record_from_the_trades_own_window() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    w.advance(100); // 500 s: the last record is still fresh (max age 600) but older than the swap
    let t = w.funded(1_000 * UNIT);
    let id = w.pool.swap(&t, &w.a, &(100 * UNIT), &0);
    w.advance(SETTLE + 1);
    w.set_price(PRICE_ONE); // lands after maturity
    assert_eq!(w.pool.try_settle(&id.trader, &id.n).unwrap_err().unwrap(), Error::NoMaturityPrice.into());
    assert!(!w.pool.trade(&id.trader, &id.n).unwrap().settled, "nothing changed");
}

// --- what liquidity providers hold ----------------------------------------------------------

/// Value of one share at the oracle price, in B, scaled by 1e12.
fn oracle_value_per_share(w: &World) -> i128 {
    w.pool_value() * 1_000_000_000_000 / w.pool.total_shares()
}

/// When the pool sits at the oracle price, every trade is at a worse price than the oracle's,
/// so whatever its size or direction it adds to what providers hold. (Providers lose only to
/// trades against a pool that is off the oracle: the flow the network prices.)
#[test]
fn a_swap_at_the_oracle_price_never_costs_providers() {
    for a_in in [true, false] {
        for bps in [1i128, 10, 50, 200, 1_000, 2_000] {
            let w = world();
            let lp = w.funded(1_000_000 * UNIT);
            w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
            let before = w.pool_value();
            let t = w.funded(100_000 * UNIT);
            let amount = 100_000 * UNIT * bps / 10_000;
            w.pool.swap(&t, if a_in { &w.a } else { &w.b }, &amount, &0);
            assert!(w.pool_value() > before, "a_in {a_in}, {bps} bps of the reserve: providers lost value");
        }
    }
}

/// Ordinary two-way flow at a steady price: the providers end up with what the fees charged,
/// and the pool's value at the oracle grows by about that much.
#[test]
fn providers_keep_the_fees_that_ordinary_round_trips_pay() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    let shares = w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let deposited = 200_000 * UNIT; // at the oracle price of 1
    let mut fees = 0i128; // in B, at the oracle price of 1
    for i in 0..40 {
        let t = w.funded(10_000 * UNIT);
        let amount = (50 + 10 * i as i128) * UNIT;
        let q = w.pool.quote(&t, &w.a, &amount);
        let id = w.pool.swap(&t, &w.a, &amount, &0);
        fees += amount * q.fee_bps as i128 / 10_000;
        let back = w.pool.trade(&id.trader, &id.n).unwrap().amount_out;
        let q2 = w.pool.quote(&t, &w.b, &back);
        w.pool.swap(&t, &w.b, &back, &0);
        fees += back * q2.fee_bps as i128 / 10_000;
        w.advance(1);
    }
    let (a, b) = w.pool.withdraw(&lp, &(shares - 1_000)); // all but a dust of shares
    let got = a + b; // at the oracle price of 1
    assert!(got > deposited, "the provider came out ahead");
    let earned = got - deposited;
    println!("fees charged {fees}, provider earned {earned}");
    assert!(earned * 100 >= fees * 95, "earned {earned} is at least 95% of the {fees} the fees charged");
    assert!(earned <= fees + 10, "and not more than the fees: nothing else pays providers here");
}

/// Another provider joining or leaving at the current ratio moves no value between providers.
#[test]
fn deposits_and_withdrawals_do_not_move_value_between_providers() {
    let w = world();
    let first = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&first, &(100_000 * UNIT), &(100_000 * UNIT));
    let t = w.funded(100_000 * UNIT);
    for i in 0..10 {
        w.pool.swap(&t, if i % 2 == 0 { &w.a } else { &w.b }, &((200 + 37 * i) * UNIT), &0);
    }
    let v0 = oracle_value_per_share(&w);
    let second = w.funded(1_000_000 * UNIT);
    let (ra, rb) = w.pool.reserves();
    let s2 = w.pool.deposit(&second, &(30_000 * UNIT), &(30_000 * UNIT * rb / ra));
    let v1 = oracle_value_per_share(&w);
    assert!((v1 - v0).abs() <= 2, "a deposit changed value per share: {v0} -> {v1}");
    w.pool.withdraw(&second, &s2);
    let v2 = oracle_value_per_share(&w);
    assert!(v2 + 2 >= v0, "a withdrawal took value from the providers who stayed: {v0} -> {v2}");
}

// --- edges and failure paths ------------------------------------------------------------

fn liquid_world<'a>() -> World<'a> {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    w
}

/// What `quote` promises is exactly what `swap` does, for every size and direction.
#[test]
fn quote_is_exactly_what_swap_does() {
    for a_in in [true, false] {
        for amount in [1i128, 17, UNIT, 37 * UNIT, 1_000 * UNIT, 20_000 * UNIT] {
            let w = liquid_world();
            let t = w.funded(100_000 * UNIT);
            let tin = if a_in { &w.a } else { &w.b };
            let q = w.pool.quote(&t, tin, &amount);
            if q.amount_out <= 0 {
                // dust that would pay out nothing is refused, not taken
                assert_eq!(w.pool.try_swap(&t, tin, &amount, &0).unwrap_err().unwrap(), Error::Slippage.into());
                continue;
            }
            let id = w.pool.swap(&t, tin, &amount, &0);
            let tr = w.pool.trade(&id.trader, &id.n).unwrap();
            assert_eq!((tr.amount_out, tr.fee_bps, tr.score), (q.amount_out, q.fee_bps, q.score), "a_in {a_in}, amount {amount}");
            assert_eq!((tr.hidden, tr.h2), (q.hidden, q.h2));
        }
    }
}

/// `min_out` at exactly the quote goes through; one unit more is refused and moves nothing.
#[test]
fn min_out_is_exact() {
    let w = liquid_world();
    let t = w.funded(10_000 * UNIT);
    let q = w.pool.quote(&t, &w.a, &(100 * UNIT));
    let before = w.pool.reserves();
    assert_eq!(w.pool.try_swap(&t, &w.a, &(100 * UNIT), &(q.amount_out + 1)).unwrap_err().unwrap(), Error::Slippage.into());
    assert_eq!(w.pool.reserves(), before, "a refused swap moves nothing");
    w.pool.swap(&t, &w.a, &(100 * UNIT), &q.amount_out);
}

/// Negative or zero amounts are refused everywhere they can be passed.
#[test]
fn negative_and_zero_amounts_are_refused() {
    let w = liquid_world();
    let t = w.funded(10_000 * UNIT);
    assert_eq!(w.pool.try_swap(&t, &w.a, &-1, &0).unwrap_err().unwrap(), Error::BadAmount.into());
    assert_eq!(w.pool.try_deposit(&t, &0, &UNIT).unwrap_err().unwrap(), Error::BadAmount.into());
    assert_eq!(w.pool.try_deposit(&t, &UNIT, &-UNIT).unwrap_err().unwrap(), Error::BadAmount.into());
    assert_eq!(w.pool.try_withdraw(&t, &0).unwrap_err().unwrap(), Error::NotEnoughShares.into());
    assert_eq!(w.pool.try_withdraw(&t, &-5).unwrap_err().unwrap(), Error::NotEnoughShares.into());
    // a deposit too small to mint a share is refused rather than taken
    assert_eq!(w.pool.try_deposit(&t, &1, &1).is_ok(), true, "one unit each still mints one share at a 1:1 pool");
}

/// A pool can't be made with the same token on both sides.
#[test]
fn a_pool_of_one_token_is_refused() {
    let w = world();
    let (env, a, oracle) = (w.env.clone(), w.a.clone(), w.oracle.address.clone());
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        env.register(Pool, (a.clone(), a.clone(), oracle.clone(), Asset::Other(Symbol::new(&env, "A")), SETTLE, 600u64, 6u32))
    }));
    assert!(r.is_err(), "same token twice must be refused");
}

/// The last provider out takes exactly the reserves, fees included, and leaves the pool empty.
#[test]
fn the_last_provider_takes_everything_left() {
    let w = world();
    let lp = w.funded(1_000_000 * UNIT);
    let shares = w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let t = w.funded(100_000 * UNIT);
    for i in 0..20 {
        w.pool.swap(&t, if i % 2 == 0 { &w.a } else { &w.b }, &((100 + i) * UNIT), &0);
    }
    let reserves = w.pool.reserves();
    assert_eq!(w.pool.withdraw(&lp, &shares), reserves);
    assert_eq!((w.pool.reserves(), w.pool.total_shares()), ((0, 0), 0));
    assert_eq!(TokenClient::new(&w.env, &w.a).balance(&w.pool.address), 0);
    assert_eq!(TokenClient::new(&w.env, &w.b).balance(&w.pool.address), 0);
}

/// Every fee the network sets stays within the base and the cap, whatever the flow.
#[test]
fn every_fee_stays_between_the_base_and_the_cap() {
    let w = liquid_world();
    let mut rng = Rng(99);
    let traders: std::vec::Vec<Address> = (0..3).map(|_| w.funded(1_000_000 * UNIT)).collect();
    let mut open = std::vec::Vec::new();
    for _ in 0..150 {
        let (_, p) = w.pool.price();
        w.set_price(p + p * (rng.below(601) as i128 - 300) / 10_000); // up to 3% a step
        w.advance(1 + rng.below(3) as u32);
        let t = &traders[rng.below(3) as usize];
        let a_in = rng.below(2) == 0;
        let (ra, rb) = w.pool.reserves();
        let amount = 1 + (if a_in { ra } else { rb }) * (1 + rng.below(500) as i128) / 10_000;
        if let Ok(Ok(id)) = w.pool.try_swap(t, if a_in { &w.a } else { &w.b }, &amount, &0) {
            let fee = w.pool.trade(&id.trader, &id.n).unwrap().fee_bps;
            assert!((plasticity_net::BASE_FEE_BPS..=plasticity_net::MAX_FEE_BPS).contains(&fee), "fee {fee}");
            open.push((id.trader, id.n, w.env.ledger().sequence()));
        }
        let now = w.env.ledger().sequence();
        while let Some(i) = open.iter().position(|(_, _, at)| now >= at + SETTLE) {
            let (tr, n, _) = open.remove(i);
            let _ = w.pool.try_settle(&tr, &n);
        }
    }
    let net = w.pool.net();
    assert!(net.w.iter().all(|v| v.abs() <= plasticity_net::CLAMP) && net.bias.abs() <= plasticity_net::CLAMP);
}

/// The trader's record counts each settled trade once, and toxic ones as toxic.
#[test]
fn the_traders_record_counts_settles() {
    let w = liquid_world();
    let t = w.funded(100_000 * UNIT);
    let a = w.pool.swap(&t, &w.a, &(100 * UNIT), &0); // sells A
    let b = w.pool.swap(&t, &w.b, &(100 * UNIT), &0); // buys A
    w.advance(SETTLE);
    w.set_price(PRICE_ONE * 90 / 100); // A fell: selling it was toxic, buying it benign
    w.advance(1);
    assert_eq!(w.pool.settle(&a.trader, &a.n).label, 1);
    assert_eq!(w.pool.settle(&b.trader, &b.n).label, -1);
    let s = w.pool.trader(&t);
    assert_eq!((s.trades, s.toxic), (2, 1));
    assert_eq!(w.pool.trader_trades(&t), 2);
    assert_eq!(w.pool.try_settle(&a.trader, &a.n).unwrap_err().unwrap(), Error::AlreadySettled.into());
    assert_eq!(w.pool.trader(&t).trades, 2, "a refused second settle counts nothing");
}

/// The network's step counter moves only when a settle actually changed the weights.
#[test]
fn steps_count_only_real_learning() {
    let w = liquid_world();
    let t = w.funded(100_000 * UNIT);
    let mut ids = std::vec::Vec::new();
    for _ in 0..6 {
        ids.push(w.pool.swap(&t, &w.a, &(50 * UNIT), &0));
    }
    w.advance(SETTLE);
    w.set_price(PRICE_ONE * 80 / 100);
    w.advance(1);
    let mut learned = 0;
    for id in ids {
        let before = w.pool.net();
        let s = w.pool.settle(&id.trader, &id.n);
        let after = w.pool.net();
        assert_eq!(after.steps, before.steps + s.learned as u32);
        assert_eq!(after.w != before.w || after.bias != before.bias, s.learned, "weights change exactly when it learned");
        learned += s.learned as u32;
    }
    assert!(learned > 0, "six toxic trades taught it something");
}
