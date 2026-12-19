extern crate std;

use super::*;
use soroban_sdk::{contract, contractimpl, vec, Env};
use std::println;

mod golden {
    include!("../../chat-model/src/golden.rs");
}

// A stand-in pool: the three reads `live` makes, with fixed values.
#[contract]
pub struct TestPool;

#[contractimpl]
impl TestPool {
    pub fn price(_env: Env) -> (i128, i128) {
        (16_000_000_000_000, 15_900_000_000_000)
    }
    pub fn trades(_env: Env) -> u64 {
        733
    }
    pub fn net(env: Env) -> PoolNet {
        PoolNet { w: vec![&env, 1, -2], bias: 5, steps: 126 }
    }
}

fn setup() -> (Env, ChatClient<'static>) {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let pool = env.register(TestPool, ());
    let id = env.register(Chat, (pool,));
    let c = ChatClient::new(&env, &id);
    (env, c)
}

fn v(env: &Env, h: &[u32]) -> Vec<u32> {
    let mut out = Vec::new(env);
    for t in h {
        out.push_back(*t);
    }
    out
}

#[test]
fn next_token_matches_the_spec() {
    let (env, c) = setup();
    for (h, tok, logit) in golden::NEXT {
        assert_eq!(c.next_token(&v(&env, h)), Step { token: *tok, logit: *logit });
    }
}

#[test]
fn replies_match_the_spec() {
    let (env, c) = setup();
    for (h, want) in golden::REPLIES {
        // a long answer comes in more than one call: reason 2 means "go on"
        let mut hist: std::vec::Vec<u32> = h.to_vec();
        let mut got: std::vec::Vec<u32> = std::vec::Vec::new();
        loop {
            let r = c.reply(&v(&env, &hist), &(m::CTX as u32));
            for t in r.tokens.iter() {
                got.push(t);
                hist.push(t);
            }
            if r.reason != 2 {
                break;
            }
        }
        assert_eq!(&got[..], *want);
    }
}

#[test]
fn bad_histories_are_refused() {
    let (env, c) = setup();
    assert_eq!(c.try_next_token(&Vec::new(&env)), Err(Ok(Error::EmptyHistory)));
    assert_eq!(c.try_next_token(&v(&env, &[m::BOS, m::VOCAB as u32])), Err(Ok(Error::UnknownToken)));
    assert_eq!(c.try_next_token(&v(&env, &[m::BOS; m::CTX + 1])), Err(Ok(Error::HistoryTooLong)));
}

#[test]
fn live_reads_the_pool() {
    let (_env, c) = setup();
    let l = c.live();
    assert_eq!(l, Live { pool_price: 16_000_000_000_000, oracle_price: 15_900_000_000_000, trades: 733, steps: 126 });
}

#[test]
fn model_reports_its_weights() {
    let (env, c) = setup();
    let info = c.model();
    assert_eq!(info.weights_sha256, String::from_str(&env, m::WEIGHTS_SHA256));
    assert_eq!((info.vocab, info.d, info.layers, info.ctx), (m::VOCAB as u32, 48, 2, 80));
}

/// Runs only when CHAT_WASM points at the built contract (CI builds it first): metering is real
/// only for Wasm, so this is what a call costs on testnet, before the network's overhead.
#[test]
fn wasm_fits_the_instruction_limit() {
    let Ok(path) = std::env::var("CHAT_WASM") else {
        println!("CHAT_WASM not set; skipping the Wasm cost check");
        return;
    };
    let wasm = std::fs::read(path).unwrap();
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let pool = env.register(TestPool, ());
    let id = env.register(wasm.as_slice(), (pool,));
    let c = ChatClient::new(&env, &id);

    let (h, want) = golden::REPLIES.iter().max_by_key(|(h, w)| h.len() + w.len()).unwrap();
    let mut full: std::vec::Vec<u32> = h.to_vec();
    full.extend_from_slice(&want[..want.len().saturating_sub(1)]);
    assert_eq!(c.next_token(&v(&env, &full)).token, *want.last().unwrap());

    // the worst case: a full 80-token context (the longest answer, padded out with more tokens)
    let mut ctx80 = full.clone();
    while ctx80.len() < m::CTX {
        ctx80.push(want[ctx80.len() % want.len()]);
    }
    let mut worst = 0u64;
    for n in [1usize, 26, full.len(), m::CTX] {
        env.cost_estimate().budget().reset_unlimited();
        let ok = c.try_next_token(&v(&env, &ctx80[..n])).is_ok();
        let cpu = env.cost_estimate().budget().cpu_instruction_cost();
        println!("next_token at {} tokens: {} CPU instructions{}", n, cpu, if ok { "" } else { " (over the limit)" });
        worst = worst.max(if ok { cpu } else { u64::MAX });
    }

    env.cost_estimate().budget().reset_unlimited();
    let r = c.reply(&v(&env, h), &(m::CTX as u32));
    let reply_cpu = env.cost_estimate().budget().cpu_instruction_cost();
    let k = r.tokens.len() as u32;
    assert_eq!(k as usize, MAX_REPLY.min(want.len()));
    assert_eq!(r.tokens, v(&env, &want[..k as usize]));
    println!("reply of {} tokens: {} CPU instructions", k, reply_cpu);
    assert!(worst < 400_000_000 && reply_cpu < 400_000_000);
}
