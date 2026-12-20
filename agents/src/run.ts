// The agents that trade against the pool on testnet, and the keeper that settles trades.
//
//   noise-1..3  ordinary traders: random side, random size, random pauses
//   arb         an arbitrage agent: trades the pool back to Reflector's price whenever that
//               is profitable after the fee the network quotes it. This is the informed flow
//               the network has to learn to charge for. ARB_SIDE=buy (or sell) makes it trade
//               only when it would buy (or sell) XLM: informed flow on one side of the market,
//               the regime pool 10's side-rate fee is built for. Default: both sides.
//   keeper      settles every matured trade, so the network learns. Anyone could run it.
import { Keypair } from "@stellar/stellar-sdk";
import { appendFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ContractError, deployment, EXPLORER, sleep } from "./chain.ts";
import { poolEvents } from "./events.ts";
import { fmt, pool, profitAtOracle, tradeToPrice, UNIT } from "./pool.ts";

const RUNS = fileURLToPath(new URL("../runs/", import.meta.url));
mkdirSync(RUNS, { recursive: true });
const LOG = `${RUNS}${new Date().toISOString().slice(0, 10)}.jsonl`;

let lastActivity = Date.now();

function record(agent: string, event: string, data: Record<string, unknown>) {
  lastActivity = Date.now();
  const line = { t: new Date().toISOString(), agent, event, ...data };
  appendFileSync(LOG, JSON.stringify(line, (_, v) => (typeof v === "bigint" ? v.toString() : v)) + "\n");
  const tx = data.hash ? `  ${EXPLORER}/tx/${data.hash}` : "";
  console.log(`${line.t.slice(11, 19)} ${agent.padEnd(8)} ${event.padEnd(9)} ${data.note ?? ""}${tx}`);
}

const key = (name: string) => {
  const s = process.env[`SECRET_${name.toUpperCase().replace(/-/g, "_")}`];
  if (!s) throw new Error(`SECRET_${name.toUpperCase().replace(/-/g, "_")} missing from agents/.env (run scripts/deploy-testnet.sh --yes)`);
  return Keypair.fromSecret(s);
};

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
let stopping = false;

async function noise(name: string) {
  const kp = key(name);
  while (!stopping) {
    await sleep(rand(20_000, 70_000));
    try {
      const aIn = Math.random() < 0.5;
      const [, oracle] = await pool.price();
      const xlm = BigInt(Math.round(rand(5, 80))) * UNIT;
      const amountIn = aIn ? xlm : (xlm * oracle) / 10n ** 14n;
      const q = await pool.quote(kp.publicKey(), aIn, amountIn);
      const sent = await pool.swap(kp, aIn, amountIn, (q.amount_out * 99n) / 100n);
      record(name, "swap", {
        id: sent.result.id, n: sent.result.n, hash: sent.hash, aIn, amountIn, out: q.amount_out, fee_bps: q.fee_bps, score: q.score,
        note: `${aIn ? "sold " + fmt(amountIn, "XLM") : "bought XLM with " + fmt(amountIn, "PUSD")} fee ${q.fee_bps} bps (score ${q.score})`,
      });
    } catch (e) {
      record(name, "skip", { note: (e as Error).message });
    }
  }
}

const ARB_SIDE = (process.env.ARB_SIDE ?? "both").toLowerCase();
if (!["both", "buy", "sell"].includes(ARB_SIDE)) throw new Error(`ARB_SIDE must be both, buy or sell, not ${ARB_SIDE}`);

async function arb() {
  const kp = key("arb");
  while (!stopping) {
    await sleep(rand(8_000, 15_000));
    try {
      const [[poolPrice, oracle], [ra, rb]] = await Promise.all([pool.price(), pool.reserves()]);
      const devBps = Number(((poolPrice > oracle ? poolPrice - oracle : oracle - poolPrice) * 10_000n) / oracle);
      if (devBps < 35) continue;
      const { aIn, amountIn } = tradeToPrice(ra, rb, oracle);
      // a_in = selling XLM (token A); one-sided runs leave the other side's gaps alone
      if ((ARB_SIDE === "buy" && aIn) || (ARB_SIDE === "sell" && !aIn)) continue;
      // trade most of the way; the quoted fee decides whether it still pays
      const size = (amountIn * 8n) / 10n;
      if (size <= 0n) continue;
      const q = await pool.quote(kp.publicKey(), aIn, size);
      const profit = profitAtOracle(aIn, size, q.amount_out, oracle);
      if (profit <= 0n) {
        record("arb", "pass", { devBps, fee_bps: q.fee_bps, score: q.score, note: `gap ${devBps} bps, but fee ${q.fee_bps} bps leaves no profit` });
        continue;
      }
      const sent = await pool.swap(kp, aIn, size, (q.amount_out * 995n) / 1000n);
      record("arb", "swap", {
        id: sent.result.id, n: sent.result.n, hash: sent.hash, aIn, amountIn: size, out: q.amount_out, fee_bps: q.fee_bps, score: q.score, devBps, profit,
        note: `gap ${devBps} bps, ${aIn ? "sold" : "bought"} XLM, fee ${q.fee_bps} bps (score ${q.score}), expected +${fmt(profit, "PUSD")}`,
      });
    } catch (e) {
      record("arb", "skip", { note: (e as Error).message });
    }
  }
}

async function keeper() {
  const kp = key("keeper");
  const { settle_ledgers } = await pool.config();
  const done = new Set<string>();
  const failures = new Map<string, number>();
  let from = deployment.deployedLedger;
  while (!stopping) {
    await sleep(10_000);
    try {
      // trades come from the pool's own swap events; settled ones from its settle events
      const { swaps, settles, latest } = await poolEvents(from);
      for (const s of settles) done.add(`${s.trader}:${s.n}`);
      const due = swaps.filter((s) => !done.has(`${s.trader}:${s.n}`) && latest >= s.ledger + settle_ledgers);
      const waiting = swaps.filter((s) => !done.has(`${s.trader}:${s.n}`) && latest < s.ledger + settle_ledgers);
      // next scan starts at the oldest trade still open, so nothing is missed
      from = Math.min(...[...due, ...waiting].map((s) => s.ledger), latest);
      for (const t of due) {
        const k = `${t.trader}:${t.n}`;
        try {
          const s = await pool.settle(kp, t.trader, t.n);
          done.add(k);
          record("keeper", "settle", {
            id: t.id, hash: s.hash, label: s.result.label, pnl: s.result.pool_pnl, learned: s.result.learned, bias: s.result.bias,
            note: `#${t.id} ${s.result.label > 0 ? "TOXIC" : "benign"}, pool ${s.result.pool_pnl >= 0n ? "+" : ""}${fmt(s.result.pool_pnl, "PUSD")}, ${s.result.learned ? "learned" : "already right"}, bias ${s.result.bias}`,
          });
        } catch (e) {
          if (e instanceof ContractError && e.code === 8) { done.add(k); continue; }
          const f = (failures.get(k) ?? 0) + 1;
          failures.set(k, f);
          record("keeper", "skip", { id: t.id, note: `#${t.id}: ${(e as Error).message}${f >= 5 ? " (giving up on this one)" : ""}` });
          if (f >= 5) done.add(k);
        }
      }
    } catch (e) {
      record("keeper", "skip", { note: (e as Error).message });
    }
  }
}

const which = process.argv.slice(2);
const all: Record<string, () => Promise<void>> = {
  "noise-1": () => noise("noise-1"), "noise-2": () => noise("noise-2"), "noise-3": () => noise("noise-3"), arb, keeper,
};
const run = which.length ? which : Object.keys(all);
for (const n of run) if (!all[n]) throw new Error(`unknown agent ${n}; known: ${Object.keys(all).join(", ")}`);
process.on("SIGINT", () => { stopping = true; console.log("stopping after the current step"); });
console.log(`running ${run.join(", ")} on testnet, log ${LOG}`);
// Watchdog: the agents record something every minute or so. Silence for 3 minutes means a
// connection is stuck below the timeouts; exit so the supervisor (npm run agents:forever) restarts.
setInterval(() => {
  if (Date.now() - lastActivity > 180_000) {
    console.log("no activity for 3 minutes, exiting for a clean restart");
    process.exit(2);
  }
}, 15_000).unref();
await Promise.all(run.map((n) => all[n]()));
