//! The Plasticity network: 61 input bits, 64 fixed hidden units, one learned output.
//!
//! Integer only (Soroban rejects floating point). The hidden layer is a fixed ±1
//! projection generated at compile time from a published seed and packed as one
//! `u64` mask per unit, so a hidden unit is one XOR, one popcount and a compare.
//! The output layer (64 weights and a bias) is the part that learns on-chain.
//!
//! `experiments/net.py` is the spec; `tests` compares this crate with it bit for bit.
#![no_std]

pub const HIDDEN: usize = 64;
pub const SEED: u32 = 0x504C_4153; // "PLAS"
pub const MARGIN: i32 = 60;
pub const STEP: i32 = 16;
pub const CLAMP: i32 = 2000;
pub const BIAS0: i32 = -300;
pub const BASE_FEE_BPS: u32 = 30;
pub const MAX_FEE_BPS: u32 = 1000;

/// Thermometer widths, in input order.
pub const SIZE_BITS: u32 = 14;
pub const DEV_BITS: u32 = 12;
pub const VOL_BITS: u32 = 12;
pub const EDGE_BITS: u32 = 12;
pub const TRADES_BITS: u32 = 5;
pub const TOXIC_BITS: u32 = 4;
pub const N_IN: u32 = SIZE_BITS + DEV_BITS + VOL_BITS + EDGE_BITS + TRADES_BITS + TOXIC_BITS + 2; // 61
const IN_MASK: u64 = (1u64 << N_IN) - 1;

/// What the network sees about one trade. Every field is read on-chain by the pool.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Inputs {
    pub size_bps: u32,
    pub dev_bps: u32,
    pub vol_bps: u32,
    /// The trader's gain against the oracle price at swap time, before the fee; 0 if none.
    pub edge_bps: u32,
    pub trader_trades: u32,
    pub trader_toxic: u32,
    /// The trade pushes the pool price further from the oracle price.
    pub away: bool,
}

const fn xorshift32(mut s: u32) -> u32 {
    s ^= s << 13;
    s ^= s >> 17;
    s ^= s << 5;
    s
}

/// Hidden layer masks: bit i of unit j is 1 when that weight is +1.
pub const PROJ: [u64; HIDDEN] = {
    let mut out = [0u64; HIDDEN];
    let mut s = SEED;
    let mut j = 0;
    while j < HIDDEN {
        let mut m = 0u64;
        let mut i = 0;
        while i < N_IN {
            s = xorshift32(s);
            if s >> 31 == 1 {
                m |= 1 << i;
            }
            i += 1;
        }
        out[j] = m;
        j += 1;
    }
    out
};

/// `bits` bits where bit k is set when `v >= 2^k`.
#[inline]
fn thermo(v: u32, bits: u32) -> u64 {
    // number of set bits = number of k in [0, bits) with 2^k <= v = min(bits, floor(log2 v) + 1)
    let n = if v == 0 { 0 } else { (32 - v.leading_zeros()).min(bits) };
    (1u64 << n) - 1
}

/// Pack the inputs into the 61 input bits, LSB first, in spec order.
pub fn encode(t: &Inputs) -> u64 {
    let mut x = 0u64;
    let mut at = 0;
    for (v, bits) in [
        (t.size_bps, SIZE_BITS),
        (t.dev_bps, DEV_BITS),
        (t.vol_bps, VOL_BITS),
        (t.edge_bps, EDGE_BITS),
        (t.trader_trades, TRADES_BITS),
        (t.trader_toxic, TOXIC_BITS),
    ] {
        x |= thermo(v, bits) << at;
        at += bits;
    }
    x | (if t.away { 2u64 } else { 1u64 }) << at
}

/// The 64 hidden units for one input, as a bit set (bit j = unit j on).
pub fn hidden(x: u64) -> u64 {
    let mut h = 0u64;
    for (j, mask) in PROJ.iter().enumerate() {
        let agree = (!(x ^ mask) & IN_MASK).count_ones() as i32;
        if 2 * agree - N_IN as i32 >= 0 {
            h |= 1 << j;
        }
    }
    h
}

/// The learned output layer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Weights {
    pub w: [i32; HIDDEN],
    pub bias: i32,
}

impl Default for Weights {
    fn default() -> Self {
        Self { w: [0; HIDDEN], bias: BIAS0 }
    }
}

impl Weights {
    pub fn score(&self, h: u64) -> i32 {
        let mut s = self.bias;
        for j in 0..HIDDEN {
            if h >> j & 1 == 1 {
                s += self.w[j];
            } else {
                s -= self.w[j];
            }
        }
        s
    }

    /// One learning step from a label: +1 toxic, -1 benign. Returns whether anything changed.
    pub fn learn(&mut self, h: u64, label: i32) -> bool {
        debug_assert!(label == 1 || label == -1);
        if label * self.score(h) >= MARGIN {
            return false;
        }
        for j in 0..HIDDEN {
            let dir = if h >> j & 1 == 1 { 1 } else { -1 };
            self.w[j] = (self.w[j] + label * STEP * dir).clamp(-CLAMP, CLAMP);
        }
        self.bias = (self.bias + label * STEP).clamp(-CLAMP, CLAMP);
        true
    }
}

/// The fee a score sets: the base fee until the network leans toxic, then rising, capped.
pub fn fee_bps(score: i32) -> u32 {
    (BASE_FEE_BPS + score.max(0) as u32 / 2).min(MAX_FEE_BPS)
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::{process::Command, string::String, vec::Vec};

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
        let masks: Vec<u64> = g["proj_masks"].as_array().unwrap().iter().map(|m| m.as_str().unwrap().parse().unwrap()).collect();
        assert_eq!(masks.as_slice(), &PROJ[..], "hidden layer");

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
            let h = hidden(encode(&inp));
            let bits: String = (0..HIDDEN).map(|j| if h >> j & 1 == 1 { '1' } else { '0' }).collect();
            assert_eq!(bits, s["hidden"].as_str().unwrap(), "step {i} hidden");
            let sc = w.score(h);
            assert_eq!(sc as i64, s["score"].as_i64().unwrap(), "step {i} score");
            assert_eq!(fee_bps(sc) as u64, s["fee"].as_u64().unwrap(), "step {i} fee");
            let changed = w.learn(h, s["label"].as_i64().unwrap() as i32);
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
    fn learning_separates_two_patterns() {
        // toxic: big trade, far from oracle, pushing away; benign: small, near, toward.
        let toxic = hidden(encode(&Inputs { size_bps: 3000, dev_bps: 900, vol_bps: 600, edge_bps: 400, ..Default::default() }));
        let benign = hidden(encode(&Inputs { size_bps: 20, dev_bps: 5, vol_bps: 3, trader_trades: 9, ..Default::default() }));
        let mut w = Weights::default();
        assert_eq!(fee_bps(w.score(toxic)), BASE_FEE_BPS, "a new pool starts trusting");
        for _ in 0..40 {
            w.learn(toxic, 1);
            w.learn(benign, -1);
        }
        assert!(w.score(toxic) >= MARGIN && w.score(benign) <= -MARGIN);
        assert!(fee_bps(w.score(toxic)) > BASE_FEE_BPS);
        assert_eq!(fee_bps(w.score(benign)), BASE_FEE_BPS);
    }

    #[test]
    fn weights_and_fee_stay_bounded() {
        let mut w = Weights::default();
        let h = u64::MAX;
        for _ in 0..10_000 {
            w.learn(h, 1);
        }
        assert!(w.w.iter().all(|v| v.abs() <= CLAMP) && w.bias.abs() <= CLAMP);
        assert_eq!(fee_bps(i32::MAX), MAX_FEE_BPS);
        assert_eq!(fee_bps(i32::MIN), BASE_FEE_BPS);
    }
}
