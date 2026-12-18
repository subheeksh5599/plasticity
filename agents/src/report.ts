// Live results, read from the chain: every swap and settle event the pool has emitted on
// testnet since it was deployed. Nothing here comes from the agents' own logs.
//
//   npm run report            prints a summary
//   npm run report -- --write also writes docs/live-results.json for the README and dashboard
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deployment, EXPLORER, latestLedger, server, withRetry } from "./chain.ts";

type Swap = { id: number; trader: string; role: string; a_in: boolean; amount_in: bigint; amount_out: bigint; fee_bps: number; score: number; ledger: number; tx: string };
type Settle = { id: number; pool_pnl: bigint; label: number; learned: boolean; bias: number; ledger: number; tx: string };

const roleOf = new Map<string, string>(Object.entries(deployment.agents).map(([name, a]) => [a, name.startsWith("noise") ? "noise" : name]));
const BASE = 30;

async function events() {
  const latest = await latestLedger();
  // RPC keeps about 7 days of events; start at the deploy ledger or the oldest retained one
  const health = await withRetry(() => server.getHealth());
  let start = Math.max(deployment.deployedLedger, health.oldestLedger);
  const swaps: Swap[] = [];
  const settles: Settle[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await withRetry(() =>
      server.getEvents(
        cursor
          ? { cursor, filters: [{ type: "contract", contractIds: [deployment.pool] }], limit: 200 }
          : { startLedger: start, filters: [{ type: "contract", contractIds: [deployment.pool] }], limit: 200 },
      ),
    );
    for (const e of page.events) {
      const topics = e.topic.map((t: xdr.ScVal) => scValToNative(t));
      const v = scValToNative(e.value) as Record<string, unknown>;
      if (topics[0] === "swap") {
        const trader = String(topics[2]);
        swaps.push({
          id: Number(topics[1]), trader, role: roleOf.get(trader) ?? "outside", a_in: Boolean(v.a_in),
          amount_in: BigInt(v.amount_in as bigint), amount_out: BigInt(v.amount_out as bigint),
          fee_bps: Number(v.fee_bps), score: Number(v.score), ledger: e.ledger, tx: e.txHash,
        });
      } else if (topics[0] === "settle") {
        settles.push({
          id: Number(topics[1]), pool_pnl: BigInt(v.pool_pnl as bigint), label: Number(v.label),
          learned: Boolean(v.learned), bias: Number(v.bias), ledger: e.ledger, tx: e.txHash,
        });
      }
    }
    if (page.events.length < 200) break;
    cursor = page.cursor;
  }
  return { swaps, settles, latest };
}

/** A fee's value in PUSD: on the input side it is a slice of the input, priced at the trade's own rate. */
function feeValue(s: Swap, bps: number) {
  if (bps <= 0) return 0n;
  return s.a_in ? (s.amount_out * BigInt(bps)) / BigInt(10_000 - s.fee_bps) : (s.amount_in * BigInt(bps)) / 10_000n;
}

const pusd = (v: bigint) => Number(v) / 1e7;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Resources a confirmed transaction declared, and the fee it paid, read from the chain. */
async function cost(hash: string | undefined) {
  if (!hash) return null;
  const got = await withRetry(() => server.getTransaction(hash));
  if (got.status !== "SUCCESS") return null;
  const env = got.envelopeXdr;
  const tx = env.switch().name === "envelopeTypeTxFeeBump" ? env.feeBump().tx().innerTx().v1().tx() : env.v1().tx();
  const r = tx.ext().sorobanData().resources();
  return { tx: hash, instructions: r.instructions(), feeChargedStroops: Number(got.resultXdr.feeCharged().toBigInt()) };
}

const { swaps, settles, latest } = await events();
const settledBy = new Map(settles.map((s) => [s.id, s]));
const roles = [...new Set(swaps.map((s) => s.role))].sort();

const byRole = roles.map((role) => {
  const mine = swaps.filter((s) => s.role === role);
  const done = mine.filter((s) => settledBy.has(s.id));
  const half = Math.floor(mine.length / 2);
  return {
    role,
    trades: mine.length,
    settled: done.length,
    toxic: done.filter((s) => settledBy.get(s.id)!.label === 1).length,
    avgFeeBps: Number(avg(mine.map((s) => s.fee_bps)).toFixed(1)),
    avgFeeFirstHalf: Number(avg(mine.slice(0, half).map((s) => s.fee_bps)).toFixed(1)),
    avgFeeSecondHalf: Number(avg(mine.slice(half).map((s) => s.fee_bps)).toFixed(1)),
    poolPnl: pusd(done.reduce((a, s) => a + settledBy.get(s.id)!.pool_pnl, 0n)),
    feesAboveBase: pusd(mine.reduce((a, s) => a + feeValue(s, s.fee_bps - BASE), 0n)),
  };
});

const toxic = settles.filter((s) => s.label === 1);
const extraOnToxic = swaps.filter((s) => settledBy.get(s.id)?.label === 1).reduce((a, s) => a + feeValue(s, s.fee_bps - BASE), 0n);
const extraOnBenign = swaps.filter((s) => settledBy.get(s.id)?.label === -1).reduce((a, s) => a + feeValue(s, s.fee_bps - BASE), 0n);
const lostOnToxic = toxic.reduce((a, s) => a + s.pool_pnl, 0n);

const out = {
  readAt: new Date().toISOString(),
  readAtLedger: latest,
  pool: deployment.pool,
  explorer: `${EXPLORER}/contract/${deployment.pool}`,
  trades: swaps.length,
  settled: settles.length,
  learningSteps: settles.filter((s) => s.learned).length,
  toxic: toxic.length,
  bias: settles.length ? settles[settles.length - 1].bias : -200,
  byRole,
  // what the network's fees did, in PUSD
  feesAboveBaseOnToxic: pusd(extraOnToxic),
  feesAboveBaseOnBenign: pusd(extraOnBenign),
  poolLossOnToxic: pusd(lostOnToxic),
  lossRecoveredShare: lostOnToxic < 0n ? Number(((Number(extraOnToxic) / Number(-lostOnToxic)) * 100).toFixed(1)) : null,
  firstSwapTx: swaps[0]?.tx ?? null,
  lastSettleTx: settles[settles.length - 1]?.tx ?? null,
  swapCost: await cost(swaps[swaps.length - 1]?.tx),
  settleCost: await cost(settles[settles.length - 1]?.tx),
};

console.log(`pool ${out.pool}  (${out.explorer})`);
console.log(`trades ${out.trades}, settled ${out.settled}, toxic ${out.toxic}, learning steps ${out.learningSteps}, bias now ${out.bias}`);
console.log(`last swap: ${out.swapCost?.instructions ?? "?"} instructions declared, fee ${out.swapCost?.feeChargedStroops ?? "?"} stroops; last settle: ${out.settleCost?.instructions ?? "?"} instructions, fee ${out.settleCost?.feeChargedStroops ?? "?"} stroops`);
console.table(byRole);
console.log(`fees above the 30 bps base: ${out.feesAboveBaseOnToxic.toFixed(4)} PUSD on toxic trades, ${out.feesAboveBaseOnBenign.toFixed(4)} on benign`);
console.log(`pool loss on toxic trades: ${out.poolLossOnToxic.toFixed(4)} PUSD; recovered by the extra fees: ${out.lossRecoveredShare ?? "n/a"}%`);

if (process.argv.includes("--write")) {
  const path = fileURLToPath(new URL("../../docs/live-results.json", import.meta.url));
  writeFileSync(path, JSON.stringify(out, null, 2) + "\n");
  console.log(`wrote ${path}`);
}
