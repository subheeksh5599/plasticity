// Checks the deployed pool on testnet refuses what it must, by simulation (costs nothing).
// Each case is a real call against the live contract; it passes only on the exact error.
//
//   npm run verify
import { Keypair } from "@stellar/stellar-sdk";
import { addr, ContractError, deployment, i128, read, u64 } from "./chain.ts";
import { pool } from "./pool.ts";

const P = deployment.pool;
const A = deployment.tokenA.contract;
const stranger = Keypair.random().publicKey();
const trader = deployment.agents["noise-1"];

type Case = { name: string; expect: string; run: () => Promise<unknown> };

const count = await pool.trades();
const cases: Case[] = [
  { name: "settle a trade that does not exist", expect: "NoSuchTrade", run: () => read(P, "settle", u64(count + 1000n)) },
  { name: "swap a token the pool does not hold", expect: "UnknownToken", run: () => read(P, "quote", addr(trader), addr(deployment.oracle.contract), i128(10_000_000n)) },
  { name: "swap zero", expect: "BadAmount", run: () => read(P, "quote", addr(trader), addr(A), i128(0n)) },
  { name: "ask more out than the pool gives", expect: "Slippage", run: () => read(P, "swap", addr(trader), addr(A), i128(10_000_000n), i128(10n ** 15n)) },
  { name: "withdraw shares you do not own", expect: "NotEnoughShares", run: () => read(P, "withdraw", addr(stranger), i128(1n)) },
];

// the newest trade that has not matured yet, if any, must refuse to settle
if (count > 0n) {
  const t = await pool.trade(count - 1n);
  const { settle_ledgers } = await pool.config();
  const ledger = (await import("./chain.ts")).latestLedger;
  if (t && !t.settled && (await ledger()) < t.ledger + settle_ledgers) {
    cases.push({ name: `settle #${count - 1n} before its delay`, expect: "TooEarly", run: () => read(P, "settle", u64(count - 1n)) });
  }
  // the oldest settled trade must refuse a second settle
  for (let id = 0n; id < count; id++) {
    const old = await pool.trade(id);
    if (old?.settled) {
      cases.push({ name: `settle #${id} a second time`, expect: "AlreadySettled", run: () => read(P, "settle", u64(id)) });
      break;
    }
  }
}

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
