// Two guarded swaps on testnet, as evidence a judge can open: the same XLM swap through the
// fee-capped swap contract, once with a cap one bps below the network's fee for it (the
// transaction fails on chain with FeeAboveCap and nothing moves), and once with the cap at that
// fee (it goes through at exactly the quoted fee). an earlier project's "safe / risk" transaction pair,
// for Plasticity's guard.
//
//   GUARD=C... npm run guard-proof
//
// The trader is a fresh testnet account funded by friendbot. Writes ../guard-proof.json.
import {
  Address, Asset, BASE_FEE, Contract, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import { writeFileSync } from "node:fs";
import { EXPLORER, PASSPHRASE, addr, deployment, i128, read, server, sleep, u32, withRetry } from "./chain.ts";

const GUARD = process.env.GUARD;
if (!GUARD) throw new Error("set GUARD to the fee-capped swap contract's id");
// The smallest of these sizes the network prices above the base 30 bps, so the cap means
// something; 10 XLM if none is.
const SIZES_XLM = [10n, 50n, 100n, 200n, 400n];
let AMOUNT = 10n * 10_000_000n;
const XLM = deployment.tokenA.contract;

type Verdict = { allowed: boolean; fee_bps: number; score: number; amount_out: bigint };
type Outcome = { hash: string; status: "SUCCESS" | "FAILED"; ledger: number; returnValue?: unknown };

async function waitFor(hash: string): Promise<Outcome> {
  for (let i = 0; i < 40; i++) {
    await sleep(1500);
    const got = await withRetry(() => server.getTransaction(hash));
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return { hash, status: "SUCCESS", ledger: got.ledger, returnValue: got.returnValue ? scValToNative(got.returnValue) : undefined };
    }
    if (got.status === rpc.Api.GetTransactionStatus.FAILED) return { hash, status: "FAILED", ledger: got.ledger };
  }
  throw new Error(`transaction ${hash} not confirmed in 60 s`);
}

async function send(tx: ReturnType<TransactionBuilder["build"]>, signer: Keypair): Promise<Outcome> {
  tx.sign(signer);
  const sent = await withRetry(() => server.sendTransaction(tx));
  if (sent.status === "ERROR") throw new Error(`send refused: ${sent.errorResult?.result().switch().name ?? "unknown"}`);
  return waitFor(sent.hash);
}

const swapArgs = (trader: string, cap: number) => [addr(trader), addr(XLM), i128(AMOUNT), i128(1n), u32(cap)];

async function main() {
  const trader = Keypair.random();
  const me = trader.publicKey();
  const fb = await fetch(`https://friendbot.stellar.org?addr=${me}`);
  if (!fb.ok) throw new Error(`friendbot: ${fb.status}`);
  console.log(`trader ${me} funded by friendbot`);

  // a trustline for the pool's test dollar, so the swap can pay it out
  let account = await withRetry(() => server.getAccount(me));
  const trust = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.changeTrust({ asset: new Asset(deployment.tokenB.code, deployment.tokenB.issuer) }))
    .setTimeout(60).build();
  const t = await send(trust, trader);
  console.log(`trustline ${t.status} ${t.hash}`);

  const guard = new Contract(GUARD!);
  for (const x of SIZES_XLM) {
    const v = await read<Verdict>(GUARD!, "check", addr(me), addr(XLM), i128(x * 10_000_000n), u32(1000));
    console.log(`  ${x} XLM: ${v.fee_bps} bps (score ${v.score})`);
    if (Number(v.fee_bps) > 30) { AMOUNT = x * 10_000_000n; break; }
  }
  const quoted = await read<Verdict>(GUARD!, "check", addr(me), addr(XLM), i128(AMOUNT), u32(1000));
  const fee = Number(quoted.fee_bps);
  console.log(`network's fee for this trade right now: ${fee} bps (score ${quoted.score})`);

  // Simulate the swap with the cap at the fee, for its footprint and resources.
  account = await withRetry(() => server.getAccount(me));
  const ok = new TransactionBuilder(account, { fee: "100000", networkPassphrase: PASSPHRASE })
    .addOperation(guard.call("swap", ...swapArgs(me, fee))).setTimeout(60).build();
  const sim = await withRetry(() => server.simulateTransaction(ok));
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation: ${sim.error}`);

  // 1. Cap one bps below the fee. Same footprint and resources; the trader authorizes exactly
  // this call (cap = fee - 1), and the guard refuses before the pool is asked to swap.
  const below = fee - 1;
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(GUARD!).toScAddress(),
          functionName: "swap",
          args: swapArgs(me, below),
        }),
      ),
      subInvocations: [],
    }),
  });
  account = await withRetry(() => server.getAccount(me)); // build() above advanced the local sequence
  const refused = new TransactionBuilder(account, {
    fee: String(Number(sim.minResourceFee) + 100_000), networkPassphrase: PASSPHRASE,
  })
    .addOperation(Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
        contractAddress: new Address(GUARD!).toScAddress(), functionName: "swap", args: swapArgs(me, below),
      })),
      auth: [auth],
    }))
    .setSorobanData(sim.transactionData.build())
    .setTimeout(60).build();
  const r1 = await send(refused, trader);
  const after = await withRetry(() => server.getAccount(me));
  const why = await withRetry(() => server.simulateTransaction(
    new TransactionBuilder(after, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
      .addOperation(guard.call("swap", ...swapArgs(me, below))).setTimeout(60).build()));
  const reason = rpc.Api.isSimulationError(why) ? (why.error.match(/Error\(Contract, #\d+\)/)?.[0] ?? "error") : "would pass now";
  console.log(`cap ${below} bps: ${r1.status} ${r1.hash} (${reason}; #1 is FeeAboveCap)`);

  // 2. Cap at the fee the network sets for this trade now (other traders move the pool every
  // few seconds, so it is read again right before): goes through at exactly that fee.
  let r2: Outcome | undefined; let capNow = fee;
  for (let attempt = 0; attempt < 4 && r2?.status !== "SUCCESS"; attempt++) {
    const now = await read<Verdict>(GUARD!, "check", addr(me), addr(XLM), i128(AMOUNT), u32(1000));
    capNow = Number(now.fee_bps);
    account = await withRetry(() => server.getAccount(me));
    const okTx = new TransactionBuilder(account, { fee: "100000", networkPassphrase: PASSPHRASE })
      .addOperation(guard.call("swap", ...swapArgs(me, capNow))).setTimeout(60).build();
    const sim2 = await withRetry(() => server.simulateTransaction(okTx));
    if (rpc.Api.isSimulationError(sim2)) { console.log(`  pool moved, fee no longer ${capNow} bps; reading it again`); continue; }
    r2 = await send(rpc.assembleTransaction(okTx, sim2).build(), trader);
  }
  if (!r2) throw new Error("the allowed swap could not be simulated in four tries");
  console.log(`cap ${capNow} bps: ${r2.status} ${r2.hash} ${JSON.stringify(r2.returnValue, (_, v) => typeof v === "bigint" ? v.toString() : v)}`);

  const out = {
    network: "testnet", guard: GUARD, pool: deployment.pool, trader: me, amountInXlm: Number(AMOUNT / 10_000_000n),
    quotedFeeBps: fee,
    refused: { capBps: below, status: r1.status, reason, tx: r1.hash, ledger: r1.ledger, link: `${EXPLORER}/tx/${r1.hash}` },
    allowed: { capBps: capNow, status: r2.status, tx: r2.hash, ledger: r2.ledger, link: `${EXPLORER}/tx/${r2.hash}`, result: r2.returnValue },
  };
  writeFileSync(new URL("../../guard-proof.json", import.meta.url), JSON.stringify(out, (_, v) => typeof v === "bigint" ? v.toString() : v, 2) + "\n");
  if (r1.status !== "FAILED" || r2.status !== "SUCCESS") throw new Error("the pair did not come out as refused / allowed; see above");
}

main().catch((e) => { console.error(e); process.exit(1); });
