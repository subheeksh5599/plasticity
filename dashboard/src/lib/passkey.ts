// Passkey smart wallets (Smart Account Kit, OpenZeppelin smart-account v0.8.0) for the console.
//
// The wallet is a contract (C… address) whose signer is a passkey on this device. Fees are paid by
// our relay (relay/src/server.ts), which only sponsors wallet creation and calls into the pool; the
// wallet authorizes each call with a passkey signature over that exact call.
import { Address, Contract, Networks, Operation, TransactionBuilder, Account, BASE_FEE, contract, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { SmartAccountKit } from "smart-account-kit";
import { ChainError } from "@/lib/chain";
import { deployment } from "@/lib/deployment";

export const RELAY = "https://plasticity-relay.187.127.137.136.sslip.io";
export const ACCOUNT_WASM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1"; // stellar-accounts v0.8.0
const WEBAUTHN_VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";
const RPC_URL = "https://soroban-testnet.stellar.org";
const server = new rpc.Server(RPC_URL);

let kitPromise: Promise<SmartAccountKit> | null = null;
export function kit(): Promise<SmartAccountKit> {
  kitPromise ??= import("smart-account-kit").then(({ SmartAccountKit, IndexedDBStorage }) =>
    new SmartAccountKit({
      rpcUrl: RPC_URL,
      networkPassphrase: Networks.TESTNET,
      accountWasmHash: ACCOUNT_WASM,
      webauthnVerifierAddress: WEBAUTHN_VERIFIER,
      relayerUrl: RELAY,
      storage: new IndexedDBStorage(),
      rpName: "Plasticity",
    }),
  );
  return kitPromise;
}

export const passkeysSupported = () => typeof window !== "undefined" && !!window.PublicKeyCredential;

/** Restore a wallet from this browser's stored session, without prompting. */
export async function restore(): Promise<string | null> {
  try {
    const k = await kit();
    const r = await k.connectWallet();
    return r ? k.contractId ?? null : null;
  } catch {
    return null;
  }
}

/** Use a passkey already on this device (or synced to it). */
export async function connect(): Promise<string> {
  const k = await kit();
  await k.connectWallet({ prompt: true }).catch((e) => { throw passkeyError(e); });
  if (!k.contractId) throw new Error("no wallet found for that passkey");
  return k.contractId;
}

/** New passkey + new smart wallet (fee paid by the relay), then test XLM and PUSD from its faucet. */
/** Plain words for the browser's WebAuthn refusals, which otherwise read as nothing happening. */
function passkeyError(e: unknown): Error {
  const name = (e as { name?: string })?.name ?? "";
  const msg = (e as Error)?.message ?? String(e);
  if (name === "NotAllowedError" || /not allowed|timed out|cancel/i.test(msg)) {
    return new Error("The passkey prompt was closed, timed out, or this tab was not in focus. Click the button again and approve the prompt.");
  }
  if (name === "SecurityError") return new Error("This browser refused a passkey for this site. Try Chrome, Safari or Edge, or use the quick test key on the Trade page.");
  return e instanceof Error ? e : new Error(msg);
}

export async function create(): Promise<string> {
  const k = await kit();
  if (typeof document !== "undefined" && !document.hasFocus()) window.focus();
  const r = await k.createWallet("Plasticity", "Plasticity trader", { autoSubmit: true }).catch((e) => { throw passkeyError(e); });
  const contractId = r.contractId;
  const sub = (r as { submitResult?: { success: boolean; error?: { message?: string } } }).submitResult;
  if (sub && !sub.success) throw new Error(sub.error?.message ?? "the wallet was not deployed");
  return contractId;
}

export async function faucet(address: string) {
  const res = await fetch(`${RELAY}/faucet`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address }) });
  const body = await res.json().catch(() => ({}));
  if (res.status === 429) throw new Error("Test tokens are limited per network each day, and this network has used them. Your wallet is saved: try again from another network or tomorrow.");
  if (!res.ok || !body.success) throw new Error(body.message ?? `faucet answered ${res.status}`);
  return body.data as { hash: string };
}

export async function disconnect() {
  await (await kit()).disconnect();
}

/** A token balance (SAC `balance`) of any address, by simulation. */
export async function tokenBalance(token: string, who: string): Promise<bigint> {
  const tx = new TransactionBuilder(new Account(deployment.lp, "0"), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(token).call("balance", new Address(who).toScVal()))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) return 0n;
  return BigInt(scValToNative(sim.result!.retval) as bigint);
}

/**
 * Call the pool as the connected wallet: simulate, have the passkey sign the wallet's
 * authorization for exactly this call, and submit through the relay. Returns the hash and the
 * call's return value.
 */
export async function poolCall<T>(method: string, args: xdr.ScVal[]): Promise<{ hash: string; result: T }> {
  const k = await kit();
  const tx = await contract.AssembledTransaction.buildWithOp(
    Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeInvokeContract(
        new xdr.InvokeContractArgs({ contractAddress: new Address(deployment.pool).toScAddress(), functionName: method, args }),
      ),
      auth: [],
    }),
    {
      contractId: deployment.pool,
      networkPassphrase: Networks.TESTNET,
      rpcUrl: RPC_URL,
      server,
      method,
      parseResultXdr: (v: xdr.ScVal) => v,
    },
  );
  if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) throw new ChainError(tx.simulation.error);
  const r = await k.signAndSubmit(tx);
  if (!r.success) throw new ChainError(r.error.message);
  if (!r.hash) throw new Error("the relay returned no transaction hash");
  for (let i = 0; i < 20; i++) {
    const got = await server.getTransaction(r.hash);
    if (got.status === "SUCCESS") return { hash: r.hash, result: (got.returnValue ? scValToNative(got.returnValue) : undefined) as T };
    if (got.status === "FAILED") throw new Error(`transaction ${r.hash} failed on chain`);
    await new Promise((res) => setTimeout(res, 1500));
  }
  return { hash: r.hash, result: undefined as T };
}
