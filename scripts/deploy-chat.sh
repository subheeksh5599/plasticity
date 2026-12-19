#!/usr/bin/env bash
# Deploy the chatbot contract to Stellar testnet, pointed at the pool in deployments.testnet.json.
# Adds a "chat" entry to deployments.testnet.json; the console's Ask page switches to it on the
# next build. Uses the same plas-deployer key as scripts/deploy-testnet.sh (testnet, free).
#
#   scripts/deploy-chat.sh          plan only, spends nothing
#   scripts/deploy-chat.sh --yes    deploy
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
NET=testnet
POOL=$(python3 -c 'import json; print(json.load(open("deployments.testnet.json"))["pool"])')
echo "plan: build plasticity-chat, deploy it with pool $POOL, record it in deployments.testnet.json"
[ "${1:-}" = "--yes" ] || { echo "plan only. rerun with --yes to deploy (testnet, free)."; exit 0; }

stellar keys address plas-deployer >/dev/null 2>&1 || stellar keys generate plas-deployer --network $NET --fund >/dev/null
stellar contract build --package plasticity-chat >/dev/null
WASM=target/wasm32v1-none/release/plasticity_chat.wasm
CHAT=$(stellar contract deploy --wasm "$WASM" --source plas-deployer --network $NET -- --pool "$POOL")
LEDGER=$(curl -s -X POST https://soroban-testnet.stellar.org -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"]["sequence"])')

# one free call to show it answers
stellar contract invoke --id "$CHAT" --network $NET --source plas-deployer --send=no -- model

python3 - "$CHAT" "$LEDGER" <<'PY'
import hashlib, json, re, sys
chat, ledger = sys.argv[1:]
wasm = open("target/wasm32v1-none/release/plasticity_chat.wasm", "rb").read()
meta = open("contracts/chat-model/src/meta.rs").read()
d = json.load(open("deployments.testnet.json"))
d["chat"] = {
    "contract": chat,
    "wasmSha256": hashlib.sha256(wasm).hexdigest(),
    "weightsSha256": re.search(r'WEIGHTS_SHA256: &str = "([0-9a-f]+)"', meta).group(1),
    "deployedLedger": int(ledger),
}
json.dump(d, open("deployments.testnet.json", "w"), indent=2)
print(json.dumps(d["chat"], indent=2))
PY
echo "chat $CHAT deployed. Rebuild the console (cd dashboard && npm run build) and commit site/dashboard/ and deployments.testnet.json."
