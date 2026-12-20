// Offline tests of the built package (dist/): no network. A stand-in RPC server records the
// transaction the SDK asks it to simulate and answers with a canned simulation, so each test
// checks the contract, function and argument encoding the SDK would send to testnet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Account, Address, Keypair, SorobanDataBuilder, Transaction, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import * as sdk from "../dist/index.js";
import { Client as PoolSubpath } from "plasticity-sdk/pool";
import { Client as GuardSubpath } from "plasticity-sdk/guard";

const root = new URL("../../", import.meta.url);
const deployments = JSON.parse(readFileSync(new URL("deployments.testnet.json", root), "utf8"));

const TRADER = Keypair.random().publicKey();
const XLM = sdk.TESTNET.tokens.XLM;

/** A fake RPC server: answers getAccount, and simulateTransaction with `answer(tx)`. */
function fakeServer(answer: (tx: Transaction) => Record<string, unknown>) {
  const simulated: Transaction[] = [];
  const server = {
    async getAccount(id: string) {
      return new Account(id, "41");
    },
    async simulateTransaction(tx: Transaction) {
      simulated.push(tx);
      return rpc.parseRawSimulation({ id: "1", latestLedger: 100, events: [], ...answer(tx) } as any);
    },
  };
  return { server: server as unknown as rpc.Server, simulated };
}

const ok = (retval: xdr.ScVal) => ({
  minResourceFee: "1000",
  transactionData: new SorobanDataBuilder().build().toXDR("base64"),
  results: [{ auth: [], xdr: retval.toXDR("base64") }],
});

/** The single invoke-contract call in a transaction. */
function call(tx: Transaction) {
  assert.equal(tx.operations.length, 1);
  const op = tx.toEnvelope().v1().tx().operations()[0].body().invokeHostFunctionOp();
  const ic = op.hostFunction().invokeContract();
  return {
    contract: Address.fromScAddress(ic.contractAddress()).toString(),
    fn: ic.functionName().toString(),
    args: ic.args(),
    native: ic.args().map((a) => scValToNative(a)),
  };
}

/** Encode a function's return value with that contract's own spec. A `Result<T, E>` returns
 *  T on chain (an error is a failed simulation), so encode the Ok type. */
function retval(client: { spec: any }, fn: string, value: unknown): xdr.ScVal {
  let type: xdr.ScSpecTypeDef = client.spec.getFunc(fn).outputs()[0];
  if (type.switch().name === "scSpecTypeResult") type = type.result().okType();
  return client.spec.nativeToScVal(value, type);
}

const QUOTE = {
  amount_out: 1_234_567n, fee_bps: 41, score: 22, x: 5n, hidden: 7n, h2: 3,
  size_bps: 10, dev_bps: 2, vol_bps: 1, edge_bps: 0, trader_trades: 4, trader_toxic: 1, away: false,
};

test("network constants are the ones in deployments.testnet.json", () => {
  assert.equal(sdk.TESTNET.pool8, deployments.pool);
  assert.equal(sdk.TESTNET.pool9, deployments.pool9.contract);
  assert.equal(sdk.TESTNET.pool10, deployments.pool10?.contract ?? null);
  assert.equal(sdk.TESTNET.guard, deployments.guard.contract);
  assert.equal(sdk.TESTNET.router, deployments.router.contract);
  assert.deepEqual([...sdk.deployments.routerPools], deployments.router.pools);
  assert.equal(sdk.TESTNET.oracle, deployments.oracle.contract);
  assert.equal(sdk.TESTNET.tokens.XLM, deployments.tokenA.contract);
  assert.equal(sdk.TESTNET.tokens.PUSD, deployments.tokenB.contract);
  assert.equal(sdk.TESTNET.networkPassphrase, "Test SDF Network ; September 2015");
  for (const id of [sdk.TESTNET.pool8, sdk.TESTNET.pool9, sdk.TESTNET.guard, sdk.TESTNET.router, sdk.TESTNET.oracle, XLM]) {
    assert.match(id!, /^C[A-Z2-7]{55}$/);
  }
});

test("each generated client exposes its contract's functions", () => {
  const opts = { contractId: sdk.TESTNET.pool8, networkPassphrase: sdk.TESTNET.networkPassphrase, rpcUrl: sdk.TESTNET.rpcUrl };
  const fns = (c: object) => new Set(Object.keys(c).concat(Object.getOwnPropertyNames(Object.getPrototypeOf(c))));
  const poolFns = ["quote", "swap", "settle", "price", "net", "model", "run_model", "infer", "trade", "trader", "trader_trades", "trades", "reserves", "config", "deposit", "withdraw", "shares", "total_shares"];
  const pool = fns(new sdk.PoolClient(opts));
  const pool9 = fns(new sdk.Pool9Client(opts));
  const pool10 = fns(new sdk.Pool10Client(opts));
  for (const f of poolFns) {
    assert.ok(pool.has(f), `pool: ${f}`);
    assert.ok(pool9.has(f), `pool 9: ${f}`);
    assert.ok(pool10.has(f), `pool 10: ${f}`);
  }
  assert.ok(pool9.has("fee_curve") && !pool.has("fee_curve") && !pool10.has("fee_curve"));
  assert.ok(pool10.has("fee_rule") && pool10.has("sides") && !pool.has("fee_rule") && !pool9.has("sides"));
  const guard = fns(new sdk.GuardClient({ ...opts, contractId: sdk.TESTNET.guard! }));
  for (const f of ["check", "swap", "pool"]) assert.ok(guard.has(f), `guard: ${f}`);
  const router = fns(new sdk.RouterClient({ ...opts, contractId: sdk.TESTNET.router! }));
  for (const f of ["pools", "quotes", "best", "swap"]) assert.ok(router.has(f), `router: ${f}`);
  assert.equal(PoolSubpath, sdk.PoolClient, "subpath plasticity-sdk/pool is the same client");
  assert.equal(GuardSubpath, sdk.GuardClient, "subpath plasticity-sdk/guard is the same client");
});

test("quoteFee simulates pool 8's quote for this trader and decodes the network's answer", async () => {
  const { server, simulated } = fakeServer(() => ok(retval(sdk.poolClient(), "quote", QUOTE)));
  const q = await sdk.quoteFee({ trader: TRADER, tokenIn: XLM, amountIn: 100n * sdk.UNIT }, { server });
  assert.deepEqual(q, QUOTE);
  const c = call(simulated[0]);
  assert.equal(c.contract, sdk.TESTNET.pool8);
  assert.equal(c.fn, "quote");
  assert.deepEqual(c.native, [TRADER, XLM, 1_000_000_000n]);
  assert.equal(c.args[2].switch().name, "scvI128");
  assert.equal(simulated[0].source, sdk.NULL_ACCOUNT, "a read needs no account");
});

test("quoteFee can ask pool 9 instead", async () => {
  const { server, simulated } = fakeServer(() => ok(retval(sdk.poolClient(), "quote", QUOTE)));
  await sdk.quoteFee({ trader: TRADER, tokenIn: XLM, amountIn: 1n }, { server, pool: sdk.TESTNET.pool9! });
  assert.equal(call(simulated[0]).contract, sdk.TESTNET.pool9);
});

test("buildSwap assembles pool.swap(trader, token_in, amount_in, min_out) from the trader's account", async () => {
  const ref = { id: 9n, trader: TRADER, n: 2 };
  const { server, simulated } = fakeServer(() => ok(retval(sdk.poolClient(), "swap", ref)));
  const tx = await sdk.buildSwap({ trader: TRADER, tokenIn: XLM, amountIn: 5n * sdk.UNIT, minOut: 123n }, { server });
  const c = call(simulated[0]);
  assert.equal(c.contract, sdk.TESTNET.pool8);
  assert.equal(c.fn, "swap");
  assert.deepEqual(c.native, [TRADER, XLM, 50_000_000n, 123n]);
  assert.equal(tx.built!.source, TRADER);
  assert.equal(tx.built!.sequence, "42", "next sequence of the source account");
  assert.equal(tx.built!.networkPassphrase, sdk.TESTNET.networkPassphrase);
  assert.deepEqual(tx.result, ref);
  assert.equal(typeof tx.toXDR(), "string", "ready to hand to a wallet");
  assert.equal(tx.needsNonInvokerSigningBy().length, 0, "the trader is the source: no extra auth entries to sign");
});

test("buildGuardedSwap calls the guard's swap with the fee cap as a u32", async () => {
  const guarded = { trade: { id: 1n, trader: TRADER, n: 0 }, fee_bps: 33, score: 6, amount_out: 99n };
  const { server, simulated } = fakeServer(() => ok(retval(sdk.guardClient(), "swap", guarded)));
  const tx = await sdk.buildGuardedSwap({ trader: TRADER, tokenIn: XLM, amountIn: 10n, minOut: 9n, maxFeeBps: 40 }, { server });
  const c = call(simulated[0]);
  assert.equal(c.contract, sdk.TESTNET.guard);
  assert.equal(c.fn, "swap");
  assert.deepEqual(c.native, [TRADER, XLM, 10n, 9n, 40]);
  assert.equal(c.args[4].switch().name, "scvU32");
  assert.ok(tx.result.isOk());
  assert.deepEqual(tx.result.unwrap(), guarded);
});

test("a fee above the cap comes back as the guard's FeeAboveCap error", async () => {
  const { server } = fakeServer(() => ({ error: "HostError: Error(Contract, #1)" }));
  const tx = await sdk.buildGuardedSwap({ trader: TRADER, tokenIn: XLM, amountIn: 10n, minOut: 0n, maxFeeBps: 30 }, { server });
  assert.ok(tx.result.isErr());
  // The client reports the error's doc comment from the contract; error 1 is FeeAboveCap.
  assert.match(tx.result.unwrapErr().message, /above the trader's cap/);
  assert.equal(sdk.GuardErrors[1].message, "FeeAboveCap");
});

test("buildRoutedSwap and routerBest call the router", async () => {
  const leg = { pool: sdk.TESTNET.pool9!, amount_out: 77n, fee_bps: 30, score: -4 };
  const routed = { pool: leg.pool, trade: { id: 3n, trader: TRADER, n: 1 }, amount_out: 77n, fee_bps: 30, score: -4, over_cap: 1 };
  const { server, simulated } = fakeServer((tx) => {
    const fn = call(tx).fn;
    return ok(retval(sdk.routerClient(), fn, fn === "best" ? leg : routed));
  });
  assert.deepEqual(await sdk.routerBest({ trader: TRADER, tokenIn: XLM, amountIn: 8n, maxFeeBps: 35 }, { server }), leg);
  const tx = await sdk.buildRoutedSwap({ trader: TRADER, tokenIn: XLM, amountIn: 8n, minOut: 70n, maxFeeBps: 35 }, { server });
  assert.deepEqual(tx.result.unwrap(), routed);
  const [best, swap] = simulated.map(call);
  assert.equal(best.contract, sdk.TESTNET.router);
  assert.deepEqual(best.native, [TRADER, XLM, 8n, 35]);
  assert.equal(swap.fn, "swap");
  assert.deepEqual(swap.native, [TRADER, XLM, 8n, 70n, 35]);
});

test("runModel passes the seven inputs in the contract's order", async () => {
  const inference = { x: 1n, h1: 2n, h2: 3, score: 4, fee_bps: 32, steps: 5 };
  const { server, simulated } = fakeServer(() => ok(retval(sdk.poolClient(), "run_model", inference)));
  const r = await sdk.runModel({ sizeBps: 11, devBps: 12, volBps: 13, edgeBps: 14, traderTrades: 15, traderToxic: 16, away: true }, { server });
  assert.deepEqual(r, inference);
  const c = call(simulated[0]);
  assert.equal(c.fn, "run_model");
  assert.deepEqual(c.native, [sdk.NULL_ACCOUNT, 11, 12, 13, 14, 15, 16, true]);
});

test("price, net, model and buildSettle", async () => {
  const answers: Record<string, unknown> = {
    price: [12_000_000_000_000n, 12_100_000_000_000n],
    net: { w: Array(32).fill(1), bias: -3, steps: 7 },
    model: { n_in: 64, h1: 64, h2: 32, frozen_sha256: "ab", steps: 7 },
    settle: { id: 4n, trader: TRADER, n: 0, pool_pnl: -5n, label: 1, learned: true, bias: -2 },
  };
  const { server, simulated } = fakeServer((tx) => ok(retval(sdk.poolClient(), call(tx).fn, answers[call(tx).fn])));
  assert.deepEqual(await sdk.price({ server }), { pool: 12_000_000_000_000n, oracle: 12_100_000_000_000n });
  assert.deepEqual(await sdk.net({ server }), answers.net);
  assert.deepEqual(await sdk.model({ server }), answers.model);
  const keeper = Keypair.random().publicKey();
  const tx = await sdk.buildSettle({ trader: TRADER, n: 0 }, { server, publicKey: keeper });
  assert.equal(tx.built!.source, keeper);
  assert.deepEqual(call(simulated[3]).native, [TRADER, 0]);
  assert.deepEqual(tx.result, answers.settle);
});

test("pool 10 needs an id while testnet has none recorded", () => {
  if (sdk.TESTNET.pool10) return;
  assert.throws(() => sdk.pool10Client(), /pool 10/);
  assert.ok(sdk.pool10Client({ pool: sdk.TESTNET.pool9! }));
});

test("the fee rules match contracts/net and the pool 9 curve on record", () => {
  const net = readFileSync(new URL("contracts/net/src/lib.rs", root), "utf8");
  const k = (name: string) => Number(net.match(new RegExp(`pub const ${name}: \\w+ = (-?\\d+);`))![1]);
  const { BASE_FEE_BPS, MAX_FEE_BPS, SURCHARGE_SCORE, SURCHARGE_BPS, SIDE_MIN_SCORE, SIDE_SURCHARGE_BPS } = Object.fromEntries(
    ["BASE_FEE_BPS", "MAX_FEE_BPS", "SURCHARGE_SCORE", "SURCHARGE_BPS", "SIDE_MIN_SCORE", "SIDE_SURCHARGE_BPS"].map((n) => [n, k(n)]),
  );
  assert.equal(sdk.feeRules.BASE_FEE_BPS, BASE_FEE_BPS);
  assert.equal(sdk.feeRules.MAX_FEE_BPS, MAX_FEE_BPS);
  for (const s of [-500, -1, 0, 1, 27, 28, 29, 100, 5000]) {
    assert.equal(sdk.feeRules.pool8(s), Math.min(MAX_FEE_BPS, BASE_FEE_BPS + Math.floor(Math.max(s, 0) / 2)), `pool 8 at ${s}`);
    assert.equal(sdk.feeRules.pool9(s), s >= SURCHARGE_SCORE ? BASE_FEE_BPS + SURCHARGE_BPS : BASE_FEE_BPS, `pool 9 at ${s}`);
    for (const hit of [true, false]) {
      assert.equal(sdk.feeRules.pool10(s, hit), hit && s >= SIDE_MIN_SCORE ? BASE_FEE_BPS + SIDE_SURCHARGE_BPS : BASE_FEE_BPS);
    }
  }
  assert.deepEqual(deployments.pool9.feeCurve, { baseBps: BASE_FEE_BPS, threshold: SURCHARGE_SCORE, surchargeBps: SURCHARGE_BPS });
});

test("minOut takes off the slippage allowance, rounding down", () => {
  assert.equal(sdk.minOut(10_000n, 50), 9_950n);
  assert.equal(sdk.minOut(999n, 1), 998n);
  assert.equal(sdk.minOut(5n, 0), 5n);
  assert.throws(() => sdk.minOut(1n, 10_001));
});

// ---------------------------------------------------------------------------------------------
// Boundaries, encodings and errors.

const I128_MAX = 2n ** 127n - 1n;
const noPython = spawnSync("python3", ["--version"]).status !== 0 && "python3 is not installed";

test("fee rules at their exact thresholds", () => {
  assert.deepEqual([-1, 0, 1, 2, 3, 1938, 1939, 1940, 1941].map(sdk.feeRules.pool8), [30, 30, 30, 31, 31, 999, 999, 1000, 1000]);
  assert.deepEqual([-100, 0, 27, 28, 29, 5000].map(sdk.feeRules.pool9), [30, 30, 30, 100, 100, 100]);
  assert.deepEqual([-1, 0, 1].map((s) => sdk.feeRules.pool10(s, true)), [30, 85, 85]);
  assert.deepEqual([-1, 0, 1, 5000].map((s) => sdk.feeRules.pool10(s, false)), [30, 30, 30, 30], "no side hit, no surcharge");
});

test("pool 9's and pool 10's fee rules match the spec on fresh scores and side counts", { skip: noPython }, () => {
  const fuzz = fileURLToPath(new URL("experiments/fuzz.py", root));
  const f = JSON.parse(execFileSync("python3", [fuzz, "99", "300"], { encoding: "utf8", maxBuffer: 1 << 28 }));
  for (const s of f.steps) {
    assert.equal(sdk.feeRules.pool8(s.score), s.fee, `pool 8 at ${s.score}`);
    assert.equal(sdk.feeRules.pool9(s.score), s.surcharge_fee, `pool 9 at ${s.score}`);
    assert.equal(sdk.feeRules.pool10(s.score, s.side_hit), s.side_fee, `pool 10 at ${s.score}, hit ${s.side_hit}`);
  }
});

test("minOut at the slippage limits, rounding down, on the largest amounts", () => {
  assert.equal(sdk.minOut(123_456n, 10_000), 0n, "100% slippage accepts anything");
  assert.equal(sdk.minOut(9_999n, 1), 9_998n, "9998.0001 rounds down");
  assert.equal(sdk.minOut(1n, 1), 0n);
  assert.equal(sdk.minOut(0n, 50), 0n);
  assert.equal(sdk.minOut(I128_MAX, 0), I128_MAX);
  assert.equal(sdk.minOut(I128_MAX, 50), (I128_MAX * 9_950n) / 10_000n, "no precision lost on a 128-bit amount");
  for (const bad of [-1, 0.5, Number.NaN, 10_001, Infinity]) assert.throws(() => sdk.minOut(100n, bad), RangeError, String(bad));
});

test("swap amounts encode as i128 at 0, 1 and the i128 maximum", async () => {
  for (const v of [0n, 1n, I128_MAX]) {
    const { server, simulated } = fakeServer(() => ok(retval(sdk.poolClient(), "swap", { id: 1n, trader: TRADER, n: 0 })));
    await sdk.buildSwap({ trader: TRADER, tokenIn: XLM, amountIn: v, minOut: v }, { server });
    const c = call(simulated[0]);
    assert.deepEqual(c.native.slice(2), [v, v]);
    assert.deepEqual([c.args[2].switch().name, c.args[3].switch().name], ["scvI128", "scvI128"]);
  }
});

test("an amount past i128 or a cap outside u32 is refused before anything is simulated", async () => {
  const { server, simulated } = fakeServer(() => ok(xdr.ScVal.scvVoid()));
  await assert.rejects(async () => sdk.buildSwap({ trader: TRADER, tokenIn: XLM, amountIn: I128_MAX + 1n, minOut: 0n }, { server }), /out of range/);
  await assert.rejects(async () => sdk.guardCheck({ trader: TRADER, tokenIn: XLM, amountIn: 1n, maxFeeBps: -1 }, { server }), /out of range for U32/);
  await assert.rejects(async () => sdk.guardCheck({ trader: TRADER, tokenIn: XLM, amountIn: 1n, maxFeeBps: 2 ** 32 }, { server }), /out of range for U32/);
  await assert.rejects(async () => sdk.quoteFee({ trader: "GBAD", tokenIn: XLM, amountIn: 1n }, { server }), /address/i);
  assert.equal(simulated.length, 0);
});

test("the fee cap encodes as u32 at 0 and the u32 maximum", async () => {
  const verdict = { fee_bps: 30, score: 0, allowed: true, amount_out: 1n };
  for (const cap of [0, 4_294_967_295]) {
    const { server, simulated } = fakeServer(() => ok(retval(sdk.guardClient(), "check", verdict)));
    await sdk.guardCheck({ trader: TRADER, tokenIn: XLM, amountIn: 1n, maxFeeBps: cap }, { server });
    assert.equal(call(simulated[0]).native[3], cap);
  }
});

test("a contract wallet trades with a separate payer as the source; a G account can name one too", async () => {
  const wallet = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
  const payer = Keypair.random().publicKey();
  const { server, simulated } = fakeServer(() => ok(retval(sdk.poolClient(), "swap", { id: 1n, trader: wallet, n: 0 })));
  const tx = await sdk.buildSwap({ trader: wallet, tokenIn: XLM, amountIn: 1n, minOut: 0n }, { server, publicKey: payer });
  assert.equal(tx.built!.source, payer);
  const trader = call(simulated[0]).args[0];
  assert.equal(trader.switch().name, "scvAddress");
  assert.equal(Address.fromScVal(trader).toString(), wallet);
  const g = await sdk.buildSwap({ trader: TRADER, tokenIn: XLM, amountIn: 1n, minOut: 0n }, { server, publicKey: payer });
  assert.equal(g.built!.source, payer, "publicKey wins over the trader");
});

test("settle refused with NoMaturityPrice (12) comes back as that error, not a throw", async () => {
  const { server } = fakeServer(() => ({ error: "HostError: Error(Contract, #12)" }));
  const tx = await sdk.buildSettle({ trader: TRADER, n: 3 }, { server, publicKey: Keypair.random().publicKey() });
  const r = tx.result as unknown as { isErr(): boolean; unwrapErr(): { message: string } };
  assert.ok(r.isErr());
  assert.match(r.unwrapErr().message, /no record yet \(or no longer\) for this trade's maturity time/);
});

test("every pool build's error table matches the Error enum in contracts/pool", async () => {
  const src = readFileSync(new URL("contracts/pool/src/lib.rs", root), "utf8");
  const enumBody = src.slice(src.indexOf("pub enum Error {"));
  const declared = Object.fromEntries([...enumBody.slice(0, enumBody.indexOf("}")).matchAll(/(\w+) = (\d+),/g)].map((m) => [m[2], m[1]]));
  const { Errors: pool9 } = await import("plasticity-sdk/pool9");
  const { Errors: pool10 } = await import("plasticity-sdk/pool10");
  for (const errors of [sdk.PoolErrors, pool9, pool10]) {
    assert.deepEqual(Object.fromEntries(Object.entries(errors).map(([k, v]) => [k, v.message])), declared);
  }
  assert.equal(sdk.PoolErrors[12].message, "NoMaturityPrice");
  assert.deepEqual([sdk.RouterErrors[1].message, sdk.RouterErrors[2].message], ["NoPoolUnderCap", "NoPools"]);
});

test("the router's NoPoolUnderCap comes back as its error", async () => {
  const { server } = fakeServer(() => ({ error: "HostError: Error(Contract, #1)" }));
  const tx = await sdk.buildRoutedSwap({ trader: TRADER, tokenIn: XLM, amountIn: 1n, minOut: 0n, maxFeeBps: 30 }, { server });
  assert.ok(tx.result.isErr());
  assert.match(tx.result.unwrapErr().message, /cap/i);
});

test("the generated deployments record matches deployments.testnet.json field by field", () => {
  const d = sdk.deployments;
  assert.equal(d.network, deployments.network);
  assert.equal(d.chat, deployments.chat.contract);
  assert.deepEqual(d.oracle, { contract: deployments.oracle.contract, asset: deployments.oracle.asset, decimals: deployments.oracle.decimals });
  assert.deepEqual(d.tokens, { XLM: deployments.tokenA.contract, PUSD: deployments.tokenB.contract, PUSDIssuer: deployments.tokenB.issuer });
  assert.deepEqual(d.pool9FeeCurve, deployments.pool9.feeCurve);
  assert.equal(sdk.TESTNET.rpcUrl, "https://soroban-testnet.stellar.org");
  assert.equal(deployments.oracle.decimals, 14, "PRICE_ONE assumes a 14-decimal oracle");
  assert.equal(sdk.PRICE_ONE, 10n ** 14n);
});

test("a client made for another contract id calls that contract", async () => {
  const other = sdk.TESTNET.pool9!;
  const { server, simulated } = fakeServer((tx) => {
    const fn = call(tx).fn;
    if (fn === "check") return ok(retval(sdk.guardClient(), "check", { fee_bps: 30, score: 0, allowed: true, amount_out: 1n }));
    return ok(retval(sdk.routerClient(), "quotes", []));
  });
  await sdk.guardCheck({ trader: TRADER, tokenIn: XLM, amountIn: 1n, maxFeeBps: 40 }, { server, guard: other });
  await sdk.routerQuotes({ trader: TRADER, tokenIn: XLM, amountIn: 1n }, { server, router: other });
  assert.deepEqual(simulated.map((t) => call(t).contract), [other, other]);
  assert.equal(sdk.pool10Client({ pool: other }).options.contractId, other);
});

test("a contract-wallet trader with no payer is refused, not built with a null source", async () => {
  const sdk = await import("../dist/index.js");
  const wallet = "CBCVKJEKNVRNDUYSQAW74VW7JN7A2SJPEQHH6BPJAW4CDLWGNR2WX2QQ";
  assert.throws(
    () => sdk.buildSwap({ trader: wallet, tokenIn: sdk.TESTNET.tokens.XLM, amountIn: 10n, minOut: 0n }, { rpcUrl: "http://127.0.0.1:1" }),
    /contract wallet/,
  );
});
