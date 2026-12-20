import { test } from "node:test";
import assert from "node:assert/strict";
import { deployment, roleOf, short } from "../src/lib/deployment.ts";

test("our agents are named, by role", () => {
  assert.deepEqual(roleOf(deployment.agents.arb), { name: "Arbitrage agent", kind: "arb" });
  assert.deepEqual(roleOf(deployment.agents.keeper), { name: "Keeper", kind: "keeper" });
  assert.deepEqual(roleOf(deployment.agents.ai), { name: "AI trader", kind: "ai" });
  assert.deepEqual(roleOf(deployment.agents["noise-2"]), { name: "Noise trader 2", kind: "noise" });
});

test("the visitor's own wallet is 'You', even when it is one of ours", () => {
  assert.deepEqual(roleOf(deployment.agents.arb, deployment.agents.arb), { name: "You", kind: "you" });
  assert.equal(roleOf(deployment.agents.arb, null).kind, "arb");
});

test("our own test wallets are not shown as visitors", () => {
  const wallets = deployment.ourTestWallets ?? [];
  assert.ok(wallets.length > 0);
  for (const w of wallets) assert.deepEqual(roleOf(w), { name: "Our test wallet", kind: "keeper" }, w);
});

test("anyone else is a visitor, named by the ends of their address", () => {
  const stranger = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
  assert.deepEqual(roleOf(stranger), { name: "Visitor CDLZ…CYSC", kind: "visitor" });
  assert.equal(short(stranger, 6), "CDLZFC…HGCYSC");
});
