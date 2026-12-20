// Fresh random inputs from experiments/fuzz.py, beyond the committed golden vectors: values across
// the whole u32 range, learning runs long and one-sided enough to reach the weight clamp.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { frozenDigest } from "../src/digest.ts";
import { CLAMP, encode, fee, forward, learn, MARGIN, OUT_BIAS0, OUT_W0, score, toxicPct } from "../src/net.ts";

const dir = fileURLToPath(new URL("../../experiments/", import.meta.url));
const noPython = spawnSync("python3", ["--version"]).status !== 0 && "python3 is not installed";
const py = (...args: string[]) => JSON.parse(execFileSync("python3", args, { encoding: "utf8", maxBuffer: 1 << 28 }));

for (const seed of [1, 20261220, 4_294_967_295]) {
  test(`the copy matches the spec on 300 fresh steps (seed ${seed})`, { skip: noPython }, () => {
    const f = py(`${dir}fuzz.py`, String(seed), "300");
    let w = [...OUT_W0], bias = OUT_BIAS0;
    f.steps.forEach((s: any, i: number) => {
      const x = encode(s.t);
      assert.equal(String(x), s.x, `step ${i} input bits`);
      const { h1, h2 } = forward(x);
      assert.equal(String(h1), s.h1, `step ${i} layer 1`);
      assert.equal(h2, s.h2, `step ${i} layer 2`);
      const sc = score(w, bias, h2);
      assert.equal(sc, s.score, `step ${i} score`);
      assert.equal(fee(sc), s.fee, `step ${i} fee`);
      const r = learn(w, bias, h2, s.label);
      ({ w, bias } = r);
      assert.equal(r.changed, s.changed, `step ${i} changed`);
      assert.deepEqual(w, s.w, `step ${i} weights`);
      assert.equal(bias, s.bias, `step ${i} bias`);
    });
    assert.deepEqual([w, bias], [f.final_w, f.final_bias]);
  });
}

test("the frozen layers hash to the digest the spec computes", { skip: noPython }, () => {
  assert.equal(frozenDigest(), py(`${dir}net.py`, "golden").frozen_sha256);
});

test("the fee is 30 bps up to score 1, then half the score, capped at 1000 from score 1940", () => {
  assert.deepEqual([-2000, -1, 0, 1, 2, 3, 1938, 1939, 1940, 1941, 1e6].map(fee), [30, 30, 30, 30, 31, 31, 999, 999, 1000, 1000, 1000]);
});

test("learning stops exactly at the margin and moves every weight one step below it", () => {
  const h2 = 0b1011; // units 0, 1 and 3 on
  const w = Array(32).fill(0);
  // score = bias + (on: +w, off: -w); with all weights 0 it is the bias
  assert.equal(learn(w, MARGIN, h2, 1).changed, false, "label * score == margin: nothing to learn");
  assert.equal(learn(w, -MARGIN, h2, -1).changed, false);
  const r = learn(w, MARGIN - 1, h2, 1);
  assert.equal(r.changed, true);
  assert.equal(r.bias, MARGIN);
  assert.deepEqual(r.w.slice(0, 5), [1, 1, -1, 1, -1]);
  assert.equal(learn(w, MARGIN + 5, h2, -1).changed, true, "a confident wrong answer is corrected");
});

test("weights and bias stop at the clamp", () => {
  const w = Array(32).fill(0);
  // unit 0 on at +CLAMP, bias at -CLAMP: score 0, below the margin for label +1
  const r = learn([CLAMP, ...w.slice(1)], -CLAMP, 0b1, 1);
  assert.ok(r.changed);
  assert.equal(r.w[0], CLAMP, "would move to 2001");
  assert.equal(r.bias, -CLAMP + 1);
  const b = learn([-CLAMP, ...w.slice(1)], CLAMP, 0b1, 1);
  assert.equal(b.bias, CLAMP, "would move to 2001");
  assert.equal(b.w[0], -CLAMP + 1);
  const off = learn([-CLAMP, ...w.slice(1)], -CLAMP, 0b0, 1); // unit 0 off: label +1 moves its weight down
  assert.ok(off.changed);
  assert.equal(off.w[0], -CLAMP, "would move to -2001");
  assert.equal(off.bias, -CLAMP + 1);
});

test("the toxic rate counts at most every trade and nothing for a new trader", () => {
  assert.equal(toxicPct(0, 0), 0);
  assert.equal(toxicPct(0, 5), 0);
  assert.equal(toxicPct(10, 25), 100, "more toxic than trades is clamped");
  assert.equal(toxicPct(3, 1), 33);
  // a new trader sets no rate bit; a trader at exactly 20% sets the first
  const base = { size_bps: 0, dev_bps: 0, vol_bps: 0, edge_bps: 0, away: false };
  const rateBits = (trades: number, toxic: number) => (encode({ ...base, trader_trades: trades, trader_toxic: toxic }) >> 55n) & 0x7fn;
  assert.equal(rateBits(0, 0), 0n);
  assert.equal(rateBits(5, 1), 1n);
  assert.equal(rateBits(100, 19), 0n);
  assert.equal(rateBits(4, 4), 0x7fn);
});

test("the last two input bits say whether the trader trades away from the oracle", () => {
  const t = { size_bps: 0, dev_bps: 0, vol_bps: 0, edge_bps: 0, trader_trades: 0, trader_toxic: 0 };
  assert.equal(encode({ ...t, away: false }) >> 62n, 1n);
  assert.equal(encode({ ...t, away: true }) >> 62n, 2n);
  assert.ok(encode({ ...t, away: true }) < 1n << 64n, "64 inputs, no more");
});
