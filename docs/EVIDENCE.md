# Evidence

Every result here comes from Stellar testnet or from the test suite, with the command that
reproduces it. The local market model (`experiments/market_model.py`) and the replay tool were
only used to choose settings. None of their numbers are reported below as results.

## Live status

| Surface | Status | Evidence |
|---|---|---|
| Pool contract | Deployed on testnet: [`CCKJFYDS…KNID`](https://stellar.expert/explorer/testnet/contract/CCKJFYDSE46M242YB7EUBGYRGBTEFO644Z45MBLWEJITNCNA4A75KNID) (pool 5) | `deployments.testnet.json` |
| Oracle | Reflector testnet, external prices, USD base, XLM, 5-minute updates: [`CCYOZJCO…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) | live `lastprice` reads |
| Agents | 3 noise traders, 1 arbitrage agent, 1 keeper, trading pool 5 | `npm run agents` |
| Audit | Every score, fee, learning step and the final weights of pools 3 and 4 match an independent replay of their events | `evidence/pool-4/audit.txt`, `npm run audit` |
| Refusals | 7 of 7 reachable refusals confirmed on the live contract | `npm run verify` |
| Tests | 4 network + 12 pool (Rust), 4 agent tests (TypeScript), CI green | `cargo test --workspace`, `npm test` |

## Five deployments, and what each run taught

Each pool ran the same five agents. Every run is in `evidence/pool-N/`: the deployment, the
trades exported from chain events, the report, and the agents' log with explorer links.

| Pool | Contract | Network | What the run showed | Change it led to |
|---|---|---|---|---|
| 1 | [`CA34V5ZU…7TVS`](https://stellar.expert/explorer/testnet/contract/CA34V5ZUSGWOOU24HXHQCY3MSFGCR7FWPEMHHZBBXDMCG7UTBMVP7TVS) | step 4 | 10 swaps failed on chain: two agents swapping in the same ledger both wrote `Trade(next_id)`, and the second hit "access outside of the footprint" | Trades keyed per trader, `Trade(trader, n)` |
| 2 | [`CB4ITYQZ…4IGO`](https://stellar.expert/explorer/testnet/contract/CB4ITYQZTNJT5W66FYEKXJWLEL6V726TQTK5NKYX4NNBMXJ3JIWU4IGO) | step 4 | Labels right: 26 of 27 arbitrage trades settled toxic, 7 of 51 noise. Learning slow: arbitrage fee 30 → 55 bps, noise 33 → 37 | Step raised to 16 after a replay of these trades |
| 3 | [`CDSRJCWV…7BU5`](https://stellar.expert/explorer/testnet/contract/CDSRJCWVK5I7PNTMT4R4VGT3RCPBK6XCXNKGA3ZGOBLOLG6YDREP7BU5) | step 16 | Noise traders paid more than arbitrage (69 vs 53 bps, second half). The arbitrage agent quotes first and skips high fees, so the trades it took were the ones the network misjudged | New input `edge_bps`: the trader's gain against the oracle at swap time |
| 4 | [`CBWTI3E6…Y5FO`](https://stellar.expert/explorer/testnet/contract/CBWTI3E6YPIJITMX4G7YSR2LTEKX6ANBK62PQXJIQHL7IKERWNPWY5FO) | step 16, edge input | Trades that settled toxic paid more than benign ones (69 vs 52 bps), and the arbitrage agent skipped 30 trades. Fees swung, though: one settle moves every pattern's score by up to 1,024 | Step 1, chosen in a local model of this market on held-out seeds |
| 5 | [`CCKJFYDS…KNID`](https://stellar.expert/explorer/testnet/contract/CCKJFYDSE46M242YB7EUBGYRGBTEFO644Z45MBLWEJITNCNA4A75KNID) | step 1, edge input, input bits in events | Running | — |

### Pool results by agent role

From each pool's `swap` and `settle` events (`evidence/pool-N/results.json`).

| Pool | Role | Trades | Settled toxic | Avg fee, first half → second half | Pool result on settled trades |
|---|---|---|---|---|---|
| 2 | arbitrage | 37 | 26 / 27 | 30 → 55 bps | −1.90 PUSD |
| 2 | noise | 66 | 7 / 51 | 33 → 37 bps | +3.24 PUSD |
| 3 | arbitrage | 34 | 22 / 26 | 35 → 53 bps | −1.16 PUSD |
| 3 | noise | 74 | 9 / 57 | 50 → 69 bps | +3.28 PUSD |
| 4 | arbitrage | 23 | 14 / 16 | 30 → 91 bps | −1.42 PUSD |
| 4 | noise | 49 | 4 / 34 | 44 → 69 bps | +3.25 PUSD |

Across 3 pools the settle label agrees with the agents' roles: 62 of 69 settled arbitrage
trades were toxic, against 20 of 142 noise trades. Each run lasted about 25 minutes. The
fee results are early-learning numbers, not a converged network.

## Cost, measured

| What | Instructions | Fee paid | Source |
|---|---|---|---|
| Swap, network included, on testnet | 2.71M declared by simulation | 1,279,165 stroops (0.128 XLM) | [tx `7b7e6d1c…`](https://stellar.expert/explorer/testnet/tx/7b7e6d1c41c0549d23a957e97513db1201aea6ad2119897d554bee5930e30d7d) |
| Settle, learning included, on testnet | 2.46M declared | 11,429 stroops (0.0011 XLM) | [tx `1b4eb24b…`](https://stellar.expert/explorer/testnet/tx/1b4eb24b61f04ca2fcc8d93605524f739b7f5aed7133c388390997aeea1941e1) |
| Swap, in the test host | 843,007 CPU instructions | — | `cargo test -p plasticity-pool measured_cost -- --nocapture` |
| Settle, in the test host | 512,809 CPU instructions | — | same |
| Per-transaction limit | 400,000,000 | — | network config |
| Wasm size | 25,132 bytes of 131,072 | — | `stellar contract build` |

A swap costs under 1% of the instruction limit. Most of its fee is rent: each swap creates a
persistent `Trade` entry and extends it for 30 days. That's more than settlement needs, and
shortening it is the main fee saving left.

## Scripted market test

`learning_pool_loses_less_to_informed_flow` runs the same 150 rounds of order flow through two
pools, one settled (learning) and one never settled. A trader who knows each next 2% move
trades before it; a free arbitrage step resets both pools each round, so both lose by design.

| | Learning pool | Same pool, never settled |
|---|---|---|
| Pool value change | −77,739 | −81,285 |
| Informed trader's average fee, last third | 110 bps | 30 bps |
| Noise traders' average fee, last third | 47 bps | 30 bps |

## Platform facts

| Fact | Value | Source |
|---|---|---|
| Per-transaction CPU instructions | 400,000,000 (ledger max 580,000,000) | RPC `getLedgerEntries`, `CONTRACT_COMPUTE_V0` |
| Contract Wasm size limit | 131,072 bytes | live config |
| No floating point in contracts | rejected at instantiation | stellar-docs, Rust dialect |
| Reflector testnet feeds | external prices (USD base, 5 min) `CCYOZJCO…RN63`; 1-minute feed `CAJ6ZBUL…GUUC` | `orchestrator-testnet.reflector.network/config` |
