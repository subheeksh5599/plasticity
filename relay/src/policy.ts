// What the relay is willing to pay for, and how it reads a request. No secrets and no network,
// so `node --test` can load it; server.ts holds the keys and the RPC.
import { Address, xdr } from "@stellar/stellar-sdk";

export const ACCOUNT_WASM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1"; // stellar-accounts v0.8.0
// trading, settling, running the model, and adding or removing liquidity: every call a visitor makes
export const POOL_FNS = new Set(["swap", "settle", "run_model", "infer", "deposit", "withdraw"]);
export const MAX_BODY = 200_000;

/** The contracts calls may go to: the pool, and the token contracts a wallet may transfer from. */
export type Sponsored = { pool: string; tokens: string[] };

export class Refused extends Error {
  code: string;
  retryAfterSec?: number;
  constructor(code: string, message: string, retryAfterSec?: number) {
    super(message);
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

const STATUS: Record<string, number> = { INTERNAL: 500, FORBIDDEN: 403, RATE_LIMITED: 429, PAUSED: 503 };
/** The HTTP status for an error code; any other refusal is the caller's mistake (400). */
export const statusOf = (code: string) => STATUS[code] ?? 400;

/** What the relay is willing to pay for. Throws Refused otherwise. */
export function checkFunc(func: xdr.HostFunction, allowed: Sponsored): string {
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
    if (target === allowed.pool && POOL_FNS.has(fn)) return `pool.${fn}`;
    if (allowed.tokens.includes(target) && fn === "transfer") return `token.transfer`;
    throw new Refused("UNAUTHORIZED", `call ${fn} on ${target.slice(0, 8)}… is not sponsored`);
  }
  throw new Refused("UNAUTHORIZED", `${kind} is not sponsored`);
}

/** A relay body { func, auth } (base64 XDR) checked against the allow-list: the decoded call and
 *  what it is. The relay's own account must never be asked to authorize anything: it only pays. */
export function parseRelayCall(body: { func?: unknown; auth?: unknown }, allowed: Sponsored) {
  if (typeof body.func !== "string" || !Array.isArray(body.auth)) throw new Refused("INVALID_PARAMS", "expected { func, auth }");
  let func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[];
  try {
    func = xdr.HostFunction.fromXdr(body.func, "base64");
    auth = (body.auth as string[]).map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, "base64"));
  } catch {
    throw new Refused("INVALID_XDR", "func or auth is not valid XDR");
  }
  const what = checkFunc(func, allowed);
  for (const a of auth) {
    if (a.credentials.type === "sorobanCredentialsSourceAccount") throw new Refused("UNAUTHORIZED", "source-account auth is not allowed");
  }
  return { func, auth, what };
}

/** A request body as a JSON object. An empty body is {}; anything that is not an object is refused. */
export function parseBody(text: string): Record<string, unknown> {
  let body: unknown;
  try {
    body = JSON.parse(text || "{}");
  } catch {
    throw new Refused("INVALID_PARAMS", "body is not JSON");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new Refused("INVALID_PARAMS", "body must be a JSON object");
  return body as Record<string, unknown>;
}

/** Reads a request body, refusing one over `max` characters. Past the limit the rest is drained,
 *  not kept, so a huge body cannot fill the relay's memory. */
export function readBody(req: NodeJS.ReadableStream, max = MAX_BODY) {
  return new Promise<string>((ok, bad) => {
    let s = "", tooBig = false;
    req.on("data", (c) => {
      if (tooBig) return;
      s += c;
      if (s.length > max) { tooBig = true; s = ""; bad(new Refused("INVALID_PARAMS", "body too large")); }
    });
    req.on("end", () => ok(s));
    req.on("error", bad);
  });
}

/** The visitor's IP: the first address in X-Forwarded-For (set by the proxy in front), else the socket's. */
export function clientIp(forwardedFor: string | string[] | undefined, remoteAddress: string | undefined) {
  return String(forwardedFor ?? remoteAddress ?? "").split(",")[0].trim();
}
