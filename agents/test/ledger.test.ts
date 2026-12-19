import { test } from "node:test";
import assert from "node:assert/strict";
import { chainProblems, nextPrev, sha256hex, type LoggedRecord } from "../src/ledger.ts";

function append(log: LoggedRecord[], body: Record<string, unknown>) {
  const raw = JSON.stringify({ v: 2, prev: nextPrev(log), ...body });
  log.push({ raw, hash: sha256hex(raw) });
}

test("a log built with nextPrev is one unbroken chain", () => {
  const log: LoggedRecord[] = [];
  for (let i = 0; i < 5; i++) append(log, { cycle: i, decision: i % 2 ? "wait" : "trade 1" });
  assert.equal(JSON.parse(log[0].raw).prev, null);
  assert.deepEqual(chainProblems(log), []);
});

test("dropping a record from the middle breaks the chain at the next one", () => {
  const log: LoggedRecord[] = [];
  for (let i = 0; i < 4; i++) append(log, { cycle: i });
  const cut = [log[0], log[1], log[3]];
  assert.deepEqual(chainProblems(cut), ["record 2: prev " + log[2].hash.slice(0, 12) + "… is not the hash of record 1"]);
});

test("rewriting a record is caught by its own hash", () => {
  const log: LoggedRecord[] = [];
  for (let i = 0; i < 3; i++) append(log, { cycle: i, reason: "edge was positive" });
  log[1] = { ...log[1], raw: log[1].raw.replace("positive", "negative") };
  assert.deepEqual(chainProblems(log), ["record 1: does not hash to its stated value"]);
});

test("reordering is caught", () => {
  const log: LoggedRecord[] = [];
  for (let i = 0; i < 3; i++) append(log, { cycle: i });
  assert.ok(chainProblems([log[0], log[2], log[1]]).length >= 1);
});

test("older v1 records without prev are accepted; the chain starts after them", () => {
  const raw1 = JSON.stringify({ v: 1, cycle: 0 });
  const log: LoggedRecord[] = [{ raw: raw1, hash: sha256hex(raw1) }];
  append(log, { cycle: 1 });
  append(log, { cycle: 2 });
  assert.equal(JSON.parse(log[1].raw).prev, log[0].hash);
  assert.deepEqual(chainProblems(log), []);
});

test("a feed that starts mid-chain is fine at its first record", () => {
  const log: LoggedRecord[] = [];
  for (let i = 0; i < 4; i++) append(log, { cycle: i });
  assert.deepEqual(chainProblems(log.slice(2)), []);
});
