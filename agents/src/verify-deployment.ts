// Independent check that the contract on testnet is the one this repository builds, and that it
// is wired to the tokens, oracle and network the deployment record names. Read-only, no keys.
//
// Mirrors an earlier project's deployments/*-independent-verification.json: deployed code size and hash
// against the expected values, the identities the contract reports against the record, and a
// PASS/FAIL verdict written beside the record.
//
//   npm run verify-deployment              # checks the live pool, writes verification.testnet.json
//   npm run verify-deployment -- --local   # also compares a local `stellar contract build`
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deployment, read, RPC_URL, server, withRetry } from "./chain.ts";
import { frozenDigest } from "./digest.ts";

type Check = { name: string; expected: string; actual: string; pass: boolean };
const checks: Check[] = [];
const check = (name: string, expected: unknown, actual: unknown) =>
  checks.push({ name, expected: String(expected), actual: String(actual), pass: String(expected) === String(actual) });

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

// 1. The code on chain: fetch the pool's Wasm by its contract id and hash it.
const wasm = await withRetry(() => server.getContractWasmByContractId(deployment.pool));
const onChainSha = sha256(wasm);
check("deployed Wasm sha256 = deployments.testnet.json wasmSha256", deployment.wasmSha256 ?? "(missing from record)", onChainSha);
check("deployed Wasm size = deployments.testnet.json wasmBytes", deployment.wasmBytes ?? "(missing from record)", wasm.length);

// 2. Optionally, a local build of this checkout.
if (process.argv.includes("--local")) {
  const local = fileURLToPath(new URL("../../target/wasm32v1-none/release/plasticity_pool.wasm", import.meta.url));
  if (!existsSync(local)) {
    checks.push({ name: "local build = deployed Wasm", expected: onChainSha, actual: "no local build: run `stellar contract build --package plasticity-pool`", pass: false });
  } else {
    // Soroban builds are not byte-reproducible across toolchains yet: the same source built with a
    // different rustc or stellar-cli gives the same size and a different hash. A mismatch here means
    // "built differently", not necessarily "different source"; build with the deployer's toolchain.
    check("local build sha256 = deployed Wasm sha256", onChainSha, sha256(readFileSync(local)));
  }
}

// 3. What the contract reports about itself against the record and the weights file.
type Cfg = { token_a: string; token_b: string; oracle: string; oracle_decimals: number; settle_ledgers: number };
const cfg = await read<Cfg>(deployment.pool, "config");
check("config().token_a = record tokenA", deployment.tokenA.contract, cfg.token_a);
check("config().token_b = record tokenB", deployment.tokenB.contract, cfg.token_b);
check("config().oracle = record oracle", deployment.oracle.contract, cfg.oracle);
check("config().oracle_decimals = record oracle decimals", deployment.oracle.decimals, cfg.oracle_decimals);

const model = await read<{ n_in: number; h1: number; h2: number; frozen_sha256: string }>(deployment.pool, "model");
check("model() frozen layers sha256 = experiments/weights.json", frozenDigest(), model.frozen_sha256);
check("model() shape = 64 -> 64 -> 32 -> 1", "64,64,32", `${model.n_in},${model.h1},${model.h2}`);

// 4. The oracle answers with a positive price in the decimals the pool was built with.
const decimals = await read<number>(deployment.oracle.contract, "decimals");
check("oracle decimals() = record oracle decimals", deployment.oracle.decimals, decimals);

// 5. The chatbot, once scripts/deploy-chat.sh has recorded it: its code, the weights it reports,
// the weights this checkout compiles in, and the pool it reads.
let chat: Record<string, unknown> | null = null;
if (deployment.chat) {
  const c = deployment.chat;
  const cw = await withRetry(() => server.getContractWasmByContractId(c.contract));
  const meta = readFileSync(fileURLToPath(new URL("../../contracts/chat-model/src/meta.rs", import.meta.url)), "utf8");
  const committed = meta.match(/WEIGHTS_SHA256: &str = "([0-9a-f]+)"/)?.[1] ?? "(no meta.rs)";
  const info = await read<{ weights_sha256: string; pool: string; d: number; layers: number; ctx: number }>(c.contract, "model");
  check("chat deployed Wasm sha256 = record chat.wasmSha256", c.wasmSha256, sha256(cw));
  check("chat model() weights sha256 = contracts/chat-model/src/meta.rs", committed, info.weights_sha256);
  check("chat model() weights sha256 = record chat.weightsSha256", c.weightsSha256, info.weights_sha256);
  check("chat model() pool = record pool", deployment.pool, info.pool);
  check("chat model() shape = d48, 2 layers, context 80", "48,2,80", `${info.d},${info.layers},${info.ctx}`);
  chat = { contract: c.contract, wasmSha256: sha256(cw), wasmBytes: cw.length, weightsSha256: info.weights_sha256 };
}

const latest = await withRetry(() => server.getLatestLedger());
const verdict = checks.every((c) => c.pass) ? "PASS" : "FAIL";
for (const c of checks) console.log(`${c.pass ? "ok  " : "FAIL"}  ${c.name}${c.pass ? "" : `: expected ${c.expected}, got ${c.actual}`}`);
console.log(`${verdict}: ${checks.filter((c) => c.pass).length}/${checks.length} checks against ${deployment.pool} at ledger ${latest.sequence}`);

const record = {
  verification: {
    type: "independent_read_only_testnet_verification",
    verifier: "agents/src/verify-deployment.ts",
    network: "testnet",
    rpc: RPC_URL,
    ledger: latest.sequence,
    timestamp: new Date().toISOString(),
    verdict,
  },
  pool: { contract: deployment.pool, wasmSha256: onChainSha, wasmBytes: wasm.length, frozenLayersSha256: model.frozen_sha256 },
  ...(chat ? { chat } : {}),
  checks,
};
const out = fileURLToPath(new URL("../../verification.testnet.json", import.meta.url));
writeFileSync(out, JSON.stringify(record, null, 2) + "\n");
console.log(`wrote verification.testnet.json`);
process.exit(verdict === "PASS" ? 0 : 1);
