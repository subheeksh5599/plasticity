import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { BIAS0, encode, fee, HIDDEN, hidden, learn, N_IN, PROJ, score } from "../src/lib/net.ts";

const spec = fileURLToPath(new URL("../../experiments/net.py", import.meta.url));
const g = JSON.parse(execFileSync("python3", [spec, "golden"], { encoding: "utf8", maxBuffer: 1 << 26 }));

test("the dashboard's network matches the spec bit for bit", () => {
  assert.equal(g.n_in, N_IN);
  assert.deepEqual(PROJ.map(String), g.proj_masks, "hidden layer");
  let w = new Array<number>(HIDDEN).fill(0), bias = BIAS0;
  g.steps.forEach((s: any, i: number) => {
    const h = hidden(encode(s.t));
    const bits = Array.from({ length: HIDDEN }, (_, j) => ((h >> BigInt(j)) & 1n ? "1" : "0")).join("");
    assert.equal(bits, s.hidden, `step ${i} hidden`);
    const sc = score(w, bias, h);
    assert.equal(sc, s.score, `step ${i} score`);
    assert.equal(fee(sc), s.fee, `step ${i} fee`);
    const r = learn(w, bias, h, s.label);
    ({ w, bias } = r);
    assert.equal(r.changed, s.changed, `step ${i} changed`);
    assert.equal(bias, s.bias, `step ${i} bias`);
  });
  assert.deepEqual(w, g.final_w);
});
