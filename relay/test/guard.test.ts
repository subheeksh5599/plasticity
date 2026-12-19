import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLimits, createMemoryStore, createTxLock, DAY, originAllowed, paused, relayLimits, rulesFor } from "../src/guard.ts";

const T0 = Date.UTC(2026, 11, 19, 12, 0, 0);

test("a rule refuses the request after its limit and says when to retry", async () => {
  const store = createMemoryStore();
  const rules = rulesFor("faucet", "1.2.3.4", "CWALLET", {});
  assert.deepEqual(await checkLimits(store, rules, T0), { limited: false });
  const second = await checkLimits(store, rules, T0 + 1000);
  assert.equal(second.limited, true);
  if (second.limited) {
    assert.equal(second.rule.scope, "address");
    assert.equal(second.retryAfterSec, 12 * 3600 - 1);
  }
});

test("the window resets: the same wallet can be funded again the next day", async () => {
  const store = createMemoryStore();
  const rules = rulesFor("faucet", "1.2.3.4", "CWALLET", {});
  await checkLimits(store, rules, T0);
  assert.equal((await checkLimits(store, rules, T0 + DAY * 1000)).limited, false);
});

test("one IP cannot fund many wallets: the per-IP rule catches new addresses", async () => {
  const store = createMemoryStore();
  let verdict;
  for (let i = 0; i < 5; i++) verdict = await checkLimits(store, rulesFor("faucet", "9.9.9.9", `CW${i}`, {}), T0 + i);
  assert.equal(verdict?.limited, true);
  if (verdict?.limited) assert.equal(verdict.rule.scope, "ip");
});

test("the global daily cap holds across IPs and is read from the environment", async () => {
  const store = createMemoryStore();
  const env = { RELAY_DAILY_CAP: "3" };
  const results = [];
  for (let i = 0; i < 4; i++) results.push(await checkLimits(store, rulesFor("relay", `10.0.0.${i}`, undefined, env), T0 + i));
  assert.deepEqual(results.map((r) => r.limited), [false, false, false, true]);
  const last = results[3];
  if (last.limited) assert.equal(last.rule.scope, "global");
});

test("defaults apply when the environment is empty or invalid", () => {
  assert.equal(relayLimits("relay", {}).global[0], 2000);
  assert.equal(relayLimits("faucet", { RELAY_FAUCET_DAILY_CAP: "nope" }).global[0], 200);
  assert.equal(relayLimits("faucet", { RELAY_FAUCET_DAILY_CAP: "-5" }).global[0], 200);
});

test("relay calls have no per-address rule", () => {
  assert.deepEqual(rulesFor("relay", "1.1.1.1", undefined, {}).map((r) => r.scope), ["ip", "global"]);
});

test("refused attempts still count", async () => {
  const store = createMemoryStore();
  const rules = rulesFor("relay", "1.1.1.1", undefined, {});
  for (let i = 0; i < 25; i++) await checkLimits(store, rules, T0 + i);
  assert.equal((await checkLimits(store, rules, T0 + 30)).limited, true);
});

test("the memory store drops expired windows once full", async () => {
  const store = createMemoryStore({ maxEntries: 2 });
  await store.hit("a", T0 + 10, T0);
  await store.hit("b", T0 + 10, T0);
  assert.equal(await store.hit("c", T0 + 100, T0 + 20), 1);
  assert.equal(await store.hit("a", T0 + 100, T0 + 20), 1, "a expired and was dropped");
});

test("RELAY_PAUSED turns the routes off", () => {
  assert.equal(paused({}), false);
  assert.equal(paused({ RELAY_PAUSED: "1" }), true);
  assert.equal(paused({ RELAY_PAUSED: "TRUE" }), true);
  assert.equal(paused({ RELAY_PAUSED: "0" }), false);
});

test("browser requests must come from an allowed origin", () => {
  const allowed = ["https://plasticity-alpha.vercel.app"];
  assert.equal(originAllowed("https://plasticity-alpha.vercel.app", allowed), true);
  assert.equal(originAllowed("https://evil.example", allowed), false);
  assert.equal(originAllowed(undefined, allowed), true);
});

test("the tx lock runs one call at a time, in order, and survives a failure", async () => {
  const withTxLock = createTxLock();
  const log: string[] = [];
  const job = (name: string, ms: number, fail = false) => () =>
    new Promise<string>((ok, bad) => {
      log.push(`start ${name}`);
      setTimeout(() => { log.push(`end ${name}`); fail ? bad(new Error(name)) : ok(name); }, ms);
    });
  const a = withTxLock(job("a", 30));
  const b = withTxLock(job("b", 5, true));
  const c = withTxLock(job("c", 1));
  assert.equal(await a, "a");
  await assert.rejects(b, /b/);
  assert.equal(await c, "c");
  assert.deepEqual(log, ["start a", "end a", "start b", "end b", "start c", "end c"]);
});
