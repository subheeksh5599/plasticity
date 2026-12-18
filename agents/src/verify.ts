// Checks the deployed pool on testnet refuses what it must, by simulation (costs nothing).
// Each case is a real call against the live contract; it passes only on the exact error.
//
//   npm run verify
import { Keypair } from "@stellar/stellar-sdk";
import { addr, ContractError, deployment, i128, read, u32 } from "./chain.ts";
import { poolEvents } from "./events.ts";
import { pool } from "./pool.ts";

const P = deployment.pool;
const A = deployment.tokenA.contract;
const stranger = Keypair.random().publicKey();
const trader = deployment.agents["noise-1"];

type Case = { name: string; expect: string; run: () => Promise<unknown> };

const cases: Case[] = [
  { name: "settle a trade that does not exist", expect: "NoSuchTrade", run: () => read(P, "settle", addr(stranger), u32(0)) },
  { name: "swap a token the pool does not hold", expect: "UnknownToken", run: () => read(P, "quote", addr(trader), addr(deployment.oracle.contract), i128(10_000_000n)) },
  { name: "swap zero", expect: "BadAmount", run: () => read(P, "quote", addr(trader), addr(A), i128(0n)) },
  { name: "ask more out than the pool gives", expect: "Slippage", run: () => read(P, "swap", addr(trader), addr(A), i128(10_000_000n), i128(10n ** 15n)) },
  { name: "withdraw shares you do not own", expect: "NotEnoughShares", run: () => read(P, "withdraw", addr(stranger), i128(1n)) },
];

// from the chain's own events: one settled trade (must refuse a second settle) and one not yet mature
const { swaps, settles, latest } = await poolEvents();
const { settle_ledgers } = await pool.config();
const settled = settles[0];
if (settled) cases.push({ name: `settle #${settled.id} a second time`, expect: "AlreadySettled", run: () => read(P, "settle", addr(settled.trader), u32(settled.n)) });
const fresh = [...swaps].reverse().find((s) => latest < s.ledger + settle_ledgers && !settles.some((x) => x.trader === s.trader && x.n === s.n));
if (fresh) cases.push({ name: `settle #${fresh.id} before its delay`, expect: "TooEarly", run: () => read(P, "settle", addr(fresh.trader), u32(fresh.n)) });

let failed = 0;
for (const c of cases) {
  try {
    await c.run();
    failed++;
    console.log(`FAIL  ${c.name}: the pool accepted it`);
  } catch (e) {
    const got = e instanceof ContractError ? e.message.split(" ")[0] : (e as Error).message;
    const ok = got === c.expect;
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"}  ${c.name}: ${got}`);
  }
}
console.log(`${cases.length - failed}/${cases.length} refusals confirmed against ${P}`);
process.exit(failed ? 1 : 0);
