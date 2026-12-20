# Plasticity

**A trading pool on Stellar whose fee is set, trade by trade, by a neural network inside the Soroban contract, so the traders who take money from liquidity providers pay more.**

[![CI](https://github.com/subheeksh5599/plasticity/actions/workflows/ci.yml/badge.svg)](https://github.com/subheeksh5599/plasticity/actions/workflows/ci.yml) [![Tests](https://img.shields.io/badge/tests-295%20passing-16a34a)](#tests) [![Live checks](https://github.com/subheeksh5599/plasticity/actions/workflows/live.yml/badge.svg)](https://github.com/subheeksh5599/plasticity/actions/workflows/live.yml) [![Release](https://img.shields.io/badge/release-v0.2.0%20attested-2563eb)](https://github.com/subheeksh5599/plasticity/releases/tag/v0.2.0) [![License: MIT](https://img.shields.io/badge/license-MIT-yellow)](LICENSE) **[Live console](https://plasticity-alpha.vercel.app/dashboard/)** · [For judges](JUDGES.md) · [Claims](CLAIMS.md) · [Security](SECURITY.md)

**In plain words.** People who put money into a trading pool earn a small fee from every trade. But
some traders, mostly bots, know the price is about to move and trade just before it does, and that
money comes out of the pool. On Stellar's main XLM/USDC pool, over two weeks of December 2026, those
traders took back **$1,997 of the $2,499** in fees its providers earned. Plasticity is a trading pool
where a small neural network inside the smart contract charges those traders more and everyone else
the normal fee. No server decides; anyone can check every fee on chain.

**Headline result.** Replayed on four days of real trades it never trained on, Plasticity's best fee
rule (Pool 10) charged the traders who took money from the pool **1.8 times what they took**, while
everyone else paid 0.095% more per trade on average. It is a replay of past trades, not a live result; the
caveats are [below](#results).

**For judges: [the 2-minute path](JUDGES.md)** · **[Live console](https://plasticity-alpha.vercel.app/dashboard/)** · Demo video: *(link to add)* · [Every claim and its status](CLAIMS.md) · Everything in one page: [docs/DETAILS.md](docs/DETAILS.md)

- **What it does:** a trading pool whose fee is set per trade by a neural network inside the contract, and which learns, on chain, from how each trade turned out five minutes later.
- **How to run it:** open the [live console](https://plasticity-alpha.vercel.app/dashboard/) (Stellar testnet, nothing to install), or `cargo test --workspace` and `cd dashboard && npm ci && npm run dev` ([Run it yourself](#run-it-yourself)).
- **Stellar tools:** **Reflector** prices every trade and judges it; **Passkey Kit smart wallets** let visitors trade with a fingerprint, fees paid; **Soroban** runs the network ([details](#stellar-tools-used)).

## The problem in numbers

We read every trade of $1 or more on Stellar mainnet's main XLM/USDC pool from 5 to 19 Dec 2026 and
valued each one at the price five minutes later, the way our contract judges trades
([how](docs/RESULTS.md#real-mainnet-flow), [the trades](training/mainnet/trades.json)). A trade that
left the pool worse off is called **toxic**. A **bps** (basis point) is 0.01%.

| 18,277 real trades from 345 accounts, $833,038 of volume | |
|---|---|
| Fees the pool's flat 0.30% charged | **$2,499** |
| What traders took back from liquidity providers | **$1,997**, 24 bps of volume |
| What providers kept | **$502**, 6 of every 30 bps |
| Trades that took money from the pool, by side | buying XLM **67%**, selling XLM 30% |

The pool charges every one of these trades the same flat 0.30% (30 bps).

## Results

**Pool 10, on a replay of real trades.** Its fee is 30 bps, plus 55 bps when trades on this side of
the market (buying or selling XLM) have recently been toxic 60% of the time or more, from the pool's
own record of settled trades (fading by half every 12 hours), and the network doesn't score the trade
as harmless. Every setting was picked on earlier days, then scored once on the last four:

| 4,394 held-out mainnet trades, **replayed** | Toxic trades charged, of what they took ($211) | Ordinary trades pay |
|---|---|---|
| **Pool 10: side fee** | **179.5%** | +9.5 bps, **46% less** than a flat rise collecting the same |
| Pool 9: +70 bps on score ≥ 28 | 62% | +6.8 bps, 14.7% less |
| Pool 8: 30 + score/2 | 36% | +4.5 bps, 9.5% less |

- **A replay, not a live result.** Real trades from Stellar's main XLM/USDC pool (Dec 2026), labelled
  from Reflector's 5-minute price and the price 5 minutes later; the traders couldn't react to the higher fee.
- It clears 100% on every held-out day (160% to 205%), but **not** on the first 8 days, which picked no
  setting: 58% there (pool 9: 54%, pool 8: 32%).
- **Live on testnet** in two 45-minute runs with our agents ([evidence](evidence/pool10/README.md)): 18 of
  the 19 trades it surcharged settled toxic, but our arbitrage bot trades both sides about equally, so the
  rule rarely fires there and charged back 1.3% and 7.4% of the toxic loss. The replay is its case.
  The pool's own simulated market shows the same limit: with the informed trader on a random side each
  round, Pool 10 charged it 58 bps against 50 for noise, where pool 8's curve passes the test's 1.5x
  bar; the test states this rather than holding Pool 10 to that bar.
- **A one-sided market, simulated on testnet** (run 3; not mainnet, not the replay): with the
  arbitrage agent buying only, selling XLM into the pool became the toxic side (87% toxic, against 10%
  for buys). Pool 10 surcharged **45 trades, all toxic, all sells, and no ordinary trade**
  ([first one](https://stellar.expert/explorer/testnet/tx/b43de86d0e8ecb45176805bef9cb472c1276c70bbbfcf27e7dd6fe7a9c0041a9));
  in the run's second half every toxic trade paid 85 bps and every benign one 30. It charged back 2.2%
  of the loss, because most of it came from the pool drifting far from Reflector's price, more than a
  55 bps surcharge recovers ([evidence](evidence/pool10/README.md)).
- **The network alone does not beat a guess on mainnet** (58.2% right vs 57.9%), and learning on chain there raises everyone's fee.

[Evidence](evidence/pool10/mainnet-replay.json) · rerun: `python3 training/mainnet/side_fee.py` · [every claim and its status](CLAIMS.md)

**Live on testnet: pool 8.** From 19 to 20 Dec, with our agents (an arbitrage bot, noise traders, an AI
trader) and visitors: 5,794 trades, toxic ones paid **78 bps** against **33 bps** for benign ones, and
the higher fees charged back **60%** of what toxic trades took (65.47 of 108.71 PUSD,
[report](evidence/pool-8-live/report.txt)). Every fee replays bit for bit from chain events ([audit](evidence/pool-8-live/audit.txt)).

## Who it is for

**The real providers of Stellar's main XLM/USDC pool.** That is mainnet liquidity pool
[`a468d41d…0088`](https://stellar.expert/explorer/public/liquidity-pool/a468d41d8e9b8f3c7209651608b74b7db7ac9952dcae0cdf24871d1d9c7b0088),
the one measured above: a 30 bps constant-product pool, the same design as ours. In those two weeks
its providers kept 6 of every 30 bps they charged. On the four held-out days alone, trades that left
the pool worse off cost them **$211**; replayed through Pool 10's fee, those same trades would have
paid **$379** more in fees, and everyone else **$158** more
([evidence](evidence/pool10/mainnet-replay.json), field `test.side_fee`). That is a replay of their
real trades, not money they received.

**Liquidity providers on any Stellar AMM.** Plasticity charges the trades that cost them more, and
leaves ordinary trades near the base fee. **DEX teams** (Soroswap, Aquarius, Phoenix) can give their
pools a learned fee instead of a flat one, or route across Plasticity pools: the network's fee is a
public contract call ([docs/INTEGRATE.md](docs/INTEGRATE.md)).

## How it works

1. A trader calls `swap`. The pool reads the inputs from the chain, not from the caller: trade size against the reserve, pool price against Reflector's, recent movement, the trader's edge against the oracle, the trader's toxic rate, and direction.
2. An integer network (64 → 64 → 32 → 1, no floats) scores the trade inside the contract; the score sets the fee in the same transaction.
3. About five minutes later anyone calls `settle`, without a signature. The contract values the trade at Reflector's price at its **maturity time** (swap time + the settle delay, via Reflector's historical `price(asset, timestamp)`), so a late keeper can't change the label. Toxic if the pool lost, benign otherwise. Live in pool 10's second run, where all 243 trades settled at maturity; pools 8 and 9 were deployed before it and use the price at settle.
4. The output layer takes a learning step on that label. The hidden layers are frozen in the Wasm; nobody holds an admin key.

Details: [docs/DESIGN.md](docs/DESIGN.md), [docs/DETAILS.md](docs/DETAILS.md#how-it-works).

## Stellar tools used

| Tool | What Plasticity does with it | Proof on chain |
|---|---|---|
| **Reflector** (ecosystem tool) | Prices every trade's inputs at swap time and labels every trade, toxic or benign, at settle | settle with learning [`12a213a7…`](https://stellar.expert/explorer/testnet/tx/12a213a72082cc5728b4265c571e66255d36fcf2e7e60636915d9c06d2677b70) |
| **Passkey Kit / Smart Wallets** (ecosystem tool) | Every visitor trades from a Smart Account Kit wallet made with a fingerprint or face; our relay pays fees and cannot sign | passkey-wallet swap [`4616e7dc…`](https://stellar.expert/explorer/testnet/tx/4616e7dc7ecb92e0b828333d1a1fee8d4e2241a5596c3164c06beee66a2c890f) |
| **Soroban** | The pool and its network, the fee-capped swap and router that call it, and Xork's chatbot transformer | refused [`db9bc130…`](https://stellar.expert/explorer/testnet/tx/db9bc130c7e9653dc4be521f13af7aeef99641e4b3f866d614207b0210932482) / allowed [`6107a989…`](https://stellar.expert/explorer/testnet/tx/6107a98997a65079ff7253ca286f596ab62dd27b3578a230976f1a63a277b00d) |

Contracts, code lines and more transactions: [docs/DETAILS.md](docs/DETAILS.md#stellar-tools-used).

## Verify in 6 calls

Read-only calls against the live testnet contracts; [`scripts/verify-in-6.sh`](scripts/verify-in-6.sh)
runs all six and compares the answers with this repo, and the [live checks](https://github.com/subheeksh5599/plasticity/actions/workflows/live.yml) run it every 6 hours.

```bash
POOL=CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF
GUARD=CAFPWFPK5QZOFK3VZ2KYTEDIZAU5CTQAJ7HXCJRGJCH2Y7VLRJUZC4SI
stellar keys generate reader --network testnet --fund     # a throwaway key; nothing below is sent
call() { stellar contract invoke --network testnet --source-account reader --send=no --id "$@"; }
```

1. **The trained layers are in the contract.** `call $POOL -- model` returns `frozen_sha256` `4dc19fe3…`, the hash in [`contracts/net/src/weights.rs`](contracts/net/src/weights.rs).
2. **The code on chain is this repo's.** `stellar contract fetch --id $POOL --network testnet --out-file pool.wasm && sha256sum pool.wasm` gives `febc9566…0f75`, the `wasmSha256` in [`deployments.testnet.json`](deployments.testnet.json).
3. **No admin.** `stellar contract info interface --wasm pool.wasm` lists `deposit`, `withdraw`, `quote`, `swap`, `settle`, `run_model` and read-only getters; nothing sets weights, pauses or upgrades.
4. **It learns on chain.** `call $POOL -- net` returns the output layer and its `steps`, growing with every settle.
5. **Another contract can act on its fee.** `call $GUARD -- pool` returns `$POOL`; the refused and allowed swaps above are one ledger apart.
6. **Every fee replays bit for bit.** `cd agents && npm ci && npm run audit` recomputes every layer, score, fee, label and learning step from events and matches `net()`.

The expected output of each: [docs/DETAILS.md](docs/DETAILS.md#verify-in-6-calls-the-full-output).

## Build on it

- **Fee-capped swap** ([`contracts/guard`](contracts/guard/src/lib.rs)): asks the pool's network for this trade's fee and swaps only at or under the trader's cap, in the same transaction.
- **Router** ([`contracts/router`](contracts/router/src/lib.rs)): asks several pools' networks for their fee and swaps on the one that pays out most under the cap; live over pools 8 and 9 ([routed swaps](docs/DETAILS.md#one-router-two-networks-fees)).
- **TypeScript package** ([`sdk/`](sdk/README.md)): `plasticity-sdk` 0.1.0 (not published yet), typed clients for pools 8/9/10, the guard and the router, and `quoteFee`, `price`, `net`, `model`, `runModel`, `buildSwap`, `buildGuardedSwap`, `buildRoutedSwap`, `buildSettle`.
- **Verified builds** ([docs/VERIFIED-BUILD.md](docs/VERIFIED-BUILD.md)): [v0.2.0](https://github.com/subheeksh5599/plasticity/releases/tag/v0.2.0) has six Wasm files built and attested on GitHub's runners (SEP-55). The guard was deployed on testnet from its attested file, [`CB2JMOVY…ANDJ`](https://stellar.expert/explorer/testnet/contract/CB2JMOVY6CNT527XEPGFMXPSJANXHIPME3OIB4V34KI5BTLIKIE4ANDJ), and the code on chain has the release file's hash ([record](evidence/release/v0.2.0-guard.json)).
- **Xork**, the console's chatbot: a transformer inside a contract for simple answers, a language-model agent with read-only tools for the rest, and a plain answer from chain data when that model is busy ([docs/CHAT.md](docs/CHAT.md)).

## Run it yourself

Rust with the `wasm32v1-none` target, the Stellar CLI, Node 22, Python 3. No keys needed to check the live pool.

```bash
git clone https://github.com/subheeksh5599/plasticity && cd plasticity
cargo test --workspace                       # the contracts, the real Reflector, the network against its spec
python3 -m pytest -q tests                   # the Python spec and the mainnet studies (numpy, pytest)
stellar contract build --package plasticity-pool
cd agents && npm ci && npm test              # the audit's network vs the spec
npm run verify && npm run audit              # read the live pool: refusals, then every fee replayed
cd ../dashboard && npm ci && npm run dev     # the console on http://localhost:5174
scripts/deploy-testnet.sh                    # prints the plan; --yes deploys a new pool on testnet
```

Deploying, agents, the relay and retraining: [docs/BUILD.md](docs/BUILD.md).

## Tests

**295 tests**, all run by CI ([`ci.yml`](.github/workflows/ci.yml)), which also type-checks every TypeScript package, builds the console, checks the SDK's bindings match the contracts and fails if a Wasm reaches the size limit.

| Suite | Command | Tests |
|---|---|---|
| Network crate: golden vectors and 24,000 fresh random cases per run against the Python spec; pool 9's and pool 10's rules on the held-out mainnet days | `cargo test -p plasticity-net` | 10 |
| Pool: refusals, learning, books and value-per-share invariants, settlement at maturity, what providers hold, edge cases, 7 tests against the real Reflector contract; pool 9 and 10 builds | `cargo test -p plasticity-pool` (+ `--features surcharge` / `side`) | 40 |
| Fee-capped swap guard and router, against real pools | `cargo test -p plasticity-guard -p plasticity-router` | 12 |
| Chatbot network and contract (incl. the Wasm cost check) | `cargo test -p plasticity-chat-model -p plasticity-chat` | 10 |
| Agents, console, relay: network copies vs the spec, the AI trader's tamper-evident log, every relay limit at its boundary | `npm test` in `agents/`, `dashboard/`, `relay/` | 110 |
| SDK: generated clients, call encoding, fee rules at their thresholds | `cd sdk && npm test` | 26 |
| Python: the spec, the fuzz generator, the pool 9 and 10 studies reproduce their evidence, the chatbot spec | `python3 -m pytest -q tests` | 87 |

Every suite with what it covers: [docs/DETAILS.md](docs/DETAILS.md#test-suites). Attack → test: [SECURITY.md](SECURITY.md#attack--test).

## Documentation

| File | What it holds |
|---|---|
| [JUDGES.md](JUDGES.md) | The 2-minute and 10-minute paths, with what you should see |
| [CLAIMS.md](CLAIMS.md) | Every claim, its evidence and its status, negative results included |
| [SECURITY.md](SECURITY.md) | Threat model, trust assumptions, attack → test, how to report |
| [docs/DETAILS.md](docs/DETAILS.md) | Everything in one long page: the problem in full, Pool 10, live status, build timeline, architecture, guarantees, cost, limitations, Xork, project layout, every test suite |
| [docs/RESULTS.md](docs/RESULTS.md) | The 14-day mainnet study, pool 7, what each testnet pool taught the next |
| [docs/DESIGN.md](docs/DESIGN.md) | The loop, inputs, network, storage, refusals |
| [docs/EVIDENCE.md](docs/EVIDENCE.md) | Every figure with its source, all deployments, costs |
| [docs/VERIFIED-BUILD.md](docs/VERIFIED-BUILD.md) | Attested release builds and the guard deployed from v0.2.0 |
| [sdk/README.md](sdk/README.md) | The TypeScript SDK |
| [docs/INTEGRATE.md](docs/INTEGRATE.md) | Use the network from your own contract |
| [docs/BUILD.md](docs/BUILD.md) | Requirements, deploy, run the market, check it |
| [docs/CHAT.md](docs/CHAT.md) | Xork, the on-chain chatbot |
| [experiments/README.md](experiments/README.md) | The spec, and how every copy of the network is tested against it |
| [docs/PITCH.md](docs/PITCH.md), [docs/TRY-IT.md](docs/TRY-IT.md) | The pitch, and the walk-through to send a tester |
| [SUBMISSION.md](SUBMISSION.md) | Build Your Bridge submission text (DeFi & Savings track) |

Testnet only; nothing is deployed or spent on mainnet. MIT licensed ([LICENSE](LICENSE)); the site's
fonts (Geist, Geist Mono, Archivo, Sora) are under the SIL Open Font License 1.1, their licences in `site/assets/fonts/`.
