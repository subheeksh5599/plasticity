// Xork's last fallback in the browser: with a stand-in for the chain read, every kind of question
// gets a plain answer, and a read that fails becomes a sentence, never an error.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Address, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { chainAnswer, readsFor, type Reader } from "../src/lib/chain-answer.ts";
import { deployment } from "../src/lib/deployment.ts";

const ME = "GA7CXALSR3HBKLFZPGDW4VSXDWCI5BYZZGZT7UDUD3B4ONDEVUIVGQTE";
const QUOTE = { amount_out: 1_234_567n, fee_bps: 41, score: 22 };
const ANSWERS: Record<string, unknown> = {
  quote: QUOTE,
  price: [12_000_000_000_000n, 12_100_000_000_000n],
  trades: 5792n,
  net: { bias: -3, steps: 7 },
};

/** A stand-in for `read`: answers from ANSWERS and records every call. */
function stub(fail: (method: string) => unknown = () => undefined) {
  const calls: { method: string; args: xdr.ScVal[] }[] = [];
  const reader: Reader = async <T,>(method: string, ...args: xdr.ScVal[]) => {
    calls.push({ method, args });
    const err = fail(method);
    if (err !== undefined) throw err;
    return ANSWERS[method] as T;
  };
  return { reader, calls };
}

const PREFIX = "My language model is busy, so here is a direct read from the chain. ";

test("readsFor picks the reads each kind of question needs", () => {
  assert.deepEqual(readsFor("what fee for 50 XLM?"), { quote: 50, market: false, network: false, recent: false });
  assert.deepEqual(readsFor("what's the fee?"), { quote: 100, market: false, network: false, recent: false }, "no size: 100 XLM");
  assert.deepEqual(readsFor("what does it cost to swap 1,250.5 lumens"), { quote: 1250.5, market: false, network: false, recent: false });
  assert.deepEqual(readsFor("how far is the pool from Reflector?"), { quote: null, market: true, network: false, recent: false });
  assert.deepEqual(readsFor("how many learning steps has the neural network taken"), { quote: null, market: true, network: true, recent: false });
  assert.deepEqual(readsFor("were the latest trades toxic?"), { quote: 100, market: false, network: false, recent: true }, "'trades' also asks for a quote");
  assert.deepEqual(readsFor(""), { quote: null, market: true, network: false, recent: false }, "anything else: the market");
});

test("a fee question asks the pool for a quote at that size from the LP's address, and says it plainly", async () => {
  const { reader, calls } = stub();
  const a = await chainAnswer("what fee would 50 xlm pay?", null, [], reader);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "quote");
  const [trader, token, amount] = calls[0].args.map((v) => scValToNative(v));
  assert.deepEqual([trader, token, amount], [deployment.lp, deployment.tokenA.contract, 500_000_000n]);
  assert.equal(a.reply, PREFIX + "Right now the network would charge 41 bps (score 22) to sell 50 XLM; you would receive 0.1235 PUSD.");
  assert.deepEqual(a.tools, [{ name: "quote", args: { sell_xlm: 50, trader: deployment.lp }, result: QUOTE }]);
  assert.equal(a.model, "no model (direct chain read)");
});

test("with a wallet connected the quote is for the visitor's own address", async () => {
  const { reader, calls } = stub();
  const a = await chainAnswer("quote 10 xlm", ME, [], reader);
  assert.equal(Address.fromScVal(calls[0].args[0]).toString(), ME);
  assert.match(a.reply, /to sell 10 XLM from your wallet;/);
});

test("a price question reads the pool and oracle prices and the gap between them", async () => {
  const { reader, calls } = stub();
  const a = await chainAnswer("how far is the pool price from the oracle?", null, [], reader);
  assert.deepEqual(calls.map((c) => c.method).sort(), ["price", "trades"]);
  assert.equal(a.reply, PREFIX + "The pool prices XLM at 0.12000 PUSD and Reflector at 0.12100, a gap of 83 bps; 5792 trades so far.");
});

test("a network question reads the learned layer", async () => {
  const { reader } = stub();
  const a = await chainAnswer("how many learning steps so far", null, [], reader);
  assert.match(a.reply, /its output layer has taken 7 learning steps on chain \(bias -3\)\.$/);
  assert.deepEqual(a.tools.map((t) => t.name), ["market", "network"]);
});

test("recent trades come from the page's own list, at most five, and only when there are some", async () => {
  const recent = Array.from({ length: 7 }, (_, i) => ({ id: i + 1, fee_bps: 30 + i, settled: i % 2 ? "toxic" : "benign" }));
  const { reader } = stub();
  const a = await chainAnswer("were the latest trades toxic?", null, recent, reader);
  assert.match(a.reply, /Latest trades: #1, 30 bps, benign; #2, 31 bps, toxic; #3, 32 bps, benign; #4, 33 bps, toxic; #5, 34 bps, benign\.$/);
  assert.equal((a.tools.find((t) => t.name === "recent_trades")!.result as unknown[]).length, 5);
  const none = await chainAnswer("were the latest trades toxic?", null, [], stub().reader);
  assert.equal(none.tools.some((t) => t.name === "recent_trades"), false);
});

test("every read failing still gives a plain answer for each question type", async () => {
  const { reader } = stub(() => new Error("timeout"));
  for (const q of ["what fee for 50 xlm and how many learning steps, and the price vs the oracle?", "hello", "network weights", "fee"]) {
    const a = await chainAnswer(q, null, [], reader);
    assert.ok(a.reply.startsWith(PREFIX), q);
    assert.deepEqual(a.tools, [], q);
    assert.match(a.reply, /I could not read/, q);
  }
  const all = await chainAnswer("what fee for 50 xlm and how many learning steps, and the price vs the oracle?", null, [], reader);
  assert.equal(all.reply, PREFIX + "I could not read a quote: timeout. I could not read the pool's prices: timeout. I could not read the network: timeout.");
});

test("a read that throws something other than an Error is still said plainly", async () => {
  const { reader } = stub(() => "socket closed");
  const a = await chainAnswer("how many learning steps", null, [], reader);
  assert.match(a.reply, /I could not read the network: socket closed\./);
});

test("a size too large to price does not throw", async () => {
  const { reader, calls } = stub();
  const a = await chainAnswer(`what fee for ${"9".repeat(400)} xlm`, null, [], reader);
  assert.match(a.reply, /I could not read a quote: /);
  assert.equal(calls.length, 0, "no read was sent");
  const huge = await chainAnswer("what fee for 99999999999999999999999999999999 xlm", null, [], stub().reader);
  assert.match(huge.reply, /I could not read a quote: /, "above i128 the encoding refuses, inside the same guard");
});
