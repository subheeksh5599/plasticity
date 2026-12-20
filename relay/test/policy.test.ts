import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { Address, Contract, Keypair, Operation, xdr } from "@stellar/stellar-sdk";
import deployment from "../../deployments.testnet.json" with { type: "json" };
import { ACCOUNT_WASM, MAX_BODY, POOL_FNS, Refused, checkFunc, clientIp, parseBody, parseRelayCall, readBody, statusOf, type Sponsored } from "../src/policy.ts";

const POOL = deployment.pool;
const XLM = deployment.tokenA.contract;
const PUSD = deployment.tokenB.contract;
const ALLOWED: Sponsored = { pool: POOL, tokens: [XLM, PUSD] };

/** The host function of a contract call, as the kit would send it. */
const invoke = (contract: string, fn: string) =>
  ((new Contract(contract).call(fn) as any).body.invokeHostFunctionOp.hostFunction) as xdr.HostFunction;

/** A CreateContractV2 host function deploying `hash` from a fresh deployer. */
const createWasm = (hash: Buffer) =>
  ((Operation.createCustomContract({ address: Address.fromString(Keypair.random().publicKey()), wasmHash: hash }) as any)
    .body.invokeHostFunctionOp.hostFunction) as xdr.HostFunction;

const authEntry = (fn: xdr.HostFunction, sourceAccount: boolean) => {
  const rootInvocation = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn((fn as any).invokeContract),
    subInvocations: [],
  });
  const credentials = sourceAccount
    ? xdr.SorobanCredentials.sorobanCredentialsSourceAccount()
    : xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
      address: Address.fromString(Keypair.random().publicKey()).toScAddress(),
      nonce: 7n as any,
      signatureExpirationLedger: 100,
      signature: xdr.ScVal.scvVoid(),
    }));
  return new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation });
};

const b64 = (v: { toXdr(f: "base64"): string }) => v.toXdr("base64");

/** Runs `f` and returns the Refused it throws. */
function refusal(f: () => unknown): Refused {
  try {
    f();
  } catch (e) {
    assert.ok(e instanceof Refused, `expected a Refused, got ${e}`);
    return e;
  }
  assert.fail("expected a refusal");
}

test("every pool function a visitor uses is sponsored, by name", () => {
  for (const fn of ["swap", "settle", "run_model", "infer", "deposit", "withdraw"]) {
    assert.equal(checkFunc(invoke(POOL, fn), ALLOWED), `pool.${fn}`);
  }
  assert.equal(POOL_FNS.size, 6, "no other pool function slipped into the list");
});

test("pool functions outside the list are refused, including near-misses of allowed names", () => {
  for (const fn of ["upgrade", "set_admin", "init", "transfer", "Swap", "swap_", "settle_all", "deposit2"]) {
    const r = refusal(() => checkFunc(invoke(POOL, fn), ALLOWED));
    assert.equal(r.code, "UNAUTHORIZED", fn);
    assert.match(r.message, new RegExp(`call ${fn} on ${POOL.slice(0, 8)}`));
  }
});

test("token transfers are sponsored on XLM and PUSD only, and no other token function", () => {
  assert.equal(checkFunc(invoke(XLM, "transfer"), ALLOWED), "token.transfer");
  assert.equal(checkFunc(invoke(PUSD, "transfer"), ALLOWED), "token.transfer");
  for (const fn of ["mint", "approve", "burn", "transfer_from", "set_admin", "clawback"]) {
    assert.equal(refusal(() => checkFunc(invoke(PUSD, fn), ALLOWED)).code, "UNAUTHORIZED", fn);
  }
});

test("an allowed function name on any other contract is refused", () => {
  const other = [deployment.pool9.contract, deployment.router.contract, deployment.guard.contract, deployment.oracle.contract];
  for (const id of other) {
    assert.equal(refusal(() => checkFunc(invoke(id, "swap"), ALLOWED)).code, "UNAUTHORIZED", id);
    assert.equal(refusal(() => checkFunc(invoke(id, "transfer"), ALLOWED)).code, "UNAUTHORIZED", id);
  }
});

test("creating a contract is sponsored only for the smart-account WASM", () => {
  assert.equal(checkFunc(createWasm(Buffer.from(ACCOUNT_WASM, "hex")), ALLOWED), "create smart wallet");
  const wrong = Buffer.from(ACCOUNT_WASM, "hex");
  wrong[31] ^= 1; // one bit off
  const r = refusal(() => checkFunc(createWasm(wrong), ALLOWED));
  assert.equal(r.code, "UNAUTHORIZED");
  assert.match(r.message, /^wasm c514d35ea67e… is not the smart-account build$/);
});

test("a Stellar asset contract, a WASM upload and the old CreateContract are refused", () => {
  const wasm = createWasm(Buffer.from(ACCOUNT_WASM, "hex")) as any;
  const asset = xdr.HostFunction.hostFunctionTypeCreateContractV2(new xdr.CreateContractArgsV2({
    contractIdPreimage: wasm.createContractV2.contractIdPreimage,
    executable: xdr.ContractExecutable.contractExecutableStellarAsset(),
    constructorArgs: [],
  }));
  assert.match(refusal(() => checkFunc(asset, ALLOWED)).message, /only smart-wallet deployments/);
  const upload = xdr.HostFunction.hostFunctionTypeUploadContractWasm(Buffer.from("\0asm"));
  assert.match(refusal(() => checkFunc(upload, ALLOWED)).message, /hostFunctionTypeUploadContractWasm is not sponsored/);
  const v1 = xdr.HostFunction.hostFunctionTypeCreateContract(new xdr.CreateContractArgs({
    contractIdPreimage: wasm.createContractV2.contractIdPreimage,
    executable: wasm.createContractV2.executable,
  }));
  assert.match(refusal(() => checkFunc(v1, ALLOWED)).message, /hostFunctionTypeCreateContract is not sponsored/);
});

test("the relay accepts the WASM hash the console deploys wallets with", () => {
  const passkey = readFileSync(new URL("../../dashboard/src/lib/passkey.ts", import.meta.url), "utf8");
  assert.equal(passkey.match(/ACCOUNT_WASM = "([0-9a-f]{64})"/)?.[1], ACCOUNT_WASM);
});

test("a relay body must be { func: string, auth: array }", () => {
  const func = b64(invoke(POOL, "swap"));
  for (const body of [{}, { func }, { auth: [] }, { func: 1, auth: [] }, { func, auth: "AAAA" }, { func, auth: {} }, { func: null, auth: [] }]) {
    const r = refusal(() => parseRelayCall(body, ALLOWED));
    assert.equal(r.code, "INVALID_PARAMS", JSON.stringify(body));
    assert.equal(statusOf(r.code), 400);
  }
});

test("XDR that does not decode is refused before the allow-list", () => {
  const func = b64(invoke(POOL, "swap"));
  for (const body of [{ func: "not base64 xdr", auth: [] }, { func: "", auth: [] }, { func: func.slice(0, 20), auth: [] }, { func, auth: ["AAAA"] }, { func, auth: [42] }]) {
    assert.equal(refusal(() => parseRelayCall(body, ALLOWED)).code, "INVALID_XDR", JSON.stringify(body).slice(0, 60));
  }
});

test("a sponsored call decodes to the same call, with its address-signed auth", () => {
  const fn = invoke(POOL, "swap");
  const got = parseRelayCall({ func: b64(fn), auth: [b64(authEntry(fn, false))] }, ALLOWED);
  assert.equal(got.what, "pool.swap");
  assert.equal(got.auth.length, 1);
  assert.equal(b64(got.func as any), b64(fn as any));
  assert.equal(parseRelayCall({ func: b64(fn), auth: [] }, ALLOWED).what, "pool.swap", "no auth entries is fine too");
});

test("source-account auth is refused even on an allowed call: the sponsor never authorizes", () => {
  const fn = invoke(POOL, "settle");
  const ok = authEntry(fn, false), bad = authEntry(fn, true);
  for (const auth of [[bad], [ok, bad], [bad, ok]]) {
    const r = refusal(() => parseRelayCall({ func: b64(fn), auth: auth.map(b64) }, ALLOWED));
    assert.equal(r.code, "UNAUTHORIZED");
    assert.match(r.message, /source-account auth/);
  }
});

test("a body is a JSON object; anything else is the caller's mistake", () => {
  assert.deepEqual(parseBody(""), {});
  assert.deepEqual(parseBody('{"address":"C1"}'), { address: "C1" });
  for (const text of ["{bad", "undefined", "{'a':1}"]) assert.match(refusal(() => parseBody(text)).message, /not JSON/, text);
  // these parse as JSON but are not objects: before, `null` crashed the handler into a 500
  for (const text of ["null", "[]", "42", '"text"', "true"]) {
    const r = refusal(() => parseBody(text));
    assert.equal(r.code, "INVALID_PARAMS", text);
    assert.match(r.message, /JSON object/);
  }
});

test("readBody joins the chunks and accepts a body of exactly the limit", async () => {
  assert.equal(await readBody(Readable.from(["{\"a\":", "1}"])), '{"a":1}');
  assert.equal(await readBody(Readable.from([])), "");
  assert.equal((await readBody(Readable.from(["x".repeat(MAX_BODY)]))).length, MAX_BODY);
});

test("readBody refuses one character over the limit, whatever follows it", async () => {
  const chunks = ["x".repeat(MAX_BODY), "y", "z".repeat(1000)];
  await assert.rejects(readBody(Readable.from(chunks)), (e: unknown) => e instanceof Refused && e.code === "INVALID_PARAMS" && /too large/.test(e.message));
  await assert.rejects(readBody(Readable.from(["abcdef"]), 5), /too large/);
});

test("readBody passes a stream error on", async () => {
  const s = new Readable({ read() { this.destroy(new Error("socket hang up")); } });
  await assert.rejects(readBody(s), /socket hang up/);
});

test("the client IP is the first X-Forwarded-For entry, else the socket's", () => {
  assert.equal(clientIp("203.0.113.9, 10.0.0.1", "127.0.0.1"), "203.0.113.9");
  assert.equal(clientIp("  198.51.100.4  ", "127.0.0.1"), "198.51.100.4");
  assert.equal(clientIp(["203.0.113.9", "10.0.0.1"], "127.0.0.1"), "203.0.113.9");
  assert.equal(clientIp(undefined, "::ffff:127.0.0.1"), "::ffff:127.0.0.1");
  assert.equal(clientIp(undefined, undefined), "");
});

test("each refusal maps to its HTTP status", () => {
  assert.deepEqual(
    ["PAUSED", "FORBIDDEN", "RATE_LIMITED", "INTERNAL", "UNAUTHORIZED", "INVALID_XDR", "INVALID_PARAMS", "SIMULATION_FAILED", "ONCHAIN_FAILED", "TIMEOUT"].map(statusOf),
    [503, 403, 429, 500, 400, 400, 400, 400, 400, 400],
  );
});
