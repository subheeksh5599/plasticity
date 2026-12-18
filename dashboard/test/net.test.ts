// Bit-for-bit check of the console's network against the reference spec (experiments/net.py).
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { encode, fresh, hidden, learn, N_IN, PROJ, score, type Weights } from "../src/lib/net.ts";

const py = fileURLToPath(new URL("../../experiments/net.py", import.meta.url));
const g = JSON.parse(execFileSync("python3", [py, "golden"], { encoding: "utf8" }));

let fails = 0;
const check = (ok: boolean, msg: string) => { if (!ok) { fails++; console.error("FAIL", msg); } };

check(g.n_in === N_IN, `n_in ${g.n_in} vs ${N_IN}`);
check(JSON.stringify(g.proj_row0) === JSON.stringify(PROJ[0]), "projection row 0");

let w: Weights = fresh();
g.steps.forEach((s: any, i: number) => {
  const h = hidden(encode(s.p));
  check(h.join("") === s.hidden, `step ${i} hidden`);
  check(score(w, h) === s.score, `step ${i} score ${score(w, h)} vs ${s.score}`);
  const r = learn(w, h, s.label);
  check(r.changed === s.changed, `step ${i} changed`);
  w = r.next;
  check(w.bias === s.bias, `step ${i} bias`);
  check(w.w.reduce((a, b) => a + b, 0) === s.w_sum, `step ${i} weight sum`);
});
check(JSON.stringify(w.w) === JSON.stringify(g.final_w), "final weights");
check(w.bias === g.final_bias, "final bias");

console.log(fails ? `${fails} failures` : `net: ${g.steps.length} steps match the reference bit for bit`);
process.exit(fails ? 1 : 0);
