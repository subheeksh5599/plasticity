// The Plasticity network, TypeScript copy of experiments/net.py (the spec).
// Integer only. test/net.test.ts checks it bit for bit against the Python golden vectors.

export const HIDDEN = 64;
export const SEED = 0x504c4153; // "PLAS"
export const AUTO_BAR = 200;
export const MARGIN = 60;
export const STEP = 4;
export const CLAMP = 2000;
export const BIAS0 = -200;

export const FIELDS = [
  { key: "seen", bits: 6, label: "times this payee was paid" },
  { key: "cents", bits: 16, label: "amount in cents" },
  { key: "ratio_x4", bits: 8, label: "amount vs usual, x4" },
  { key: "calls_hour", bits: 7, label: "payments this hour" },
  { key: "new_today", bits: 4, label: "new payees today" },
] as const;
export const HOUR_BLOCKS = 6;
export const N_IN = FIELDS.reduce((n, f) => n + f.bits, 0) + HOUR_BLOCKS; // 47

export type Payment = { seen: number; cents: number; ratio_x4: number; calls_hour: number; new_today: number; hour: number };
export type Weights = { w: number[]; bias: number };

export function xorshift32(s: number): number {
  s ^= s << 13; s >>>= 0;
  s ^= s >>> 17;
  s ^= s << 5; s >>>= 0;
  return s >>> 0;
}

export const PROJ: number[][] = (() => {
  let s = SEED;
  const rows: number[][] = [];
  for (let j = 0; j < HIDDEN; j++) {
    const row: number[] = [];
    for (let i = 0; i < N_IN; i++) { s = xorshift32(s); row.push(s >>> 31 ? 1 : -1); }
    rows.push(row);
  }
  return rows;
})();

export function encode(p: Payment): number[] {
  const x: number[] = [];
  for (const f of FIELDS) {
    const v = Math.trunc(p[f.key]);
    for (let k = 0; k < f.bits; k++) x.push(v >= 2 ** k ? 1 : 0);
  }
  const hour = new Array(HOUR_BLOCKS).fill(0);
  hour[Math.floor((((Math.trunc(p.hour) % 24) + 24) % 24) / 4)] = 1;
  return x.concat(hour);
}

export function hidden(x: number[]): number[] {
  return PROJ.map((row) => (row.reduce((s, r, i) => s + (x[i] ? r : -r), 0) >= 0 ? 1 : 0));
}

export function score({ w, bias }: Weights, h: number[]): number {
  return w.reduce((s, wi, j) => s + (h[j] ? wi : -wi), bias);
}

const clamp = (v: number) => Math.max(-CLAMP, Math.min(CLAMP, v));

export function learn(weights: Weights, h: number[], label: 1 | -1): { next: Weights; changed: boolean } {
  // margin measured from the auto bar: approvals must clear it by MARGIN, rejections fall below it by MARGIN
  if (label * (score(weights, h) - AUTO_BAR) >= MARGIN) return { next: weights, changed: false };
  return {
    next: { w: weights.w.map((wi, j) => clamp(wi + label * STEP * (h[j] ? 1 : -1))), bias: clamp(weights.bias + label * STEP) },
    changed: true,
  };
}

export const fresh = (): Weights => ({ w: new Array(HIDDEN).fill(0), bias: BIAS0 });

/** The input bits that pushed the score down the most, as plain reasons. */
export function reasons(p: Payment): string[] {
  const out: string[] = [];
  if (p.seen === 0) out.push("this payee was never paid before");
  if (p.ratio_x4 > 12) out.push(`the amount is ${(p.ratio_x4 / 4).toFixed(1)}x its usual`);
  if (p.calls_hour > 20) out.push(`${p.calls_hour} payments in the last hour`);
  if (p.new_today > 2) out.push(`${p.new_today} new payees today`);
  return out;
}
