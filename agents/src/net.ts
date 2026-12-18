// A separate TypeScript copy of the network (experiments/net.py is the spec), used by the audit.
// test/net.test.ts checks it against the spec's golden vectors bit for bit.
export const HIDDEN = 64, MARGIN = 60, STEP = 1, CLAMP = 2000, BIAS0 = -300, BASE = 30, MAX = 1000;
export const SEED = 0x504c4153, N_IN = 61;
export const FIELDS: [string, number][] = [
  ["size_bps", 14], ["dev_bps", 12], ["vol_bps", 12], ["edge_bps", 12], ["trader_trades", 5], ["trader_toxic", 4],
];

const xorshift32 = (s: number) => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; return s >>> 0; };

/** The fixed hidden layer: bit i of unit j is 1 when that weight is +1. */
export const PROJ: bigint[] = (() => {
  const out: bigint[] = [];
  let s = SEED;
  for (let j = 0; j < HIDDEN; j++) {
    let m = 0n;
    for (let i = 0; i < N_IN; i++) { s = xorshift32(s); if (s >>> 31) m |= 1n << BigInt(i); }
    out.push(m);
  }
  return out;
})();

const IN_MASK = (1n << BigInt(N_IN)) - 1n;
const popcount = (v: bigint) => { let c = 0; while (v) { v &= v - 1n; c++; } return c; };

export function encode(t: Record<string, number | boolean>): bigint {
  let x = 0n, at = 0n;
  for (const [name, bits] of FIELDS) {
    const v = Number(t[name]);
    for (let k = 0; k < bits; k++) if (v >= 2 ** k) x |= 1n << (at + BigInt(k));
    at += BigInt(bits);
  }
  return x | ((t.away ? 2n : 1n) << at);
}

export const hidden = (x: bigint) =>
  PROJ.reduce((h, m, j) => (2 * popcount(~(x ^ m) & IN_MASK) - N_IN >= 0 ? h | (1n << BigInt(j)) : h), 0n);

const on = (h: bigint, j: number) => ((h >> BigInt(j)) & 1n) === 1n;
const clamp = (v: number) => Math.max(-CLAMP, Math.min(CLAMP, v));

export const score = (w: number[], bias: number, h: bigint) => w.reduce((s, wj, j) => s + (on(h, j) ? wj : -wj), bias);
export const fee = (s: number) => Math.min(MAX, BASE + Math.floor(Math.max(0, s) / 2));

/** One learning step; returns the new weights and bias, and whether anything changed. */
export function learn(w: number[], bias: number, h: bigint, label: number) {
  if (label * score(w, bias, h) >= MARGIN) return { w, bias, changed: false };
  return {
    w: w.map((wj, j) => clamp(wj + label * STEP * (on(h, j) ? 1 : -1))),
    bias: clamp(bias + label * STEP),
    changed: true,
  };
}
