// Independent audit of the deployed pool, from its events alone.
//
// Replays every swap and settle event in ledger order with a separate implementation of the
// network (src/net.ts, tested bit for bit against the spec) and checks:
//   - each swap's layer 1 and layer 2 follow from the input bits it emitted, through the
//     trained layers this audit loads from experiments/weights.json,
//   - each swap's emitted score is what the output weights at that moment give for its layer 2,
//   - each swap's fee is the fee that score sets,
//   - each settle's learned / not-learned decision, bias and weights match,
//   - the replayed final weights equal the contract's `net()`, and the contract reports the same
//     hash for its compiled layers as the weights file.
//
//   npm run audit
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { createHash } from "node:crypto";
import { deployment, read, server, withRetry } from "./chain.ts";
import { pool } from "./pool.ts";
import { fee, forward, L1_BIAS, L1_NEG, L1_POS, L2_BIAS, L2_NEG, L2_POS, learn, OUT_BIAS0, OUT_W0, score } from "./net.ts";

/** sha256 of the frozen layers, in the byte layout experiments/net.py defines. */
function frozenDigest() {
  const parts: Buffer[] = [];
  for (const v of [...L1_POS, ...L1_NEG, ...L2_POS, ...L2_NEG]) { const b = Buffer.alloc(8); b.writeBigUInt64LE(v); parts.push(b); }
  for (const v of [...L1_BIAS, ...L2_BIAS]) { const b = Buffer.alloc(4); b.writeInt32LE(v); parts.push(b); }
  return createHash("sha256").update(Buffer.concat(parts)).digest("hex");
}

let w = [...OUT_W0];
let bias = OUT_BIAS0;
const h2Of = new Map<string, number>();
const problems: string[] = [];
let swaps = 0, settles = 0, steps = 0, forwardChecked = 0;

const model = await read<{ frozen_sha256: string; h1: number; h2: number }>(deployment.pool, "model");
const digest = frozenDigest();
if (model.frozen_sha256 !== digest) problems.push(`contract's compiled layers hash ${model.frozen_sha256}, weights file ${digest}`);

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
      const { h1, h2 } = forward(BigInt(v.x as bigint));
      forwardChecked++;
      if (h1 !== BigInt(v.hidden as bigint)) problems.push(`swap #${t[1]}: layer 1 does not follow from the input bits (tx ${e.txHash})`);
      if (h2 !== Number(v.h2)) problems.push(`swap #${t[1]}: layer 2 does not follow from layer 1 (tx ${e.txHash})`);
      h2Of.set(key, h2);
      const s = score(w, bias, h2);
      if (s !== Number(v.score)) problems.push(`swap #${t[1]}: emitted score ${v.score}, replay ${s} (tx ${e.txHash})`);
      if (fee(Number(v.score)) !== Number(v.fee_bps)) problems.push(`swap #${t[1]}: fee ${v.fee_bps} does not follow from score ${v.score}`);
    } else if (t[0] === "settle") {
      settles++;
      const h2 = h2Of.get(key);
      if (h2 === undefined) { problems.push(`settle #${t[1]}: no swap event seen for ${key}`); continue; }
      const r = learn(w, bias, h2, Number(v.label));
      ({ w, bias } = r);
      if (r.changed) steps++;
      if (r.changed !== Boolean(v.learned)) problems.push(`settle #${t[1]}: contract learned=${v.learned}, replay ${r.changed}`);
      if (bias !== Number(v.bias)) problems.push(`settle #${t[1]}: bias ${v.bias}, replay ${bias}`);
      if ((v.w_after as number[]).map(Number).some((x, j) => x !== w[j])) problems.push(`settle #${t[1]}: emitted weights differ from the replay`);
    }
  }
  if (page.events.length < 200) break;
  cursor = page.cursor;
}

const net = await pool.net();
if (net.w.map(Number).some((x, j) => x !== w[j]) || Number(net.bias) !== bias) problems.push("final weights differ from the contract's net()");
if (Number(net.steps) !== steps) problems.push(`contract counts ${net.steps} learning steps, replay ${steps}`);

console.log(`replayed ${swaps} swaps and ${settles} settles (${steps} learning steps) from ${deployment.pool}`);
console.log(`both hidden layers recomputed from the input bits on ${forwardChecked} swaps; compiled layers sha256 ${digest.slice(0, 16)}… matches the contract's model()`.replace(" matches the contract's model()", model.frozen_sha256 === digest ? " matches the contract's model()" : " DOES NOT match"));
console.log(`final output bias ${bias}, weights ${Math.min(...w)}..${Math.max(...w)}; contract net(): bias ${net.bias}, ${net.steps} steps`);
if (problems.length) {
  for (const p of problems.slice(0, 20)) console.log("MISMATCH", p);
  console.log(`${problems.length} mismatches`);
  process.exit(1);
}
console.log("every layer, score, fee, learning step and the final weights match the independent replay");
