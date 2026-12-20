#!/usr/bin/env bash
# Deploy the fee-capped swap guard to Stellar testnet, pointed at the pool in
# deployments.testnet.json, and record it there. Same plas-deployer key as the pool (testnet, free).
#
#   scripts/deploy-guard.sh          plan only, spends nothing
#   scripts/deploy-guard.sh --yes    deploy
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
NET=testnet
POOL=$(python3 -c 'import json; print(json.load(open("deployments.testnet.json"))["pool"])')
echo "plan: build plasticity-guard, deploy it with pool $POOL, record it in deployments.testnet.json"
[ "${1:-}" = "--yes" ] || { echo "plan only. rerun with --yes to deploy (testnet, free)."; exit 0; }

stellar keys address plas-deployer >/dev/null 2>&1 || stellar keys generate plas-deployer --network $NET --fund >/dev/null
stellar contract build --package plasticity-guard >/dev/null
WASM=target/wasm32v1-none/release/plasticity_guard.wasm
GUARD=$(stellar contract deploy --wasm "$WASM" --source plas-deployer --network $NET -- --pool "$POOL")
stellar contract invoke --id "$GUARD" --network $NET --source plas-deployer --send=no -- pool

python3 - "$GUARD" <<'PY'
import hashlib, json, sys
guard = sys.argv[1]
wasm = open("target/wasm32v1-none/release/plasticity_guard.wasm", "rb").read()
d = json.load(open("deployments.testnet.json"))
d["guard"] = {"contract": guard, "wasmSha256": hashlib.sha256(wasm).hexdigest()}
json.dump(d, open("deployments.testnet.json", "w"), indent=2)
print(json.dumps(d["guard"], indent=2))
PY
echo "guard $GUARD deployed and recorded in deployments.testnet.json"
