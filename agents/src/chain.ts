// Contract calls on Stellar testnet: read by simulation, write by simulate, sign, send, confirm.
import {
  Account, Address, BASE_FEE, Contract, Keypair, Networks, TransactionBuilder,
  nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const RPC_URL = process.env.SOROBAN_RPC_URL || "https://soroban-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const EXPLORER = "https://stellar.expert/explorer/testnet";
export const server = new rpc.Server(RPC_URL);

export type Deployment = {
  pool: string;
  tokenA: { code: string; contract: string };
  tokenB: { code: string; issuer: string; contract: string };
  oracle: { contract: string; asset: string; decimals: number };
  lp: string;
  agents: Record<string, string>;
  deployedLedger: number;
  wasmSha256?: string;
  wasmBytes?: number;
  chat?: { contract: string; wasmSha256: string; weightsSha256: string; deployedLedger: number };
};

export const deployment: Deployment = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../deployments.testnet.json", import.meta.url)), "utf8"),
);

export const addr = (a: string) => new Address(a).toScVal();
export const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
export const u64 = (v: bigint | number) => nativeToScVal(BigInt(v), { type: "u64" });
export const u32 = (v: number) => nativeToScVal(v, { type: "u32" });

/** Pool error codes, from contracts/pool/src/lib.rs. */
export const POOL_ERRORS: Record<number, string> = {
  1: "BadAmount", 2: "UnknownToken", 3: "NoLiquidity", 4: "Slippage", 5: "NoOraclePrice",
  6: "StaleOraclePrice", 7: "NoSuchTrade", 8: "AlreadySettled", 9: "TooEarly", 10: "NotEnoughShares", 11: "SameToken",
  12: "NoMaturityPrice",
};

export class ContractError extends Error {
  code: number | null;
  constructor(raw: string) {
    const m = raw.match(/Error\(Contract, #(\d+)\)/);
    const code = m ? Number(m[1]) : null;
    super(code !== null ? `${POOL_ERRORS[code] ?? "contract error"} (#${code})` : raw.split("\n")[0].slice(0, 300));
    this.code = code;
  }
}

const READER = Keypair.random().publicKey();

/** Read-only call: simulate from a throwaway account. */
export async function read<T = unknown>(contract: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const tx = new TransactionBuilder(new Account(READER, "0"), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await withRetry(() => server.simulateTransaction(tx));
  if (rpc.Api.isSimulationError(sim)) throw new ContractError(sim.error);
  return scValToNative(sim.result!.retval) as T;
}

export type Sent<T> = { hash: string; result: T; feeCharged: number; ledger: number };

/** Signed call: simulate first (a refusal costs nothing), then sign, send and wait for the ledger. */
export async function invoke<T = unknown>(signer: Keypair, contract: string, method: string, ...args: xdr.ScVal[]): Promise<Sent<T>> {
  const source = await withRetry(() => server.getAccount(signer.publicKey()));
  const tx = new TransactionBuilder(source, { fee: "100000", networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await withRetry(() => server.simulateTransaction(tx));
  if (rpc.Api.isSimulationError(sim)) throw new ContractError(sim.error);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(signer);
  // resending the same signed transaction is safe: the network answers DUPLICATE for the same hash
  const sent = await withRetry(() => server.sendTransaction(prepared));
  if (sent.status === "ERROR") throw new Error(`send refused: ${sent.errorResult?.result().switch().name ?? "unknown"}`);
  for (let i = 0; i < 40; i++) {
    await sleep(1500);
    const got = await withRetry(() => server.getTransaction(sent.hash));
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        hash: sent.hash,
        result: got.returnValue ? (scValToNative(got.returnValue) as T) : (undefined as T),
        feeCharged: Number(got.resultXdr.feeCharged().toBigInt()),
        ledger: got.ledger,
      };
    }
    if (got.status === rpc.Api.GetTransactionStatus.FAILED) {
      // say why: replay the same call by simulation against the state that made it fail
      let why = "";
      try {
        const again = await withRetry(() => server.simulateTransaction(tx));
        why = rpc.Api.isSimulationError(again) ? ` (${new ContractError(again.error).message})` : " (the state changed between simulation and the ledger)";
      } catch { /* keep the bare message */ }
      throw new Error(`transaction ${sent.hash} failed on chain${why}`);
    }
  }
  throw new Error(`transaction ${sent.hash} not confirmed in 60 s`);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Public RPCs answer 429 under bursts and sometimes never answer; time out and retry with backoff. */
export async function withRetry<T>(fn: () => Promise<T>, timeoutMs = 20_000): Promise<T> {
  let last: unknown;
  for (const wait of [0, 600, 1500, 3500, 8000]) {
    if (wait) await sleep(wait);
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`ETIMEDOUT after ${timeoutMs} ms`)), timeoutMs); }),
      ]);
    } catch (e) {
      last = e;
      const msg = String((e as Error)?.message ?? e);
      if (!/429|503|502|ECONNRESET|ETIMEDOUT|fetch failed|socket/i.test(msg)) throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw last;
}

export const latestLedger = async () => (await withRetry(() => server.getLatestLedger())).sequence;
