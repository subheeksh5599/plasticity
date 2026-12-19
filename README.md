<div align="center">

# PLASTICITY

### A liquidity pool on Stellar with a neural network inside it. The network sets every swap's fee, and it learns on-chain from how each trade turned out.

[![Tests](https://img.shields.io/badge/tests-24%20passing-16a34a)](#tests)
[![Live](https://img.shields.io/badge/live-Stellar%20testnet-7c3aed)](#live-status)
[![Soroban](https://img.shields.io/badge/soroban--sdk-30-0f172a)](contracts/pool/src/lib.rs)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow)](LICENSE)

[![Design](https://img.shields.io/badge/read-the%20design-2563eb)](docs/DESIGN.md)
[![Evidence](https://img.shields.io/badge/read-the%20evidence-2563eb)](docs/EVIDENCE.md)
[![Run it](https://img.shields.io/badge/run-it%20yourself-2563eb)](docs/BUILD.md)
[![Console](https://img.shields.io/badge/open-the%20live%20console-c6f432)](https://plasticity-alpha.vercel.app/dashboard/)

</div>

Plasticity is a constant-product pool for XLM and a test dollar. Before every swap, an integer
neural network (61 inputs, two hidden layers of 64 and 32 units, one output) runs inside the
Soroban contract. Anyone can also call it directly with inputs of their own. It reads its inputs from the chain:
trade size, distance from Reflector's price, recent movement, the trader's edge against the
oracle, and the trader's record. Its score sets that trade's fee. Some minutes later anyone
can settle the trade. The contract prices it at the oracle's price at that point, labels it
toxic if the trader won at the pool's expense, and the network learns from that label in the
same transaction. The two hidden layers were trained on 388 trades the contract itself labelled
on earlier testnet pools; the output layer keeps learning live. Nobody labels data by hand,
nobody holds an admin key, and nothing runs on a server.

```
THE NETWORK RUNS IN THE POOL        ≠  A MODEL BEHIND AN API
THE CONTRACT WRITES THE LABELS      ≠  A TEAM LABELLING DATA
EVERY INPUT IS READ ON-CHAIN        ≠  NUMBERS A CALLER TYPES IN
ANYONE CAN REPLAY EVERY STEP        ≠  TRUST THE WEIGHTS
```

## Live status

| Surface | Status | The evidence |
|---|---|---|
| Pool contract (pool 7) | Live on testnet, two-hidden-layer network, `run_model` open to anyone | [`CA54TEP6…XGWY`](https://stellar.expert/explorer/testnet/contract/CA54TEP6XXLZ4C5EXBKRCXCGTA57VQ4M3EVLLVCATXVG4VZMG32KXGWY) |
| Site and console | Live: run the model on the contract with your own inputs, trade the pool from a testnet wallet, watch it learn | [plasticity-alpha.vercel.app](https://plasticity-alpha.vercel.app/dashboard/#/model) |
| A model run recorded on-chain | `run_model` sent from the console by a visitor wallet: score 223, fee 141 bps | [tx `75b38581…`](https://stellar.expert/explorer/testnet/tx/75b385810d212d417ef0abfc454e697de467f13a4a25c2e177105fe3b495a48c) |
| Price feed | Reflector testnet, XLM/USD, 5-minute updates | [`CCYOZJCO…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| Trading agents and keeper | Running against pool 7 on a server, under pm2 | [`agents/src/run.ts`](agents/src/run.ts), [`scripts/agents-to-vps.sh`](scripts/agents-to-vps.sh) |
| Training | 388 contract-labelled trades from pools 5–6; held-out test 91% accuracy, 35 of 37 toxic trades caught | [`training/train.py`](training/train.py), [`experiments/weights.json`](experiments/weights.json) |
| Earlier live runs | Pools 1–6, 851 swaps, each run archived with its trades and agent log | [`evidence/`](evidence/) |
| Independent audit | Pools 4–6 replayed from their events: every layer, score, fee, learning step and the final weights match; pool 7 checked live by `npm run audit` | [`evidence/pool-6/audit.txt`](evidence/pool-6/audit.txt) |
| Refusals on the live contract | Each reachable error triggered and confirmed | `npm run verify` |
| Tests | 24 passing, CI green | [Tests](#tests) |

## Results

Pool 5, run with the earlier single-hidden-layer network (pool 7 is too young to report): 207 swaps and 178 settles, about 45 minutes,
three noise traders and one arbitrage agent working against Reflector's price. Read from the
pool's own events ([`evidence/pool-5/results.json`](evidence/pool-5/results.json)).

| | First half of the run | Second half |
|---|---|---|
| Average fee, arbitrage agent | 43.1 bps | **70.1 bps** |
| Average fee, noise traders | 30.3 bps | **41.0 bps** |
| Average fee on trades that settled toxic | | **79.8 bps** |
| Average fee on trades that settled benign | | **36.8 bps** |

- The contract's own label matched who was trading: 52 of 68 settled arbitrage trades were toxic, against 17 of 110 noise trades.
- The arbitrage agent skipped 40 trades because the network's quoted fee left it no profit (its own log; skipped trades never reach the chain).
- The fees above the 30 bps base won back 26.8% of what toxic trades took from the pool. Pool 2, with the first settings, won back 2%.

## The 20-second pitch

Bots and AI agents do most of the trading on a DEX. Some of that flow knows the price is about
to move, and liquidity providers pay for it. A fixed fee charges that flow the same as
everyone else. Plasticity puts a neural network inside the pool. It prices each trade from what
the chain shows about it, and it learns from every trade's outcome, settled by anyone, labelled
by the contract itself. Over time, flow that keeps winning against the pool pays more, and
ordinary flow keeps the base fee.

## Table of contents

- [Live status](#live-status)
- [Results](#results)
- [The 20-second pitch](#the-20-second-pitch)
- [Verify it yourself](#verify-it-yourself)
- [What Plasticity is NOT](#what-plasticity-is-not)
- [How it works](#how-it-works)
- [The network](#the-network)
- [Architecture](#architecture)
- [What testnet taught it](#what-testnet-taught-it)
- [Where the guarantee is enforced](#where-the-guarantee-is-enforced)
- [Who controls what](#who-controls-what)
- [Attack → test](#attack--test)
- [Cost](#cost)
- [Limitations](#limitations)
- [Project layout](#project-layout)
- [Tests](#tests)
- [Documentation](#documentation)
- [License](#license)

## Verify it yourself

Both commands read the live pool and need no keys. Output pasted as printed, read at ledger 6327273.

```
$ cd agents && npm ci && npm run verify
ok    settle a trade that does not exist: NoSuchTrade
ok    swap a token the pool does not hold: UnknownToken
ok    swap zero: BadAmount
ok    ask more out than the pool gives: Slippage
ok    withdraw shares you do not own: NotEnoughShares
ok    settle #0 a second time: AlreadySettled
ok    settle #26 before its delay: TooEarly
7/7 refusals confirmed against CA54TEP6XXLZ4C5EXBKRCXCGTA57VQ4M3EVLLVCATXVG4VZMG32KXGWY
```

```
$ npm run audit
replayed 27 swaps and 10 settles (0 learning steps) from CA54TEP6XXLZ4C5EXBKRCXCGTA57VQ4M3EVLLVCATXVG4VZMG32KXGWY
both hidden layers recomputed from the input bits on 27 swaps; compiled layers sha256 b9c437e75de41295… matches the contract's model()
final output bias -9, weights -50..52; contract net(): bias -9, 0 steps
every layer, score, fee, learning step and the final weights match the independent replay
```

`verify` simulates each refused call against the deployed contract and passes only on the
exact error. `audit` pages every `swap` and `settle` event, recomputes both hidden layers from
the input bits each swap emitted, checks the contract's `model()` hash against the weights file, replays scores, fees and learning steps with a separate
TypeScript copy of the network ([`agents/src/net.ts`](agents/src/net.ts), tested bit for bit
against the spec), and compares the result with the contract's `net()`.

## What Plasticity is NOT

- **Not a model on a server.** No inference API, no off-chain scoring. The forward pass runs on every swap, and the learning step on every settle, inside Soroban.
- **Not a dynamic-fee formula.** Fees that follow volatility by a hand-set curve already exist. The new part is a network whose weights are learned on-chain from settled outcomes.
- **Not hand-labelled.** Every label, in training and live, is one the contract computed at settle from the oracle price. There is no setter for the weights: the hidden layers are compiled into the Wasm (their hash is readable through `model()`), and `settle` is the only path that changes the output layer.
- **Not a large model.** 61 → 64 → 32 → 1, ternary hidden weights, about 4,100 non-zero. Large enough to separate the flows it has seen; small enough to run on every swap for under 1% of the instruction limit.

## How it works

1. A trader calls `swap(trader, token_in, amount_in, min_out)`.
2. The pool reads the inputs: trade size against the reserve, pool price against Reflector's, price movement since the last checkpoint, the trader's gain against the oracle price before the fee, the trader's settled trades and how many were toxic, and whether the trade pushes the price away from the oracle.
3. The network scores the trade: input bits → hidden layer 1 → hidden layer 2 → score. The fee is `min(1000, 30 + max(0, score) / 2)` bps. The trade is stored together with the layer-2 units it lit.
4. After 60 ledgers (about 5 minutes, so at least one Reflector update lands), anyone calls `settle(trader, n)`.
5. The contract values the trade at the oracle's price now. If the pool lost, the label is toxic (+1); otherwise benign (−1). The output layer learns from the layer-2 units stored at swap time, and the trader's record updates.
6. Both steps emit events: the input bits, both hidden layers, score and fee on swap; the label and the weights before and after on settle.
7. `run_model(caller, …inputs)` runs the same network on inputs anyone chooses and returns every layer. Simulated it is free; sent as a transaction it is recorded as an `infer` event. It changes no state.

## The network

| Layer | Shape | Learns |
|---|---|---|
| Input | 61 bits: six thermometer-encoded numbers and a direction bit pair | — |
| Hidden 1 | 64 units, weights −1/0/+1 and an integer bias | trained offline, frozen in the Wasm |
| Hidden 2 | 32 units over layer 1, same form | trained offline, frozen in the Wasm |
| Output | 32 integer weights and a bias, clamped to ±2000 | starts trained, then on-chain: perceptron with margin 60, step 1 |

Integers only, as Soroban requires. A hidden unit is two ANDs, two popcounts, an add and a
compare. [`training/train.py`](training/train.py) trains the hidden layers on the exported
chain events (straight-through estimator, so what it measures is the exact integer network)
and writes [`experiments/weights.json`](experiments/weights.json);
`experiments/gen_weights.py` compiles them into the crate.
[`experiments/net.py`](experiments/net.py) is the spec; the Rust crate and the audit's
TypeScript copy are both tested against its golden vectors bit for bit.

## Architecture

```mermaid
flowchart TB
    subgraph Off["Off-chain, ours or anyone's"]
        direction LR
        N[noise-1..3<br/>random trades]
        A[arb<br/>trades toward Reflector's price]
        K[keeper<br/>settles matured trades]
        V[audit / verify / report<br/>read-only]
    end
    subgraph Chain["Stellar testnet"]
        direction LR
        P[plasticity-pool<br/>network, weights, trades, records]
        R[Reflector<br/>XLM/USD]
        X[XLM SAC]
        U[PUSD SAC]
    end
    N -->|swap| P
    A -->|quote, swap| P
    K -->|settle| P
    P -->|lastprice| R
    P --> X
    P --> U
    V -->|events, net| P
```

Agents cross into the chain only through `swap`, `settle` and read-only `quote`. The pool
crosses out only to read Reflector's price and move tokens through their Stellar Asset
Contracts.

| Entry point | Who | What it does |
|---|---|---|
| `swap` | trader, signed | runs the network, charges its fee, stores the trade |
| `settle` | anyone, unsigned | labels a matured trade from the oracle price, runs one learning step |
| `quote` | anyone, read-only | the fee and inputs the network would use for a trade |
| `run_model`, `infer` | anyone | run the network on inputs the caller chooses; returns every layer; writes only an `infer` event |
| `model` | anyone, read-only | the network's shape and the sha256 of its compiled hidden layers |
| `deposit`, `withdraw` | liquidity provider, signed | add or remove liquidity pro rata |
| `net`, `trade`, `trader`, `reserves`, `price`, `config` | anyone, read-only | state |

## What testnet taught it

Seven deployments. Each run exposed something the tests had not, and the next pool fixed it.
Every run is archived in [`evidence/`](evidence/) with its trades and agent log.

| Pool | What the live run showed | What changed |
|---|---|---|
| 1 | 10 swaps failed on chain: two agents in one ledger both wrote `Trade(next_id)` | Trades keyed per trader |
| 2 | Labels were right (26 of 27 arbitrage trades toxic, 7 of 51 noise), learning too slow | Larger step, chosen from a replay of these trades |
| 3 | Noise traders paid more than arbitrage. The arb agent quotes first and skips high fees, so only misjudged arb trades executed | New input: the trader's edge against the oracle |
| 4 | Toxic trades paid more than benign (69 vs 52 bps), arb skipped 30 trades, but fees swung: one settle moved every score by up to 1,024 | Step 1, chosen in a local model of this market on held-out seeds |
| 5 | Toxic trades paid 80 bps against 37 for benign in the later half; the arb agent skipped 40 trades. Each swap paid 0.128 XLM, mostly rent for a stored trade kept 30 days | Stored trades keep the network's minimum lifetime instead |
| 6 | Toxic trades paid 73 bps against 32 for benign in the later half; extra fees won back 29% of toxic losses; swap fee 0.032 XLM. But the network starts from zero, so it priced nothing for its first ~100 settles, and it had no way to be queried directly | Two hidden layers trained on pools 5–6's labelled trades, compiled in; `run_model` |
| 7 | Running, open to anyone in the console | — |

Across pools 2–6 the contract's own label matched the agents' roles: 215 of 247 settled
arbitrage trades were toxic, against 63 of 441 noise trades.

## Where the guarantee is enforced

| Guarantee | Module | The test that covers it |
|---|---|---|
| The contract computes what the spec computes, bit for bit | `contracts/net` | `matches_the_spec_bit_for_bit` |
| A new pool charges an ordinary trade the base fee, scoring with the trained weights | `contracts/pool` | `a_new_pool_charges_an_ordinary_trade_the_base_fee` |
| The trained network prices arbitrage above ordinary flow before any on-chain learning | `contracts/net` | `trained_network_prices_arbitrage_above_ordinary_flow` |
| `run_model` is the exact network the swap uses | `contracts/pool` | `run_model_is_the_network_the_swap_uses` |
| `run_model` changes no state | `contracts/pool` | `run_model_changes_nothing_and_records_an_event` |
| A trade that beats the pool is labelled toxic and its flow's fee rises | `contracts/pool` | `an_informed_trade_is_labelled_toxic_and_the_fee_rises` |
| Ordinary flow keeps the base fee | `contracts/pool` | `benign_flow_keeps_the_base_fee` |
| Settling needs no signature, so the network learns even if the keeper stops | `contracts/pool` | `settle_needs_no_signature` |
| Weights and fees stay bounded | `contracts/net` | `weights_and_fee_stay_bounded` |
| Concurrent traders never collide on storage | `contracts/pool` | `trades_are_numbered_per_trader` |
| Learning beats the same pool without learning on the same flow | `contracts/pool` | `learning_pool_loses_less_to_informed_flow` |

## Who controls what

| Party | Can | Cannot |
|---|---|---|
| A trader | Swap, quote | Choose the inputs, change the weights |
| Anyone | Settle a matured trade, read every event and weight | Settle early, settle twice, pick the label |
| A liquidity provider | Deposit, withdraw own shares | Withdraw others' shares |
| The deployer | Nothing after the constructor | Change config, weights or code: no admin and no upgrade entry point exist |

## Attack → test

| The abuse | The test that answers it |
|---|---|
| Settle before the price has moved, or twice, or a trade that doesn't exist | `settle_refuses_early_twice_and_unknown` |
| Swap on a stale or zero oracle price | `stale_or_missing_prices_are_refused` |
| Swap someone else's tokens | `swap_needs_the_traders_signature` |
| Swap an unknown token, zero, or past slippage; withdraw shares you don't own | `bad_inputs_are_refused` |
| Feed the network fake inputs | no input argument exists: `swap` takes only the trade |

## Cost

| What | Measured |
|---|---|
| Swap, both hidden layers included | 812,638 CPU instructions in the test host |
| `run_model`, simulated on testnet | about 809,500 instructions, read by the console on every run |
| Settle, learning included | 401,892 in the test host |
| Swap on testnet, pool 6 (one hidden layer) | 2.73M declared, 0.032 XLM fee ([tx](https://stellar.expert/explorer/testnet/tx/df8067a7e32ebdace3c102e18c3f3813c31988e73c18b16c04e6d831f47b0078)) |
| Limit per transaction | 400,000,000 instructions |
| Wasm | 29,953 of 131,072 bytes |

The second hidden layer cost nothing measurable: the forward pass is 96 units of popcounts,
and a swap stays at 0.2% of the instruction limit.

A swap's fee fell from 0.128 XLM on pool 5 to 0.032 XLM on pool 6 when stored trades stopped
being extended to 30 days. They only have to live until settlement, about five minutes.

## Limitations

- **Our agents, real chain.** Every trade is a real testnet transaction, but the flow comes from five agents we wrote, not from a market.
- **Trained on our own agents.** The hidden layers learned what *our* arbitrage agent and noise traders look like, from 388 trades. A real market's informed flow will look different; the output layer keeps learning, but the hidden layers stay as compiled until a new pool ships new ones.
- **Frozen layers mean a redeploy to retrain.** There is no upgrade path by design, so better hidden layers need a new pool and liquidity moved to it.
- **The label is one price check.** On a single trade, luck and information look the same. The network learns patterns that tend to precede losses.
- **Short runs.** The longest archived run is 45 minutes. The network was still learning when it ended; step 1 is slow by design, so one settle can't swing the fee.
- **Identity resets.** A trader can move to a fresh address to clear its record; the other five inputs don't depend on identity.
- **Visitors' keys live in the browser.** The console's trade page makes a throwaway testnet key and keeps it in local storage. It's fine for test tokens, and it's the reason the page is testnet-only.
- **Testnet only.**

## Project layout

```
contracts/net/         the network: two trained hidden layers, learning output, no_std
                       weights.rs is generated from experiments/weights.json
contracts/pool/        the Soroban pool: swap, settle, run_model, liquidity, events, 14 tests
training/              train.py and the exported, contract-labelled trades it trains on
experiments/net.py     the spec, and the golden vectors every copy is tested against
experiments/           replay.py and market_model.py: setting choice only, not evidence
agents/src/            run.ts (agents + keeper), audit.ts, verify.ts, report.ts, export.ts
dashboard/             the console: React, reads the pool from Stellar testnet, trade page
site/                  the hosted site: landing at /, console build at /dashboard/
scripts/deploy-testnet.sh   plan-then-deploy for the pool, tokens, oracle and agents
evidence/pool-1..6/    each live run: deployment, trades from events, report, agent log
docs/                  DESIGN, BUILD, EVIDENCE, PITCH
```

## Tests

| Suite | Command | Tests |
|---|---|---|
| Network crate | `cargo test -p plasticity-net` | 5 |
| Pool contract | `cargo test -p plasticity-pool` | 14 |
| Agents (incl. the audit's network vs the spec) | `cd agents && npm test` | 4 |
| Console (its network vs the spec) | `cd dashboard && npm test` | 1 |
| **Total** | | **24** |

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs all four suites, type-checks
the agents and the console, builds the console, and fails if the Wasm reaches the size limit.

## Documentation

| File | What it holds |
|---|---|
| [docs/DESIGN.md](docs/DESIGN.md) | The loop, inputs, network, storage, refusals, limits of the design |
| [docs/BUILD.md](docs/BUILD.md) | Requirements, deploy, run the market, check it |
| [docs/EVIDENCE.md](docs/EVIDENCE.md) | Every figure with its source, the six deployments, costs |
| [docs/PITCH.md](docs/PITCH.md) | The pitch and the demo |
| [experiments/README.md](experiments/README.md) | The spec and how the copies are tested against it |

## License

MIT. See [LICENSE](LICENSE). The site's fonts are Geist, Geist Mono, Archivo and Sora, all under the SIL Open Font License 1.1; their licences ship beside them in `site/assets/fonts/`.
