import { test } from "node:test";
import assert from "node:assert/strict";
import { toolsFor } from "../src/xork.ts";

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
