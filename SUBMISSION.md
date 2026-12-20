# Plasticity: Build Your Bridge submission

Copy-ready text for the [Build Your Bridge hackathon](https://demo.stellarpassport.xyz/hackathons/build-your-bridge-hackathon)
on Stellar Passport (Stellar Chile, Stellar Türkiye and Rise In). Every figure links back to the
README or [docs/EVIDENCE.md](docs/EVIDENCE.md), where its source and the command that reproduces it live.

## Track and ecosystem tools

| | |
|---|---|
| Challenge | Build your Bridge |
| Track | **DeFi & Savings**: it protects liquidity providers' money from informed flow |
| Ecosystem tools used | **Reflector** (the oracle every input and every settle label is measured against) and **Smart Wallets / passkeys** (Smart Account Kit on OpenZeppelin smart accounts, fee-sponsored) |
| Bonus | Two ecosystem tools, which the challenge rewards |

## Before the deadline: Dec 21, 02:59 UTC (8:29 AM IST)

Without these the entry can't place at all.

- [ ] Every team member has a Stellar Passport builder profile with GitHub connected. The rules disqualify a team if anyone is missing one.
- [ ] The project is created on Stellar Passport under Build Your Bridge, track DeFi & Savings, with this repo linked. Check that it then shows on the hackathon's projects tab.
- [ ] The repo is public.
- [ ] The short description, description and links below are pasted in.
- [ ] The demo video link is filled in below.

## Short description (100 characters max)

```
Plasticity: a Stellar pool whose fee is set by a neural network that learns on-chain.
```

## Links

| | |
|---|---|
| Live site and console | https://plasticity-alpha.vercel.app (console at `/dashboard/`) |
| Source | https://github.com/subheeksh5599/plasticity |
| Live checks (every 6 hours) | https://github.com/subheeksh5599/plasticity/actions/workflows/live.yml |
| Pool contract (testnet, pool 8) | [`CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF`](https://stellar.expert/explorer/testnet/contract/CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF) |
| Try it in two minutes | https://plasticity-alpha.vercel.app/dashboard/#/trade: passkey wallet, swap, watch it settle |
| Guarded swaps (fee-capped swap contract) | refused on chain [`db9bc130…`](https://stellar.expert/explorer/testnet/tx/db9bc130c7e9653dc4be521f13af7aeef99641e4b3f866d614207b0210932482), allowed [`6107a989…`](https://stellar.expert/explorer/testnet/tx/6107a98997a65079ff7253ca286f596ab62dd27b3578a230976f1a63a277b00d) |
| Router over pool 8 and pool 9 (surcharge curve) | refused on chain [`a7c3f0db…`](https://stellar.expert/explorer/testnet/tx/a7c3f0dbc746f0dadf088f67405b4ce0e456fe2fa643a25261c408b5d0fa13fe), routed around pool 9 by the cap [`99c7d11c…`](https://stellar.expert/explorer/testnet/tx/99c7d11c3ed6257686ea18b98d0d1f9454ef8f9498e0a4e772af85710bf56f2d), routed to pool 9 at its 100 bps surcharge [`e048258e…`](https://stellar.expert/explorer/testnet/tx/e048258e587414b30a8e88f2a61dc3c290cd79b150b2a7c6b49d304be1510e81) |
| Passkey wallet swap | [trade #214, tx `4616e7dc…`](https://stellar.expert/explorer/testnet/tx/4616e7dc7ecb92e0b828333d1a1fee8d4e2241a5596c3164c06beee66a2c890f) |
| Demo video | *(add the link here)* |

## Description

Take Ana (an example, not a real user): a freelancer in Buenos Aires paid in USDC on Stellar, who
keeps her savings in dollars and could earn on them by providing liquidity to an XLM/USDC pool,
a dollar-savings product that fits Argentina, Türkiye and much of APAC. When you provide
liquidity you earn a fee from everyone who trades against the pool. But some traders know the
price is about to move, mostly arbitrage bots, and trade against you just before it does. On
Stellar's biggest XLM/USDC pool, providers earned $2,499 in fees in two weeks of December 2026
and traders as a group took $1,997 of it back (24 bps of $833,038 traded, measured against the
price five minutes later): providers kept 6 of every 30 bps. A flat fee charges the informed
traders the same as everyone else.

On our live testnet pool (pool 8, 5,794 trades by 20 Dec), trades that turned out toxic paid 78 bps
on average against 33 bps for benign ones, and the higher fees charged back 60% of what toxic trades
took from the pool, while ordinary traders mostly kept paying the base 30 bps.

On real mainnet trades it does not work yet, and we say so up front: replayed on four held-out
days, the network is right 58.2% of the time against 57.9% for a constant guess, and on-chain
learning raises everyone's fee rather than separating them. The cause we can see is the price it
reads: Reflector updates every five minutes, while real arbitrage trades within seconds. Until
that changes, traders can cap their own fee with the fee-capped swap contract, which swaps only
below the fee they name.

Anyone can be the liquidity provider it protects: the console's Provide liquidity page deposits
from a passkey wallet, shows your share of the pool, what each trade since you joined paid you,
and how much of that came from charging informed trades above the flat 0.30%. Withdraw any time.

Plasticity is a constant-product pool on Soroban whose fee is set per trade by an integer neural
network inside the contract (64 inputs, hidden layers of 64 and 32 units, one output). The
network reads its inputs from the chain, not from the caller: trade size against the reserve,
distance from Reflector's price, recent movement, the trader's edge against the oracle, and the
trader's toxic rate. Its score sets the fee: `min(1000, 30 + max(0, score) / 2)` bps.

Sixty ledgers later (about five minutes) anyone can settle the trade, without a signature. The
contract values the trade at Reflector's price, labels it toxic if the trader won at the pool's
expense, and the output layer takes a learning step on that label in the same transaction. Nobody
labels data by hand, and nobody holds an admin key: the hidden layers are compiled into the Wasm
(their hash is readable through `model()`), and `settle` is the only path that changes the
output layer. Anyone can also run the network on inputs of their own with `run_model`.

Traders sign with a passkey. The console creates a Smart Account Kit wallet (OpenZeppelin smart
accounts) with one fingerprint; a small relay pays the fees and can only sponsor wallet creation
and calls into the pool, so it can never sign for the wallet.

**Ask the pool.** The console also has a chatbot whose network is a Soroban contract: a 2-layer
integer transformer (about 71,000 int8 weights compiled into the Wasm) that answers questions
about Plasticity one token per free contract call. The page shows the raw call and result for each
word and re-runs it in the browser from the published weights. When an answer needs a live
number, the model writes a tool token and the chat contract reads the pool's price, Reflector's
price, the trade count or the learning steps from the pool contract. Design: [docs/CHAT.md](docs/CHAT.md).

**Results.** On testnet pool 7 (331 swaps, 304 settles from our agents and visitors), trades that
settled toxic paid 107 bps against 44 bps for benign ones, and the fees above the 30 bps base won
back 125% of what toxic trades took. On 14 days of real mainnet flow, read-only, the network does
**not** beat a guess yet: 58.2% against 57.9% for always guessing the majority on four held-out
days. We say so on the landing page, in the console and in the README, with the reasons we can
see.

## How it's made

- **Contracts (Rust, soroban-sdk 30).** `contracts/net` is the network as a `no_std` crate:
  ternary hidden weights, integer biases, a hidden unit is two ANDs, two popcounts, an add and a
  compare. `contracts/pool` is the pool: `swap`, `settle`, `quote`, `run_model`, liquidity,
  events. A swap costs about 812,000 instructions with both hidden layers, 0.2% of the
  400M-instruction limit. The Wasm is about 30 KB.
- **Chatbot (Rust and Python).** `contracts/chat-model` is a `no_std` integer transformer (shift
  instead of layer norm, a 32-entry table instead of softmax); `contracts/chat` wraps it with
  `next_token`, `reply`, `live` and `model`. `training/chat/train.py` trains with the exact integer
  forward pass in the loop; CI checks the Rust crate, the contract, the console's copy and a
  numpy-only re-run against the same vectors, and meters a full answer as Wasm against the
  400M-instruction limit.
- **Training (Python).** `training/train.py` trains the hidden layers with a straight-through
  estimator, so what it measures is the exact integer network, on 18,277 mainnet trades and 776
  testnet trades labelled by the contract's own rule. Settings were picked on validation; the
  held-out sets were scored once. `experiments/net.py` is the spec; the Rust crate, the agents'
  TypeScript copy and the console's copy are all tested against its golden vectors bit for bit.
- **Mainnet study.** `training/mainnet/` fetches Stellar's XLM/USDC pool from Horizon and
  computes, for each trade, exactly what the contract would have seen and how it would have
  labelled it.
- **Agents (TypeScript).** Three noise traders, an arbitrage agent working against Reflector's
  price, a keeper that settles matured trades, and an AI trader (an OpenAI-compatible language
  model) that commits a SHA-256 of each decision on chain as a memo before it trades.
- **Audit and refusal checks.** `npm run audit` pages every swap and settle event and replays
  every layer, score, fee and learning step with a separate implementation, then compares the
  result with the contract's `net()`. `npm run verify` triggers each reachable refusal on the
  live contract and passes only on the exact error. Both, with `npm run verify-deployment` (each contract's
  deployed Wasm hashed against the record), run every 6 hours on GitHub Actions against the live
  contracts; the first run replayed 5,792 swaps and 5,764 settles and passed 14/14 deployment checks.
- **Console (React, Vite, stellar-sdk, Smart Account Kit).** Reads the pool from testnet in the
  browser, runs the model on the contract, trades from a passkey wallet, shows each learning
  step and the AI trader's checked decisions.
- **Relay (Node).** Fee sponsor for passkey wallets; simulates in enforcing mode before paying,
  so a bad passkey signature costs nothing.
- **Built on, not just built.** `contracts/guard` is a second contract that asks the pool's
  network about a trade in the same transaction and swaps or reverts: a fee cap for the trader,
  and the pattern any router, vault or lending market can use to read the network
  ([docs/INTEGRATE.md](docs/INTEGRATE.md)). Tested against the real pool. `contracts/router`
  is the DEX side: it asks several pools' networks for their fee on a trade and swaps on the one
  that pays out most under the trader's cap; on testnet it routes between pool 8 and pool 9, the
  same contract built with a surcharge fee curve picked on mainnet validation days (ordinary
  traders pay 14.7% less than under a flat rise on the held-out days, against 9.5% for pool 8's).
- **Tests.** 76: 7 network, 17 pool (including seeded random walks of swaps, deposits,
  withdrawals and settles that check the books after every step), 1 pool 9, 5 guard, 7 router,
  4 chatbot network, 6 chatbot contract, 12 agents, 6 console, 11 relay. CI runs all of them, type-checks, builds
  the console, and meters the chat contract as Wasm against the instruction limit.

## Why Stellar, and which Stellar tools

| Stellar part | Role |
|---|---|
| Soroban | Room for the network on every swap and a learning step on every settle |
| Reflector (ecosystem tool) | The oracle price the inputs and the settle label are measured against |
| Smart Wallets / passkeys (ecosystem tool): Smart Account Kit, OpenZeppelin smart accounts | Passkey wallets, no seed phrase, fee-sponsored by our relay |
| Stellar Asset Contracts | XLM and the test dollar trade as standard tokens |
| 5-second ledgers | A 60-ledger settle delay is about five minutes |

## A judge's path, about five minutes

1. Open the console's **Model** page and run "Arbitrage", then "Ordinary trade": the live
   contract computes every layer and the fee, and the page's own copy agrees bit for bit.
2. On **Trade**, create a passkey wallet and swap. The network prices the trade when it lands, and the page shows the fee charged.
3. About five minutes later the trade settles; **Network** shows the label and the weights moving.
4. `scripts/verify-in-6.sh` (README, "Verify in 6 calls"): the trained-layer hash, the deployed
   code's hash, no admin function, the learning steps, the fee-capped swap and a full replay of every
   fee, each checked against this repository.
5. README, "Real mainnet flow": where the network falls short on real trades, and why.

## Honest scope

- Testnet only. Nothing is deployed or spent on mainnet; the mainnet study is read-only.
- The testnet flow comes from agents we wrote plus visitors, not from a real market.
- No edge on real mainnet flow yet. The contract can only see a five-minute oracle price.
- Frozen hidden layers mean retraining needs a new pool; there is no upgrade path by design.
- The AI trader's reasoning is committed on chain, but the model call runs off-chain.
