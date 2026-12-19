import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { encode, fee, forward, learn, N_IN, OUT_BIAS0, OUT_W0, score } from "../src/lib/net.ts";

const spec = fileURLToPath(new URL("../../experiments/net.py", import.meta.url));
const g = JSON.parse(execFileSync("python3", [spec, "golden"], { encoding: "utf8", maxBuffer: 1 << 26 }));

test("this copy of the network matches the spec bit for bit", () => {
  assert.equal(g.n_in, N_IN);
  let w = [...OUT_W0], bias = OUT_BIAS0;
  g.steps.forEach((s: any, i: number) => {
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
    assert.equal(bias, s.bias, `step ${i} bias`);
  });
  assert.deepEqual(w, g.final_w);
});
