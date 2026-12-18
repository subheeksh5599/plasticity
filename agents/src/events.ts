// Reads the pool's swap and settle events from the chain. Shared by the keeper and the report.
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { deployment, latestLedger, server, withRetry } from "./chain.ts";

export type SwapEvent = {
  id: number; trader: string; n: number; a_in: boolean; amount_in: bigint; amount_out: bigint;
  fee_bps: number; score: number; ledger: number; tx: string;
};
export type SettleEvent = {
  id: number; trader: string; n: number; pool_pnl: bigint; label: number; learned: boolean; bias: number;
  ledger: number; tx: string;
};

/** Every swap and settle event from `fromLedger` (default: the deploy ledger) to now. */
export async function poolEvents(fromLedger = deployment.deployedLedger) {
  const latest = await latestLedger();
  const health = await withRetry(() => server.getHealth());
  const start = Math.max(fromLedger, health.oldestLedger);
  const swaps: SwapEvent[] = [];
  const settles: SettleEvent[] = [];
  const filters = [{ type: "contract" as const, contractIds: [deployment.pool] }];
  let cursor: string | undefined;
  for (;;) {
    const page = await withRetry(() =>
      server.getEvents(cursor ? { cursor, filters, limit: 200 } : { startLedger: start, filters, limit: 200 }),
    );
    for (const e of page.events) {
      const topics = e.topic.map((t: xdr.ScVal) => scValToNative(t));
      const v = scValToNative(e.value) as Record<string, unknown>;
      const base = { id: Number(topics[1]), trader: String(topics[2]), n: Number(v.n), ledger: e.ledger, tx: e.txHash };
      if (topics[0] === "swap") {
        swaps.push({
          ...base, a_in: Boolean(v.a_in), amount_in: BigInt(v.amount_in as bigint), amount_out: BigInt(v.amount_out as bigint),
          fee_bps: Number(v.fee_bps), score: Number(v.score),
        });
      } else if (topics[0] === "settle") {
        settles.push({
          ...base, pool_pnl: BigInt(v.pool_pnl as bigint), label: Number(v.label), learned: Boolean(v.learned), bias: Number(v.bias),
        });
      }
    }
    if (page.events.length < 200) break;
    cursor = page.cursor;
  }
  return { swaps, settles, latest };
}
