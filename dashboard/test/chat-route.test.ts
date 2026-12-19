import { test } from "node:test";
import assert from "node:assert/strict";
import { onChainKnows } from "../src/lib/chat-route.ts";
import trained from "../src/lib/chat-topics.json" with { type: "json" };

test("every trained phrasing goes to the on-chain half", () => {
  for (const q of trained as string[]) assert.ok(onChainKnows(q), q);
  assert.ok(onChainKnows("Hey Xork, what is a toxic trade?"));
  assert.ok(onChainKnows("How does the fee get decided?"));
});

test("questions it was not trained on go to the agent", () => {
  for (const q of ["what fee would I pay to sell 200 XLM right now?", "were the last trades toxic?", "how is the AI trader doing today?", "should I buy XLM?", "how do I cook pasta carbonara?", "what fee would I pay for 50 XLM?"]) {
    assert.equal(onChainKnows(q), false, q);
  }
});
