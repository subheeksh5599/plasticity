import { test } from "node:test";
import assert from "node:assert/strict";
import { directAnswer, toolsFor } from "../src/xork.ts";

test("with no language model, a fee question for a size gets a live quote at that size", () => {
  assert.deepEqual(toolsFor("what fee would a 500 XLM trade pay right now?"), [{ name: "quote", args: { side: "sell_xlm", size_xlm: 500 } }]);
  assert.deepEqual(toolsFor("if I buy 25 xlm what do I pay")[0], { name: "quote", args: { side: "buy_xlm", size_xlm: 25 } });
});

test("other questions get the reads they name, and anything else gets the pool and the network", () => {
  assert.deepEqual(toolsFor("how far is the pool from Reflector?").map((t) => t.name), ["market"]);
  assert.deepEqual(toolsFor("show me the latest trades").map((t) => t.name), ["recent_trades"]);
  assert.deepEqual(toolsFor("how many learning steps has it taken").map((t) => t.name), ["network"]);
  assert.deepEqual(toolsFor("how is the AI trader doing").map((t) => t.name), ["ai_trader"]);
  assert.deepEqual(toolsFor("hello").map((t) => t.name), ["market", "network"]);
});

test("sizes in lumens and with decimals are read, and the side defaults to selling XLM", () => {
  assert.deepEqual(toolsFor("quote 12.5 lumens"), [{ name: "quote", args: { side: "sell_xlm", size_xlm: 12.5 } }]);
  assert.deepEqual(toolsFor("What would 1 LUMEN cost?")[0], { name: "quote", args: { side: "sell_xlm", size_xlm: 1 } });
  assert.deepEqual(toolsFor("BUY 300XLM")[0], { name: "quote", args: { side: "buy_xlm", size_xlm: 300 } });
  assert.deepEqual(toolsFor("what's the fee?")[0], { name: "quote", args: { side: "sell_xlm", size_xlm: 10 } }, "no size: 10 XLM");
});

test("a number without a unit, or a word that only contains a keyword, asks for no quote", () => {
  assert.deepEqual(toolsFor("500").map((t) => t.name), ["market", "network"]);
  assert.deepEqual(toolsFor("tell me about payments").map((t) => t.name), ["market", "network"], "'payments' is not 'pay'");
  assert.equal(toolsFor("is 20 xlmx a thing").some((t) => t.name === "quote"), false);
});

test("one question can need several reads, in a fixed order", () => {
  assert.deepEqual(toolsFor("what fee for 50 xlm, and how far is the price from the oracle, and how many learning steps?").map((t) => t.name), ["quote", "market", "network"]);
  assert.deepEqual(toolsFor("were the latest trades toxic, and what is the pool's liquidity").map((t) => t.name), ["market", "recent_trades"]);
});

test("questions about the AI trader's trades go to the AI trader, not the pool's trade list", () => {
  assert.deepEqual(toolsFor("show the AI trader's latest trades").map((t) => t.name), ["ai_trader"]);
  assert.deepEqual(toolsFor("is the agent winning?").map((t) => t.name), ["ai_trader"]);
  assert.deepEqual(toolsFor("what does the LLM think?").map((t) => t.name), ["ai_trader"]);
});

test("empty and punctuation-only questions get the default reads", () => {
  for (const q of ["", "   ", "?!", "🙂"]) assert.deepEqual(toolsFor(q).map((t) => t.name), ["market", "network"], JSON.stringify(q));
});

test("with no model, a question about the AI trader is answered from its status alone", async () => {
  const status = { agent: "GAI", turns: 4, record: { trades: 3, settled: 2, labelled_toxic: 1, pnl_vs_oracle_pusd: 0.5 } };
  const a = await directAnswer("how is the AI trader doing?", undefined, () => status);
  assert.equal(a.model, "no model (direct chain read)");
  assert.deepEqual(a.tools, [{ name: "ai_trader", args: {}, result: status }]);
  assert.match(a.reply, /^My language model is busy, so here is a direct read from the chain\. The AI trader's record/);
});

test("a read that fails is said plainly, never thrown", async () => {
  const a = await directAnswer("how is the AI trader doing?", undefined, () => { throw new Error("feed offline"); });
  assert.deepEqual(a.tools[0].result, { error: "feed offline" });
  assert.match(a.reply, /I could not read ai_trader: feed offline\./);
});
