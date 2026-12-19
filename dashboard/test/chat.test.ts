import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ChatModel, decode, history, WEIGHTS_SHA256 } from "../src/lib/chat.ts";
import golden from "../src/lib/chat-golden.json" with { type: "json" };
import { createHash } from "node:crypto";

const blob = readFileSync(fileURLToPath(new URL("../../contracts/chat-model/src/weights.bin", import.meta.url)));

test("the console's tokenizer matches the training tokenizer", () => {
  for (const g of golden) assert.deepEqual(history(g.q), g.history, g.q);
});

test("the weights are the ones the contract compiles in", () => {
  assert.equal(createHash("sha256").update(blob).digest("hex"), WEIGHTS_SHA256);
});

test("the console's copy of the network writes the spec's answers token for token", () => {
  const m = new ChatModel(new Uint8Array(blob));
  for (const g of golden.slice(0, 8)) {
    const ids = [...g.history], out: number[] = [];
    for (;;) {
      const { token } = m.next(ids);
      if (token === 0 || ids.length >= 80) break;
      out.push(token); ids.push(token);
    }
    assert.deepEqual(out, g.reply, g.q);
    assert.equal(decode(out), g.text);
  }
});
