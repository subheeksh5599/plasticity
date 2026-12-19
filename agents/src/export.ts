// Exports a pool's trades from its chain events: the 61 input bits the contract saw, the hidden
// units, the fee, who traded, and the settle label. Training data for the network.
//
//   node --experimental-strip-types src/export.ts                      the deployed pool
//   node --experimental-strip-types src/export.ts ../evidence/pool-5   an archived pool
import { scValToNative } from "@stellar/stellar-sdk";
import { readFileSync } from "node:fs";
import { deployment as live, server, withRetry } from "./chain.ts";

const dir = process.argv[2];
const dep = dir ? JSON.parse(readFileSync(`${dir}/deployment.json`, "utf8")) : live;
const roleOf = new Map(Object.entries(dep.agents as Record<string, string>).map(([n, a]) => [a, n.startsWith("noise") ? "noise" : n]));

const health = await withRetry(() => server.getHealth());
const filters = [{ type: "contract" as const, contractIds: [dep.pool] }];
const swaps = new Map<string, Record<string, unknown>>();
const settles = new Map<string, Record<string, unknown>>();
let cursor: string | undefined;
for (;;) {
  const page = await withRetry(() =>
    server.getEvents(cursor ? { cursor, filters, limit: 200 } : { startLedger: Math.max(dep.deployedLedger, health.oldestLedger), filters, limit: 200 }),
  );
  for (const e of page.events) {
    const t = e.topic.map((x) => scValToNative(x));
    const v = scValToNative(e.value) as Record<string, unknown>;
    const key = `${t[2]}:${v.n}`;
    if (t[0] === "swap") swaps.set(key, { id: Number(t[1]), trader: String(t[2]), ledger: e.ledger, tx: e.txHash, ...v });
    if (t[0] === "settle") settles.set(key, { ...v, ledger: e.ledger });
  }
  if (page.events.length < 200) break;
  cursor = page.cursor;
}

const rows = [...swaps.entries()].map(([k, s]) => {
  const st = settles.get(k);
  return {
    pool: dep.pool, id: s.id, ledger: s.ledger, tx: s.tx,
    trader: String(s.trader), role: roleOf.get(String(s.trader)) ?? "visitor",
    a_in: Boolean(s.a_in), amount_in: String(s.amount_in), amount_out: String(s.amount_out),
    fee_bps: Number(s.fee_bps), score: Number(s.score),
    x: s.x === undefined ? null : String(s.x), hidden: String(s.hidden),
    label: st ? Number(st.label) : null, pool_pnl: st ? String(st.pool_pnl) : null, settle_ledger: st ? Number(st.ledger) : null,
  };
});
console.log(JSON.stringify(rows));
