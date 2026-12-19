<div align="center">

# PLASTICITY

### A liquidity pool on Stellar with a neural network inside it. The network sets every swap's fee, and it learns on-chain from how each trade turned out.

[![Tests](https://img.shields.io/badge/tests-38%20passing-16a34a)](#tests)
[![Live](https://img.shields.io/badge/live-Stellar%20testnet-7c3aed)](#live-status)
[![Soroban](https://img.shields.io/badge/soroban--sdk-30-0f172a)](contracts/pool/src/lib.rs)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow)](LICENSE)

[![Design](https://img.shields.io/badge/read-the%20design-2563eb)](docs/DESIGN.md)
[![Evidence](https://img.shields.io/badge/read-the%20evidence-2563eb)](docs/EVIDENCE.md)
[![Run it](https://img.shields.io/badge/run-it%20yourself-2563eb)](docs/BUILD.md)
[![Console](https://img.shields.io/badge/open-the%20live%20console-c6f432)](https://plasticity-alpha.vercel.app/dashboard/)

</div>

On Stellar's biggest XLM/USDC pool, traders took **24 bps of every dollar traded** from its
liquidity providers over the last two weeks, measured against the price five minutes later:
$1,997 on $833,038 of volume ([how we measured](#real-mainnet-flow)). A flat fee charges that
flow the same as everyone else.

Plasticity is a constant-product pool whose fee is set per trade by an integer neural network
inside the Soroban contract (64 inputs, two hidden layers of 64 and 32 units, one output). The
network reads its inputs from the chain: trade size, distance from Reflector's price, recent
movement, the trader's edge against the oracle, and the trader's record. Its score sets that
trade's fee. Five minutes later anyone can settle the trade: the contract prices it at the
oracle, labels it toxic if the trader won at the pool's expense, and the output layer learns
from that label in the same transaction. Anyone can also run the network on inputs of their own.
The hidden layers were trained on 18,277 real mainnet trades and 776 testnet trades, every one
labelled by the contract's own rule. Traders sign with a passkey; nobody holds an admin key.

```
THE NETWORK RUNS IN THE POOL        ≠  A MODEL BEHIND AN API
THE CONTRACT WRITES THE LABELS      ≠  A TEAM LABELLING DATA
EVERY INPUT IS READ ON-CHAIN        ≠  NUMBERS A CALLER TYPES IN
ANYONE CAN REPLAY EVERY STEP        ≠  TRUST THE WEIGHTS
```

> **Where it stands.** On our testnet market the network prices informed flow: toxic trades paid
> 107 bps against 44 for benign ones on pool 7. On real mainnet flow it **does not beat a guess
> yet** (58.2% against 57.9% on four held-out days). [Why, and what that means.](#real-mainnet-flow)

## Live status

| Surface | Status | The evidence |
|---|---|---|
| Pool contract (pool 8) | Live on testnet: 64 → 64 → 32 → 1, trained on mainnet and testnet trades, `run_model` open to anyone | [`CBJX6HOQ…FSRF`](https://stellar.expert/explorer/testnet/contract/CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF) |
| Site and console | Live: run the model on the contract, trade the pool from a passkey wallet, watch it learn | [plasticity-alpha.vercel.app](https://plasticity-alpha.vercel.app/dashboard/#/model) |
| Passkey wallets | Smart Account Kit (OpenZeppelin smart accounts). A wallet created, funded and swapping on testnet: the swap's authorization came from the passkey wallet, the fee from our relay | [trade #214, tx `4616e7dc…`](https://stellar.expert/explorer/testnet/tx/4616e7dc7ecb92e0b828333d1a1fee8d4e2241a5596c3164c06beee66a2c890f) |
| Fee-sponsor relay | Live; sponsors only wallet creation and calls into the pool | [`relay/src/server.ts`](relay/src/server.ts), [`/health`](https://plasticity-relay.187.127.137.136.sslip.io/health) |
| Price feed | Reflector testnet, XLM/USD, 5-minute updates | [`CCYOZJCO…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| Trading agents and keeper | Running against pool 8 on a server, under pm2 | [`agents/src/run.ts`](agents/src/run.ts), [`scripts/agents-to-vps.sh`](scripts/agents-to-vps.sh) |
| AI trader | A language model (gpt-oss-120b) trading against the network every 2–3 minutes. Each decision is committed on chain (memo = SHA-256 of what it saw and said) before it acts; the console re-hashes and checks it | [`agents/src/ai.ts`](agents/src/ai.ts), [feed](https://plasticity-ai.187.127.137.136.sslip.io/status), first trade [#125](https://stellar.expert/explorer/testnet/tx/2222b9d11c600bbfe1bb5685c7e38c382ff742043efc28b8fb3581c81c9413f6) |
| Mainnet study | 47,689 trades from Stellar's XLM/USDC pool, Dec 5–19 2026, read-only; nothing deployed or spent on mainnet | [`training/mainnet/`](training/mainnet/) |
| Training | Settings picked on validation, two held-out tests scored once | [`training/train.py`](training/train.py), [`experiments/weights.json`](experiments/weights.json) |
| Earlier live runs | Pools 1–7, 1,180 swaps, each run archived with its trades and agent log | [`evidence/`](evidence/) |
| Independent audit | Pools 4–7 replayed from their events: every layer, score, fee, learning step and the final weights match; pool 8 checked live by `npm run audit` | [`evidence/pool-7/audit.txt`](evidence/pool-7/audit.txt) |
| Refusals on the live contract | Each reachable error triggered and confirmed | `npm run verify` |
| Tests | 25 passing, CI green | [Tests](#tests) |

## Results

### On testnet: pool 7, the trained two-layer network

331 swaps and 304 settles from three noise traders, one arbitrage agent working against
Reflector's price, and visitors. Read from the pool's own events
([`evidence/pool-7/results.json`](evidence/pool-7/results.json), audit
[`evidence/pool-7/audit.txt`](evidence/pool-7/audit.txt)).

| | Average fee |
|---|---|
| Trades that settled toxic | **107 bps** |
| Trades that settled benign | **44 bps** |
| Arbitrage agent | 113 bps |
| Noise traders | 47 bps |

- The contract's label matched who was trading: 82 of 87 settled arbitrage trades were toxic, against 30 of 213 noise trades.
- The fees above the 30 bps base won back **125%** of what toxic trades took from the pool. Pool 2, with the first settings, won back 2%.

### Real mainnet flow

We took 14 days of trades from Stellar mainnet's XLM/USDC constant-product pool (30 bps fee,
the same design as ours) and computed, for each one, exactly what our contract would have seen
and how it would have labelled it ([`training/mainnet/featurize.py`](training/mainnet/featurize.py)):
the pool's reserves before the trade, a Reflector-style 5-minute price, and the result at the
price five minutes later.

| | |
|---|---|
| Trades of $1 or more | 18,277 from 345 accounts, $833k of volume in the 13.5 days with prices |
| What traders took from liquidity providers before fees | **24 bps** of volume ($1,997) |
| The pool's flat 30 bps fee | covered it, leaving providers +6 bps |
| Held-out test, last 4 days (4,394 trades) | network **58.2%**, majority guess 57.9% |
| Average fee it would charge toxic / benign trades | 38 / 36 bps |

The network does not separate real toxic trades from benign ones yet. Three reasons we can see:

1. **The loss is spread thin.** Over 14 days it came from most traders a little at a time, not from a few the network can recognise. The pool's two largest traders were profitable for it.
2. **The contract sees an old price.** Reflector's feed updates every five minutes; real arbitrage trades against the live exchange price. With a fresh one-minute price the same network reaches 61% against 57%, still without separating fees.
3. **On testnet, informed flow is easy to recognise.** Our arbitrage agent trades whenever the pool drifts from the oracle. That's why the testnet numbers are strong and why they don't transfer.

What the mainnet data did change: it showed that the trader's record saturated (a bot toxic
75% of the time looked like one toxic 40%), so pool 8 reads the trader's **toxic rate**.

## Table of contents

- [Live status](#live-status)
- [Results](#results)
- [Real mainnet flow](#real-mainnet-flow)
- [The 20-second pitch](#the-20-second-pitch)
- [Stellar tools used](#stellar-tools-used)
- [Verify it yourself](#verify-it-yourself)
- [What Plasticity is NOT](#what-plasticity-is-not)
- [How it works](#how-it-works)
- [The network](#the-network)
- [Talk to Xork: a transformer in a contract, and an agent](#talk-to-xork-a-transformer-in-a-contract-and-an-agent)
- [Architecture](#architecture)
- [What testnet taught it](#what-testnet-taught-it)
- [Where the guarantee is enforced](#where-the-guarantee-is-enforced)
- [Who controls what](#who-controls-what)
- [Attack → test](#attack--test)
- [Cost](#cost)
- [Limitations](#limitations)
- [Project layout](#project-layout)
- [Tests](#tests)
- [Run it locally](#run-it-locally)
- [Documentation](#documentation)
- [License](#license)

## Stellar tools used

| Tool | Where | What it does here |
|---|---|---|
| Soroban smart contracts | [`contracts/pool`](contracts/pool/src/lib.rs), [`contracts/net`](contracts/net/src/lib.rs), [`contracts/chat`](contracts/chat/src/lib.rs) | The pool and the network: forward pass on every swap, learning step on every settle. The chatbot: a transformer that answers from inside a contract and reads the pool |
| Reflector | `oracle_price` in [`contracts/pool/src/lib.rs`](contracts/pool/src/lib.rs) | XLM/USD price for the network's inputs and for the settle label |
| Smart Wallets / passkeys (Smart Account Kit, OpenZeppelin smart accounts) | [`dashboard/src/lib/passkey.ts`](dashboard/src/lib/passkey.ts), [`relay/`](relay/src/server.ts) | Traders create a wallet with a fingerprint; the relay pays the fees and can't sign for them |
| Stellar Asset Contracts | `deployments.testnet.json` | XLM and the test dollar PUSD trade as standard tokens |

Built for the [Build Your Bridge](https://demo.stellarpassport.xyz/hackathons/build-your-bridge-hackathon)
hackathon, DeFi & Savings track. Submission text: [SUBMISSION.md](SUBMISSION.md).

## Verify it yourself

Both commands read the live pool in [`deployments.testnet.json`](deployments.testnet.json) and need no keys.
The output below was recorded at ledger 6327273 against pool 7 (`CA54TEP6…`), just before pool 8
was deployed at ledger 6328121; run the same commands to check pool 8.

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
- **Not a large model.** 64 → 64 → 32 → 1, ternary hidden weights, about 4,200 non-zero. Small enough to run on every swap for 0.2% of the instruction limit.
- **Not proven on real flow.** It prices our testnet arbitrage; on 14 days of real mainnet trades it doesn't beat a guess yet. See [Real mainnet flow](#real-mainnet-flow).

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
| Input | 64 bits: five thermometer-encoded numbers, the trader's toxic rate on thresholds 20–80%, a direction pair | — |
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

## Talk to Xork: a transformer in a contract, and an agent

The console's [Talk to Xork](https://plasticity-alpha.vercel.app/dashboard/#/ask) page is a chat
with two halves. The on-chain half is a network inside a Soroban contract ([`contracts/chat`](contracts/chat/src/lib.rs)). It is
a 2-layer integer transformer (2 heads, d=48, context 80, about 71,000 int8 weights compiled into
the Wasm) trained on 37 topics about Plasticity. Each word is one `next_token` call to the
contract, run free by simulation; the page shows the raw call and result for every word, and
re-runs the same step in the browser from the published weights to show both agree.

When an answer needs a live number, the model writes a tool token (`[price]`, `[oracle]`,
`[trades]`, `[steps]`) and the chat contract's `live()` reads it from the pool contract.

The page sends a message to the contract only when it matches one of the 357 phrasings the model
was trained on, because off those the small model often answers a different question. Anything
else goes to Xork's agent ([`agents/src/xork.ts`](agents/src/xork.ts)): a language model on our
server that learns about the pool only through five read-only tools (prices, a fee quote from the
network, recent trades, the network's state, the AI trader's record), each call listed under its
answer. It signs nothing. Every reply says which half wrote it.

The design and the checks are in [docs/CHAT.md](docs/CHAT.md).

## Architecture

```mermaid
flowchart TB
    subgraph Off["Off-chain, ours or anyone's"]
        direction LR
        N[noise-1..3<br/>random trades]
        A[arb<br/>trades toward Reflector's price]
        K[keeper<br/>settles matured trades]
        AI[AI trader<br/>language model picks among quotes]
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
    AI -->|quote, swap; decision hash as memo| P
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

Eight deployments. Each run exposed something the tests had not, and the next pool fixed it.
Every run is archived in [`evidence/`](evidence/) with its trades and agent log.

| Pool | What the live run showed | What changed |
|---|---|---|
| 1 | 10 swaps failed on chain: two agents in one ledger both wrote `Trade(next_id)` | Trades keyed per trader |
| 2 | Labels were right (26 of 27 arbitrage trades toxic, 7 of 51 noise), learning too slow | Larger step, chosen from a replay of these trades |
| 3 | Noise traders paid more than arbitrage. The arb agent quotes first and skips high fees, so only misjudged arb trades executed | New input: the trader's edge against the oracle |
| 4 | Toxic trades paid more than benign (69 vs 52 bps), arb skipped 30 trades, but fees swung: one settle moved every score by up to 1,024 | Step 1, chosen in a local model of this market on held-out seeds |
| 5 | Toxic trades paid 80 bps against 37 for benign in the later half; the arb agent skipped 40 trades. Each swap paid 0.128 XLM, mostly rent for a stored trade kept 30 days | Stored trades keep the network's minimum lifetime instead |
| 6 | Toxic trades paid 73 bps against 32 for benign in the later half; extra fees won back 29% of toxic losses; swap fee 0.032 XLM. But the network starts from zero, so it priced nothing for its first ~100 settles, and it had no way to be queried directly | Two hidden layers trained on pools 5–6's labelled trades, compiled in; `run_model` |
| 7 | Toxic trades paid 107 bps against 44 for benign; extra fees won back 125% of toxic losses. Tested on 14 days of real mainnet flow, it had no edge, and the trader's record saturated | The trader's toxic rate replaces the count (64 inputs); retrained on 18,277 mainnet trades plus testnet |
| 8 | Running, open to anyone in the console, passkey wallets | — |

Across pools 2–7 the contract's own label matched the agents' roles: 297 of 334 settled
arbitrage trades were toxic, against 93 of 654 noise trades.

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
| Chatbot `next_token`, longest answer's last word / full 80-token context | 362M / 390M, metered as Wasm in CI ([docs/CHAT.md](docs/CHAT.md#cost)) |
| Limit per transaction | 400,000,000 instructions |
| Wasm | 29,953 of 131,072 bytes |

The second hidden layer cost nothing measurable: the forward pass is 96 units of popcounts,
and a swap stays at 0.2% of the instruction limit.

A swap's fee fell from 0.128 XLM on pool 5 to 0.032 XLM on pool 6 when stored trades stopped
being extended to 30 days. They only have to live until settlement, about five minutes.

## Limitations

- **Our agents, real chain.** Every trade is a real testnet transaction, but the flow comes from agents we wrote, not from a market. The AI trader decides for itself, but it is one more participant, not evidence that the network works.
- **The AI trader runs on our server.** Its reasoning is committed on chain, so it cannot be rewritten afterwards, but the model call itself happens off-chain at the model provider.
- **No edge on real flow yet.** On four held-out days of mainnet trades the network is right 58.2% of the time against 57.9% for always guessing the majority, and its fees barely differ between toxic and benign trades.
- **A five-minute oracle.** The contract can only see Reflector's price, which updates every five minutes. Real arbitrage trades against the live price, so the edge input is noisy on mainnet.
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
contracts/chat-model/  the chatbot's integer transformer, no_std, weights.bin compiled in
contracts/chat/        the chatbot contract: next_token, reply, live (reads the pool), model
training/chat/         the chatbot's questions and answers, spec (model.py), training, export, check
training/              train.py; testnet trades exported from events; mainnet/ fetches and
                       featurizes Stellar's XLM/USDC pool exactly as the contract would
experiments/net.py     the spec, and the golden vectors every copy is tested against
experiments/           replay.py and market_model.py: setting choice only, not evidence
agents/src/            run.ts (agents + keeper), ai.ts (AI trader), audit.ts, verify.ts, report.ts, export.ts
dashboard/             the console: React, reads the pool from Stellar testnet, run the model,
                       trade from a passkey wallet (Smart Account Kit)
relay/                 fee-sponsor relay for passkey wallets: pool calls and wallet creation only
site/                  the hosted site: landing at /, console build at /dashboard/
scripts/deploy-testnet.sh   plan-then-deploy for the pool, tokens, oracle and agents
scripts/deploy-chat.sh      plan-then-deploy for the chatbot contract
evidence/pool-1..7/    each live run: deployment, trades from events, report, agent log
docs/                  DESIGN, BUILD, EVIDENCE, PITCH
SUBMISSION.md          hackathon submission text
```

## Tests

| Suite | Command | Tests |
|---|---|---|
| Network crate | `cargo test -p plasticity-net` | 6 |
| Pool contract | `cargo test -p plasticity-pool` | 14 |
| Chatbot network crate (vs the spec) | `cargo test -p plasticity-chat-model` | 4 |
| Chatbot contract (incl. the Wasm cost check in CI) | `cargo test -p plasticity-chat` | 6 |
| Agents (incl. the audit's network vs the spec) | `cd agents && npm test` | 4 |
| Console (its network and chatbot copy vs the spec) | `cd dashboard && npm test` | 4 |
| **Total** | | **38** |

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs all four suites, type-checks
the agents and the console, builds the console, and fails if the Wasm reaches the size limit.

## Run it locally

Requirements: Rust with the `wasm32v1-none` target, the Stellar CLI, Node 22, Python 3.
Full steps are in [docs/BUILD.md](docs/BUILD.md).

```bash
git clone https://github.com/subheeksh5599/plasticity && cd plasticity

cargo test --workspace                       # network, pool, chatbot crate and contract (30 tests)
stellar contract build --package plasticity-pool

cd agents && npm ci && npm test              # the audit's network vs the spec
npm run verify && npm run audit              # read the live pool, no keys needed
cd ../dashboard && npm ci && npm run dev     # the console on http://localhost:5174

scripts/deploy-testnet.sh                    # prints the plan; --yes deploys a new pool on testnet
scripts/deploy-chat.sh                       # prints the plan; --yes deploys the chatbot for that pool
```

Environment files: [`agents/.env.example`](agents/.env.example) (agents, keeper, AI trader) and
[`relay/.env.example`](relay/.env.example) (fee-sponsor relay). Both are testnet-only.

## Documentation

| File | What it holds |
|---|---|
| [docs/DESIGN.md](docs/DESIGN.md) | The loop, inputs, network, storage, refusals, limits of the design |
| [docs/CHAT.md](docs/CHAT.md) | Talk to Xork, the on-chain chatbot: the integer transformer, tool tokens, checks, cost |
| [docs/BUILD.md](docs/BUILD.md) | Requirements, deploy, run the market, check it |
| [docs/EVIDENCE.md](docs/EVIDENCE.md) | Every figure with its source, all eight deployments, costs |
| [SUBMISSION.md](SUBMISSION.md) | Copy-ready hackathon submission text and a five-minute judge's path |
| [docs/PITCH.md](docs/PITCH.md) | The pitch and the demo |
| [experiments/README.md](experiments/README.md) | The spec and how the copies are tested against it |

## License

MIT. See [LICENSE](LICENSE). The site's fonts are Geist, Geist Mono, Archivo and Sora, all under the SIL Open Font License 1.1; their licences ship beside them in `site/assets/fonts/`.
