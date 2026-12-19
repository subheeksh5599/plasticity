# Evidence

Every result here comes from Stellar testnet or from the test suite, with the command that
reproduces it. The local market model (`experiments/market_model.py`) and the replay tool were
only used to choose settings. None of their numbers are reported below as results.

## Live status

| Surface | Status | Evidence |
|---|---|---|
| Pool contract | Deployed on testnet: [`CA54TEP6…XGWY`](https://stellar.expert/explorer/testnet/contract/CA54TEP6XXLZ4C5EXBKRCXCGTA57VQ4M3EVLLVCATXVG4VZMG32KXGWY) (pool 7, 61 → 64 → 32 → 1) | `deployments.testnet.json` |
| The model, callable | `run_model` on pool 7 from the console, sent by a visitor wallet: score 223, fee 141 bps, [tx `75b38581…`](https://stellar.expert/explorer/testnet/tx/75b385810d212d417ef0abfc454e697de467f13a4a25c2e177105fe3b495a48c) | `/dashboard/#/model` |
| Training | 388 contract-labelled trades from pools 5–6; held-out 90 trades: 91.1% accuracy, 35/37 toxic caught, 6/53 benign flagged | `training/train.py`, `experiments/weights.json` |
| Site and console | [plasticity-alpha.vercel.app](https://plasticity-alpha.vercel.app); the console runs the model on the contract and reads the pool from the chain in the browser | `site/`, `dashboard/` |
| Oracle | Reflector testnet, external prices, USD base, XLM, 5-minute updates: [`CCYOZJCO…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) | live `lastprice` reads |
| Agents | 3 noise traders, 1 arbitrage agent, 1 keeper, trading pool 7 from a server under pm2 | `scripts/agents-to-vps.sh` |
| Audit | Every layer, score, fee, learning step and the final weights of pools 4, 5 and 6 match an independent replay of their events; on pool 7 the audit also checks the contract's `model()` hash against the weights file | `evidence/pool-6/audit.txt`, `npm run audit` |
| Refusals | 7 of 7 reachable refusals confirmed on the live contract | `npm run verify` |
| Tests | 5 network + 14 pool (Rust), 4 agent + 1 console (TypeScript), CI green | `cargo test --workspace`, `npm test` in `agents/` and `dashboard/` |

## Seven deployments, and what each run taught

Each pool ran the same five agents. Every run is in `evidence/pool-N/`: the deployment, the
trades exported from chain events, the report, and the agents' log with explorer links.

| Pool | Contract | Network | What the run showed | Change it led to |
|---|---|---|---|---|
| 1 | [`CA34V5ZU…7TVS`](https://stellar.expert/explorer/testnet/contract/CA34V5ZUSGWOOU24HXHQCY3MSFGCR7FWPEMHHZBBXDMCG7UTBMVP7TVS) | step 4 | 10 swaps failed on chain: two agents swapping in the same ledger both wrote `Trade(next_id)`, and the second hit "access outside of the footprint" | Trades keyed per trader, `Trade(trader, n)` |
| 2 | [`CB4ITYQZ…4IGO`](https://stellar.expert/explorer/testnet/contract/CB4ITYQZTNJT5W66FYEKXJWLEL6V726TQTK5NKYX4NNBMXJ3JIWU4IGO) | step 4 | Labels right: 26 of 27 arbitrage trades settled toxic, 7 of 51 noise. Learning slow: arbitrage fee 30 → 55 bps, noise 33 → 37 | Step raised to 16 after a replay of these trades |
| 3 | [`CDSRJCWV…7BU5`](https://stellar.expert/explorer/testnet/contract/CDSRJCWVK5I7PNTMT4R4VGT3RCPBK6XCXNKGA3ZGOBLOLG6YDREP7BU5) | step 16 | Noise traders paid more than arbitrage (69 vs 53 bps, second half). The arbitrage agent quotes first and skips high fees, so the trades it took were the ones the network misjudged | New input `edge_bps`: the trader's gain against the oracle at swap time |
| 4 | [`CBWTI3E6…Y5FO`](https://stellar.expert/explorer/testnet/contract/CBWTI3E6YPIJITMX4G7YSR2LTEKX6ANBK62PQXJIQHL7IKERWNPWY5FO) | step 16, edge input | Trades that settled toxic paid more than benign ones (69 vs 52 bps), and the arbitrage agent skipped 30 trades. Fees swung, though: one settle moves every pattern's score by up to 1,024 | Step 1, chosen in a local model of this market on held-out seeds |
| 5 | [`CCKJFYDS…KNID`](https://stellar.expert/explorer/testnet/contract/CCKJFYDSE46M242YB7EUBGYRGBTEFO644Z45MBLWEJITNCNA4A75KNID) | step 1, edge input, input bits in events | Toxic trades paid 80 bps against 37 for benign in the later half; arbitrage fee 43 → 70, noise 30 → 41; the arbitrage agent skipped 40 trades. Each swap paid 0.128 XLM, mostly rent | Stored trades keep the network's minimum lifetime instead of 30 days |
| 6 | [`CAPZY5ZZ…RKZ2`](https://stellar.expert/explorer/testnet/contract/CAPZY5ZZEVDQ7HP6VXHKJ7IEOSR3FI36RAQFKF7F2V4GJQXKZXW3RKZ2) | as pool 5, cheaper storage | 321 swaps, 300 settles. Toxic 73 bps vs benign 32 in the later half; extra fees won back 28.9% of toxic losses; swap fee 0.032 XLM. Starting from zero weights, it charged base fee to everyone for its first ~100 settles | Two hidden layers trained on pools 5–6, compiled in; `run_model` entry point |
| 7 | [`CA54TEP6…XGWY`](https://stellar.expert/explorer/testnet/contract/CA54TEP6XXLZ4C5EXBKRCXCGTA57VQ4M3EVLLVCATXVG4VZMG32KXGWY) | 61 → 64 → 32 → 1, trained start | Running | — |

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
| 5 | arbitrage | 77 | 52 / 68 | 43 → 70 bps | −3.36 PUSD |
| 5 | noise | 130 | 17 / 110 | 30 → 41 bps | +7.35 PUSD |
| 6 | arbitrage | 114 | 101 / 110 | 45 → 71 bps | −6.71 PUSD |
| 6 | noise | 206 | 26 / 189 | 36 → 37 bps | +13.60 PUSD |

Across pools 2–6 the settle label agrees with the agents' roles: 215 of 247 settled
arbitrage trades were toxic, against 63 of 441 noise trades. Pools 2–4 ran about 25 minutes
each and pool 5 about 45. These are early-learning numbers, not a converged network.

### Pool 5 by settle outcome

| | All trades | Later half |
|---|---|---|
| Average fee on trades that settled toxic | 56.0 bps | 79.8 bps |
| Average fee on trades that settled benign | 34.4 bps | 36.8 bps |
| Fees above the 30 bps base, on toxic trades | 1.12 PUSD | |
| Pool loss on toxic trades | −4.18 PUSD | |
| Share of that loss won back by the extra fees | 26.8% (pool 2: 2%) | |
| Arbitrage trades skipped because the quoted fee left no profit | 40 (agent log) | |

## Cost, measured

| What | Instructions | Fee paid | Source |
|---|---|---|---|
| Swap, network included, pool 6 | 2.73M declared by simulation | 315,967 stroops (0.032 XLM) | [tx `df8067a7…`](https://stellar.expert/explorer/testnet/tx/df8067a7e32ebdace3c102e18c3f3813c31988e73c18b16c04e6d831f47b0078) |
| Swap, pool 4 (trades kept 30 days) | 2.71M declared | 1,279,165 stroops (0.128 XLM) | [tx `7b7e6d1c…`](https://stellar.expert/explorer/testnet/tx/7b7e6d1c41c0549d23a957e97513db1201aea6ad2119897d554bee5930e30d7d) |
| Settle, learning included, pool 6 | 2.42M declared | 11,415 stroops (0.0011 XLM) | [tx `12a213a7…`](https://stellar.expert/explorer/testnet/tx/12a213a72082cc5728b4265c571e66255d36fcf2e7e60636915d9c06d2677b70) |
| Swap, in the test host | 843,007 CPU instructions | — | `cargo test -p plasticity-pool measured_cost -- --nocapture` |
| Settle, in the test host | 512,809 CPU instructions | — | same |
| Per-transaction limit | 400,000,000 | — | network config |
| Wasm size | 29,953 bytes of 131,072 (pool 7, two hidden layers) | — | `stellar contract build` |

A swap costs under 1% of the instruction limit. Most of its fee was rent: up to pool 5, each
swap created a persistent `Trade` entry and extended it for 30 days. From pool 6 the entry keeps
the network's minimum persistent lifetime, still far longer than the five-minute settle delay,
and the swap fee fell by 75%.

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
| Fonts on the site | Geist and Geist Mono (Vercel), Archivo, Sora: SIL Open Font License 1.1 | licences in `site/assets/fonts/` |
| Reflector testnet feeds | external prices (USD base, 5 min) `CCYOZJCO…RN63`; 1-minute feed `CAJ6ZBUL…GUUC` | `orchestrator-testnet.reflector.network/config` |
