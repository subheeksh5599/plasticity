// Pool 9 and the router on testnet, as evidence a judge can open.
//
// Pool 9 is the pool contract built with `--features surcharge`: the same network as pool 8,
// charging 30 bps, or 30 + 70 on trades it scores >= 28. The router holds pool 8 and pool 9
// and sends each trade to the pool that pays out most among those whose network charges it at
// most the trader's cap. This script seeds pool 9 and records, all on chain:
//   1. an ordinary trade routed to the pool that pays most,
//   2. a cap below every pool's fee: the transaction fails on chain, nothing moves,
//   3. pool 9 pushed off the oracle price (an ordinary trade, base fee),
//   4. a trade back toward the oracle, the kind the network scores toxic: once capped at pool
//      8's fee (the router leaves pool 9 out) and once uncapped.
//
//   POOL9=C... ROUTER=C... DEPLOYER_SECRET=S... npm run router-proof
//
// Testnet only; accounts are fresh and funded by friendbot. Writes ../router-proof.json.
import {
  Address, Asset, BASE_FEE, Contract, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import { writeFileSync } from "node:fs";
import { EXPLORER, PASSPHRASE, addr, deployment, i128, invoke, read, server, sleep, u32, withRetry } from "./chain.ts";

const POOL8 = deployment.pool;
const POOL9 = process.env.POOL9!;
const ROUTER = process.env.ROUTER!;
if (!POOL9 || !ROUTER || !process.env.DEPLOYER_SECRET) throw new Error("set POOL9, ROUTER and DEPLOYER_SECRET");
const deployer = Keypair.fromSecret(process.env.DEPLOYER_SECRET);
const XLM = deployment.tokenA.contract;
const PUSD = deployment.tokenB.contract;
const UNIT = 10_000_000n;
const PRICE_ONE = 100_000_000_000_000n;
const SEED_SELL_XLM = 200n; // sold on pool 8 for pool 9's PUSD side
const PUSH_XLM = 30n;

type Leg = { pool: string; amount_out: bigint; fee_bps: number; score: number };
type Routed = { pool: string; trade: { id: bigint; trader: string; n: number }; amount_out: bigint; fee_bps: number; score: number; over_cap: number };
const name = (p: string) => (p === POOL8 ? "pool 8" : p === POOL9 ? "pool 9" : p);
const legsOf = (ls: Leg[]) => ls.map((l) => ({ pool: name(l.pool), fee_bps: Number(l.fee_bps), score: Number(l.score), amount_out: l.amount_out }));
const link = (h: string) => `${EXPLORER}/tx/${h}`;

async function fund(kp: Keypair) {
  const fb = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
  if (!fb.ok && fb.status !== 400) throw new Error(`friendbot: ${fb.status}`); // 400: already funded
}

async function waitFor(hash: string) {
  for (let i = 0; i < 40; i++) {
    await sleep(1500);
    const got = await withRetry(() => server.getTransaction(hash));
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) return { status: "SUCCESS" as const, ledger: got.ledger };
    if (got.status === rpc.Api.GetTransactionStatus.FAILED) return { status: "FAILED" as const, ledger: got.ledger };
  }
  throw new Error(`transaction ${hash} not confirmed in 60 s`);
}

async function trustline(kp: Keypair) {
  const account = await withRetry(() => server.getAccount(kp.publicKey()));
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.changeTrust({ asset: new Asset(deployment.tokenB.code, deployment.tokenB.issuer) }))
    .setTimeout(60).build();
  tx.sign(kp);
  const sent = await withRetry(() => server.sendTransaction(tx));
  return waitFor(sent.hash);
}

const balance = async (token: string, who: string) => BigInt(await read<bigint>(token, "balance", addr(who)));
const routeArgs = (trader: string, tokenIn: string, amount: bigint, cap: number) => [addr(trader), addr(tokenIn), i128(amount), i128(1n), u32(cap)];

/** Send the router swap with a cap no pool meets, so it fails on chain: footprint and resources
 * from a simulation with a cap every pool meets, and an authorization for exactly the capped call. */
async function refusedOnChain(trader: Keypair, tokenIn: string, amount: bigint, cap: number) {
  const me = trader.publicKey();
  let account = await withRetry(() => server.getAccount(me));
  const ok = new TransactionBuilder(account, { fee: "100000", networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(ROUTER).call("swap", ...routeArgs(me, tokenIn, amount, 1000))).setTimeout(60).build();
  const sim = await withRetry(() => server.simulateTransaction(ok));
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation: ${sim.error}`);
  const args = routeArgs(me, tokenIn, amount, cap);
  const fn = new xdr.InvokeContractArgs({ contractAddress: new Address(ROUTER).toScAddress(), functionName: "swap", args });
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(fn), subInvocations: [],
    }),
  });
  account = await withRetry(() => server.getAccount(me));
  const tx = new TransactionBuilder(account, { fee: String(Number(sim.minResourceFee) + 100_000), networkPassphrase: PASSPHRASE })
    .addOperation(Operation.invokeHostFunction({ func: xdr.HostFunction.hostFunctionTypeInvokeContract(fn), auth: [auth] }))
    .setSorobanData(sim.transactionData.build()).setTimeout(60).build();
  tx.sign(trader);
  const sent = await withRetry(() => server.sendTransaction(tx));
  if (sent.status === "ERROR") throw new Error(`send refused: ${sent.errorResult?.result().switch().name ?? "unknown"}`);
  const r = await waitFor(sent.hash);
  const after = await withRetry(() => server.getAccount(me));
  const why = await withRetry(() => server.simulateTransaction(
    new TransactionBuilder(after, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
      .addOperation(new Contract(ROUTER).call("swap", ...args)).setTimeout(60).build()));
  const reason = rpc.Api.isSimulationError(why) ? (why.error.match(/Error\(Contract, #\d+\)/)?.[0] ?? "error") : "would pass now";
  return { capBps: cap, status: r.status, reason, tx: sent.hash, ledger: r.ledger, link: link(sent.hash) };
}

async function routed(trader: Keypair, tokenIn: string, amount: bigint, cap: number, what: string) {
  const legs = await read<Leg[]>(ROUTER, "quotes", addr(trader.publicKey()), addr(tokenIn), i128(amount));
  const s = await invoke<Routed>(trader, ROUTER, "swap", ...routeArgs(trader.publicKey(), tokenIn, amount, cap));
  const charged = await read<{ fee_bps: number; score: number }>(s.result.pool, "trade", addr(trader.publicKey()), u32(Number(s.result.trade.n)));
  const out = {
    what, amountIn: `${Number(amount) / 1e7} ${tokenIn === XLM ? "XLM" : "PUSD"}`, capBps: cap,
    quotedJustBefore: legsOf(legs),
    routedTo: name(s.result.pool), feeBps: Number(s.result.fee_bps), score: Number(s.result.score), overCap: Number(s.result.over_cap),
    poolRecordedFeeBps: Number(charged.fee_bps), amountOut: s.result.amount_out, tradeId: s.result.trade.id,
    tx: s.hash, ledger: s.ledger, link: link(s.hash),
  };
  console.log(`${what}: routed to ${out.routedTo} at ${out.feeBps} bps (score ${out.score}, ${out.overCap} pool(s) over the cap) ${link(s.hash)}`);
  return out;
}

async function main() {
  const dep = deployer.publicKey();
  const curve = await read<[number, number, number]>(POOL9, "fee_curve");
  console.log(`pool 9 fee curve: base ${curve[0]}, +${curve[2]} bps when score >= ${curve[1]}`);

  // seed pool 9: PUSD bought on pool 8, deposited with XLM at Reflector's price
  await fund(deployer);
  await trustline(deployer);
  const buy = await invoke(deployer, POOL8, "swap", addr(dep), addr(XLM), i128(SEED_SELL_XLM * UNIT), i128(1n));
  const pusd = await balance(PUSD, dep);
  const [, oracle] = (await read<[bigint, bigint]>(POOL8, "price")).map(BigInt);
  const seedA = (pusd * PRICE_ONE) / oracle;
  const dpt = await invoke(deployer, POOL9, "deposit", addr(dep), i128(seedA), i128(pusd));
  console.log(`pool 9 seeded with ${Number(seedA) / 1e7} XLM and ${Number(pusd) / 1e7} PUSD ${link(dpt.hash)}`);

  const trader = Keypair.random();
  await fund(trader);
  await trustline(trader);
  const me = trader.publicKey();
  console.log(`trader ${me}`);

  // 1. an ordinary trade, no cap to speak of
  const ordinary = await routed(trader, XLM, 20n * UNIT, 1000, "ordinary trade");

  // 2. a cap below every pool's fee
  const refused = await refusedOnChain(trader, XLM, 20n * UNIT, 29);
  console.log(`cap 29 bps: ${refused.status} ${refused.link} (${refused.reason}; #1 is NoPoolUnderCap)`);

  // 3. push pool 9 off the oracle price: sell XLM into it
  const push = await invoke<{ id: bigint; n: number }>(deployer, POOL9, "swap", addr(dep), addr(XLM), i128(PUSH_XLM * UNIT), i128(1n));
  const pushed = await read<{ fee_bps: number; score: number }>(POOL9, "trade", addr(dep), u32(Number(push.result.n)));
  const [p9, o9] = (await read<[bigint, bigint]>(POOL9, "price")).map(BigInt);
  console.log(`pool 9 pushed: ${Number(pushed.fee_bps)} bps (score ${pushed.score}); pool 9 now ${Number(((o9 - p9) * 10_000n) / o9)} bps below Reflector ${link(push.hash)}`);

  // 4. buy XLM back with PUSD: toward the oracle, on the pool that is off it
  const have = await balance(PUSD, me);
  let size = have / 4n, legs: Leg[] = [];
  for (const frac of [4n, 2n]) {
    size = have / frac;
    legs = await read<Leg[]>(ROUTER, "quotes", addr(me), addr(PUSD), i128(size));
    console.log(`  ${Number(size) / 1e7} PUSD: ${JSON.stringify(legsOf(legs), (_, v) => typeof v === "bigint" ? v.toString() : v)}`);
    if (legs.some((l) => l.pool === POOL9 && Number(l.fee_bps) > curve[0])) break;
  }
  const p8fee = Number(legs.find((l) => l.pool === POOL8)!.fee_bps);
  const capped = await routed(trader, PUSD, size, p8fee, `toward the oracle, capped at pool 8's fee (${p8fee} bps)`);
  const uncapped = await routed(trader, PUSD, size, 1000, "toward the oracle, cap 1000");

  const out = {
    network: "testnet", router: ROUTER, pools: { "pool 8": POOL8, "pool 9": POOL9 },
    pool9: { feeCurve: { baseBps: curve[0], threshold: curve[1], surchargeBps: curve[2] }, seed: { xlm: seedA, pusd, depositTx: link(dpt.hash), pusdBoughtOnPool8Tx: link(buy.hash) } },
    deployer: dep, trader: me,
    ordinary, refused,
    push: { what: "pool 9 pushed off Reflector's price by selling XLM into it", amountIn: `${PUSH_XLM} XLM`, feeBps: Number(pushed.fee_bps), score: Number(pushed.score), tx: push.hash, link: link(push.hash) },
    capped, uncapped,
  };
  writeFileSync(new URL("../../router-proof.json", import.meta.url), JSON.stringify(out, (_, v) => typeof v === "bigint" ? v.toString() : v, 2) + "\n");
  if (refused.status !== "FAILED") throw new Error("the capped-below-every-pool swap did not fail on chain");
}

main().catch((e) => { console.error(e); process.exit(1); });
