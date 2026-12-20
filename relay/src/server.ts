// Fee-sponsor relay for passkey smart wallets (Smart Account Kit), testnet only.
//
// The kit POSTs { func, auth } (base64 XDR). The relay checks the call is one it sponsors, wraps it
// in a transaction from its own testnet account, simulates in enforcing mode (so a bad passkey
// signature fails before any fee), signs, sends and waits. It never signs for a wallet: the wallet's
// authorization comes only from the passkey signature inside `auth`.
//
// Sponsored calls:
//   - creating a smart wallet: CreateContractV2 of the stellar-accounts v0.8.0 account WASM
//   - calls into the Plasticity pool: swap, settle, run_model, infer
//   - SAC transfers of XLM/PUSD from a smart wallet (the kit's transfer helper)
// POST /faucet { address } sends a new smart wallet test XLM and PUSD, once per wallet.
//
// Guards (src/guard.ts): per-IP and daily caps on both routes, one faucet drip per wallet per day,
// browser requests only from ALLOWED_ORIGINS, RELAY_PAUSED=1 to switch both routes off, and one
// sponsor transaction at a time. Caps: RELAY_DAILY_CAP (default 2000), RELAY_FAUCET_DAILY_CAP (200).
//
//   node --env-file=.env dist/relay.mjs
import { createServer, type ServerResponse } from "node:http";
import {
  Address,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import deployment from "../../deployments.testnet.json" with { type: "json" };
import { checkLimits, createMemoryStore, createTxLock, originAllowed, paused, rulesFor, type Route } from "./guard.ts";
import { ACCOUNT_WASM, Refused, clientIp, parseBody, parseRelayCall, readBody, statusOf, type Sponsored } from "./policy.ts";

const PASSPHRASE = Networks.TESTNET;
const server = new rpc.Server(process.env.RPC_URL ?? "https://soroban-testnet.stellar.org");
const sponsor = Keypair.fromSecret(process.env.SPONSOR_SECRET!);
const issuer = Keypair.fromSecret(process.env.ISSUER_SECRET!);
const PORT = Number(process.env.PORT ?? 8798);
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? "https://plasticity-alpha.vercel.app,http://127.0.0.1:4310,http://localhost:4310").split(",");
export { ACCOUNT_WASM };
const POOL = deployment.pool;
const XLM = deployment.tokenA.contract;
const PUSD = deployment.tokenB.contract;
// The pool's calls (src/policy.ts lists which) and transfers of the two tokens from a smart wallet.
const SPONSORED: Sponsored = { pool: POOL, tokens: [XLM, PUSD] };
const FAUCET_XLM = 200n * 10_000_000n;
const FAUCET_PUSD = 2_000n * 10_000_000n;

const fauceted = new Set<string>();
const limits = createMemoryStore();
// Every transaction is signed by the one sponsor account: build and send them one at a time,
// or two requests read the same sequence number and one fails on chain.
const withTxLock = createTxLock();

async function guard(route: Route, ip: string, address?: string) {
  const v = await checkLimits(limits, rulesFor(route, ip, address));
  if (!v.limited) return;
  const msg = v.rule.scope === "global"
    ? "the relay has reached today's limit, try again tomorrow"
    : "too many requests from this wallet or network, try again later";
  throw new Refused("RATE_LIMITED", msg, v.retryAfterSec);
}

function submit(ops: xdr.Operation[], signers: Keypair[] = []) {
  return withTxLock(() => submitNow(ops, signers));
}

async function submitNow(ops: xdr.Operation[], signers: Keypair[]) {
  const src = await server.getAccount(sponsor.publicKey());
  let b = new TransactionBuilder(src, { fee: BASE_FEE, networkPassphrase: PASSPHRASE }).setTimeout(60);
  for (const op of ops) b = b.addOperation(op);
  const tx = b.build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Refused("SIMULATION_FAILED", sim.error);
  const ready = rpc.assembleTransaction(tx, sim).build();
  ready.sign(sponsor, ...signers);
  const sent = await server.sendTransaction(ready);
  if (sent.status === "ERROR") throw new Refused("ONCHAIN_FAILED", `send failed: ${sent.errorResult?.result.type ?? "error"}`);
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const got = await server.getTransaction(sent.hash);
    if (got.status === "SUCCESS") return { hash: sent.hash, status: "SUCCESS", ledger: got.ledger };
    if (got.status === "FAILED") throw new Refused("ONCHAIN_FAILED", `transaction ${sent.hash} failed on chain`);
  }
  throw new Refused("TIMEOUT", `transaction ${sent.hash} not confirmed in time`);
}

async function relay(body: Record<string, unknown>) {
  // checks the call against SPONSORED and refuses source-account auth: the relay only pays the fee
  const { func, auth, what } = parseRelayCall(body, SPONSORED);
  const res = await submit([Operation.invokeHostFunction({ func, auth })]);
  console.log(new Date().toISOString(), "sponsored", what, res.hash);
  return res;
}

/** Is `address` a smart wallet running the accepted account WASM? */
async function isSmartWallet(address: string) {
  if (!address.startsWith("C")) return false;
  try {
    const exe = (await server.getContractInstance(address)).executable;
    return exe.type === "contractExecutableWasm" && Buffer.from(exe.wasmHash.toBytes()).toString("hex") === ACCOUNT_WASM;
  } catch {
    return false;
  }
}

async function faucet(address: string) {
  if (fauceted.has(address)) throw new Refused("UNAUTHORIZED", "this wallet was already funded");
  if (!(await isSmartWallet(address))) throw new Refused("UNAUTHORIZED", "not a smart wallet on the accepted account build");
  fauceted.add(address);
  const to = nativeToScVal(Address.fromString(address), { type: "address" });
  const transfer = Operation.invokeContractFunction({
    contract: XLM, function: "transfer",
    args: [nativeToScVal(Address.fromString(sponsor.publicKey()), { type: "address" }), to, nativeToScVal(FAUCET_XLM, { type: "i128" })],
  });
  const mint = Operation.invokeContractFunction({
    contract: PUSD, function: "mint", args: [to, nativeToScVal(FAUCET_PUSD, { type: "i128" })], source: issuer.publicKey(),
  });
  try {
    // Soroban allows one host-function operation per transaction: two transactions.
    const sent = await submit([transfer]);
    const res = await submit([mint], [issuer]);
    console.log(new Date().toISOString(), "faucet", address, sent.hash, res.hash);
    return { ...res, xlmHash: sent.hash };
  } catch (e) {
    fauceted.delete(address);
    throw e;
  }
}

function send(res: ServerResponse, origin: string | undefined, status: number, body: unknown, extra: Record<string, string> = {}) {
  const h: Record<string, string> = { "content-type": "application/json", ...extra };
  if (origin && ORIGINS.includes(origin)) {
    h["access-control-allow-origin"] = origin;
    h["access-control-allow-headers"] = "content-type, x-client-name, x-client-version";
    h["access-control-allow-methods"] = "POST, GET, OPTIONS";
    h["vary"] = "origin";
  }
  res.writeHead(status, h).end(JSON.stringify(body));
}

createServer(async (req, res) => {
  const origin = req.headers.origin;
  const ip = clientIp(req.headers["x-forwarded-for"], req.socket.remoteAddress);
  if (req.method === "OPTIONS") return send(res, origin, 204, {});
  if (req.method === "GET" && req.url === "/health") {
    return send(res, origin, 200, { ok: true, sponsor: sponsor.publicKey(), pool: POOL, accountWasm: ACCOUNT_WASM });
  }
  if (req.method !== "POST") return send(res, origin, 405, { success: false, error: "POST only" });
  try {
    if (paused()) throw new Refused("PAUSED", "the relay is paused right now; read-only pages still work");
    if (!originAllowed(origin, ORIGINS)) throw new Refused("FORBIDDEN", "this origin may not use the relay");
    const route: Route = req.url === "/faucet" ? "faucet" : "relay";
    const body = parseBody(await readBody(req));
    const address = route === "faucet" ? String(body.address ?? "") : undefined;
    await guard(route, ip, address);
    const data = route === "faucet" ? await faucet(address!) : await relay(body);
    send(res, origin, 200, { success: true, data });
  } catch (e) {
    const code = e instanceof Refused ? e.code : "INTERNAL";
    const message = e instanceof Error ? e.message : String(e);
    const retryAfterSec = e instanceof Refused ? e.retryAfterSec : undefined;
    console.warn(new Date().toISOString(), req.url, code, message);
    send(res, origin, statusOf(code), { success: false, code, error: message, message, retryAfterSec },
      retryAfterSec ? { "retry-after": String(retryAfterSec) } : {});
  }
}).listen(PORT, "127.0.0.1", () => console.log(`relay on 127.0.0.1:${PORT}, sponsor ${sponsor.publicKey()}`));
