import { test } from "node:test";
import assert from "node:assert/strict";
import { onChainKnows, trainedMatch } from "../src/lib/chat-route.ts";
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

test("an empty message, punctuation or only greetings is a greeting", () => {
  for (const q of ["", "   ", "?!", "...", "hey xork", "Hello, Xork!", "ok so please"]) assert.equal(trainedMatch(q), "hi", JSON.stringify(q));
});

test("case, punctuation and filler words do not change the match", () => {
  assert.equal(trainedMatch("WHAT IS SLIPPAGE???"), "what is slippage");
  assert.equal(trainedMatch("so, what is slippage please"), "what is slippage");
  assert.equal(trainedMatch("  what   is\tslippage "), "what is slippage");
});

test("a curly apostrophe from a phone keyboard matches like a straight one", () => {
  assert.equal(trainedMatch("what doesn't work"), "what doesn't work");
  assert.equal(trainedMatch("What doesn\u2019t work?"), "what doesn't work");
});

test("rewordings fold onto the trained question with the same content words", () => {
  for (const q of ["How is the fee determined?", "how are the fees computed", "How is the fee decided"]) {
    const m = trainedMatch(q);
    assert.ok(m === "how are fees calculated" || m === "how is the fee set", `${q} -> ${m}`);
  }
  assert.ok(["how do i trade", "trade"].includes(trainedMatch("Trades?")!), "the plural folds to the singular");
});

test("a trained question with new words added goes to the agent", () => {
  for (const q of ["what is slippage on uniswap v3", "what is the fee for 10 xlm", "how does settlement work for my last 3 trades", "who is the president of the pool committee", "zxqv blorp"]) {
    assert.equal(trainedMatch(q), null, q);
  }
});
