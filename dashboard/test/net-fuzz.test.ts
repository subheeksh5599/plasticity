// The console's copy of the network against experiments/fuzz.py on fresh inputs, beyond the golden
// vectors in net.test.ts. Skipped where python3 is missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { encode, fee, forward, learn, OUT_BIAS0, OUT_W0, score } from "../src/lib/net.ts";

const fuzz = fileURLToPath(new URL("../../experiments/fuzz.py", import.meta.url));
const noPython = spawnSync("python3", ["--version"]).status !== 0 && "python3 is not installed";

test("this copy matches the spec on 400 fresh steps", { skip: noPython }, () => {
  const f = JSON.parse(execFileSync("python3", [fuzz, "777", "400"], { encoding: "utf8", maxBuffer: 1 << 28 }));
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
    ({ w, bias } = learn(w, bias, h2, s.label));
    assert.deepEqual(w, s.w, `step ${i} weights`);
    assert.equal(bias, s.bias, `step ${i} bias`);
  });
});

test("the console's copy is the agents' copy, line for line", () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  const body = (s: string) => s.slice(s.indexOf("export const H1"));
  assert.equal(body(read("../src/lib/net.ts")), body(read("../../agents/src/net.ts")));
});
