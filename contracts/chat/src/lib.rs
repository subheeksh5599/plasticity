//! Plasticity's chatbot, on chain.
//!
//! The model (`plasticity-chat-model`) is compiled into this contract: there is no server and
//! no API key. `next_token` runs one forward pass and returns one token, so the console calls it
//! by simulation, free, once per word, and shows the raw call and result for each one, the way
//! an earlier project's demo demo calls its the earlier chatbot contract with `eth_call`. `reply` writes up to 16
//! tokens of an answer per call, for agents and other contracts.
//!
//! The model can answer "[price]", "[oracle]", "[trades]" or "[steps]". `live` reads those values
//! from the pool, so a question about the price is answered from the chain as it is now.
//!
//! No admin, no storage beyond the pool's address, no upgrade entry point.
#![no_std]

use plasticity_chat_model as m;
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, symbol_short, Address, Env, String, Vec};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    EmptyHistory = 1,
    HistoryTooLong = 2,
    UnknownToken = 3,
}

impl From<m::Error> for Error {
    fn from(e: m::Error) -> Self {
        match e {
            m::Error::Empty => Error::EmptyHistory,
            m::Error::TooLong => Error::HistoryTooLong,
            m::Error::BadToken => Error::UnknownToken,
        }
    }
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Step {
    pub token: u32,
    pub logit: i32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reply {
    pub tokens: Vec<u32>,
    /// 0 end of answer, 1 context full, 2 max tokens.
    pub reason: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Live {
    /// PUSD per XLM, 14 decimals, from the pool's reserves.
    pub pool_price: i128,
    /// PUSD per XLM, 14 decimals, from Reflector as the pool reads it.
    pub oracle_price: i128,
    pub trades: u64,
    pub steps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ModelInfo {
    pub weights_sha256: String,
    pub vocab: u32,
    pub d: u32,
    pub layers: u32,
    pub heads: u32,
    pub ff: u32,
    pub ctx: u32,
    pub pool: Address,
}

/// The pool's `net()` value, decoded field by field.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PoolNet {
    pub w: Vec<i32>,
    pub bias: i32,
    pub steps: u32,
}

/// Tokens one `reply` call writes at most. A generated token costs about twice a prompt token (all
/// of layer 2 plus the vocabulary projection), so 16 keeps a call well under 400M instructions.
pub const MAX_REPLY: usize = 16;

#[contracttype]
enum Key {
    Pool,
}

fn history(h: &Vec<u32>, buf: &mut [u32; m::CTX]) -> Result<usize, Error> {
    let n = h.len() as usize;
    if n == 0 {
        return Err(Error::EmptyHistory);
    }
    if n > m::CTX {
        return Err(Error::HistoryTooLong);
    }
    for (i, t) in h.iter().enumerate() {
        buf[i] = t;
    }
    Ok(n)
}

#[contract]
pub struct Chat;

#[contractimpl]
impl Chat {
    pub fn __constructor(env: Env, pool: Address) {
        env.storage().instance().set(&Key::Pool, &pool);
    }

    /// The next token after `history` ([BOS] question [SEP] answer-so-far) and its logit.
    pub fn next_token(_env: Env, history: Vec<u32>) -> Result<Step, Error> {
        let mut buf = [0u32; m::CTX];
        let n = self::history(&history, &mut buf)?;
        let (token, logit) = m::next_token(&buf[..n])?;
        Ok(Step { token, logit })
    }

    /// Up to `max_new` tokens of the answer in one call, at most MAX_REPLY so the call stays inside
    /// the network's instruction limit. Reason 2 means "call again with the longer history".
    pub fn reply(env: Env, history: Vec<u32>, max_new: u32) -> Result<Reply, Error> {
        let mut buf = [0u32; m::CTX];
        let n = self::history(&history, &mut buf)?;
        let mut out = [0u32; m::CTX];
        let (k, reason) = m::reply(&buf[..n], (max_new as usize).min(MAX_REPLY), &mut out)?;
        let mut tokens = Vec::new(&env);
        for t in &out[..k] {
            tokens.push_back(*t);
        }
        Ok(Reply { tokens, reason: reason as u32 })
    }

    /// The values behind the tool tokens, read from the pool now.
    pub fn live(env: Env) -> Live {
        let pool = Self::pool(env.clone());
        let (pool_price, oracle_price): (i128, i128) = env.invoke_contract(&pool, &symbol_short!("price"), Vec::new(&env));
        let trades: u64 = env.invoke_contract(&pool, &symbol_short!("trades"), Vec::new(&env));
        let net: PoolNet = env.invoke_contract(&pool, &symbol_short!("net"), Vec::new(&env));
        Live { pool_price, oracle_price, trades, steps: net.steps }
    }

    pub fn model(env: Env) -> ModelInfo {
        ModelInfo {
            weights_sha256: String::from_str(&env, m::WEIGHTS_SHA256),
            vocab: m::VOCAB as u32,
            d: m::D as u32,
            layers: m::L as u32,
            heads: m::H as u32,
            ff: m::FF as u32,
            ctx: m::CTX as u32,
            pool: Self::pool(env),
        }
    }

    pub fn pool(env: Env) -> Address {
        env.storage().instance().get(&Key::Pool).unwrap()
    }
}

#[cfg(test)]
mod test;
