// Pool 10's side-rate fee, read from the chain: for each side of the market, how many trades,
// how many settled toxic, how many paid the surcharge and the average fee; plus the pool's own
// counts (`sides`) and rule (`fee_rule`). Reads only.
//
//   npm run side-report      (deployments.testnet.json must name pool 10)
import { writeFileSync } from "node:fs";
import { EXPLORER, deployment, read } from "./chain.ts";
import { poolEvents } from "./events.ts";

const BASE = 30;
const { swaps, settles } = await poolEvents();
const label = new Map(settles.map((s) => [`${s.trader}:${s.n}`, s.label]));
const rule = await read<[number, number, number, number, number]>(deployment.pool, "fee_rule");
const sides = await read<[[{ toxic: bigint; all: bigint; ledger: number }, boolean], [{ toxic: bigint; all: bigint; ledger: number }, boolean]]>(deployment.pool, "sides");
const side = (aIn: boolean) => {
  const ss = swaps.filter((s) => s.a_in === aIn);
  const settled = ss.filter((s) => label.has(`${s.trader}:${s.n}`));
  const toxic = settled.filter((s) => label.get(`${s.trader}:${s.n}`) === 1);
  const sur = ss.filter((s) => Number(s.fee_bps) > BASE);
  const first = sur[0];
  return {
    trades: ss.length, settled: settled.length, toxic: toxic.length,
    surcharged: sur.length, avgFeeBps: ss.length ? ss.reduce((a, s) => a + Number(s.fee_bps), 0) / ss.length : 0,
    surchargedToxic: sur.filter((s) => label.get(`${s.trader}:${s.n}`) === 1).length,
    surchargedBenign: sur.filter((s) => label.get(`${s.trader}:${s.n}`) === -1).length,
    firstSurcharged: first ? { id: first.id, feeBps: Number(first.fee_bps), score: Number(first.score), link: `${EXPLORER}/tx/${first.tx}` } : null,
  };
};
const fmtCounts = (c: { toxic: bigint; all: bigint; ledger: number }, hit: boolean) =>
  ({ toxic: Number(c.toxic) / 1e6, all: Number(c.all) / 1e6, rate: (Number(c.toxic) / 1e6 + 1) / (Number(c.all) / 1e6 + 2), surchargeOn: hit });
const out = {
  pool: deployment.pool, rule: { baseBps: rule[0], halfLifeLedgers: rule[1], thetaPct: rule[2], minScore: rule[3], surchargeBps: rule[4] },
  sellingXlm: side(true), buyingXlm: side(false),
  poolCountsNow: { sellingXlm: fmtCounts(...sides[0]), buyingXlm: fmtCounts(...sides[1]) },
};
console.log(JSON.stringify(out, null, 2));
writeFileSync(new URL("../../side-report.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
