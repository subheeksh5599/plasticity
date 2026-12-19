// A separate TypeScript copy of the network (experiments/net.py is the spec), used by the audit
// and the console. test/net.test.ts checks it against the spec's golden vectors bit for bit.
import weights from "../../../experiments/weights.json" with { type: "json" };

export const H1 = 64, H2 = 32, MARGIN = 60, STEP = 1, CLAMP = 2000, BASE = 30, MAX = 1000, N_IN = 64;
export const FIELDS: [string, number][] = [
  ["size_bps", 14], ["dev_bps", 12], ["vol_bps", 12], ["edge_bps", 12], ["trader_trades", 5],
];
/** The trader's toxic rate (100 * toxic / trades) on linear thresholds. */
export const RATE_THRESHOLDS = [20, 30, 40, 50, 60, 70, 80];
export const toxicPct = (trades: number, toxic: number) => (trades > 0 ? Math.floor((Math.min(toxic, trades) * 100) / trades) : 0);

export const L1_POS = weights.l1_pos.map(BigInt), L1_NEG = weights.l1_neg.map(BigInt), L1_BIAS: number[] = weights.l1_bias;
export const L2_POS = weights.l2_pos.map(BigInt), L2_NEG = weights.l2_neg.map(BigInt), L2_BIAS: number[] = weights.l2_bias;
export const OUT_W0: number[] = weights.out_w, OUT_BIAS0: number = weights.out_bias;
/** Kept for callers of the earlier single-layer copy. */
export const HIDDEN = H2, BIAS0 = OUT_BIAS0;

const popcount = (v: bigint) => { let c = 0; while (v) { v &= v - 1n; c++; } return c; };

export function encode(t: Record<string, number | boolean>): bigint {
  let x = 0n, at = 0n;
  for (const [name, bits] of FIELDS) {
    const v = Number(t[name]);
    for (let k = 0; k < bits; k++) if (v >= 2 ** k) x |= 1n << (at + BigInt(k));
    at += BigInt(bits);
  }
  const trades = Number(t.trader_trades), pct = toxicPct(trades, Number(t.trader_toxic));
  RATE_THRESHOLDS.forEach((th, k) => { if (trades > 0 && pct >= th) x |= 1n << (at + BigInt(k)); });
  at += BigInt(RATE_THRESHOLDS.length);
  return x | ((t.away ? 2n : 1n) << at);
}

/** The pre-activation of each unit: popcount(in & pos) - popcount(in & neg) + bias. Fires when >= 0. */
export const preact = (input: bigint, pos: bigint[], neg: bigint[], bias: number[]) =>
  pos.map((p, j) => popcount(input & p) - popcount(input & neg[j]) + bias[j]);

const fire = (a: number[]) => a.reduce((h, v, j) => (v >= 0 ? h | (1n << BigInt(j)) : h), 0n);

export const layer1 = (x: bigint) => fire(preact(x, L1_POS, L1_NEG, L1_BIAS));
export const layer2 = (h1: bigint) => Number(fire(preact(h1, L2_POS, L2_NEG, L2_BIAS)));
export const forward = (x: bigint) => { const h1 = layer1(x); return { h1, h2: layer2(h1) }; };

const on = (h2: number, k: number) => ((h2 >>> k) & 1) === 1;
const clamp = (v: number) => Math.max(-CLAMP, Math.min(CLAMP, v));

export const score = (w: number[], bias: number, h2: number) => w.reduce((s, wk, k) => s + (on(h2, k) ? wk : -wk), bias);
export const fee = (s: number) => Math.min(MAX, BASE + Math.floor(Math.max(0, s) / 2));

/** One learning step on the output layer; returns the new weights and bias, and whether anything changed. */
export function learn(w: number[], bias: number, h2: number, label: number) {
  if (label * score(w, bias, h2) >= MARGIN) return { w, bias, changed: false };
  return {
    w: w.map((wk, k) => clamp(wk + label * STEP * (on(h2, k) ? 1 : -1))),
    bias: clamp(bias + label * STEP),
    changed: true,
  };
}
