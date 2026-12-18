// Exports the pool's trades as (hidden units, label, fee, role) from chain events, for offline replay.
//   node --experimental-strip-types src/export.ts > ../research-data/trades.json
import { deployment } from "./chain.ts";
import { poolEvents } from "./events.ts";

const roleOf = new Map(Object.entries(deployment.agents).map(([n, a]) => [a, n.startsWith("noise") ? "noise" : n]));
const { swaps, settles } = await poolEvents();
const label = new Map(settles.map((s) => [`${s.trader}:${s.n}`, s]));
const hidden = new Map<string, string>();
// swap events carry the hidden units
import { scValToNative } from "@stellar/stellar-sdk";
import { server, withRetry } from "./chain.ts";
const filters = [{ type: "contract" as const, contractIds: [deployment.pool] }];
let cursor: string | undefined;
for (;;) {
  const page = await withRetry(() => server.getEvents(cursor ? { cursor, filters, limit: 200 } : { startLedger: deployment.deployedLedger, filters, limit: 200 }));
  for (const e of page.events) {
    const t = e.topic.map((x) => scValToNative(x));
    if (t[0] !== "swap") continue;
    const v = scValToNative(e.value) as Record<string, unknown>;
    hidden.set(`${t[2]}:${v.n}`, String(v.hidden));
  }
  if (page.events.length < 200) break;
  cursor = page.cursor;
}
const rows = swaps.map((s) => {
  const k = `${s.trader}:${s.n}`;
  const st = label.get(k);
  return {
    id: s.id, role: roleOf.get(s.trader) ?? "visitor", a_in: s.a_in, amount_in: String(s.amount_in), amount_out: String(s.amount_out),
    fee_bps: s.fee_bps, hidden: hidden.get(k), label: st?.label ?? null, pool_pnl: st ? String(st.pool_pnl) : null,
  };
});
console.log(JSON.stringify(rows));
