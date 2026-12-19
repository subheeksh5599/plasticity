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
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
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

const PASSPHRASE = Networks.TESTNET;
const server = new rpc.Server(process.env.RPC_URL ?? "https://soroban-testnet.stellar.org");
const sponsor = Keypair.fromSecret(process.env.SPONSOR_SECRET!);
const issuer = Keypair.fromSecret(process.env.ISSUER_SECRET!);
const PORT = Number(process.env.PORT ?? 8798);
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? "https://plasticity-alpha.vercel.app,http://127.0.0.1:4310,http://localhost:4310").split(",");
export const ACCOUNT_WASM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1"; // stellar-accounts v0.8.0
const POOL = deployment.pool;
const XLM = deployment.tokenA.contract;
const PUSD = deployment.tokenB.contract;
// trading, settling, running the model, and adding or removing liquidity: every call a visitor makes
const POOL_FNS = new Set(["swap", "settle", "run_model", "infer", "deposit", "withdraw"]);
const FAUCET_XLM = 200n * 10_000_000n;
const FAUCET_PUSD = 2_000n * 10_000_000n;

const fauceted = new Set<string>();
const limits = createMemoryStore();
// Every transaction is signed by the one sponsor account: build and send them one at a time,
// or two requests read the same sequence number and one fails on chain.
const withTxLock = createTxLock();

class Refused extends Error {
  constructor(public code: string, message: string, public retryAfterSec?: number) { super(message); }
}

const STATUS: Record<string, number> = { INTERNAL: 500, FORBIDDEN: 403, RATE_LIMITED: 429, PAUSED: 503 };

async function guard(route: Route, ip: string, address?: string) {
  const v = await checkLimits(limits, rulesFor(route, ip, address));
  if (!v.limited) return;
  const msg = v.rule.scope === "global"
    ? "the relay has reached today's limit, try again tomorrow"
    : "too many requests from this wallet or network, try again later";
  throw new Refused("RATE_LIMITED", msg, v.retryAfterSec);
}

/** What the relay is willing to pay for. Throws Refused otherwise. */
export function checkFunc(func: xdr.HostFunction): string {
  const kind = func.type;
  if (func.type === "hostFunctionTypeCreateContractV2") {
    const exe = func.createContractV2.executable;
    if (exe.type !== "contractExecutableWasm") throw new Refused("UNAUTHORIZED", "only smart-wallet deployments are sponsored");
    const hash = Buffer.from(exe.wasmHash.toBytes()).toString("hex");
    if (hash !== ACCOUNT_WASM) throw new Refused("UNAUTHORIZED", `wasm ${hash.slice(0, 12)}… is not the smart-account build`);
    return "create smart wallet";
  }
  if (func.type === "hostFunctionTypeInvokeContract") {
    const call = func.invokeContract;
    const target = Address.fromScAddress(call.contractAddress).toString();
    const fn = call.functionName.toString();
    if (target === POOL && POOL_FNS.has(fn)) return `pool.${fn}`;
    if ((target === XLM || target === PUSD) && fn === "transfer") return `token.transfer`;
    throw new Refused("UNAUTHORIZED", `call ${fn} on ${target.slice(0, 8)}… is not sponsored`);
  }
  throw new Refused("UNAUTHORIZED", `${kind} is not sponsored`);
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

async function relay(body: { func?: string; auth?: string[] }) {
  if (typeof body.func !== "string" || !Array.isArray(body.auth)) throw new Refused("INVALID_PARAMS", "expected { func, auth }");
  let func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[];
  try {
    func = xdr.HostFunction.fromXdr(body.func, "base64");
    auth = body.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, "base64"));
  } catch {
    throw new Refused("INVALID_XDR", "func or auth is not valid XDR");
  }
  const what = checkFunc(func);
  // The relay's own account must never be asked to authorize anything: it only pays the fee.
  for (const a of auth) {
    if (a.credentials.type === "sorobanCredentialsSourceAccount") throw new Refused("UNAUTHORIZED", "source-account auth is not allowed");
  }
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

const readBody = (req: IncomingMessage) =>
  new Promise<string>((ok, bad) => {
    let s = "";
    req.on("data", (c) => { s += c; if (s.length > 200_000) bad(new Refused("INVALID_PARAMS", "body too large")); });
    req.on("end", () => ok(s));
    req.on("error", bad);
  });

createServer(async (req, res) => {
  const origin = req.headers.origin;
  const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",")[0].trim();
  if (req.method === "OPTIONS") return send(res, origin, 204, {});
  if (req.method === "GET" && req.url === "/health") {
    return send(res, origin, 200, { ok: true, sponsor: sponsor.publicKey(), pool: POOL, accountWasm: ACCOUNT_WASM });
  }
  if (req.method !== "POST") return send(res, origin, 405, { success: false, error: "POST only" });
  try {
    if (paused()) throw new Refused("PAUSED", "the relay is paused right now; read-only pages still work");
    if (!originAllowed(origin, ORIGINS)) throw new Refused("FORBIDDEN", "this origin may not use the relay");
    const route: Route = req.url === "/faucet" ? "faucet" : "relay";
    let body: Record<string, unknown>;
    try {
      body = JSON.parse((await readBody(req)) || "{}");
    } catch (e) {
      throw e instanceof Refused ? e : new Refused("INVALID_PARAMS", "body is not JSON");
    }
    const address = route === "faucet" ? String(body.address ?? "") : undefined;
    await guard(route, ip, address);
    const data = route === "faucet" ? await faucet(address!) : await relay(body as { func?: string; auth?: string[] });
    send(res, origin, 200, { success: true, data });
  } catch (e) {
    const code = e instanceof Refused ? e.code : "INTERNAL";
    const message = e instanceof Error ? e.message : String(e);
    const retryAfterSec = e instanceof Refused ? e.retryAfterSec : undefined;
    console.warn(new Date().toISOString(), req.url, code, message);
    send(res, origin, STATUS[code] ?? 400, { success: false, code, error: message, message, retryAfterSec },
      retryAfterSec ? { "retry-after": String(retryAfterSec) } : {});
  }
}).listen(PORT, "127.0.0.1", () => console.log(`relay on 127.0.0.1:${PORT}, sponsor ${sponsor.publicKey()}`));
