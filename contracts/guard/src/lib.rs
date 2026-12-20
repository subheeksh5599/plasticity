//! A fee-capped swap: another contract that uses Plasticity's network to allow or revert a trade.
//!
//! an earlier project's core demo is a guard that asks an on-chain model about a swap and reverts it when the
//! model says no. This is the same pattern on Soroban, pointed the other way: it protects the
//! trader. The pool prices each trade when it lands, and other traders move the pool every few
//! seconds, so the fee a trader saw in a quote can differ from the fee they pay. `swap` asks the
//! pool's network for the fee and swaps in the same transaction, so the fee it checks is the fee
//! charged; if it is above `max_fee_bps`, nothing moves.
//!
//! It also shows how any Soroban contract (a DEX router, a vault, a lending market) can read the
//! network's verdict on a trade: one cross-contract `quote` call, no oracle and no server.
//!
//! No admin, no storage beyond the pool's address, no funds held: tokens go straight from the
//! trader to the pool and back.
#![no_std]

use soroban_sdk::{contract, contractclient, contracterror, contractevent, contractimpl, contracttype, Address, Env};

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

/// The two pool functions the guard calls.
#[contractclient(name = "PoolClient")]
pub trait PoolApi {
    fn quote(env: Env, trader: Address, token_in: Address, amount_in: i128) -> Quote;
    fn swap(env: Env, trader: Address, token_in: Address, amount_in: i128, min_out: i128) -> TradeRef;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The network's fee for this trade, now, is above the trader's cap. Nothing moved.
    FeeAboveCap = 1,
}

/// What the network said about a trade, and whether the cap lets it through.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Verdict {
    pub allowed: bool,
    pub fee_bps: u32,
    pub score: i32,
    pub amount_out: i128,
}

/// A swap that went through the guard.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Guarded {
    pub trade: TradeRef,
    pub fee_bps: u32,
    pub score: i32,
    pub amount_out: i128,
}

#[contractevent(topics = ["guarded"], data_format = "map")]
pub struct GuardedSwap {
    #[topic]
    pub trader: Address,
    pub id: u64,
    pub fee_bps: u32,
    pub max_fee_bps: u32,
}

#[contracttype]
enum Key {
    Pool,
}

#[contract]
pub struct Guard;

#[contractimpl]
impl Guard {
    pub fn __constructor(env: Env, pool: Address) {
        env.storage().instance().set(&Key::Pool, &pool);
    }

    /// Would this trade pass a cap of `max_fee_bps` right now? Read-only; simulate it for free.
    pub fn check(env: Env, trader: Address, token_in: Address, amount_in: i128, max_fee_bps: u32) -> Verdict {
        let q = PoolClient::new(&env, &Self::pool(env.clone())).quote(&trader, &token_in, &amount_in);
        Verdict { allowed: q.fee_bps <= max_fee_bps, fee_bps: q.fee_bps, score: q.score, amount_out: q.amount_out }
    }

    /// Swap through the pool only if the network's fee for this trade, priced in this
    /// transaction, is at most `max_fee_bps`. The pool still enforces `min_out`.
    pub fn swap(env: Env, trader: Address, token_in: Address, amount_in: i128, min_out: i128, max_fee_bps: u32) -> Result<Guarded, Error> {
        trader.require_auth();
        let pool = PoolClient::new(&env, &Self::pool(env.clone()));
        let q = pool.quote(&trader, &token_in, &amount_in);
        if q.fee_bps > max_fee_bps {
            return Err(Error::FeeAboveCap);
        }
        // Same ledger state, same inputs: the pool charges exactly the fee just quoted.
        let trade = pool.swap(&trader, &token_in, &amount_in, &min_out);
        GuardedSwap { trader: trader.clone(), id: trade.id, fee_bps: q.fee_bps, max_fee_bps }.publish(&env);
        Ok(Guarded { trade, fee_bps: q.fee_bps, score: q.score, amount_out: q.amount_out })
    }

    pub fn pool(env: Env) -> Address {
        env.storage().instance().get(&Key::Pool).unwrap()
    }
}

#[cfg(test)]
mod test;
