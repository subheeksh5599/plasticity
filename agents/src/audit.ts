// Independent audit of the deployed pool, from its events alone.
//
// Replays every swap and settle event in ledger order with a separate implementation of the
// network's score, fee and learning rule, and checks:
//   - each swap's emitted score is what the weights at that moment give for its hidden units,
//   - each swap's fee is the fee that score sets,
//   - each settle's learned / not-learned decision and resulting bias match,
//   - the replayed final weights equal the contract's `net()` exactly.
//
//   npm run audit
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { deployment, server, withRetry } from "./chain.ts";
import { pool } from "./pool.ts";

// the spec's constants (experiments/net.py)
const HIDDEN = 64, MARGIN = 60, STEP = 16, CLAMP = 2000, BIAS0 = -300, BASE = 30, MAX = 1000;

const clamp = (v: number) => Math.max(-CLAMP, Math.min(CLAMP, v));
const on = (h: bigint, j: number) => ((h >> BigInt(j)) & 1n) === 1n;
const score = (w: number[], b: number, h: bigint) => w.reduce((s, wj, j) => s + (on(h, j) ? wj : -wj), b);
const fee = (s: number) => Math.min(MAX, BASE + Math.floor(Math.max(0, s) / 2));

let w = new Array<number>(HIDDEN).fill(0);
let bias = BIAS0;
const hiddenOf = new Map<string, bigint>();
const problems: string[] = [];
let swaps = 0, settles = 0, steps = 0;

const filters = [{ type: "contract" as const, contractIds: [deployment.pool] }];
let cursor: string | undefined;
for (;;) {
  const page = await withRetry(() =>
    server.getEvents(cursor ? { cursor, filters, limit: 200 } : { startLedger: deployment.deployedLedger, filters, limit: 200 }),
  );
  for (const e of page.events) {
    const t = e.topic.map((x: xdr.ScVal) => scValToNative(x));
    const v = scValToNative(e.value) as Record<string, unknown>;
    const key = `${t[2]}:${v.n}`;
    if (t[0] === "swap") {
      swaps++;
      const h = BigInt(v.hidden as bigint);
      hiddenOf.set(key, h);
      const s = score(w, bias, h);
      if (s !== Number(v.score)) problems.push(`swap #${t[1]}: emitted score ${v.score}, replay ${s} (tx ${e.txHash})`);
      if (fee(Number(v.score)) !== Number(v.fee_bps)) problems.push(`swap #${t[1]}: fee ${v.fee_bps} does not follow from score ${v.score}`);
    } else if (t[0] === "settle") {
      settles++;
      const h = hiddenOf.get(key);
      if (h === undefined) { problems.push(`settle #${t[1]}: no swap event seen for ${key}`); continue; }
      const label = Number(v.label);
      const learned = label * score(w, bias, h) < MARGIN;
      if (learned) {
        w = w.map((wj, j) => clamp(wj + label * STEP * (on(h, j) ? 1 : -1)));
        bias = clamp(bias + label * STEP);
        steps++;
      }
      if (learned !== Boolean(v.learned)) problems.push(`settle #${t[1]}: contract learned=${v.learned}, replay ${learned}`);
      if (bias !== Number(v.bias)) problems.push(`settle #${t[1]}: bias ${v.bias}, replay ${bias}`);
      const after = (v.w_after as number[]).map(Number);
      if (after.some((x, j) => x !== w[j])) problems.push(`settle #${t[1]}: emitted weights differ from the replay`);
    }
  }
  if (page.events.length < 200) break;
  cursor = page.cursor;
}

const net = await pool.net();
const chainW = net.w.map(Number);
if (chainW.some((x, j) => x !== w[j]) || Number(net.bias) !== bias) problems.push("final weights differ from the contract's net()");
if (Number(net.steps) !== steps) problems.push(`contract counts ${net.steps} learning steps, replay ${steps}`);

console.log(`replayed ${swaps} swaps and ${settles} settles (${steps} learning steps) from ${deployment.pool}`);
console.log(`final bias ${bias}, weights range ${Math.min(...w)}..${Math.max(...w)}; contract net(): bias ${net.bias}, ${net.steps} steps`);
if (problems.length) {
  for (const p of problems.slice(0, 20)) console.log("MISMATCH", p);
  console.log(`${problems.length} mismatches`);
  process.exit(1);
}
console.log("every score, fee, learning step and the final weights match the independent replay");
