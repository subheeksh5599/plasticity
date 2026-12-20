#!/usr/bin/env bash
# The README's "Verify in 6 calls", runnable: read-only calls against the live testnet contracts,
# each checked against what the repository says it should be. Needs the Stellar CLI; for call 6,
# Node 22. Spends nothing (a throwaway friendbot key signs no transactions).
set -euo pipefail
cd "$(dirname "$0")/.."
POOL=$(python3 -c 'import json; print(json.load(open("deployments.testnet.json"))["pool"])')
GUARD=$(python3 -c 'import json; print(json.load(open("deployments.testnet.json"))["guard"]["contract"])')
WASM_SHA=$(python3 -c 'import json; print(json.load(open("deployments.testnet.json"))["wasmSha256"])')
FROZEN=$(sed -n 's/^pub const FROZEN_SHA256: &str = "\(.*\)";/\1/p' contracts/net/src/weights.rs)
XLM=CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC
stellar keys address reader >/dev/null 2>&1 || stellar keys generate reader --network testnet --fund >/dev/null
call() { stellar contract invoke --network testnet --source-account reader --send=no --id "$@"; }
ok() { echo "ok    $*"; }
fail() { echo "FAIL  $*"; exit 1; }

echo "1. the trained layers compiled into the pool"
got=$(call "$POOL" -- model | python3 -c 'import json,sys; print(json.load(sys.stdin)["frozen_sha256"])')
[ "$got" = "$FROZEN" ] && ok "model() frozen_sha256 $got = contracts/net/src/weights.rs" || fail "model() $got, repo $FROZEN"

echo "2. the code on chain is this repository's"
tmp=$(mktemp -d)
stellar contract fetch --id "$POOL" --network testnet --out-file "$tmp/pool.wasm"
got=$(sha256sum "$tmp/pool.wasm" | cut -d' ' -f1)
[ "$got" = "$WASM_SHA" ] && ok "deployed Wasm sha256 $got = deployments.testnet.json" || fail "deployed $got, record $WASM_SHA"

echo "3. no admin: nothing but settle can change the network"
fns=$(stellar contract info interface --wasm "$tmp/pool.wasm" --output json | python3 -c '
import json, sys
spec = json.load(sys.stdin)
print(" ".join(sorted(e["function_v0"]["name"] for e in spec if "function_v0" in e)))')
echo "      functions: $fns"
echo " $fns " | grep -Eqi ' (admin|set_[a-z_]*|upgrade|owner|pause|set_weights) ' && fail "an admin-like function is exported" || ok "no admin, owner, upgrade, pause or setter function"

echo "4. the learning layer as it stands, and how many steps it has taken"
call "$POOL" -- net | python3 -c 'import json,sys; n=json.load(sys.stdin); print(f"ok    steps {n[\"steps\"]}, bias {n[\"bias\"]}, weights {min(n[\"w\"])}..{max(n[\"w\"])}")'

echo "5. the fee-capped swap asks this pool"
got=$(call "$GUARD" -- pool | tr -d '"')
[ "$got" = "$POOL" ] && ok "guard.pool() = $POOL" || fail "guard points at $got"
call "$GUARD" -- check --trader "$(stellar keys address reader)" --token_in "$XLM" --amount_in 100000000 --max_fee_bps 30 \
  | python3 -c 'import json,sys; v=json.load(sys.stdin); print(f"ok    a 10 XLM swap now: fee {v[\"fee_bps\"]} bps, score {v[\"score\"]}, passes a 30 bps cap: {v[\"allowed\"]}")'

echo "6. every swap and settle on chain replays to the same fees, labels and weights"
( cd agents && { [ -d node_modules ] || npm ci --silent; } && npm run --silent audit | tail -n 4 )
