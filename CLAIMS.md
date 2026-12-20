# Claims

Every claim Plasticity makes, the file, transaction or command that backs it, and how far it is
proven. Status is one of:

- **Proven on testnet**: a contract or transaction on Stellar testnet you can open or call.
- **Proven in tests**: a test in this repo that CI runs.
- **Replay on mainnet data**: real trades from Stellar mainnet's XLM/USDC pool, replayed off chain. Not a live result.
- **Not yet**: said so here so nobody has to find out.

Pool 8 is `CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF` on testnet. The 20 Dec snapshot of
its live checks is in [`evidence/pool-8-live/`](evidence/pool-8-live/README.md).

## The contract

| Claim | Evidence | Status |
|---|---|---|
| A neural network (64 → 64 → 32 → 1, integers only) runs inside the pool contract and sets each swap's fee; no server is involved | `call $POOL -- model` returns the frozen layers' sha256 `4dc19fe3…`, the hash in [`contracts/net/src/weights.rs`](contracts/net/src/weights.rs) ([Verify in 6 calls](README.md#verify-in-6-calls), step 1) | Proven on testnet |
| The code on chain is this repository's | `stellar contract fetch` + `sha256sum` gives `febc9566…0f75`, the `wasmSha256` in [`deployments.testnet.json`](deployments.testnet.json); `npm run verify-deployment` passed 14/14 checks at ledger 6342500 | Proven on testnet |
| No admin, no upgrade, no setter for weights | `stellar contract info interface` lists every function ([step 3](README.md#verify-in-6-calls)) | Proven on testnet |
| It learns on chain: `settle` takes a learning step from a label the contract computes | `call $POOL -- net` returns `steps` (748 in the [20 Dec audit](evidence/pool-8-live/audit.txt)); settle-with-learning tx [`12a213a7…`](https://stellar.expert/explorer/testnet/tx/12a213a72082cc5728b4265c571e66255d36fcf2e7e60636915d9c06d2677b70) | Proven on testnet |
| Every fee replays bit for bit from chain events | `cd agents && npm run audit`: 5,792 swaps and 5,764 settles replayed, every layer, score, fee, learning step and the final weights match ([`audit.txt`](evidence/pool-8-live/audit.txt)) | Proven on testnet |
| Every reachable refusal works on the live contract | `npm run verify`: 7/7 refusals confirmed ([`verify.txt`](evidence/pool-8-live/verify.txt)) | Proven on testnet |
| The contract computes exactly what the spec computes | `matches_the_spec_bit_for_bit` against [`experiments/net.py`](experiments/net.py)'s golden vectors; `fuzz_matches_the_python_spec_on_fresh_inputs`: 24,000 fresh cases per run from [`experiments/fuzz.py`](experiments/fuzz.py), new seed each run | Proven in tests |
| The books can't be drained by rounding, round trips or deposit-withdraw loops | `random_use_never_breaks_the_books`, `a_round_trip_never_makes_money`, `deposit_then_withdraw_never_returns_more`, value-per-share invariant tests ([SECURITY.md](SECURITY.md#attack--test)) | Proven in tests |
| The pool works against the real Reflector contract | [`contracts/pool/src/test_reflector.rs`](contracts/pool/src/test_reflector.rs): 7 tests with ReflectorPulse built from reflector-network/reflector-contract at `b006d29` ([testdata](contracts/pool/testdata/README.md)), configured and fed prices with its own `set_price`, inside the Soroban test environment | Proven in tests (not the testnet deployment's exact bytes) |
| A swap costs about 812,000 instructions with both hidden layers, 0.2% of the limit | [docs/DETAILS.md](docs/DETAILS.md#cost) | Proven in tests |
| Settlement prices each trade at its maturity time (Reflector's historical `price(asset, timestamp)`), so a late keeper can't change the label | `settle` in [`contracts/pool/src/lib.rs`](contracts/pool/src/lib.rs); tests `a_late_settle_uses_the_price_at_maturity`, `the_keeper_cannot_choose_the_label`, and the same against the real Reflector | Proven in tests; **not yet** on the live pools 8 and 9, which were built before it |

## What it does for liquidity providers

| Claim | Evidence | Status |
|---|---|---|
| The problem is real: on Stellar's biggest XLM/USDC pool, traders took $1,997 of providers' $2,499 in fees in two weeks of Dec 2026 (24 bps of $833,038, measured at the price five minutes later) | [docs/RESULTS.md](docs/RESULTS.md#real-mainnet-flow), [`training/mainnet/featurize.py`](training/mainnet/featurize.py) | Measured on mainnet data (read-only) |
| On pool 8, trades that turned out toxic paid 78 bps on average against 33 bps for benign ones, and the higher fees charged back 60% of what toxic trades took (65.47 of 108.71 PUSD) | [`evidence/pool-8-live/report.txt`](evidence/pool-8-live/report.txt) | Proven on testnet. The flow is our agents (an arbitrage bot, noise traders, an AI trader) plus 4 visitor trades, not a real market |
| On pool 7, toxic trades paid 107 bps against 44, and extra fees won back 125% of toxic losses | [`evidence/pool-7/results.json`](evidence/pool-7/results.json), [docs/RESULTS.md](docs/RESULTS.md) | Proven on testnet (same caveat) |
| **Pool 10's side fee** charged toxic trades 179.5% of what they took on the four held-out mainnet days, while ordinary trades paid 9.5 bps more, 46% less than a flat fee rise collecting the same; pool 9's curve recovers 62%, pool 8's 36% | [`evidence/pool10/mainnet-replay.json`](evidence/pool10/mainnet-replay.json) (`test.side_fee`), `python3 training/mainnet/side_fee.py`, `cargo test -p plasticity-net` | **Replay on mainnet data**: Reflector's 5-minute price, labels from the price 5 minutes later, traders didn't react to the higher fee |
| It holds on each held-out day: 205%, 169%, 186%, 160% | same file, `test_by_day` | Replay on mainnet data |
| On the first 8 days (no pool 10 setting was picked there; pool 8's network was trained on them) it recovers 58%, ahead of pool 9's 54% and pool 8's 32%, with ordinary traders paying 36% less than a flat rise | same file, `first_8_days` | Replay on mainnet data. Below 100% there |
| Pool 10 runs live and its surcharge picks toxic trades | two 45-minute testnet runs by [`pool10-run.yml`](.github/workflows/pool10-run.yml): 18 of 19 surcharged trades settled toxic ([evidence](evidence/pool10/README.md)) | **Proven on testnet** with our agents |
| In a one-sided market Pool 10 finds the toxic side and spares ordinary trades | run 3 on testnet with the arbitrage agent buying only: 45 surcharged, all toxic sells, no benign trade surcharged; later-half fees 85 bps toxic / 30 benign ([evidence](evidence/pool10/README.md)) | **Proven on testnet** in a simulated one-sided market; it charged back 2.2% of the loss there |
| Pool 10 wins back toxic loss live | the same runs: 1.3% and 7.4%, because our agents trade both sides about equally and the rule fires only on a one-sided market | **Not shown live**: only the mainnet replay shows it |
| Pool 10 separates informed from ordinary flow when the informed side is random | `learning_pool_loses_less_to_informed_flow` in the side build: 58 against 50 bps; pool 8 and pool 9 builds pass the 1.5x bar, pool 10 is held only to never charging informed flow less | **No, by design**: its fee depends on which side has been toxic, not on the trade's score |
| Settlement at maturity works against Reflector's real feed | run 2: settles refused with `NoMaturityPrice` until Reflector's record for the round landed, then all 243 settled | **Proven on testnet** (pool 10 run 2) |
| Pool 9's curve (+70 bps on score ≥ 28) makes ordinary traders pay 14.7% less than a flat rise on the held-out days, against 9.5% for pool 8's | [`evidence/pool9/mainnet-replay.json`](evidence/pool9/mainnet-replay.json); Rust test `surcharge_curve_replays_the_mainnet_study` | Replay on mainnet data. Pool 9 itself is live on testnet with a small seed and no agents |

## Negative results

| Claim | Evidence | Status |
|---|---|---|
| **The network alone does not beat a guess on mainnet**: on four held-out days it is right 58.2% of the time against 57.9% for always guessing "toxic", and pool 8's curve charges toxic and ordinary trades about the same (38 vs 36 bps) | [docs/RESULTS.md](docs/RESULTS.md#real-mainnet-flow), [`training/train.py`](training/train.py) | Replay on mainnet data (negative) |
| **Learning on mainnet raises everyone's fee** instead of separating them: 59 vs 56 bps after 1,548 learning steps on the held-out days | [`training/mainnet/replay_learning.py`](training/mainnet/replay_learning.py), [docs/RESULTS.md](docs/RESULTS.md#real-mainnet-flow) | Replay on mainnet data (negative). We would not deploy pool 8's settings on mainnet |
| Signals the contract could read without the oracle (recent flow, trade counts, timing) don't help: area under the curve 0.52 | [`training/mainnet/fee_rules.py`](training/mainnet/fee_rules.py) | Replay on mainnet data (negative) |
| Oracle age and trader timing as extra inputs: not adopted, the gain on test didn't hold on validation | [`training/mainnet/try_inputs.py`](training/mainnet/try_inputs.py) | Replay on mainnet data (negative) |

## Building on it

| Claim | Evidence | Status |
|---|---|---|
| Another contract can act on the network's fee in the same transaction: the fee-capped swap refused a swap at cap 86 bps (fee 87) and allowed it at 87, one ledger apart | refused [`db9bc130…`](https://stellar.expert/explorer/testnet/tx/db9bc130c7e9653dc4be521f13af7aeef99641e4b3f866d614207b0210932482), allowed [`6107a989…`](https://stellar.expert/explorer/testnet/tx/6107a98997a65079ff7253ca286f596ab62dd27b3578a230976f1a63a277b00d), [`evidence/guard/guard-proof.json`](evidence/guard/guard-proof.json) | Proven on testnet |
| A router asks each pool's network for its fee and swaps on the best one under the trader's cap | four routed swaps and one refusal in [`evidence/pool9/router-proof.json`](evidence/pool9/router-proof.json), e.g. [`e048258e…`](https://stellar.expert/explorer/testnet/tx/e048258e587414b30a8e88f2a61dc3c290cd79b150b2a7c6b49d304be1510e81) | Proven on testnet |
| Traders sign with a passkey; the relay pays fees and can't sign for them | passkey-wallet swap [`4616e7dc…`](https://stellar.expert/explorer/testnet/tx/4616e7dc7ecb92e0b828333d1a1fee8d4e2241a5596c3164c06beee66a2c890f) (trade #214); the relay's allow-list in [`relay/src/server.ts`](relay/src/server.ts) and `cd relay && npm test` | Proven on testnet and in tests |
| An AI trader commits a hash of each decision on chain before it trades | first trade [#125](https://stellar.expert/explorer/testnet/tx/2222b9d11c600bbfe1bb5685c7e38c382ff742043efc28b8fb3581c81c9413f6), [`agents/src/ai.ts`](agents/src/ai.ts) | Proven on testnet |
| Xork's chatbot network is a transformer inside a contract; when its language-model agent is busy the console answers plainly from chain data instead of showing an error | chat contract `CAOFM4VS…K3WH` (`model()` returns its weights hash), [docs/CHAT.md](docs/CHAT.md), commit `a8019e5` | Proven on testnet |
| A TypeScript package for other builders: `plasticity-sdk` 0.1.0, typed clients for pools 8/9/10, the guard and the router, 13 offline tests | [`sdk/`](sdk/README.md) | In the repo and tested; **not yet** published to npm |
| Contracts show "source verified" on stellar.expert | [`release.yml`](.github/workflows/release.yml) builds SEP-55 attested Wasm; [docs/VERIFIED-BUILD.md](docs/VERIFIED-BUILD.md) | **Not yet** for the deployed contracts: they predate the release workflow and show verified only once redeployed from a release |

## Not claimed

| | Status |
|---|---|
| Mainnet deployment | **Not yet.** Testnet only; nothing deployed or spent on mainnet. `scripts/deploy-mainnet.sh` is for others, not run |
| Real users | **Not yet.** In the 20 Dec snapshot, 4 of pool 8's 5,794 trades came from wallets that are not our agents, and some of those were our own test wallets (the Overview leaves them out of "Outside traders"); the rest came from our agents |
| Third-party audit | **Not yet.** See [SECURITY.md](SECURITY.md) |
