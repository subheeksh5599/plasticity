// Stellar testnet from the browser: pool reads by simulation, events by RPC, and signed calls
// from the visitor's own testnet key.
import {
  Account, Address, Asset, BASE_FEE, Contract, Horizon, Keypair, Networks, Operation, TransactionBuilder,
  nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import { deployment } from "./deployment.ts";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const server = new rpc.Server(RPC_URL);
const horizon = new Horizon.Server(HORIZON_URL);

export const PRICE_ONE = 10n ** 14n;
export const UNIT = 10_000_000n;

const ERRORS: Record<number, string> = {
  1: "Bad amount", 2: "Unknown token", 3: "No liquidity", 4: "Price moved past your slippage limit", 5: "No oracle price",
  6: "Oracle price is stale", 7: "No such trade", 8: "Already settled", 9: "Too early to settle", 10: "Not enough shares", 11: "Same token", 12: "No oracle price yet for this trade's maturity",
};

export class ChainError extends Error {
  code: number | null;
  constructor(raw: string) {
    const m = raw.match(/Error\(Contract, #(\d+)\)/);
    const code = m ? Number(m[1]) : null;
    super(code !== null ? ERRORS[code] ?? `Contract error #${code}` : raw.split("\n")[0].slice(0, 200));
    this.code = code;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withRetry<T>(fn: () => Promise<T>, timeoutMs = 20_000): Promise<T> {
  let last: unknown;
  for (const wait of [0, 800, 2000, 5000]) {
    if (wait) await sleep(wait);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([fn(), new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error("timeout")), timeoutMs); })]);
    } catch (e) {
      last = e;
      if (!/429|50\d|timeout|fetch|network/i.test(String((e as Error)?.message ?? e))) throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw last;
}

export const addr = (a: string) => new Address(a).toScVal();
export const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
export const u32 = (v: number) => nativeToScVal(v, { type: "u32" });
export const u32s = (v: number[]) => xdr.ScVal.scvVec(v.map(u32));

const READER = Keypair.random().publicKey();

export async function read<T>(method: string, ...args: xdr.ScVal[]): Promise<T> {
  return (await readAt<T>(method, ...args)).result;
}

/** A read by simulation, with the ledger the RPC node ran it against and the raw result. */
export async function readAt<T>(method: string, ...args: xdr.ScVal[]): Promise<{ result: T; ledger: number; rawXdr: string; cpu: number | null }> {
  return readFrom<T>(deployment.pool, method, ...args);
}

/** The same read against any contract, such as the chatbot. */
export async function readFrom<T>(contract: string, method: string, ...args: xdr.ScVal[]): Promise<{ result: T; ledger: number; rawXdr: string; cpu: number | null }> {
  const tx = new TransactionBuilder(new Account(READER, "0"), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await withRetry(() => server.simulateTransaction(tx));
  if (rpc.Api.isSimulationError(sim)) throw new ChainError(sim.error);
  const ok = sim as rpc.Api.SimulateTransactionSuccessResponse;
  let cpu: number | null = null;
  try { const r = ok.transactionData.build().resources as unknown as { instructions: number | (() => number) }; cpu = Number(typeof r.instructions === "function" ? r.instructions() : r.instructions); } catch { /* older RPC shape */ }
  return { result: scValToNative(ok.result!.retval) as T, ledger: ok.latestLedger, rawXdr: ok.result!.retval.toXDR("base64"), cpu };
}

export type Sent<T> = { hash: string; result: T; ledger: number };

async function submit<T>(kp: Keypair, build: (b: TransactionBuilder) => TransactionBuilder, soroban: boolean): Promise<Sent<T>> {
  const source = await withRetry(() => server.getAccount(kp.publicKey()));
  let tx = build(new TransactionBuilder(source, { fee: soroban ? "100000" : BASE_FEE, networkPassphrase: PASSPHRASE })).setTimeout(60).build();
  if (soroban) {
    const sim = await withRetry(() => server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(sim)) throw new ChainError(sim.error);
    tx = rpc.assembleTransaction(tx, sim).build();
  }
  tx.sign(kp);
  const sent = await withRetry(() => server.sendTransaction(tx));
  if (sent.status === "ERROR") throw new Error("The network refused the transaction");
  for (let i = 0; i < 40; i++) {
    await sleep(1500);
    const got = await withRetry(() => server.getTransaction(sent.hash));
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return { hash: sent.hash, ledger: got.ledger, result: (got.returnValue ? scValToNative(got.returnValue) : undefined) as T };
    }
    if (got.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`Failed on chain (the pool moved). Transaction ${sent.hash.slice(0, 8)}`);
  }
  throw new Error("Not confirmed within a minute");
}

export const invoke = <T>(kp: Keypair, method: string, ...args: xdr.ScVal[]) =>
  submit<T>(kp, (b) => b.addOperation(new Contract(deployment.pool).call(method, ...args)), true);

export const PUSD = new Asset(deployment.tokenB.code, deployment.tokenB.issuer);

export const addTrustline = (kp: Keypair) => submit<void>(kp, (b) => b.addOperation(Operation.changeTrust({ asset: PUSD })), false);

export async function friendbot(pub: string) {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(pub)}`);
  if (!r.ok && r.status !== 400) throw new Error(`Friendbot answered ${r.status}`);
}

export type Balances = { exists: boolean; xlm: bigint; pusd: bigint | null };

export async function balances(pub: string): Promise<Balances> {
  try {
    const a = await horizon.loadAccount(pub);
    const toUnits = (s: string) => BigInt(Math.round(Number(s) * 1e7));
    let xlm = 0n, pusd: bigint | null = null;
    for (const b of a.balances) {
      if (b.asset_type === "native") xlm = toUnits(b.balance);
      else if ("asset_code" in b && b.asset_code === PUSD.code && b.asset_issuer === PUSD.issuer) pusd = toUnits(b.balance);
    }
    return { exists: true, xlm, pusd };
  } catch {
    return { exists: false, xlm: 0n, pusd: null };
  }
}

export const latestLedger = async () => (await withRetry(() => server.getLatestLedger())).sequence;

export type SwapEvent = {
  id: number; trader: string; n: number; a_in: boolean; amount_in: bigint; amount_out: bigint;
  fee_bps: number; score: number; x: bigint; hidden: bigint; h2: number; ledger: number; tx: string; at: string;
};
export type SettleEvent = {
  id: number; trader: string; n: number; pool_pnl: bigint; label: number; learned: boolean; bias: number;
  w_after: number[]; ledger: number; tx: string; at: string;
};

/** New swap and settle events since `cursor` (or since the deploy ledger). */
type RawEvent = Awaited<ReturnType<typeof server.getEvents>>["events"][number];

function decodeEvents(events: RawEvent[], swaps: SwapEvent[], settles: SettleEvent[]) {
  for (const e of events) {
    const t = e.topic.map((v) => scValToNative(v));
    const v = scValToNative(e.value) as Record<string, unknown>;
    const base = { id: Number(t[1]), trader: String(t[2]), n: Number(v.n), ledger: e.ledger, tx: e.txHash, at: e.ledgerClosedAt };
    if (t[0] === "swap") {
      swaps.push({
        ...base, a_in: Boolean(v.a_in), amount_in: BigInt(v.amount_in as bigint), amount_out: BigInt(v.amount_out as bigint),
        fee_bps: Number(v.fee_bps), score: Number(v.score), x: BigInt((v.x as bigint) ?? 0n), hidden: BigInt(v.hidden as bigint), h2: Number(v.h2 ?? 0),
      });
    } else if (t[0] === "settle") {
      settles.push({
        ...base, pool_pnl: BigInt(v.pool_pnl as bigint), label: Number(v.label), learned: Boolean(v.learned), bias: Number(v.bias),
        w_after: (v.w_after as number[]).map(Number),
      });
    }
  }
}

const LIMIT = 1000;
const FILTERS = () => [{ type: "contract" as const, contractIds: [deployment.pool] }];

/** Every event in [start, end): RPC can't page a ledger range by cursor, so a range that fills a
 *  page is split in two and both halves are read, until each half fits in one page. */
async function rangeEvents(start: number, end: number): Promise<RawEvent[]> {
  const res = await withRetry(() => server.getEvents({ startLedger: start, endLedger: end, filters: FILTERS(), limit: LIMIT }));
  if (res.events.length < LIMIT || end - start <= 1) return res.events;
  const mid = Math.floor((start + end) / 2);
  const [a, b] = await Promise.all([rangeEvents(start, mid), rangeEvents(mid, end)]);
  return [...a, ...b];
}

/** Run jobs with at most `n` in flight, results in order. */
async function pool<T>(jobs: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => {
    while (i < jobs.length) { const k = i++; out[k] = await jobs[k](); }
  }));
  return out;
}

export async function poolEvents(cursor: string | null) {
  const health = await withRetry(() => server.getHealth());
  const swaps: SwapEvent[] = [];
  const settles: SettleEvent[] = [];
  let next = cursor;
  const raw: RawEvent[] = [];
  if (!cursor) {
    // First load: the whole history, so the page shows the pool's real totals. Read it as ledger
    // ranges in parallel instead of one page after another (about 20 s down to a few seconds),
    // then the last few ledgers by cursor, which gives the cursor later refreshes continue from.
    const start = Math.max(deployment.deployedLedger, health.oldestLedger);
    const tail = Math.max(start, health.latestLedger - 120);
    const STEP = 800;
    const jobs: (() => Promise<RawEvent[]>)[] = [];
    for (let l = start; l < tail; l += STEP) { const a = l, b = Math.min(tail, l + STEP); jobs.push(() => rangeEvents(a, b)); }
    for (const part of await pool(jobs, 8)) raw.push(...part);
    const res = await withRetry(() => server.getEvents({ startLedger: tail, filters: FILTERS(), limit: LIMIT }));
    raw.push(...res.events);
    next = res.cursor;
    if (res.events.length === LIMIT) {
      for (let page = 0; page < 20; page++) {
        const more = await withRetry(() => server.getEvents({ cursor: next!, filters: FILTERS(), limit: LIMIT }));
        raw.push(...more.events); next = more.cursor;
        if (more.events.length < LIMIT) break;
      }
    }
  } else {
    for (let page = 0; page < 20; page++) {
      const res = await withRetry(() => server.getEvents({ cursor: next!, filters: FILTERS(), limit: LIMIT }));
      raw.push(...res.events); next = res.cursor;
      if (res.events.length < LIMIT) break;
    }
  }
  // ranges can meet at a boundary ledger only once each, but dedupe by event id to be safe
  const seen = new Set<string>();
  decodeEvents(raw.filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true))), swaps, settles);
  return { swaps, settles, cursor: next, latest: health.latestLedger };
}

// ----- pool types ----------------------------------------------------------------------------

export type Quote = {
  amount_out: bigint; fee_bps: number; score: number; x: bigint; hidden: bigint; h2: number;
  size_bps: number; dev_bps: number; vol_bps: number; edge_bps: number; trader_trades: number; trader_toxic: number; away: boolean;
};
export type Config = { settle_ledgers: number; max_price_age: bigint; vol_window: number; oracle_decimals: number };
export type NetState = { w: number[]; bias: number; steps: number };
export type Inference = { x: bigint; h1: bigint; h2: number; score: number; fee_bps: number; steps: number };
export type ModelInfo = { n_in: number; h1: number; h2: number; frozen_sha256: string; steps: number };
export type TradeRef = { id: bigint; trader: string; n: number };
export type Settlement = { id: bigint; pool_pnl: bigint; label: number; learned: boolean; bias: number };

export const fmt = (v: bigint, digits = 2) => (Number(v) / 1e7).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const price = (p: bigint) => (Number(p) / 1e14).toFixed(5);
