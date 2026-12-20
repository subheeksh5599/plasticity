// Pool reads and writes with types, plus the pure maths the agents use to decide.
import type { Keypair } from "@stellar/stellar-sdk";
import { addr, deployment, i128, invoke, read, u32 } from "./chain.ts";

export const PRICE_ONE = 10n ** 14n;
export const UNIT = 10_000_000n; // 7 decimals on both tokens

export type Quote = {
  amount_out: bigint; fee_bps: number; score: number; x: bigint; hidden: bigint; h2: number;
  size_bps: number; dev_bps: number; vol_bps: number; edge_bps: number; trader_trades: number; trader_toxic: number; away: boolean;
};
export type TradeRef = { id: bigint; trader: string; n: number };
export type Trade = {
  id: bigint; trader: string; n: number; a_in: boolean; amount_in: bigint; amount_out: bigint; fee_bps: number; score: number;
  hidden: bigint; ledger: number; settled: boolean;
  /** Swap time in seconds; only pools built after settle moved to maturity pricing report it. */
  timestamp?: bigint;
};
export type Settlement = { id: bigint; trader: string; n: number; pool_pnl: bigint; label: number; learned: boolean; bias: number };
export type Config = { settle_ledgers: number; max_price_age: bigint; vol_window: number };

const P = deployment.pool;
const A = deployment.tokenA.contract;
const B = deployment.tokenB.contract;

export const pool = {
  price: () => read<[bigint, bigint]>(P, "price"),
  reserves: () => read<[bigint, bigint]>(P, "reserves"),
  trades: async () => BigInt(await read<bigint | number>(P, "trades")),
  trade: (trader: string, n: number) => read<Trade | null>(P, "trade", addr(trader), u32(n)),
  traderTrades: (trader: string) => read<number>(P, "trader_trades", addr(trader)),
  config: () => read<Config>(P, "config"),
  net: () => read<{ w: number[]; bias: number; steps: number }>(P, "net"),
  quote: (trader: string, aIn: boolean, amountIn: bigint) => read<Quote>(P, "quote", addr(trader), addr(aIn ? A : B), i128(amountIn)),
  swap: (kp: Keypair, aIn: boolean, amountIn: bigint, minOut: bigint) =>
    invoke<TradeRef>(kp, P, "swap", addr(kp.publicKey()), addr(aIn ? A : B), i128(amountIn), i128(minOut)),
  settle: (kp: Keypair, trader: string, n: number) => invoke<Settlement>(kp, P, "settle", addr(trader), u32(n)),
};

export function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = n, y = (x + 1n) / 2n;
  while (y < x) { x = y; y = (x + n / x) / 2n; }
  return x;
}

/**
 * The trade that moves a constant-product pool from its price to `target` (B per A, 14 decimals),
 * ignoring the fee: which side goes in and how much.
 */
export function tradeToPrice(ra: bigint, rb: bigint, target: bigint): { aIn: boolean; amountIn: bigint } {
  const k = ra * rb;
  const raT = isqrt((k * PRICE_ONE) / target);
  if (raT < ra) return { aIn: false, amountIn: k / raT - rb }; // A is cheap in the pool: buy A with B
  return { aIn: true, amountIn: raT - ra };                     // A is dear in the pool: sell A for B
}

/** Profit of a trade at the oracle price, in B (positive = the trader gains, the pool loses). */
export function profitAtOracle(aIn: boolean, amountIn: bigint, amountOut: bigint, oracle: bigint): bigint {
  return aIn ? amountOut - (amountIn * oracle) / PRICE_ONE : (amountOut * oracle) / PRICE_ONE - amountIn;
}

export const fmt = (v: bigint, code = "") => `${(Number(v) / 1e7).toFixed(4)}${code ? " " + code : ""}`;
