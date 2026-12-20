import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { scValToNative } from "@stellar/stellar-sdk";
import { ContractError, i128, POOL_ERRORS, u32, withRetry } from "../src/chain.ts";

test("POOL_ERRORS names every pool error exactly as contracts/pool declares it", () => {
  const src = readFileSync(new URL("../../contracts/pool/src/lib.rs", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("pub enum Error {"));
  const declared = Object.fromEntries([...body.slice(0, body.indexOf("}")).matchAll(/(\w+) = (\d+),/g)].map((m) => [Number(m[2]), m[1]]));
  assert.ok(Object.keys(declared).length >= 12);
  assert.deepEqual(POOL_ERRORS, declared);
  assert.equal(POOL_ERRORS[12], "NoMaturityPrice");
});

test("a simulation's contract error becomes the error's name and number", () => {
  const raw = "HostError: Error(Contract, #12)\n\nEvent log (newest first):\n   0: [Diagnostic Event] ...";
  const e = new ContractError(raw);
  assert.equal(e.code, 12);
  assert.equal(e.message, "NoMaturityPrice (#12)");
  assert.equal(new ContractError("HostError: Error(Contract, #4)").message, "Slippage (#4)");
  assert.equal(new ContractError("Error(Contract, #99)").message, "contract error (#99)", "an unknown code still says its number");
});

test("an error that is not a contract error keeps its first line, cut to 300 characters", () => {
  const e = new ContractError("HostError: Error(WasmVm, InvalidAction)\nmore detail");
  assert.equal(e.code, null);
  assert.equal(e.message, "HostError: Error(WasmVm, InvalidAction)");
  assert.equal(new ContractError("x".repeat(500)).message.length, 300);
  assert.equal(new ContractError("Error(Contract, #)").code, null, "no number, no code");
});

test("i128 and u32 encode their whole ranges and refuse values outside them", () => {
  const max = 2n ** 127n - 1n, min = -(2n ** 127n);
  for (const v of [0n, 1n, -1n, max, min]) assert.equal(scValToNative(i128(v)), v);
  assert.throws(() => i128(max + 1n));
  assert.equal(scValToNative(u32(0)), 0);
  assert.equal(scValToNative(u32(4_294_967_295)), 4_294_967_295);
  assert.throws(() => u32(-1));
  assert.throws(() => u32(2 ** 32));
});

test("withRetry retries a rate limit and returns the next answer", async () => {
  let calls = 0;
  const got = await withRetry(async () => {
    if (++calls === 1) throw new Error("Request failed with status code 429");
    return "ok";
  });
  assert.equal(got, "ok");
  assert.equal(calls, 2);
});

test("withRetry gives up at once on an error that retrying cannot fix", async () => {
  let calls = 0;
  await assert.rejects(withRetry(async () => { calls++; throw new Error("HostError: Error(Contract, #7)"); }), /#7/);
  assert.equal(calls, 1);
});

test("withRetry times out a call that never answers and tries again", async () => {
  let calls = 0;
  const got = await withRetry(() => (++calls === 1 ? new Promise<string>(() => {}) : Promise.resolve("second")), 30);
  assert.equal(got, "second");
  assert.equal(calls, 2);
});
