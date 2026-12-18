<div align="center">

# PLASTICITY

### A liquidity pool on Stellar with a neural network inside it. The network sets every swap's fee, and it learns on-chain from how each trade turned out.

[![Tests](https://img.shields.io/badge/tests-20%20passing-16a34a)](#tests)
[![Live](https://img.shields.io/badge/live-Stellar%20testnet-7c3aed)](#live-status)
[![Soroban](https://img.shields.io/badge/soroban--sdk-30-0f172a)](contracts/pool/src/lib.rs)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow)](LICENSE)

[![Design](https://img.shields.io/badge/read-the%20design-2563eb)](docs/DESIGN.md)
[![Evidence](https://img.shields.io/badge/read-the%20evidence-2563eb)](docs/EVIDENCE.md)
[![Run it](https://img.shields.io/badge/run-it%20yourself-2563eb)](docs/BUILD.md)

</div>

Plasticity is a constant-product pool for XLM and a test dollar. Before every swap, a small
integer neural network runs inside the Soroban contract. It reads its inputs from the chain:
trade size, distance from Reflector's price, recent movement, the trader's edge against the
oracle, and the trader's record. Its score sets that trade's fee. Some minutes later anyone
can settle the trade. The contract prices it at the oracle's price at that point, labels it
toxic if the trader won at the pool's expense, and the network learns from that label in the
same transaction. Nobody labels data, nobody holds an admin key, and nothing runs on a server.

```
THE NETWORK RUNS IN THE POOL        ≠  A MODEL BEHIND AN API
THE MARKET WRITES THE LABELS        ≠  A TEAM TRAINING IT OFFLINE
EVERY INPUT IS READ ON-CHAIN        ≠  NUMBERS A CALLER TYPES IN
ANYONE CAN REPLAY EVERY STEP        ≠  TRUST THE WEIGHTS
```

## Live status

| Surface | Status | The evidence |
|---|---|---|
| Pool contract (pool 5) | Live on testnet | [`CCKJFYDS…KNID`](https://stellar.expert/explorer/testnet/contract/CCKJFYDSE46M242YB7EUBGYRGBTEFO644Z45MBLWEJITNCNA4A75KNID) |
| Price feed | Reflector testnet, XLM/USD, 5-minute updates | [`CCYOZJCO…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| Trading agents and keeper | Running against pool 5 | [`agents/src/run.ts`](agents/src/run.ts) |
| Earlier live runs | Pools 1–4, 323 swaps, each run archived with its trades and agent log | [`evidence/`](evidence/) |
| Independent audit | Pool 4 replayed from its events: every score, fee, learning step and the final weights match; pool 5 checked live by `npm run audit` | [`evidence/pool-4/audit.txt`](evidence/pool-4/audit.txt) |
| Refusals on the live contract | Each reachable error triggered and confirmed | `npm run verify` |
| Tests | 20 passing, CI green | [Tests](#tests) |
| Dashboard | Still shows the earlier design; being rewired to the pool | [`dashboard/`](dashboard/) |

## The 20-second pitch

Bots and AI agents do most of the trading on a DEX. Some of that flow knows the price is about
to move, and liquidity providers pay for it. A fixed fee charges that flow the same as
everyone else. Plasticity puts a neural network inside the pool. It prices each trade from what
the chain shows about it, and it learns from every trade's outcome, settled by anyone, labelled
by the contract itself. Over time, flow that keeps winning against the pool pays more, and
ordinary flow keeps the base fee.

## Table of contents

- [Live status](#live-status)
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

Both commands read the live pool and need no keys. Output pasted as printed, read at ledger 6317366.

```
$ cd agents && npm ci && npm run verify
ok    settle a trade that does not exist: NoSuchTrade
ok    swap a token the pool does not hold: UnknownToken
ok    swap zero: BadAmount
ok    ask more out than the pool gives: Slippage
ok    withdraw shares you do not own: NotEnoughShares
ok    settle #0 a second time: AlreadySettled
ok    settle #59 before its delay: TooEarly
7/7 refusals confirmed against CCKJFYDSE46M242YB7EUBGYRGBTEFO644Z45MBLWEJITNCNA4A75KNID
```

```
$ npm run audit
replayed 60 swaps and 35 settles (17 learning steps) from CCKJFYDSE46M242YB7EUBGYRGBTEFO644Z45MBLWEJITNCNA4A75KNID; hidden layer recomputed from the input bits on 60 swaps
final bias -291, weights range -11..11; contract net(): bias -291, 17 steps
every score, fee, learning step and the final weights match the independent replay
```

`verify` simulates each refused call against the deployed contract and passes only on the
exact error. `audit` pages every `swap` and `settle` event, recomputes the hidden layer from
the input bits each swap emitted, replays scores, fees and learning steps with a separate
TypeScript copy of the network ([`agents/src/net.ts`](agents/src/net.ts), tested bit for bit
against the spec), and compares the result with the contract's `net()`.

## What Plasticity is NOT

- **Not a model on a server.** No inference API, no off-chain scoring. The forward pass runs on every swap, and the learning step on every settle, inside Soroban.
- **Not a dynamic-fee formula.** Fees that follow volatility by a hand-set curve already exist. The new part is a network whose weights are learned on-chain from settled outcomes.
- **Not trained by anyone.** There is no setter for the weights. `settle` is the only path, and its label comes from the oracle price.
- **Not a large model.** 61 input bits, 64 fixed hidden units, one learned output. The claim is a real network that learns on-chain, not a big one.

## How it works

1. A trader calls `swap(trader, token_in, amount_in, min_out)`.
2. The pool reads the inputs: trade size against the reserve, pool price against Reflector's, price movement since the last checkpoint, the trader's gain against the oracle price before the fee, the trader's settled trades and how many were toxic, and whether the trade pushes the price away from the oracle.
3. The network scores the trade. The fee is `min(1000, 30 + max(0, score) / 2)` bps. The trade is stored together with the hidden units it lit.
4. After 60 ledgers (about 5 minutes, so at least one Reflector update lands), anyone calls `settle(trader, n)`.
5. The contract values the trade at the oracle's price now. If the pool lost, the label is toxic (+1); otherwise benign (−1). The network learns from the hidden units stored at swap time, and the trader's record updates.
6. Both steps emit events: the input bits, hidden units, score and fee on swap; the label and the weights before and after on settle.

## The network

| Layer | Shape | Learns |
|---|---|---|
| Input | 61 bits: six thermometer-encoded numbers and a direction bit pair | — |
| Hidden | 64 units, each a fixed ±1 projection of the inputs, generated from seed `0x504C4153` | no |
| Output | 64 integer weights and a bias, clamped to ±2000 | yes: perceptron with margin 60, step 1 |

Integers only, as Soroban requires. A hidden unit is one XOR, one popcount and one compare.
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
| `deposit`, `withdraw` | liquidity provider, signed | add or remove liquidity pro rata |
| `net`, `trade`, `trader`, `reserves`, `price`, `config` | anyone, read-only | state |

## What testnet taught it

Five deployments. Each run exposed something the tests had not, and the next pool fixed it.
Every run is archived in [`evidence/`](evidence/) with its trades and agent log.

| Pool | What the live run showed | What changed |
|---|---|---|
| 1 | 10 swaps failed on chain: two agents in one ledger both wrote `Trade(next_id)` | Trades keyed per trader |
| 2 | Labels were right (26 of 27 arbitrage trades toxic, 7 of 51 noise), learning too slow | Larger step, chosen from a replay of these trades |
| 3 | Noise traders paid more than arbitrage. The arb agent quotes first and skips high fees, so only misjudged arb trades executed | New input: the trader's edge against the oracle |
| 4 | Toxic trades paid more than benign (69 vs 52 bps), arb skipped 30 trades, but fees swung: one settle moved every score by up to 1,024 | Step 1, chosen in a local model of this market on held-out seeds |
| 5 | Running | — |

Across pools 2–4 the contract's own label matched the agents' roles: 62 of 69 settled
arbitrage trades were toxic, against 20 of 142 noise trades.

## Where the guarantee is enforced

| Guarantee | Module | The test that covers it |
|---|---|---|
| The contract computes what the spec computes, bit for bit | `contracts/net` | `matches_the_spec_bit_for_bit` |
| A new pool charges the base fee | `contracts/pool` | `a_new_pool_charges_the_base_fee` |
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
| Swap, network included | 843,007 CPU instructions in the test host; 2.71M declared on testnet, 0.128 XLM fee ([tx](https://stellar.expert/explorer/testnet/tx/7b7e6d1c41c0549d23a957e97513db1201aea6ad2119897d554bee5930e30d7d)) |
| Settle, learning included | 512,809 in the test host; 2.46M declared, 0.0011 XLM fee ([tx](https://stellar.expert/explorer/testnet/tx/1b4eb24b61f04ca2fcc8d93605524f739b7f5aed7133c388390997aeea1941e1)) |
| Limit per transaction | 400,000,000 instructions |
| Wasm | 25,132 of 131,072 bytes |

Most of a swap's fee is rent for the stored trade, which is kept for 30 days. That's longer
than settlement needs; shortening it is the main saving left.

## Limitations

- **Our agents, real chain.** Every trade is a real testnet transaction, but the flow comes from five agents we wrote, not from a market.
- **The label is one price check.** On a single trade, luck and information look the same. The network learns patterns that tend to precede losses.
- **Early learning.** Each archived run lasted about 25 minutes; step 1 learns slowly, and pool 5's longer run is the first with the final settings.
- **Identity resets.** A trader can move to a fresh address to clear its record; the other five inputs don't depend on identity.
- **Testnet only.**

## Project layout

```
contracts/net/         the network: integer forward pass and learning step, no_std
contracts/pool/        the Soroban pool: swap, settle, liquidity, events, 12 tests
experiments/net.py     the spec, and the golden vectors every copy is tested against
experiments/           replay.py and market_model.py: setting choice only, not evidence
agents/src/            run.ts (agents + keeper), audit.ts, verify.ts, report.ts, export.ts
scripts/deploy-testnet.sh   plan-then-deploy for the pool, tokens, oracle and agents
evidence/pool-1..4/    each live run: deployment, trades from events, report, agent log
docs/                  DESIGN, BUILD, EVIDENCE, PITCH
```

## Tests

| Suite | Command | Tests |
|---|---|---|
| Network crate | `cargo test -p plasticity-net` | 4 |
| Pool contract | `cargo test -p plasticity-pool` | 12 |
| Agents (incl. the audit's network vs the spec) | `cd agents && npm test` | 4 |
| **Total** | | **20** |

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs all three suites, type-checks
the agents, and fails if the Wasm reaches the size limit.

## Documentation

| File | What it holds |
|---|---|
| [docs/DESIGN.md](docs/DESIGN.md) | The loop, inputs, network, storage, refusals, limits of the design |
| [docs/BUILD.md](docs/BUILD.md) | Requirements, deploy, run the market, check it |
| [docs/EVIDENCE.md](docs/EVIDENCE.md) | Every figure with its source, the five deployments, costs |
| [docs/PITCH.md](docs/PITCH.md) | The pitch and the demo |
| [experiments/README.md](experiments/README.md) | The spec and how the copies are tested against it |

## License

MIT. See [LICENSE](LICENSE).
