//! The Plasticity network: 64 input bits, two trained hidden layers (64 and 32 units), one
//! output that keeps learning on-chain.
//!
//! Integer only (Soroban rejects floating point). Every hidden weight is -1, 0 or +1, stored as a
//! pair of bit masks per unit, so a unit is two ANDs, two popcounts, an add and a compare. The
//! trained layers are compile-time constants (`weights.rs`, generated from
//! `experiments/weights.json`); the output layer (32 weights and a bias) lives in contract
//! storage and learns from every settled trade.
//!
//! `experiments/net.py` is the spec; `tests` compares this crate with it bit for bit.
#![no_std]

mod weights;
pub use weights::{FROZEN_SHA256, L1_BIAS, L1_NEG, L1_POS, L2_BIAS, L2_NEG, L2_POS, OUT_BIAS0, OUT_W0};

pub const H1: usize = 64;
pub const H2: usize = 32;
/// Kept for callers that size the learned layer.
pub const HIDDEN: usize = H2;
pub const MARGIN: i32 = 60;
pub const STEP: i32 = 1;
pub const CLAMP: i32 = 2000;
pub const BIAS0: i32 = OUT_BIAS0;
pub const BASE_FEE_BPS: u32 = 30;
pub const MAX_FEE_BPS: u32 = 1000;
/// Pool 9's fee curve (`surcharge_fee_bps`): trades the network scores at or above this pay
/// `SURCHARGE_BPS` on top of the base fee. The threshold is the top 10% of scores on the
/// validation days of the mainnet study (`training/mainnet/surcharge_pool.py`), chosen there
/// because it left ordinary traders the largest saving against a flat fee rise.
pub const SURCHARGE_SCORE: i32 = 28;
pub const SURCHARGE_BPS: u32 = 70;

/// Thermometer widths, in input order.
pub const SIZE_BITS: u32 = 14;
pub const DEV_BITS: u32 = 12;
pub const VOL_BITS: u32 = 12;
pub const EDGE_BITS: u32 = 12;
pub const TRADES_BITS: u32 = 5;
/// The trader's toxic rate (100 * toxic / trades) on linear thresholds. A rate, not a count: a
/// count saturates, and a busy trader toxic 40% of the time would look like one toxic 75%.
pub const RATE_THRESHOLDS: [u32; 7] = [20, 30, 40, 50, 60, 70, 80];
pub const N_IN: u32 = SIZE_BITS + DEV_BITS + VOL_BITS + EDGE_BITS + TRADES_BITS + RATE_THRESHOLDS.len() as u32 + 2; // 64
/// Mask of the input bits.
pub const X_MASK: u64 = if N_IN >= 64 { u64::MAX } else { (1u64 << N_IN) - 1 };

/// What the network sees about one trade. Every field is read on-chain by the pool.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Inputs {
    pub size_bps: u32,
    pub dev_bps: u32,
    pub vol_bps: u32,
    /// The trader's gain against the oracle price at swap time, before the fee; 0 if none.
    pub edge_bps: u32,
    pub trader_trades: u32,
    /// Of those, how many settled toxic. Encoded as a rate.
    pub trader_toxic: u32,
    /// The trade pushes the pool price further from the oracle price.
    pub away: bool,
}

/// `bits` bits where bit k is set when `v >= 2^k`.
#[inline]
fn thermo(v: u32, bits: u32) -> u64 {
    let n = if v == 0 { 0 } else { (32 - v.leading_zeros()).min(bits) };
    (1u64 << n) - 1
}

/// The trader's toxic rate in percent; 0 with no settled trades.
pub fn toxic_pct(trades: u32, toxic: u32) -> u32 {
    if trades == 0 {
        0
    } else {
        (toxic.min(trades) as u64 * 100 / trades as u64) as u32
    }
}

/// Pack the inputs into the 64 input bits, LSB first, in spec order.
pub fn encode(t: &Inputs) -> u64 {
    let mut x = 0u64;
    let mut at = 0;
    for (v, bits) in [
        (t.size_bps, SIZE_BITS),
        (t.dev_bps, DEV_BITS),
        (t.vol_bps, VOL_BITS),
        (t.edge_bps, EDGE_BITS),
        (t.trader_trades, TRADES_BITS),
    ] {
        x |= thermo(v, bits) << at;
        at += bits;
    }
    let pct = toxic_pct(t.trader_trades, t.trader_toxic);
    for (k, th) in RATE_THRESHOLDS.iter().enumerate() {
        if t.trader_trades > 0 && pct >= *th {
            x |= 1u64 << (at + k as u32);
        }
    }
    at += RATE_THRESHOLDS.len() as u32;
    x | (if t.away { 2u64 } else { 1u64 }) << at
}

#[inline]
fn unit(x: u64, pos: u64, neg: u64, bias: i32) -> bool {
    (x & pos).count_ones() as i32 - (x & neg).count_ones() as i32 + bias >= 0
}

/// Hidden layer 1: 64 units over the 64 input bits.
pub fn layer1(x: u64) -> u64 {
    let mut h = 0u64;
    for j in 0..H1 {
        if unit(x, L1_POS[j], L1_NEG[j], L1_BIAS[j]) {
            h |= 1 << j;
        }
    }
    h
}

/// Hidden layer 2: 32 units over layer 1.
pub fn layer2(h1: u64) -> u32 {
    let mut h = 0u32;
    for k in 0..H2 {
        if unit(h1, L2_POS[k], L2_NEG[k], L2_BIAS[k]) {
            h |= 1 << k;
        }
    }
    h
}

/// Both hidden layers for one input.
pub fn forward(x: u64) -> (u64, u32) {
    let h1 = layer1(x);
    (h1, layer2(h1))
}

/// The learned output layer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Weights {
    pub w: [i32; H2],
    pub bias: i32,
}

impl Default for Weights {
    /// The trained starting point.
    fn default() -> Self {
        Self { w: OUT_W0, bias: OUT_BIAS0 }
    }
}

impl Weights {
    pub fn score(&self, h2: u32) -> i32 {
        let mut s = self.bias;
        for k in 0..H2 {
            if h2 >> k & 1 == 1 {
                s += self.w[k];
            } else {
                s -= self.w[k];
            }
        }
        s
    }

    /// One learning step from a label: +1 toxic, -1 benign. Returns whether anything changed.
    pub fn learn(&mut self, h2: u32, label: i32) -> bool {
        debug_assert!(label == 1 || label == -1);
        if label * self.score(h2) >= MARGIN {
            return false;
        }
        for k in 0..H2 {
            let dir = if h2 >> k & 1 == 1 { 1 } else { -1 };
            self.w[k] = (self.w[k] + label * STEP * dir).clamp(-CLAMP, CLAMP);
        }
        self.bias = (self.bias + label * STEP).clamp(-CLAMP, CLAMP);
        true
    }
}

/// The fee a score sets: the base fee until the network leans toxic, then rising, capped.
pub fn fee_bps(score: i32) -> u32 {
    (BASE_FEE_BPS + score.max(0) as u32 / 2).min(MAX_FEE_BPS)
}

/// Pool 9's fee curve: the base fee, plus a flat surcharge on the trades the network ranks
/// most toxic. On real mainnet flow the network's score ranks trades better than chance but
/// rarely far above zero, so `fee_bps` (which rises only with the score itself) spreads its
/// extra thinly; a step at the top of the ranking puts more of it on toxic trades.
pub fn surcharge_fee_bps(score: i32) -> u32 {
    if score >= SURCHARGE_SCORE { BASE_FEE_BPS + SURCHARGE_BPS } else { BASE_FEE_BPS }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::{process::Command, string::{String, ToString}, vec::Vec};

    fn golden() -> serde_json::Value {
        let spec = concat!(env!("CARGO_MANIFEST_DIR"), "/../../experiments/net.py");
        let out = Command::new("python3").arg(spec).arg("golden").output().expect("python3 runs the spec");
        assert!(out.status.success(), "spec failed: {}", String::from_utf8_lossy(&out.stderr));
        serde_json::from_slice(&out.stdout).unwrap()
    }

    #[test]
    fn matches_the_spec_bit_for_bit() {
        let g = golden();
        assert_eq!(g["n_in"].as_u64().unwrap() as u32, N_IN);
        assert_eq!(g["frozen_sha256"].as_str().unwrap(), FROZEN_SHA256, "weights.rs is stale: run experiments/gen_weights.py");
        let mut w = Weights::default();
        for (i, s) in g["steps"].as_array().unwrap().iter().enumerate() {
            let t = &s["t"];
            let inp = Inputs {
                size_bps: t["size_bps"].as_u64().unwrap() as u32,
                dev_bps: t["dev_bps"].as_u64().unwrap() as u32,
                vol_bps: t["vol_bps"].as_u64().unwrap() as u32,
                edge_bps: t["edge_bps"].as_u64().unwrap() as u32,
                trader_trades: t["trader_trades"].as_u64().unwrap() as u32,
                trader_toxic: t["trader_toxic"].as_u64().unwrap() as u32,
                away: t["away"].as_u64().unwrap() == 1,
            };
            let x = encode(&inp);
            assert_eq!(x.to_string(), s["x"].as_str().unwrap(), "step {i} input bits");
            let (h1, h2) = forward(x);
            assert_eq!(h1.to_string(), s["h1"].as_str().unwrap(), "step {i} layer 1");
            assert_eq!(h2 as u64, s["h2"].as_u64().unwrap(), "step {i} layer 2");
            let sc = w.score(h2);
            assert_eq!(sc as i64, s["score"].as_i64().unwrap(), "step {i} score");
            assert_eq!(fee_bps(sc) as u64, s["fee"].as_u64().unwrap(), "step {i} fee");
            let changed = w.learn(h2, s["label"].as_i64().unwrap() as i32);
            assert_eq!(changed, s["changed"].as_bool().unwrap(), "step {i} changed");
            assert_eq!(w.bias as i64, s["bias"].as_i64().unwrap(), "step {i} bias");
            assert_eq!(w.w.iter().map(|v| *v as i64).sum::<i64>(), s["w_sum"].as_i64().unwrap(), "step {i} weight sum");
        }
        let fw: Vec<i32> = g["final_w"].as_array().unwrap().iter().map(|v| v.as_i64().unwrap() as i32).collect();
        assert_eq!(fw.as_slice(), &w.w[..]);
    }

    #[test]
    fn thermometer_matches_definition() {
        for bits in [4u32, 12, 14] {
            for v in [0u32, 1, 2, 3, 4, 7, 8, 1000, 8191, 8192, 16383, 16384, u32::MAX] {
                let slow: u64 = (0..bits).filter(|k| v as u64 >= 1u64 << k).map(|k| 1u64 << k).sum();
                assert_eq!(thermo(v, bits), slow, "v={v} bits={bits}");
            }
        }
    }

    #[test]
    fn trained_network_prices_arbitrage_above_ordinary_flow() {
        let w = Weights::default();
        let ordinary = forward(encode(&Inputs { size_bps: 40, dev_bps: 10, vol_bps: 10, trader_trades: 5, away: true, ..Default::default() })).1;
        let arb = forward(encode(&Inputs { size_bps: 120, dev_bps: 250, vol_bps: 150, edge_bps: 110, trader_trades: 20, trader_toxic: 15, away: false })).1;
        assert_eq!(fee_bps(w.score(ordinary)), BASE_FEE_BPS);
        assert!(fee_bps(w.score(arb)) > fee_bps(w.score(ordinary)));
    }

    #[test]
    fn a_higher_toxic_rate_never_lowers_the_input() {
        // the rate replaces a count that saturated: 23 of 31 and 8 of 31 must look different
        let base = Inputs { size_bps: 1, dev_bps: 15, vol_bps: 5, trader_trades: 31, ..Default::default() };
        let bad = encode(&Inputs { trader_toxic: 23, ..base });
        let good = encode(&Inputs { trader_toxic: 8, ..base });
        assert_ne!(bad, good);
        assert_eq!(bad & good, good, "every rate threshold a cleaner trader passes, a more toxic one passes too");
        assert_eq!(toxic_pct(31, 23), 74);
        assert_eq!(toxic_pct(0, 0), 0);
    }

    #[test]
    fn learning_moves_a_pattern_toward_its_label() {
        let mut w = Weights::default();
        let h2 = forward(encode(&Inputs { size_bps: 40, dev_bps: 10, vol_bps: 10, trader_trades: 5, away: true, ..Default::default() })).1;
        let before = w.score(h2);
        for _ in 0..400 {
            w.learn(h2, 1);
        }
        assert!(w.score(h2) >= MARGIN && w.score(h2) > before);
    }

    #[test]
    fn weights_and_fee_stay_bounded() {
        let mut w = Weights::default();
        for _ in 0..10_000 {
            w.learn(u32::MAX, 1);
        }
        assert!(w.w.iter().all(|v| v.abs() <= CLAMP) && w.bias.abs() <= CLAMP);
        assert_eq!(fee_bps(i32::MAX), MAX_FEE_BPS);
        assert_eq!(fee_bps(i32::MIN), BASE_FEE_BPS);
        assert_eq!(surcharge_fee_bps(i32::MAX), BASE_FEE_BPS + SURCHARGE_BPS);
        assert_eq!(surcharge_fee_bps(SURCHARGE_SCORE - 1), BASE_FEE_BPS);
    }

    /// The held-out mainnet days, replayed through both fee curves in Rust with the starting
    /// network pool 9 deploys, must give the totals the Python study wrote to
    /// `evidence/pool9/mainnet-replay.json`.
    #[test]
    fn surcharge_curve_replays_the_mainnet_study() {
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../..");
        let read = |p: &str| serde_json::from_slice::<serde_json::Value>(&std::fs::read(std::format!("{root}/{p}")).unwrap()).unwrap();
        let ev = read("evidence/pool9/mainnet-replay.json");
        let mut d: Vec<serde_json::Value> = read("training/mainnet/trades.json").as_array().unwrap().clone();
        d.sort_by_key(|r| r["t"].as_i64().unwrap());
        let end = d.last().unwrap()["t"].as_i64().unwrap();
        let test: Vec<_> = d.iter().filter(|r| r["t"].as_i64().unwrap() > end - 4 * 86_400).collect();
        assert_eq!(test.len() as u64, ev["test"]["trades"].as_u64().unwrap());
        let w = Weights::default();
        let (mut cur, mut sur) = ([0f64; 2], [0f64; 2]); // [benign, toxic] extra fees in USD
        for r in &test {
            let x: u64 = r["x"].as_str().unwrap().parse().unwrap();
            let s = w.score(forward(x).1);
            let usd = r["usd"].as_f64().unwrap();
            let k = (r["label"].as_i64().unwrap() > 0) as usize;
            cur[k] += (fee_bps(s) - BASE_FEE_BPS) as f64 / 1e4 * usd;
            sur[k] += (surcharge_fee_bps(s) - BASE_FEE_BPS) as f64 / 1e4 * usd;
        }
        let near = |a: f64, b: &serde_json::Value| (a - b.as_f64().unwrap()).abs() < 1e-6;
        let t = &ev["test"];
        assert!(near(cur[0], &t["current"]["from_benign_usd"]) && near(cur[1], &t["current"]["from_toxic_usd"]), "current curve {cur:?}");
        assert!(near(sur[0], &t["surcharge"]["from_benign_usd"]) && near(sur[1], &t["surcharge"]["from_toxic_usd"]), "surcharge curve {sur:?}");
        assert_eq!(ev["curve"]["threshold"].as_i64().unwrap() as i32, SURCHARGE_SCORE);
        assert_eq!(ev["curve"]["surcharge_bps"].as_u64().unwrap() as u32, SURCHARGE_BPS);
    }
}
