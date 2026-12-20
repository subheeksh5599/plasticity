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

const MIN = 60_000;

test("relay calls: exactly 20 a minute from one IP pass, the 21st is refused until the minute ends", async () => {
  const store = createMemoryStore();
  const rules = rulesFor("relay", "5.5.5.5", undefined, {});
  const verdicts = [];
  for (let i = 0; i < 21; i++) verdicts.push(await checkLimits(store, rules, T0 + 59_000 + i));
  assert.deepEqual(verdicts.map((v) => v.limited), [...Array(20).fill(false), true]);
  const last = verdicts[20];
  if (last.limited) {
    assert.equal(last.rule.scope, "ip");
    assert.equal(last.retryAfterSec, 1, "1 s left in the minute");
  }
  assert.equal((await checkLimits(store, rules, T0 + MIN)).limited, false, "a new minute starts a new count");
});

test("retry-after is never 0, even in the window's last millisecond", async () => {
  const store = createMemoryStore();
  const rules = rulesFor("relay", "5.5.5.6", undefined, { RELAY_DAILY_CAP: "0" });
  const v = await checkLimits(store, rules, T0 + MIN - 1);
  assert.equal(v.limited, true);
  if (v.limited) assert.equal(v.retryAfterSec, Math.ceil((Date.UTC(2026, 11, 20) - (T0 + MIN - 1)) / 1000));
  const store2 = createMemoryStore();
  const edge = await checkLimits(store2, rulesFor("relay", "5.5.5.7", undefined, { RELAY_DAILY_CAP: "0" }), Date.UTC(2026, 11, 20) - 1);
  if (edge.limited) assert.equal(edge.retryAfterSec, 1);
});

test("a daily cap of 0 switches a route off without touching the other", async () => {
  const store = createMemoryStore();
  const off = await checkLimits(store, rulesFor("relay", "1.1.1.1", undefined, { RELAY_DAILY_CAP: "0" }), T0);
  assert.equal(off.limited, true);
  if (off.limited) assert.equal(off.rule.scope, "global");
  assert.equal((await checkLimits(store, rulesFor("faucet", "1.1.1.1", "CW", { RELAY_DAILY_CAP: "0" }), T0)).limited, false);
});

test("the faucet allows exactly 4 wallets per IP a day; the 5th is refused", async () => {
  const store = createMemoryStore();
  const got = [];
  for (let i = 0; i < 5; i++) got.push((await checkLimits(store, rulesFor("faucet", "8.8.8.8", `CW${i}`, {}), T0 + i)).limited);
  assert.deepEqual(got, [false, false, false, false, true]);
});

test("a wallet refused by its own rule does not use up its IP's allowance", async () => {
  const store = createMemoryStore();
  for (let i = 0; i < 10; i++) await checkLimits(store, rulesFor("faucet", "7.7.7.7", "CSAME", {}), T0 + i);
  // CSAME was counted once against the IP; three more wallets fit under the IP's 4
  const more = [];
  for (let i = 0; i < 4; i++) more.push((await checkLimits(store, rulesFor("faucet", "7.7.7.7", `CNEW${i}`, {}), T0 + 100 + i)).limited);
  assert.deepEqual(more, [false, false, false, true]);
});

test("the faucet's global cap counts across IPs and wallets at its exact limit", async () => {
  const store = createMemoryStore();
  const env = { RELAY_FAUCET_DAILY_CAP: "3" };
  const got = [];
  for (let i = 0; i < 4; i++) got.push(await checkLimits(store, rulesFor("faucet", `10.1.0.${i}`, `CW${i}`, env), T0 + i));
  assert.deepEqual(got.map((v) => v.limited), [false, false, false, true]);
  if (got[3].limited) assert.equal(got[3].rule.scope, "global");
});

test("days are fixed UTC windows: the same wallet can be funded at 23:59:59 and again at midnight", async () => {
  const store = createMemoryStore();
  const midnight = Date.UTC(2026, 11, 20);
  const rules = rulesFor("faucet", "2.2.2.2", "CWALLET", {});
  assert.equal((await checkLimits(store, rules, midnight - 1000)).limited, false);
  const again = await checkLimits(store, rules, midnight - 500);
  assert.equal(again.limited, true);
  if (again.limited) assert.equal(again.retryAfterSec, 1);
  assert.equal((await checkLimits(store, rules, midnight)).limited, false);
});

test("the faucet and relay routes keep separate counts for the same IP", async () => {
  const store = createMemoryStore();
  for (let i = 0; i < 20; i++) await checkLimits(store, rulesFor("relay", "3.3.3.3", undefined, {}), T0 + i);
  assert.equal((await checkLimits(store, rulesFor("faucet", "3.3.3.3", "CW", {}), T0 + 30)).limited, false);
  assert.equal((await checkLimits(store, rulesFor("relay", "3.3.3.3", undefined, {}), T0 + 31)).limited, true);
});

test("a faucet request naming no wallet gets no per-wallet rule, and relay calls ignore one", () => {
  assert.deepEqual(rulesFor("faucet", "1.1.1.1", "", {}).map((r) => r.scope), ["ip", "global"]);
  assert.deepEqual(rulesFor("relay", "1.1.1.1", "CWALLET", {}).map((r) => r.scope), ["ip", "global"]);
  assert.deepEqual(rulesFor("faucet", "1.1.1.1", "CWALLET", {}).map((r) => [r.key, r.limit, r.windowSec]), [
    ["faucet:addr:CWALLET", 1, DAY], ["faucet:ip:1.1.1.1", 4, DAY], ["faucet:all", 200, DAY],
  ]);
});

test("the memory store keeps counting live windows even when it is full", async () => {
  const store = createMemoryStore({ maxEntries: 2 });
  await store.hit("a", T0 + 1000, T0);
  await store.hit("b", T0 + 1000, T0);
  await store.hit("c", T0 + 1000, T0 + 1);
  assert.equal(await store.hit("a", T0 + 1000, T0 + 2), 2, "nothing expired, so nothing was dropped");
  assert.equal(await store.hit("a", T0 + 2000, T0 + 1000), 1, "at its expiry time the window is over");
});

test("RELAY_PAUSED takes only 1 or true, in any case", () => {
  for (const v of ["1", "true", "True", "TRUE"]) assert.equal(paused({ RELAY_PAUSED: v }), true, v);
  for (const v of ["", "0", "false", "yes", "on", " 1", "2"]) assert.equal(paused({ RELAY_PAUSED: v }), false, JSON.stringify(v));
});

test("origins must match exactly: scheme, host, port and no trailing slash", () => {
  const allowed = ["https://plasticity-alpha.vercel.app", "http://127.0.0.1:4310"];
  for (const o of ["http://plasticity-alpha.vercel.app", "https://plasticity-alpha.vercel.app/", "https://PLASTICITY-alpha.vercel.app",
    "https://plasticity-alpha.vercel.app.evil.example", "http://127.0.0.1:4311", "http://localhost:4310", "null", ""]) {
    assert.equal(originAllowed(o, allowed), false, o);
  }
  assert.equal(originAllowed("http://127.0.0.1:4310", allowed), true);
  assert.equal(originAllowed("https://plasticity-alpha.vercel.app", []), false, "an empty list allows no browser");
});

test("the tx lock never runs two calls at once under a burst, and returns each call's own result", async () => {
  const withTxLock = createTxLock();
  let inFlight = 0, most = 0;
  const order: number[] = [];
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    withTxLock(async () => {
      inFlight++; most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, (i * 7) % 5));
      order.push(i);
      inFlight--;
      return `tx${i}`;
    }),
  ));
  assert.equal(most, 1);
  assert.deepEqual(order, [...Array(12).keys()]);
  assert.deepEqual(results, Array.from({ length: 12 }, (_, i) => `tx${i}`));
});

test("a call that throws before returning a promise is rejected without blocking the next", async () => {
  const withTxLock = createTxLock();
  const bad = withTxLock((): Promise<number> => { throw new Error("bad sequence"); });
  const good = withTxLock(async () => 1);
  await assert.rejects(bad, /bad sequence/);
  assert.equal(await good, 1);
});
