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
- [x] The demo video link is filled in below.

## Short description (100 characters max)

```
A Stellar pool whose on-chain neural network charges informed traders more, protecting LPs' fees.
```

## Links

| | |
|---|---|
| Live site and console | https://plasticity-alpha.vercel.app (console at `/dashboard/`) |
| Source | https://github.com/subheeksh5599/plasticity |
| Live checks (every 6 hours) | https://github.com/subheeksh5599/plasticity/actions/workflows/live.yml |
| Pool contract (testnet, pool 8) | [`CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF`](https://stellar.expert/explorer/testnet/contract/CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF) |
| For judges: two minutes | [JUDGES.md](JUDGES.md): the console, the guarded swaps and the Pool 10 replay, each with what you should see |
| Every claim and its status | [CLAIMS.md](CLAIMS.md) (threat model: [SECURITY.md](SECURITY.md)) |
| Pool 10 replay on mainnet trades | [`evidence/pool10/mainnet-replay.json`](evidence/pool10/mainnet-replay.json); rerun with `python3 training/mainnet/side_fee.py` |
| Try it in two minutes | https://plasticity-alpha.vercel.app/dashboard/#/trade: passkey wallet, swap, watch it settle |
| Guarded swaps (fee-capped swap contract) | refused on chain [`db9bc130…`](https://stellar.expert/explorer/testnet/tx/db9bc130c7e9653dc4be521f13af7aeef99641e4b3f866d614207b0210932482), allowed [`6107a989…`](https://stellar.expert/explorer/testnet/tx/6107a98997a65079ff7253ca286f596ab62dd27b3578a230976f1a63a277b00d) |
| Router over pool 8 and pool 9 (surcharge curve) | refused on chain [`a7c3f0db…`](https://stellar.expert/explorer/testnet/tx/a7c3f0dbc746f0dadf088f67405b4ce0e456fe2fa643a25261c408b5d0fa13fe), routed around pool 9 by the cap [`99c7d11c…`](https://stellar.expert/explorer/testnet/tx/99c7d11c3ed6257686ea18b98d0d1f9454ef8f9498e0a4e772af85710bf56f2d), routed to pool 9 at its 100 bps surcharge [`e048258e…`](https://stellar.expert/explorer/testnet/tx/e048258e587414b30a8e88f2a61dc3c290cd79b150b2a7c6b49d304be1510e81) |
| Passkey wallet swap | [trade #214, tx `4616e7dc…`](https://stellar.expert/explorer/testnet/tx/4616e7dc7ecb92e0b828333d1a1fee8d4e2241a5596c3164c06beee66a2c890f) |
| Demo video | https://youtu.be/Szthjb0XqXc |

## Description

**The problem.** People who provide liquidity to a trading pool earn a fee from everyone who trades
against it. But some traders know the price is about to move, mostly arbitrage bots, and trade
just before it does. On Stellar's biggest XLM/USDC pool, providers earned $2,499 in fees in two
weeks of December 2026 and traders as a group took $1,997 of it back (24 bps of $833,038 traded,
measured against the price five minutes later): providers kept 6 of every 30 bps. A flat fee
charges the informed traders the same as everyone else. This hits liquidity providers on Stellar
AMMs, and the DEX teams (Soroswap, Aquarius, Phoenix) who set those fees.

**What Plasticity does.** It is a constant-product pool on Soroban whose fee is set per trade by
an integer neural network inside the contract. The network reads its inputs from the chain at
swap time and sets the fee in the same transaction. About five minutes later anyone can settle
the trade: the contract values it at Reflector's price, labels it toxic if the trader won at the
pool's expense, and the network learns from that label. No server sets a fee and nobody holds an
admin key.

**The result on real trades: Pool 10 (a replay, not a live result).** Pool 10 is the pool built
with a side fee: it keeps, per side of the market, a decayed record of how many recent settled
trades were toxic (half-life 12 hours), and adds 55 bps when that side's recent toxic rate is 60%
or more and the network scores the trade 0 or more. Every setting was picked on mainnet validation
days. On four held-out days of real trades from Stellar's main XLM/USDC pool it charged toxic
trades 179.5% of what they took from the pool, while ordinary trades paid 9.5 bps more on average,
46% less than a flat fee rise collecting the same; pool 9's curve recovers 62% and pool 8's 36% on
the same days. It clears 100% on each held-out day (160% to 205%). The caveats: it is a replay
(Reflector's five-minute price, labels from the price five minutes later, traders who could not
react to the higher fee); on the first 8 days, which picked no setting, it recovers 58%; and in two
45-minute live runs on testnet with our agents, pool 10 surcharged 19 trades, 18 of them toxic, but
our agents trade both sides about equally, so it charged back only 1.3% and 7.4% of the toxic loss
([evidence](evidence/pool10/README.md)). The network alone does
not beat a guess on mainnet (58.2% against 57.9%), and learning on chain there raises everyone's
fee rather than separating them.

**Live on testnet: pool 8.** By 20 Dec, 5,794 trades from our agents (an arbitrage bot, noise
traders, an AI trader) and visitors: trades that turned out toxic paid 78 bps on average against
33 bps for benign ones, and the higher fees charged back 60% of what toxic trades took from the
pool, while ordinary traders mostly kept paying the base 30 bps. Every fee replays bit for bit from
chain events. Traders can also cap their own fee with the fee-capped swap contract, which swaps
only below the fee they name.

Anyone can be the liquidity provider it protects: the console's Provide liquidity page deposits
from a passkey wallet, shows your share of the pool, what each trade since you joined paid you,
and how much of that came from charging informed trades above the flat 0.30%. Withdraw any time.

**How the network works.** 64 inputs, hidden layers of 64 and 32 units, one output; integers only.
Its inputs: trade size against the reserve, distance from Reflector's price, recent movement, the
trader's edge against the oracle, and the trader's toxic rate. Pool 8's fee is
`min(1000, 30 + max(0, score) / 2)` bps. Settling needs no signature; in the current source it
prices each trade at Reflector's price at the trade's maturity time (swap time plus the settle
delay), so a late keeper cannot change the label (the live pools 8 and 9 were built before this).
The hidden layers are compiled into the Wasm (their hash is readable through `model()`), and
`settle` is the only path that changes the output layer. Anyone can run the network on inputs of
their own with `run_model`.

Traders sign with a passkey. The console creates a Smart Account Kit wallet (OpenZeppelin smart
accounts) with one fingerprint; a small relay pays the fees and can only sponsor wallet creation
and calls into the pool, so it can never sign for the wallet.

**Ask the pool.** The console also has a chatbot whose network is a Soroban contract: a 2-layer
integer transformer (about 71,000 int8 weights compiled into the Wasm) that answers questions
about Plasticity one token per free contract call. The page shows the raw call and result for each
word and re-runs it in the browser from the published weights. When an answer needs a live
number, the model writes a tool token and the chat contract reads the pool's price, Reflector's
price, the trade count or the learning steps from the pool contract. When its language-model
agent is busy, the console answers plainly from chain data instead of showing an error. Design:
[docs/CHAT.md](docs/CHAT.md).

**Results.** On testnet pool 7 (331 swaps, 304 settles from our agents and visitors), trades that
settled toxic paid 107 bps against 44 bps for benign ones, and the fees above the 30 bps base won
back 125% of what toxic trades took. On 14 days of real mainnet flow, read-only, the network does
**not** beat a guess yet: 58.2% against 57.9% for always guessing the majority on four held-out
days. We say so on the landing page, in the console and in the README, with the reasons we can
see. Every claim, with its evidence and status, is in [CLAIMS.md](CLAIMS.md).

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
- **For other builders.** `sdk/` is `plasticity-sdk` 0.1.0 (not published yet): typed clients
  for pools 8, 9 and 10, the guard and the router, and helpers (`quoteFee`, `price`, `net`,
  `model`, `runModel`, `buildSwap`, `buildGuardedSwap`, `buildRoutedSwap`, `buildSettle`), with
  13 offline tests. A release workflow builds six SEP-55 attested Wasm files, so a contract
  deployed from a release shows "source verified" on stellar.expert
  ([docs/VERIFIED-BUILD.md](docs/VERIFIED-BUILD.md)); the contracts deployed today predate it.
- **Tests.** Every suite runs in CI (the total is on the README's Tests line): the network
  against its spec, the pool (including seeded random walks that check the books and the value per
  share after every step, and tests against the real Reflector contract), the Rust network
  against Python on thousands of fresh random inputs, pools 9 and 10, the guard, the router, the
  chatbot network and contract, the agents, the console, the relay and the SDK. CI also
  type-checks, builds the console, and meters the chat contract as Wasm against the instruction limit.

## Why Stellar, and which Stellar tools

| Stellar part | Role |
|---|---|
| Soroban | Room for the network on every swap and a learning step on every settle |
| Reflector (ecosystem tool) | The oracle price the inputs and the settle label are measured against |
| Smart Wallets / passkeys (ecosystem tool): Smart Account Kit, OpenZeppelin smart accounts | Passkey wallets, no seed phrase, fee-sponsored by our relay |
| Stellar Asset Contracts | XLM and the test dollar trade as standard tokens |
| 5-second ledgers | A 60-ledger settle delay is about five minutes |

## A judge's path

The two-minute and ten-minute paths, each step with what you should see, are in
[JUDGES.md](JUDGES.md). In short:

1. On the console's Overview, **Try it: one passkey, one trade**: a passkey wallet, test tokens and
   a 10 XLM swap priced by the network.
2. **Model**: run "Arbitrage", then "Ordinary trade"; the live contract computes every layer and the
   fee, and the page's own copy agrees bit for bit. **Network**: the weights and learning steps.
3. The fee-capped swap refused at 86 bps and allowed at 87, one ledger apart (links above).
4. The Pool 10 replay: [`evidence/pool10/mainnet-replay.json`](evidence/pool10/mainnet-replay.json),
   rerun with `python3 training/mainnet/side_fee.py`, with its caveats.
5. About five minutes later, **Trades**: your swap settled and learned from.
6. [`scripts/verify-in-6.sh`](scripts/verify-in-6.sh) ([README, Verify in 6 calls](README.md#verify-in-6-calls)),
   `npm run audit`, `cargo test --workspace`. Where the network falls short on real trades:
   [docs/RESULTS.md](docs/RESULTS.md#real-mainnet-flow).

## Honest scope

- Testnet only. Nothing is deployed or spent on mainnet; the mainnet study is read-only.
- The testnet flow comes from agents we wrote plus visitors, not from a real market.
- The network alone has no edge on real mainnet flow yet; the contract can only see a five-minute oracle price.
- Pool 10's 179.5% is a replay of real trades. Its two live testnet runs charged back 1.3% and 7.4% of the toxic loss, because our agents' flow is not one-sided like mainnet's.
- Not audited by a third party ([SECURITY.md](SECURITY.md)).
- Frozen hidden layers mean retraining needs a new pool; there is no upgrade path by design.
- The AI trader's reasoning is committed on chain, but the model call runs off-chain.
