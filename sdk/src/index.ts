/**
 * plasticity-sdk: a small TypeScript layer over Plasticity's contracts on Stellar testnet.
 *
 * Reads (`quoteFee`, `price`, `net`, `model`, `runModel`, `guardCheck`, `routerQuotes`,
 * `routerBest`) are simulated: free, no account, no signature. The `build*` functions return an
 * `AssembledTransaction` already simulated against the network, for the caller to sign and send
 * (`await tx.signAndSend({ signTransaction })`) or to hand to a wallet as XDR (`tx.toXDR()`).
 * This package never holds a key.
 *
 * The full generated clients are exported too (`PoolClient`, `GuardClient`, ...) and as subpaths
 * (`plasticity-sdk/pool`, `plasticity-sdk/guard`, ...), for every other contract function.
 */
import { Networks, type rpc, type contract } from "@stellar/stellar-sdk";
import {
  Client as PoolClient,
  type Config,
  type Inference,
  type ModelInfo,
  type Net,
  type Quote,
  type Settlement,
  type Trade,
  type TradeRef,
  type TraderStats,
} from "./generated/pool.js";
import { Client as Pool9Client } from "./generated/pool9.js";
import { Client as Pool10Client, type SideCounts } from "./generated/pool10.js";
import { Client as GuardClient, type Guarded, type Verdict } from "./generated/guard.js";
import { Client as RouterClient, type Leg, type Routed } from "./generated/router.js";
import { deployments } from "./deployments.js";

export { PoolClient, Pool9Client, Pool10Client, GuardClient, RouterClient, deployments };
export type { Config, Guarded, Inference, Leg, ModelInfo, Net, Quote, Routed, Settlement, SideCounts, Trade, TradeRef, TraderStats, Verdict };
export { Errors as PoolErrors } from "./generated/pool.js";
export { Errors as GuardErrors } from "./generated/guard.js";
export { Errors as RouterErrors } from "./generated/router.js";

/** Plasticity on Stellar testnet. Testnet only: nothing here is deployed on mainnet. */
export const TESTNET = {
  networkPassphrase: Networks.TESTNET,
  rpcUrl: "https://soroban-testnet.stellar.org",
  explorer: "https://stellar.expert/explorer/testnet",
  /** Pool 8, the live pool: fee = 30 + score/2 bps, agents trading it. */
  pool8: deployments.pool8,
  /** Pool 9: the same contract built with the surcharge fee curve. */
  pool9: deployments.pool9,
  /** Pool 10: the side-rate fee. Null until a pool 10 deployment is recorded in deployments.testnet.json. */
  pool10: deployments.pool10,
  /** The fee-capped swap, pointed at pool 8. */
  guard: deployments.guard,
  /** The router over pools 8 and 9. */
  router: deployments.router,
  /** Reflector's testnet XLM/USD feed, 14 decimals; the pools' price oracle. */
  oracle: deployments.oracle.contract,
  /** Token contracts: XLM (native SAC) is token A, PUSD (a test dollar) is token B. */
  tokens: { XLM: deployments.tokens.XLM, PUSD: deployments.tokens.PUSD },
} as const;

/** Stellar's impossible account: the default `caller` recorded by a simulated `run_model`. */
export const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** Prices in the pool are token B per token A with 14 decimals (`PRICE_ONE`). */
export const PRICE_ONE = 100_000_000_000_000n;
/** Token amounts have 7 decimals (stroops). */
export const UNIT = 10_000_000n;

/** Where and as whom to talk to the network. Every field is optional; the default is testnet. */
export interface Connection {
  rpcUrl?: string;
  networkPassphrase?: string;
  allowHttp?: boolean;
  headers?: Record<string, string>;
  /** An RPC server to use instead of one made from `rpcUrl` (tests, custom transports). */
  server?: rpc.Server;
  /** The account that will be the transaction's source. Not needed for reads. */
  publicKey?: string;
}

function options(contractId: string, c: Connection = {}): contract.ClientOptions {
  return {
    contractId,
    networkPassphrase: c.networkPassphrase ?? TESTNET.networkPassphrase,
    rpcUrl: c.rpcUrl ?? TESTNET.rpcUrl,
    allowHttp: c.allowHttp,
    headers: c.headers,
    server: c.server,
    publicKey: c.publicKey,
  };
}

function need(id: string | null | undefined, what: string): string {
  if (!id) throw new Error(`no ${what} contract id: pass one (the testnet deployment does not record it)`);
  return id;
}

/** Client for any Plasticity pool (default pool 8). Pools 9 and 10 answer every call here too. */
export const poolClient = (c: Connection & { pool?: string } = {}) => new PoolClient(options(c.pool ?? TESTNET.pool8, c));
/** Pool 9's client: everything in `poolClient` plus `fee_curve`. */
export const pool9Client = (c: Connection & { pool?: string } = {}) => new Pool9Client(options(need(c.pool ?? TESTNET.pool9, "pool 9"), c));
/** Pool 10's client: everything in `poolClient` plus `fee_rule` and `sides`. */
export const pool10Client = (c: Connection & { pool?: string } = {}) => new Pool10Client(options(need(c.pool ?? TESTNET.pool10, "pool 10"), c));
export const guardClient = (c: Connection & { guard?: string } = {}) => new GuardClient(options(need(c.guard ?? TESTNET.guard, "guard"), c));
export const routerClient = (c: Connection & { router?: string } = {}) => new RouterClient(options(need(c.router ?? TESTNET.router, "router"), c));

/** A trade, as every pool, the guard and the router take it. Amounts in 7-decimal units. */
export interface TradeArgs {
  /** The trader's address (G... account or C... contract wallet). The fee depends on their record. */
  trader: string;
  /** The token sold: `TESTNET.tokens.XLM` or `TESTNET.tokens.PUSD`. */
  tokenIn: string;
  amountIn: bigint;
}

// ---------------------------------------------------------------------------------------------
// Reads: simulated, free, nothing signed.

/** The network's fee for this trader and this trade on a pool now, with its score and inputs. */
export async function quoteFee(t: TradeArgs, c: Connection & { pool?: string } = {}): Promise<Quote> {
  const tx = await poolClient(c).quote({ trader: t.trader, token_in: t.tokenIn, amount_in: t.amountIn });
  return tx.result;
}

/** The pool's own price and the oracle's, token B per token A, 14 decimals (divide by `PRICE_ONE`). */
export async function price(c: Connection & { pool?: string } = {}): Promise<{ pool: bigint; oracle: bigint }> {
  const [pool, oracle] = (await poolClient(c).price()).result;
  return { pool, oracle };
}

/** The learned output layer: 32 weights, the bias and how many learning steps it has taken. */
export async function net(c: Connection & { pool?: string } = {}): Promise<Net> {
  return (await poolClient(c).net()).result;
}

/** The network's shape and the sha256 of the frozen layers compiled into the pool. */
export async function model(c: Connection & { pool?: string } = {}): Promise<ModelInfo> {
  return (await poolClient(c).model()).result;
}

/** What the network sees about a trade; `run_model` takes it field by field. */
export interface ModelInputs {
  sizeBps: number;
  devBps: number;
  volBps: number;
  edgeBps: number;
  traderTrades: number;
  traderToxic: number;
  away: boolean;
}

/** Run the pool's network, with its current weights, on inputs of your choice. Simulated, so free. */
export async function runModel(i: ModelInputs, c: Connection & { pool?: string; caller?: string } = {}): Promise<Inference> {
  const tx = await poolClient(c).run_model({
    caller: c.caller ?? c.publicKey ?? NULL_ACCOUNT,
    size_bps: i.sizeBps,
    dev_bps: i.devBps,
    vol_bps: i.volBps,
    edge_bps: i.edgeBps,
    trader_trades: i.traderTrades,
    trader_toxic: i.traderToxic,
    away: i.away,
  });
  return tx.result;
}

/** Would the guard let this trade through a cap of `maxFeeBps` right now? */
export async function guardCheck(t: TradeArgs & { maxFeeBps: number }, c: Connection & { guard?: string } = {}): Promise<Verdict> {
  const tx = await guardClient(c).check({ trader: t.trader, token_in: t.tokenIn, amount_in: t.amountIn, max_fee_bps: t.maxFeeBps });
  return tx.result;
}

/** Each of the router's pools' answer for this trade now. */
export async function routerQuotes(t: TradeArgs, c: Connection & { router?: string } = {}): Promise<Leg[]> {
  const tx = await routerClient(c).quotes({ trader: t.trader, token_in: t.tokenIn, amount_in: t.amountIn });
  return tx.result;
}

/** The pool the router would swap on under this cap, or undefined if every pool is above it. */
export async function routerBest(t: TradeArgs & { maxFeeBps: number }, c: Connection & { router?: string } = {}): Promise<Leg | undefined> {
  const tx = await routerClient(c).best({ trader: t.trader, token_in: t.tokenIn, amount_in: t.amountIn, max_fee_bps: t.maxFeeBps });
  return tx.result;
}

// ---------------------------------------------------------------------------------------------
// Transactions for the caller to sign. Each is simulated (footprint, fee, auth) and ready for
// `signAndSend({ signTransaction })`. The source account defaults to the trader when the
// trader is a G... account; pass `publicKey` for a different payer.

const source = (trader: string, c: Connection) => {
  const payer = c.publicKey ?? (trader.startsWith("G") ? trader : undefined);
  // a contract wallet (C...) can't pay a transaction's fee: without a payer the transaction
  // would be built with a null source account and could never be sent
  if (!payer) throw new Error(`trader ${trader} is a contract wallet: pass publicKey, the G... account that pays the fee`);
  return payer;
};

/** A swap on a pool (default pool 8). The pool reverts if the output is below `minOut`. */
export function buildSwap(t: TradeArgs & { minOut: bigint }, c: Connection & { pool?: string } = {}) {
  return poolClient({ ...c, publicKey: source(t.trader, c) }).swap({
    trader: t.trader,
    token_in: t.tokenIn,
    amount_in: t.amountIn,
    min_out: t.minOut,
  });
}

/** A fee-capped swap through the guard: reverts with `FeeAboveCap` (error 1) if the fee, priced in the same transaction, is above `maxFeeBps`. */
export function buildGuardedSwap(t: TradeArgs & { minOut: bigint; maxFeeBps: number }, c: Connection & { guard?: string } = {}) {
  return guardClient({ ...c, publicKey: source(t.trader, c) }).swap({
    trader: t.trader,
    token_in: t.tokenIn,
    amount_in: t.amountIn,
    min_out: t.minOut,
    max_fee_bps: t.maxFeeBps,
  });
}

/** A routed swap: on the pool paying out most among those whose fee is at most `maxFeeBps`; reverts with `NoPoolUnderCap` (error 1) if none. */
export function buildRoutedSwap(t: TradeArgs & { minOut: bigint; maxFeeBps: number }, c: Connection & { router?: string } = {}) {
  return routerClient({ ...c, publicKey: source(t.trader, c) }).swap({
    trader: t.trader,
    token_in: t.tokenIn,
    amount_in: t.amountIn,
    min_out: t.minOut,
    max_fee_bps: t.maxFeeBps,
  });
}

/** Settle a trader's trade `n` once its delay has passed; anyone may send it, `publicKey` pays. */
export function buildSettle(s: { trader: string; n: number }, c: Connection & { pool?: string; publicKey: string }) {
  return poolClient(c).settle({ trader: s.trader, n: s.n });
}

// ---------------------------------------------------------------------------------------------
// Pure helpers.

/** `amountOut` less a slippage allowance, for `minOut`. */
export function minOut(amountOut: bigint, slippageBps: number): bigint {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 10_000) throw new RangeError("slippageBps must be an integer in 0..10000");
  return (amountOut * BigInt(10_000 - slippageBps)) / 10_000n;
}

/**
 * The pools' fee rules, mirrored from `contracts/net/src/lib.rs` so a UI can explain a fee from
 * a score. The contract is the authority: `quoteFee` returns the fee actually charged.
 */
export const feeRules = {
  BASE_FEE_BPS: 30,
  MAX_FEE_BPS: 1000,
  /** Pool 8: 30 + max(score, 0) / 2, at most 1000. */
  pool8: (score: number) => Math.min(1000, 30 + Math.floor(Math.max(0, score) / 2)),
  /** Pool 9: 30, or 100 when the score is at least 28. */
  pool9: (score: number) => (score >= 28 ? 30 + 70 : 30),
  /** Pool 10: 30, or 85 when the trade's side has been toxic lately and the score is at least 0. */
  pool10: (score: number, sideHit: boolean) => (sideHit && score >= 0 ? 30 + 55 : 30),
} as const;
