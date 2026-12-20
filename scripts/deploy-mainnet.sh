#!/usr/bin/env bash
# Plasticity runs on testnet only and has not been deployed on mainnet. This script is for anyone
# who wants to run it there with their own funds.
#
# Deploy a small Plasticity demo pool on Stellar MAINNET: real XLM and real USDC (Circle),
# priced by Reflector's mainnet feed of external exchange prices. Same contract as testnet
# pool 8, built from this repo. It then makes one small swap and settles it, so the pool has
# a real trade the network priced and learned from.
#
# This spends real money from your own key, so it runs only with --yes:
#   scripts/deploy-mainnet.sh          plan only: checks the key and balances, spends nothing
#   scripts/deploy-mainnet.sh --yes    deploy, seed, swap once, settle
#
# Before you run it:
#   stellar keys generate plas-mainnet            # a new key, kept by stellar-cli on your machine
#   stellar keys address plas-mainnet             # send it XLM from your own wallet
#   stellar tx new change-trust --source plas-mainnet --line USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN --network mainnet
#   then send it a few USDC
#
# Amounts (whole units, override with env vars): SEED_XLM=20 and the matching USDC at
# Reflector's price go into the pool and stay withdrawable by plas-mainnet; SWAP_XLM=1 is the
# demo trade. The pool has no admin key: nobody else can move the seed, and only
# `withdraw` from plas-mainnet takes it back out.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"

NET=mainnet
RPC=${RPC:-https://mainnet.sorobanrpc.com}
REFLECTOR=CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN   # Reflector mainnet, external CEX and DEX prices, USD base
USDC="USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN"   # Circle USDC on Stellar
SETTLE_LEDGERS=60          # ~5 minutes: one Reflector update after the trade
MAX_PRICE_AGE=900
VOL_WINDOW=12
SEED_XLM=${SEED_XLM:-20}
SWAP_XLM=${SWAP_XLM:-1}
KEY=plas-mainnet

stellar network add mainnet --rpc-url "$RPC" --network-passphrase "Public Global Stellar Network ; September 2015" 2>/dev/null || true
inv() { stellar contract invoke --network $NET "$@"; }
ADDR=$(stellar keys address $KEY 2>/dev/null) || { echo "no key named $KEY: run 'stellar keys generate $KEY' first (see the top of this script)"; exit 1; }

XLM_SAC=$(stellar contract id asset --asset native --network $NET)
USDC_SAC=$(stellar contract id asset --asset "$USDC" --network $NET)
bal() { inv --id "$1" --source $KEY --send=no -- balance --id "$ADDR" 2>/dev/null | tr -d '"' || echo 0; }
XLM_BAL=$(bal "$XLM_SAC"); USDC_BAL=$(bal "$USDC_SAC")
PRICE=$(inv --id $REFLECTOR --source $KEY --send=no -- lastprice --asset '{"Other":"XLM"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["price"])')
DEC=$(inv --id $REFLECTOR --source $KEY --send=no -- decimals | tr -d '"')

SEED_A=$((SEED_XLM * 10000000))
SEED_B=$(python3 -c "print($SEED_A * $PRICE // 10**$DEC)")
SWAP_A=$((SWAP_XLM * 10000000))
python3 - "$ADDR" "$XLM_BAL" "$USDC_BAL" "$PRICE" "$DEC" "$SEED_A" "$SEED_B" "$SWAP_A" <<'PY'
import sys
addr, xb, ub, price, dec, sa, sb, sw = sys.argv[1:]
xb, ub, sa, sb, sw = (int(v) for v in (xb, ub, sa, sb, sw))
print(f"key        {addr}")
print(f"balances   {xb/1e7:.2f} XLM, {ub/1e7:.2f} USDC")
print(f"Reflector  XLM = ${int(price)/10**int(dec):.4f}")
print(f"plan       deploy the pool, seed {sa/1e7:.0f} XLM + {sb/1e7:.2f} USDC, swap {sw/1e7:.0f} XLM, settle it")
need_x = sa + sw + 5 * 10**7  # seed, swap, and ~5 XLM for fees, rent and the account reserve
if xb < need_x or ub < sb:
    print(f"not enough: need about {need_x/1e7:.0f} XLM and {sb/1e7:.2f} USDC")
    sys.exit(2)
PY
[ "${1:-}" = "--yes" ] || { echo "plan only. rerun with --yes to deploy on mainnet with real funds."; exit 0; }

stellar contract build --package plasticity-pool >/dev/null
WASM=target/wasm32v1-none/release/plasticity_pool.wasm
POOL=$(stellar contract deploy --wasm "$WASM" --source $KEY --network $NET -- \
  --token_a "$XLM_SAC" --token_b "$USDC_SAC" --oracle $REFLECTOR --oracle_asset '{"Other":"XLM"}' \
  --settle_ledgers $SETTLE_LEDGERS --max_price_age $MAX_PRICE_AGE --vol_window $VOL_WINDOW)
echo "pool $POOL"
inv --id "$POOL" --source $KEY -- deposit --provider "$ADDR" --amount_a $SEED_A --amount_b $SEED_B >/dev/null
echo "seeded"

TRADE=$(inv --id "$POOL" --source $KEY -- swap --trader "$ADDR" --token_in "$XLM_SAC" --amount_in $SWAP_A --min_out 1)
N=$(echo "$TRADE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["n"])')
echo "swapped: $TRADE"
echo "waiting about 6 minutes for the settle window and a Reflector update"
sleep 370
SETTLED=$(inv --id "$POOL" --source $KEY -- settle --trader "$ADDR" --n "$N")
echo "settled: $SETTLED"

python3 - "$POOL" "$XLM_SAC" "$USDC_SAC" "$ADDR" "$PRICE" "$SEED_A" "$SEED_B" "$TRADE" "$SETTLED" <<'PY'
import json, sys, hashlib
pool, xlm, usdc, lp, price, a, b, trade, settled = sys.argv[1:]
wasm = open("target/wasm32v1-none/release/plasticity_pool.wasm", "rb").read()
json.dump({
    "network": "mainnet",
    "note": "Small demo pool seeded by the author. Same contract as testnet pool 8; see docs/RESULTS.md for why its network has no edge on mainnet flow yet.",
    "pool": pool,
    "tokenA": {"code": "XLM", "contract": xlm},
    "tokenB": {"code": "USDC", "issuer": "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", "contract": usdc},
    "oracle": {"contract": "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN", "asset": "XLM", "name": "Reflector mainnet, external CEX and DEX prices, USD"},
    "lp": lp, "seed": {"xlm": int(a), "usdc": int(b), "price": price},
    "firstTrade": json.loads(trade), "firstSettle": json.loads(settled),
    "wasmSha256": hashlib.sha256(wasm).hexdigest(), "wasmBytes": len(wasm),
}, open("deployments.mainnet.json", "w"), indent=2)
print(open("deployments.mainnet.json").read())
PY
echo "done: deployments.mainnet.json written."
