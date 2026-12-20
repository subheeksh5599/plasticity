//! A router over Plasticity pools, written the way a Stellar DEX router or aggregator would
//! integrate them.
//!
//! A router that sends a trade to one of several pools for the same pair has to know what each
//! pool will charge. With a flat-fee pool that is a constant; with Plasticity it is the
//! network's decision for this trader and this trade, made inside the pool. So the router asks
//! each pool's network (`quote`, one cross-contract call each), drops the pools whose fee is
//! above the trader's cap, and swaps on the one that pays out the most, in the same
//! transaction, so the fee it compared is the fee charged.
//!
//! The pools it holds are fixed at deploy (pool 8, `30 + score/2`, and pool 9, the surcharge
//! curve, on testnet). No admin, no funds held: tokens go from the trader to the chosen pool
//! and back.
#![no_std]

use soroban_sdk::{contract, contractclient, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address, Env, Vec};

/// The pool's quote, field for field (`contracts/pool/src/lib.rs`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub amount_out: i128,
    pub fee_bps: u32,
    pub score: i32,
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

/// The pool's reference to a stored trade.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TradeRef {
    pub id: u64,
    pub trader: Address,
    pub n: u32,
}

/// The two pool functions the router calls.
#[contractclient(name = "PoolClient")]
pub trait PoolApi {
    fn quote(env: Env, trader: Address, token_in: Address, amount_in: i128) -> Quote;
    fn swap(env: Env, trader: Address, token_in: Address, amount_in: i128, min_out: i128) -> TradeRef;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// Every pool's network charges this trade more than the trader's cap. Nothing moved.
    NoPoolUnderCap = 1,
    /// A router needs at least one pool.
    NoPools = 2,
}

/// One pool's answer for a trade.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Leg {
    pub pool: Address,
    pub amount_out: i128,
    pub fee_bps: u32,
    pub score: i32,
}

/// A swap the router made.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Routed {
    pub pool: Address,
    pub trade: TradeRef,
    pub amount_out: i128,
    pub fee_bps: u32,
    pub score: i32,
    /// Pools left out because their fee for this trade was above the cap.
    pub over_cap: u32,
}

#[contractevent(topics = ["routed"], data_format = "map")]
pub struct RoutedSwap {
    #[topic]
    pub trader: Address,
    pub pool: Address,
    pub id: u64,
    pub fee_bps: u32,
    pub max_fee_bps: u32,
}

#[contracttype]
enum Key {
    Pools,
}

#[contract]
pub struct Router;

/// The leg that pays out most among those whose fee is at most `cap` (first one on a tie),
/// and how many legs the cap left out.
fn pick(legs: &Vec<Leg>, cap: u32) -> (Option<Leg>, u32) {
    let mut best: Option<Leg> = None;
    let mut over = 0;
    for l in legs.iter() {
        if l.fee_bps > cap {
            over += 1;
        } else if best.as_ref().map_or(true, |b| l.amount_out > b.amount_out) {
            best = Some(l);
        }
    }
    (best, over)
}

#[contractimpl]
impl Router {
    /// `pools`: Plasticity pools for the same token pair.
    pub fn __constructor(env: Env, pools: Vec<Address>) {
        if pools.is_empty() {
            panic_with_error!(&env, Error::NoPools);
        }
        env.storage().instance().set(&Key::Pools, &pools);
    }

    pub fn pools(env: Env) -> Vec<Address> {
        env.storage().instance().get(&Key::Pools).unwrap()
    }

    /// Each pool's network's answer for this trade, now. Read-only; simulate it for free.
    pub fn quotes(env: Env, trader: Address, token_in: Address, amount_in: i128) -> Vec<Leg> {
        let mut legs = Vec::new(&env);
        for pool in Self::pools(env.clone()).iter() {
            let q = PoolClient::new(&env, &pool).quote(&trader, &token_in, &amount_in);
            legs.push_back(Leg { pool, amount_out: q.amount_out, fee_bps: q.fee_bps, score: q.score });
        }
        legs
    }

    /// The pool `swap` would use with this cap, or none. Read-only.
    pub fn best(env: Env, trader: Address, token_in: Address, amount_in: i128, max_fee_bps: u32) -> Option<Leg> {
        pick(&Self::quotes(env, trader, token_in, amount_in), max_fee_bps).0
    }

    /// Swap on the pool that pays out most among those whose network charges this trade at most
    /// `max_fee_bps`, priced in this transaction. The chosen pool still enforces `min_out`.
    pub fn swap(env: Env, trader: Address, token_in: Address, amount_in: i128, min_out: i128, max_fee_bps: u32) -> Result<Routed, Error> {
        trader.require_auth();
        let legs = Self::quotes(env.clone(), trader.clone(), token_in.clone(), amount_in);
        let (leg, over_cap) = pick(&legs, max_fee_bps);
        let leg = leg.ok_or(Error::NoPoolUnderCap)?;
        // Same ledger state, same inputs: the pool charges exactly the fee just quoted.
        let trade = PoolClient::new(&env, &leg.pool).swap(&trader, &token_in, &amount_in, &min_out);
        RoutedSwap { trader: trader.clone(), pool: leg.pool.clone(), id: trade.id, fee_bps: leg.fee_bps, max_fee_bps }.publish(&env);
        Ok(Routed { pool: leg.pool, trade, amount_out: leg.amount_out, fee_bps: leg.fee_bps, score: leg.score, over_cap })
    }
}

#[cfg(test)]
mod test;
