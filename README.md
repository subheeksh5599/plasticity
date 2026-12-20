# Plasticity

**A trading pool on Stellar whose fee is set, trade by trade, by a neural network inside the Soroban contract, so the traders who take money from liquidity providers pay more.**

[![Live checks](https://github.com/subheeksh5599/plasticity/actions/workflows/live.yml/badge.svg)](https://github.com/subheeksh5599/plasticity/actions/workflows/live.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-yellow)](LICENSE) **[Live console](https://plasticity-alpha.vercel.app/dashboard/)** · [For judges](JUDGES.md) · [Claims](CLAIMS.md) · [Security](SECURITY.md)

**The problem.** Liquidity providers earn a fee from everyone who trades against their pool. But some
traders know the price is about to move (arbitrage bots, mostly) and trade just before it does. On
Stellar's biggest XLM/USDC pool, providers earned **$2,499** in fees in two weeks of December 2026, and
traders as a group took **$1,997** of it back: 24 bps of the $833,038 traded, measured at the price
five minutes later ([how we measured](docs/RESULTS.md#real-mainnet-flow)). A flat 0.30% fee charges the
informed traders the same as everyone else.

**The result on real trades: Pool 10.** Its fee is 30 bps, plus 55 bps when this trade's side of the
market (buying or selling XLM) has a recent toxic rate of 60% or more, from the pool's own decayed
record of settled trades (half-life 12 h), and the network scores the trade 0 or more. Every setting
was picked on mainnet validation days, then scored once on four held-out days:

| 4,394 held-out mainnet trades, **replayed** | Toxic trades charged, of what they took ($211) | Ordinary trades pay |
|---|---|---|
| **Pool 10: side fee** | **179.5%** | +9.5 bps, **46% less** than a flat rise collecting the same |
| Pool 9: +70 bps on score ≥ 28 | 62% | +6.8 bps, 14.7% less |
| Pool 8: 30 + score/2 | 36% | +4.5 bps, 9.5% less |

- **A replay, not a live result.** Real trades from Stellar's main XLM/USDC pool (Dec 2026), labelled
  from Reflector's 5-minute price and the price 5 minutes later; the traders couldn't react to the higher fee.
- It clears 100% on every held-out day (160% to 205%), but **not** on the first 8 days, which picked no
  setting: 58% there (pool 9: 54%, pool 8: 32%).
- **Pool 10 has no live flow yet**: deployable on testnet by [`pool10-run.yml`](.github/workflows/pool10-run.yml).
- **The network alone does not beat a guess on mainnet** (58.2% right vs 57.9%), and learning on chain there raises everyone's fee.

[Evidence](evidence/pool10/mainnet-replay.json) · rerun: `python3 training/mainnet/side_fee.py` · [every claim and its status](CLAIMS.md)

**Live on testnet: pool 8.** From 19 to 20 Dec, with our agents (an arbitrage bot, noise traders, an AI
trader) and visitors: 5,794 trades, toxic ones paid **78 bps** against **33 bps** for benign ones, and
the higher fees charged back **60%** of what toxic trades took (65.47 of 108.71 PUSD,
[report](evidence/pool-8-live/report.txt)). Every fee replays bit for bit from chain events ([audit](evidence/pool-8-live/audit.txt)).

**For judges: [the 2-minute path](JUDGES.md)** · Live console: https://plasticity-alpha.vercel.app/dashboard/ · Demo video: *(link to add)*

## Who it is for

**Liquidity providers on Stellar AMMs.** In those two weeks the providers of Stellar's main XLM/USDC
pool kept 6 of every 30 bps they charged. Plasticity charges the trades that cost them more, and
leaves ordinary trades near the base fee. **DEX teams** (Soroswap, Aquarius, Phoenix) can give their
pools a learned fee instead of a flat one, or route across Plasticity pools: the network's fee is a
public contract call ([docs/INTEGRATE.md](docs/INTEGRATE.md)).

## How it works

1. A trader calls `swap`. The pool reads the inputs from the chain, not from the caller: trade size against the reserve, pool price against Reflector's, recent movement, the trader's edge against the oracle, the trader's toxic rate, and direction.
2. An integer network (64 → 64 → 32 → 1, no floats) scores the trade inside the contract; the score sets the fee in the same transaction.
3. About five minutes later anyone calls `settle`, without a signature. The contract values the trade at Reflector's price at its **maturity time** (swap time + the settle delay, via Reflector's historical `price(asset, timestamp)`), so a late keeper can't change the label. Toxic if the pool lost, benign otherwise. (In the source; the live pools 8 and 9 were built before it and use the price at settle.)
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
- **Verified builds** ([docs/VERIFIED-BUILD.md](docs/VERIFIED-BUILD.md)): a release workflow builds six attested Wasm files (SEP-55), so a contract deployed from a release shows "source verified" on stellar.expert. The contracts deployed today predate it.
- **Xork**, the console's chatbot: a transformer inside a contract for simple answers, a language-model agent with read-only tools for the rest, and a plain answer from chain data when that model is busy ([docs/CHAT.md](docs/CHAT.md)).

## Run it yourself

Rust with the `wasm32v1-none` target, the Stellar CLI, Node 22, Python 3. No keys needed to check the live pool.

```bash
git clone https://github.com/subheeksh5599/plasticity && cd plasticity
cargo test --workspace                       # the contracts and the network against its spec
stellar contract build --package plasticity-pool
cd agents && npm ci && npm test              # the audit's network vs the spec
npm run verify && npm run audit              # read the live pool: refusals, then every fee replayed
cd ../dashboard && npm ci && npm run dev     # the console on http://localhost:5174
scripts/deploy-testnet.sh                    # prints the plan; --yes deploys a new pool on testnet
```

Deploying, agents, the relay and retraining: [docs/BUILD.md](docs/BUILD.md).

## Tests

Total: **106 tests** (64 Rust, 12 agents, 6 console, 11 relay, 13 SDK), all run by CI ([`ci.yml`](.github/workflows/ci.yml)), which also type-checks, builds the console and fails if a Wasm reaches the size limit.

| Suite | Command |
|---|---|
| Network crate: bit for bit against the Python spec; pool 9's and pool 10's fee rules replayed on the held-out mainnet days | `cargo test -p plasticity-net` |
| Pool contract: refusals, learning, random-use invariants (books, shares, value per share); pool 9 and pool 10 builds | `cargo test -p plasticity-pool` (add `--features surcharge` or `--features side`) |
| Added 20 Dec: the pool against the real Reflector contract (built from reflector-network/reflector-contract), the Rust network against Python on thousands of fresh random inputs, pool-value invariants | `cargo test --workspace` |
| Fee-capped swap guard and router, against real pools | `cargo test -p plasticity-guard -p plasticity-router` |
| Chatbot network and contract (incl. the Wasm cost check) | `cargo test -p plasticity-chat-model -p plasticity-chat` |
| Agents, console, relay | `npm test` in `agents/`, `dashboard/`, `relay/` |
| SDK (13 offline tests) | `cd sdk && npm test` |

Every suite with what it covers: [docs/DETAILS.md](docs/DETAILS.md#test-suites). Attack → test: [SECURITY.md](SECURITY.md#attack--test).

## Documentation

| File | What it holds |
|---|---|
| [JUDGES.md](JUDGES.md) | The 2-minute and 10-minute paths, with what you should see |
| [CLAIMS.md](CLAIMS.md) | Every claim, its evidence and its status, negative results included |
| [SECURITY.md](SECURITY.md) | Threat model, trust assumptions, attack → test, how to report |
| [docs/DETAILS.md](docs/DETAILS.md) | Live status, build timeline, architecture, cost, limitations, Xork, project layout |
| [docs/RESULTS.md](docs/RESULTS.md) | The 14-day mainnet study, pool 7, what each testnet pool taught the next |
| [docs/DESIGN.md](docs/DESIGN.md) | The loop, inputs, network, storage, refusals |
| [docs/EVIDENCE.md](docs/EVIDENCE.md) | Every figure with its source, all deployments, costs |
| [docs/INTEGRATE.md](docs/INTEGRATE.md) | Use the network from your own contract |
| [docs/BUILD.md](docs/BUILD.md) | Requirements, deploy, run the market, check it |
| [docs/CHAT.md](docs/CHAT.md) | Xork, the on-chain chatbot |
| [experiments/README.md](experiments/README.md) | The spec, and how every copy of the network is tested against it |
| [docs/PITCH.md](docs/PITCH.md), [docs/TRY-IT.md](docs/TRY-IT.md) | The pitch, and the walk-through to send a tester |
| [SUBMISSION.md](SUBMISSION.md) | Build Your Bridge submission text (DeFi & Savings track) |

Testnet only; nothing is deployed or spent on mainnet. MIT licensed ([LICENSE](LICENSE)); the site's
fonts (Geist, Geist Mono, Archivo, Sora) are under the SIL Open Font License 1.1, their licences in `site/assets/fonts/`.
