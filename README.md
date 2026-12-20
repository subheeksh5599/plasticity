<div align="center">

# PLASTICITY

### A trading pool on Stellar that charges more to the traders who take money from it. A neural network inside the contract sets each fee and learns from every trade.

[![CI](https://github.com/subheeksh5599/plasticity/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/subheeksh5599/plasticity/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/tests-295%20passing-16a34a)](#tests)
[![Live checks](https://github.com/subheeksh5599/plasticity/actions/workflows/live.yml/badge.svg)](https://github.com/subheeksh5599/plasticity/actions/workflows/live.yml)
[![Release](https://img.shields.io/badge/release-v0.2.0%20attested-2563eb)](https://github.com/subheeksh5599/plasticity/releases/tag/v0.2.0)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow)](LICENSE)
![Stack](https://img.shields.io/badge/Soroban%20·%20Reflector%20·%20Passkey%20Kit%20·%20React-14151a)

[![Watch the demo](https://img.shields.io/badge/▶%20Watch%20the%20demo-4%3A32-ff0000?logo=youtube)](https://youtu.be/Szthjb0XqXc)
[![Live console](https://img.shields.io/badge/▶%20Live%20console-testnet-c8f031)](https://plasticity-alpha.vercel.app/dashboard/)
[![Judge path](https://img.shields.io/badge/Judges-2--minute%20path-2563eb)](JUDGES.md)
[![Claims](https://img.shields.io/badge/Every%20claim-with%20its%20evidence-6b7280)](CLAIMS.md)
[![Run it](https://img.shields.io/badge/Run%20it-locally-24292f)](#full-command-reference)

**[ Watch the demo ↗ ](https://youtu.be/Szthjb0XqXc)** · **[ Try it in two minutes ↓ ](#-try-it-in-two-minutes)** · **[ Verify every claim ↓ ](#verify-every-claim-in-six-calls)** · **[ Architecture ↓ ](#architecture)** · **[ Status table ↓ ](#whats-real--the-status-table)**

Built for **Build Your Bridge** (Stellar Chile · Stellar Türkiye · Rise In) · Track: *DeFi & Savings*. MIT licensed.

</div>

People who put money into a trading pool earn a small fee from every trade. But some traders, mostly
bots, know the price is about to move and trade just before it does, and that money comes out of the
pool. On Stellar's main XLM/USDC pool, over two weeks of December 2026, those traders took back
**$1,997 of the $2,499** in fees its providers earned. Plasticity is a trading pool where a small
integer neural network, compiled into the Soroban contract, reads each trade from the chain, charges
the ones that look informed more and everyone else the normal 0.30%. Five minutes later anyone can
settle the trade: the contract checks Reflector's price, labels the trade toxic or benign, and the
network learns from the answer in the same transaction. No server sets a fee, nobody holds an admin
key, and every fee the pool has charged replays bit for bit from chain events.

```
fee  =  network( what the chain says about this trade )        decided inside swap()
label = Reflector price 5 minutes later  →  did the pool lose?  decided inside settle()
learn = one step on the output layer from that label             no admin, no setter, no server
```

## Live status

| Surface | Status | The evidence |
|---|---|---|
| Pool contract (pool 8) | Live on testnet: 64 → 64 → 32 → 1, trained on mainnet and testnet trades, `run_model` open to anyone | [`CBJX6HOQ…FSRF`](https://stellar.expert/explorer/testnet/contract/CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF) |
| Site and console | Live: run the model on the contract, trade the pool from a passkey wallet, watch it learn | [plasticity-alpha.vercel.app](https://plasticity-alpha.vercel.app/dashboard/#/model) |
| Passkey wallets | Smart Account Kit (OpenZeppelin smart accounts). A wallet created, funded and swapping on testnet: the swap's authorization came from the passkey wallet, the fee from our relay | [trade #214, tx `4616e7dc…`](https://stellar.expert/explorer/testnet/tx/4616e7dc7ecb92e0b828333d1a1fee8d4e2241a5596c3164c06beee66a2c890f) |
| Fee-capped swap | Live on testnet, pointed at pool 8; one swap refused on chain and the same swap allowed one ledger later | [`CAFPWFPK…`](https://stellar.expert/explorer/testnet/contract/CAFPWFPK5QZOFK3VZ2KYTEDIZAU5CTQAJ7HXCJRGJCH2Y7VLRJUZC4SI), [`evidence/guard/`](evidence/guard/guard-proof.json) |
| Pool 9 (surcharge curve) | Live on testnet: the pool contract built with `--features surcharge`, small seed, no agents; its curve picked and scored on mainnet days | [`CBWBU3G2…FWYW`](https://stellar.expert/explorer/testnet/contract/CBWBU3G2VD6NGWED7OWK46FZI2STGWJG577CNYSRDVCDMZMFGBCEFWYW), [`evidence/pool9/mainnet-replay.json`](evidence/pool9/mainnet-replay.json) |
| Router | Live on testnet over pools 8 and 9; four routed swaps, one refused on chain | [`CBZGXMTL…IRBW`](https://stellar.expert/explorer/testnet/contract/CBZGXMTLCY2RI3KM6255KA4MDE5MW2SOQMLNC2G7ZUYGX62VOSIUIRBW), [`evidence/pool9/router-proof.json`](evidence/pool9/router-proof.json) |
| Fee-sponsor relay | Live; sponsors only wallet creation and calls into the pool | [`relay/src/server.ts`](relay/src/server.ts), [`/health`](https://plasticity-relay.187.127.137.136.sslip.io/health) |
| Price feed | Reflector testnet, XLM/USD, 5-minute updates | [`CCYOZJCO…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| Trading agents and keeper | Running against pool 8 on a server, under pm2 | [`agents/src/run.ts`](agents/src/run.ts), [`scripts/agents-to-vps.sh`](scripts/agents-to-vps.sh) |
| AI trader | A language model (gpt-oss-120b) trading against the network about every 30 minutes. Each decision is committed on chain (memo = SHA-256 of what it saw and said) before it acts; the console re-hashes and checks it | [`agents/src/ai.ts`](agents/src/ai.ts), [feed](https://plasticity-ai.187.127.137.136.sslip.io/status), first trade [#125](https://stellar.expert/explorer/testnet/tx/2222b9d11c600bbfe1bb5685c7e38c382ff742043efc28b8fb3581c81c9413f6) |
| Mainnet study | 47,689 trades from Stellar's XLM/USDC pool, Dec 5–19 2026, read-only; nothing deployed or spent on mainnet | [`training/mainnet/`](training/mainnet/) |
| Training | Settings picked on validation, two held-out tests scored once | [`training/train.py`](training/train.py), [`experiments/weights.json`](experiments/weights.json) |
| Earlier live runs | Pools 1–7, 1,180 swaps, each run archived with its trades and agent log | [`evidence/`](evidence/) |
| Independent audit | Pools 4–7 replayed from their events: every layer, score, fee, learning step and the final weights match; pool 8 checked live by `npm run audit` | [`evidence/pool-7/audit.txt`](evidence/pool-7/audit.txt) |
| Refusals on the live contract | Each reachable error triggered and confirmed | `npm run verify` |
| Pool 10 (side-rate fee) | Two 45-minute live runs on testnet with the pool 8 agents: 18 of 19 surcharged trades settled toxic; its case is the mainnet replay | [`CD7HADRI…JQXG`](https://stellar.expert/explorer/testnet/contract/CD7HADRIIW6KC2DWBDGBIK5RRPCE7KKP22IZMWHOAIC4NCV4RHMCJQXG), [`evidence/pool10/`](evidence/pool10/README.md) |
| Settlement at maturity | In the source since 20 Dec; live in pool 10's second run, where all 243 trades settled at their maturity price | [`settle`](contracts/pool/src/lib.rs), [`evidence/pool10/testnet-run-2.json`](evidence/pool10/testnet-run-2.json) |
| Verified release | v0.2.0: six contract files built and attested by GitHub Actions (SEP-55); the guard deployed from its attested file, deployed code hash equal to the release's | [release](https://github.com/subheeksh5599/plasticity/releases/tag/v0.2.0), guard [`CB2JMOVY…ANDJ`](https://stellar.expert/explorer/testnet/contract/CB2JMOVY6CNT527XEPGFMXPSJANXHIPME3OIB4V34KI5BTLIKIE4ANDJ), [docs/VERIFIED-BUILD.md](docs/VERIFIED-BUILD.md) |
| TypeScript SDK | `plasticity-sdk` 0.1.0: typed clients for pools 8, 9 and 10, the guard and the router; quote, simulate and build swaps for the caller to sign | [`sdk/`](sdk/README.md) |
| Tests | 295 passing, CI green; live checks against testnet every 6 hours | [Tests](#tests) |

## ▶ Demo

[![Plasticity demo: the live console on Stellar testnet](docs/media/demo-poster.webp)](https://youtu.be/Szthjb0XqXc)

**[Watch on YouTube (4:32)](https://youtu.be/Szthjb0XqXc)** · [Live console](https://plasticity-alpha.vercel.app/dashboard/) · [The 2-minute judge path](JUDGES.md)

*One take on the live testnet console: a one-click passkey trade, the model run on the contract, a liquidity deposit, Xork, the AI trader's on-chain check, every trade and the network's learning steps.*

## Updates

- **2026-12-20 · Demo video.** The live console end to end, 4:32. [YouTube](https://youtu.be/Szthjb0XqXc)
- **2026-12-20 · Provide liquidity page.** Deposit from a passkey wallet, see your share and what trades since you joined paid you against a flat 0.30% pool, withdraw. [`#/earn`](https://plasticity-alpha.vercel.app/dashboard/#/earn)
- **2026-12-20 · One-click first trade.** Passkey wallet, test tokens, a live fee and a 10 XLM swap from one button on the Overview; a funded wallet skips the faucet. [Overview](https://plasticity-alpha.vercel.app/dashboard/)
- **2026-12-20 · v0.2.0 released with attested builds**; the guard deployed from its attested file. [release](https://github.com/subheeksh5599/plasticity/releases/tag/v0.2.0)
- **2026-12-20 · Pool 10 (side-rate fee):** mainnet replay, two live 45-minute runs, settlement at maturity. [`evidence/pool10/`](evidence/pool10/README.md)
- **2026-12-20 · Pool 9 and the router on testnet**, routed swaps recorded. [`evidence/pool9/`](evidence/pool9/router-proof.json)
- **2026-12-20 · Fee-capped swap:** a swap refused on chain and the same swap allowed one ledger later. [`evidence/guard/`](evidence/guard/guard-proof.json)
- **2026-12-19 · Talk to Xork, the AI trader, passkey wallets and the fee-sponsor relay** live. [`deployments.testnet.json`](deployments.testnet.json)
- **2026-12-19 · Pool 8 live**, retrained on 18,277 mainnet trades. [ledger 6328121](https://stellar.expert/explorer/testnet/ledger/6328121)

## The 20-second pitch

A flat 0.30% fee charges the arbitrage bot that is about to take money from liquidity providers the
same as someone buying lunch money. **Plasticity prices the trade instead of the pool.** A 64 → 64 → 32 → 1
integer network inside the swap reads what the chain knows about this trade (its size, the pool's
gap to Reflector, recent movement, the trader's own record) and sets the fee in the same transaction.
Then the chain grades it: five minutes later the contract checks whether the pool lost, and the
network learns from that label, on chain, with no one able to change the rule.

```
 trader ──swap──▶ pool contract ──▶ integer network scores the trade from chain state
                      │                     │
                      │              fee = 30 bps + more if it looks informed
                      ▼
            5 minutes later, anyone ──settle──▶ Reflector price at maturity
                                                     │
                                  toxic (pool lost) / benign ──▶ output layer learns, on chain
```

On our live testnet pool, trades that turned out toxic paid **78 bps** against **33 bps** for benign
ones, and the higher fees charged back **60%** of what toxic trades took. Replayed on four held-out
days of real mainnet trades, the best fee rule (Pool 10) charged toxic trades **179.5%** of what they
took. That is a replay, not a live result; the network alone **does not beat a guess on mainnet yet**
(58.2% vs 57.9%), and this README says so wherever the numbers appear.

## Table of contents

- [Live status](#live-status)
- [▶ Demo](#-demo)
- [Updates](#updates)
- [The 20-second pitch](#the-20-second-pitch)
- [▶ Try it in two minutes](#-try-it-in-two-minutes)
- [Screenshots](#screenshots)
- [Verify every claim in six calls](#verify-every-claim-in-six-calls)
- [What Plasticity is NOT](#what-plasticity-is-not)
- [The problem I set out to solve](#the-problem-i-set-out-to-solve)
- [Who it is for](#who-it-is-for)
- [What I built](#what-i-built)
- [Stellar tools used](#stellar-tools-used)
- [Architecture](#architecture)
- [The fee loop, step by step](#the-fee-loop-step-by-step)
- [The network](#the-network)
- [Where the guarantee is enforced](#where-the-guarantee-is-enforced)
- [What the audit measures](#what-the-audit-measures)
- [Who controls what](#who-controls-what)
- [Engineering decisions & the traps that taught me something](#engineering-decisions--the-traps-that-taught-me-something)
- [What's real — the status table](#whats-real--the-status-table)
- [Attack → test](#attack--test)
- [The app](#the-app)
- [Limitations](#limitations)
- [Security](#security)
- [Tech stack](#tech-stack)
- [Project layout](#project-layout)
- [Full command reference](#full-command-reference)
- [How I'd deploy it](#how-id-deploy-it)
- [Build timeline](#build-timeline)
- [Results and supporting records](#results-and-supporting-records)
- [Tests](#tests)
- [License](#license)

## ▶ Try it in two minutes

Open the **[live console](https://plasticity-alpha.vercel.app/dashboard/)** (Stellar testnet, nothing to install):

1. **[One click on the Overview](https://plasticity-alpha.vercel.app/dashboard/)** makes a passkey wallet, funds it and swaps 10 XLM; or use **[Trade](https://plasticity-alpha.vercel.app/dashboard/#/trade)** to choose the size. Either way: create a wallet with your fingerprint or face (a passkey; no seed phrase, fees paid for you, test tokens included) and swap. The network prices your trade when it lands; the page shows the fee charged next to the quote, because other traders move the pool every few seconds.
2. **Watch it settle**: about five minutes later your trade is labelled on chain, toxic or benign, and the network learns from it. It shows on [Trades](https://plasticity-alpha.vercel.app/dashboard/#/trades) and [Network](https://plasticity-alpha.vercel.app/dashboard/#/network).
3. **[Provide liquidity](https://plasticity-alpha.vercel.app/dashboard/#/earn)**: deposit XLM and PUSD from the same passkey wallet, own a share of the pool, and watch what each trade pays you, next to what a flat 0.30% pool would have paid. Withdraw any time.
4. **[Run the model](https://plasticity-alpha.vercel.app/dashboard/#/model)** on a trade you describe, or **[talk to Xork](https://plasticity-alpha.vercel.app/dashboard/#/ask)**, the pool's chatbot, whose simple answers come from a transformer inside a contract.

Sending someone else to try it? [docs/TRY-IT.md](docs/TRY-IT.md) is the same walk-through on one page.

The same path with what you should see at each step: [JUDGES.md](JUDGES.md).

## Screenshots

All five are the live console on Stellar testnet, captured on 20 Dec 2026 ([`docs/img/`](docs/img/)).

**Overview.** One-click first trade at the top; below it, what informed traders took from the pool
(172.37 PUSD over 3,845 toxic trades) and the **59%** the network charged back, 9,680 trades and 1,308
on-chain learning steps.

![Overview of the live pool](docs/img/overview.webp)

**Run the model.** The "Arbitrage" preset sent to the deployed contract by simulation: every layer
comes back (42 input bits on, 28 and 14 hidden units fired), score **84**, fee **72 bps**, 810,810
instructions; the page's own copy of the network got the identical result.

![The network run on the contract](docs/img/model.webp)

**Provide liquidity.** Per $1,000 deposited, the pool's providers earned **+$75.68** more than a flat
0.30% pool over its 33 hours, while informed traders took $118.81.

![Provide liquidity](docs/img/earn.webp)

**Talk to Xork.** A live question answered from chain reads: selling 50 XLM scores −168, so the fee
is the base 30 bps.

![Talk to Xork](docs/img/xork.webp)

**Trades.** Every swap from the pool's events: the arbitrage agent's trades score 92 to 129 and pay
69 to 94 bps; noise traders score below zero and pay 30.

![Trades](docs/img/trades.webp)

## Verify every claim in six calls

Don't trust this README; check it. Read-only calls with the Stellar CLI against the live testnet
contracts, each with what it must return. [`scripts/verify-in-6.sh`](scripts/verify-in-6.sh) runs
all six and compares the answers to this repository, and the
[live checks](https://github.com/subheeksh5599/plasticity/actions/workflows/live.yml) run it every 6 hours.

```bash
POOL=CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF
GUARD=CAFPWFPK5QZOFK3VZ2KYTEDIZAU5CTQAJ7HXCJRGJCH2Y7VLRJUZC4SI
stellar keys generate reader --network testnet --fund     # a throwaway key; nothing below is sent
call() { stellar contract invoke --network testnet --source-account reader --send=no --id "$@"; }
```

1. **The trained layers are in the contract.** `call $POOL -- model` returns `frozen_sha256`
   `4dc19fe319466154969322a1d116ea60e5b38742be9edf57cf90bfc9ebc3b636`, the hash in
   [`contracts/net/src/weights.rs`](contracts/net/src/weights.rs).
2. **The code on chain is this repository's.** `stellar contract fetch --id $POOL --network testnet --out-file pool.wasm && sha256sum pool.wasm`
   gives `febc9566…0f75`, the `wasmSha256` in [`deployments.testnet.json`](deployments.testnet.json).
3. **No admin.** `stellar contract info interface --wasm pool.wasm` lists every function: `deposit`,
   `withdraw`, `quote`, `swap`, `settle`, `run_model` and read-only getters. Nothing sets weights,
   pauses or upgrades it; only `settle` changes the network.
4. **It learns on chain.** `call $POOL -- net` returns the output layer and its `steps`: 819 on 20 Dec, and growing.
5. **Another contract can act on its fee.** `call $GUARD -- pool` returns `$POOL`; then open the
   [refused swap](https://stellar.expert/explorer/testnet/tx/db9bc130c7e9653dc4be521f13af7aeef99641e4b3f866d614207b0210932482)
   (cap 86 bps, fee 87: failed, nothing moved) and the
   [allowed one](https://stellar.expert/explorer/testnet/tx/6107a98997a65079ff7253ca286f596ab62dd27b3578a230976f1a63a277b00d)
   (cap 87: swapped at 87), one ledger apart.
6. **Every fee replays bit for bit.** `cd agents && npm ci && npm run audit` recomputes every
   layer, score, fee, label and learning step from the pool's events and compares the final weights
   with `net()`: all match.

Also: `call $POOL -- price` (pool price beside Reflector's) and
`call CAOFM4VSHBANF6XUQHHSY5FSSXDDGY3WH6ZZ7D3QKHGFXCVQVE72K3WH -- model` (the chatbot's weights hash).

The commands below read the live pool in [`deployments.testnet.json`](deployments.testnet.json) and need no keys.
This output is from the first live-checks run, against pool 8 at ledger 6342500 on 20 Dec 2026:

```
$ cd agents && npm ci && npm run verify-deployment
ok    deployed Wasm sha256 = deployments.testnet.json wasmSha256
ok    model() frozen layers sha256 = experiments/weights.json
ok    chat deployed Wasm sha256 = record chat.wasmSha256
ok    chat model() weights sha256 = contracts/chat-model/src/meta.rs
...
PASS: 14/14 checks against CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF at ledger 6342500
```

```
$ npm run verify
ok    settle a trade that does not exist: NoSuchTrade
ok    swap a token the pool does not hold: UnknownToken
ok    swap zero: BadAmount
ok    ask more out than the pool gives: Slippage
ok    withdraw shares you do not own: NotEnoughShares
ok    settle #0 a second time: AlreadySettled
ok    settle #5790 before its delay: TooEarly
```

```
$ npm run audit
replayed 5792 swaps and 5764 settles (748 learning steps) from CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF
both hidden layers recomputed from the input bits on 5792 swaps; compiled layers sha256 4dc19fe319466154… matches the contract's model()
final output bias -3, weights -50..10; contract net(): bias -3, 748 steps
every layer, score, fee, learning step and the final weights match the independent replay
```

`verify-deployment` fetches each contract's Wasm by its id and hashes it against the record,
then checks what the pool and the chat contract report about themselves (tokens, oracle, weights
hashes, the pool the chat contract reads). `verify` simulates each refused call against the deployed contract and passes only on the
exact error. `audit` pages every `swap` and `settle` event, recomputes both hidden layers from
the input bits each swap emitted, checks the contract's `model()` hash against the weights file, replays scores, fees and learning steps with a separate
TypeScript copy of the network ([`agents/src/net.ts`](agents/src/net.ts), tested bit for bit
against the spec), and compares the result with the contract's `net()`.

## What Plasticity is NOT

- **Not a model on a server.** No inference API, no off-chain scoring. The forward pass runs on every swap, and the learning step on every settle, inside Soroban.
- **Not a dynamic-fee formula.** Fees that follow volatility by a hand-set curve already exist. The new part is a network whose weights are learned on-chain from settled outcomes.
- **Not hand-labelled.** Every label, in training and live, is one the contract computed at settle from the oracle price. There is no setter for the weights: the hidden layers are compiled into the Wasm (their hash is readable through `model()`), and `settle` is the only path that changes the output layer.
- **Not a large model.** 64 → 64 → 32 → 1, ternary hidden weights, about 4,200 non-zero. Small enough to run on every swap for 0.2% of the instruction limit.
- **Not proven on real flow.** It prices our testnet arbitrage; on 14 days of real mainnet trades it doesn't beat a guess yet. See [Real mainnet flow](docs/RESULTS.md#real-mainnet-flow).

## The problem I set out to solve

**The problem, measured on real trades.** When you put money into a trading pool, you earn a fee
from everyone who trades against it. But some traders know the price is about to move (arbitrage
bots, mostly) and trade against you just before it does. We read every trade of $1 or more on
Stellar mainnet's main XLM/USDC pool (a 30 bps constant-product pool, the same design as ours) from
5 to 19 Dec 2026, and valued each one at the price five minutes later, exactly as our contract labels
trades ([how we measured](docs/RESULTS.md#real-mainnet-flow), the trades:
[`training/mainnet/trades.json`](training/mainnet/trades.json)):

| Real trades on Stellar's main XLM/USDC pool, 5–19 Dec 2026 | |
|---|---|
| Trades of $1 or more | **18,277** from 345 accounts, **$833,038** of volume |
| Fees the flat 0.30% charged | **$2,499.11** |
| What traders took from liquidity providers before fees | **$1,997.11**, 24.0 bps of volume |
| What providers kept | **$502.01**, 6 of every 30 bps |
| Trades that took money from the pool | 49% overall; 57.9% on the last four days |
| By side | buying XLM took money 67% of the time, selling XLM 30% |
| The two largest traders ($252k and $204k of volume) | profitable for the pool: +$206 and +$112 |

The pool charges every one of those trades the same flat 0.30%. The loss is spread across most
traders a little at a time, which is why a fee that only looks at one trade struggles (below), and
why the side of the market matters: the same pool's buyers took money two times out of three.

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

## What I built

Most "on-chain AI" is a model on a server with a wallet, and you are asked to trust what it decides.
In Plasticity the model is the contract. An integer neural network (64 → 64 → 32 → 1) is compiled
into the pool's Wasm, reads its inputs from the chain at swap time, sets the fee in the same
transaction, and learns from Reflector-priced labels when anyone settles a trade. No server sets a
fee, the contract exports no admin or setter function, and every fee the pool has charged replays
bit for bit from chain events: 5,792 swaps and 5,764 settles in the [20 Dec audit](evidence/pool-8-live/audit.txt). That part is done, and you
can check it in [six calls](#verify-every-claim-in-six-calls).

What is still open is the economics: whether a learned fee wins back what informed traders take
from liquidity providers. On our testnet pool, toxic trades paid 78 bps against 33 and the higher
fees took back 60% of what they took. On real mainnet trades the network alone does not beat a guess yet,
and [the results](docs/RESULTS.md#real-mainnet-flow) say why. [Pool 10](#pool-10-a-fee-from-each-sides-toxic-record)
adds what the pool already learns at every settle, which side of the market has been toxic lately:
replayed on four held-out days of real mainnet trades it charged toxic trades 179.5% of what they
took while ordinary trades paid 9.5 bps more. That is a replay, not a live result, and its caveats
are next to it.

### Results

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

### What pool 8 did live

Pool 8 has run since 19 Dec on testnet, with three ordinary traders, an arbitrage bot, an AI
trader and visitors. Figures from the live-checks run on 20 Dec ([report](evidence/pool-8-live/report.txt), [audit](evidence/pool-8-live/audit.txt)):

| | |
|---|---|
| Trades | 5,794, of which 5,765 settled by the contract |
| Average fee on trades that turned out toxic / benign | **78 bps / 33 bps** (0.78% / 0.33%) |
| What toxic trades took from the pool | 108.71 PUSD |
| How much of that the higher fees charged back | **60%** (65.47 PUSD above the flat 0.30%) |
| Ordinary traders' fee | 37 bps on average: they mostly still pay the base 30 |

**On real mainnet trades it does not work yet, and we say so up front.** Replayed on four
held-out days of Stellar's XLM/USDC pool, the network is right 58.2% of the time against 57.9%
for always guessing "toxic", and it charges toxic and ordinary trades about the same (38 vs 36
bps). The main reason is the price it can see: Reflector updates every five minutes, and real
arbitrage trades against the live exchange price within seconds. We also checked whether
learning on chain would rescue it: it doesn't, it raises fees for everyone (59 vs 56 bps), so we
would not deploy pool 8's settings on mainnet as they are. Its ranking does carry a little signal (area under
the curve 0.60 on validation and on the held-out days), and pool 8's curve spreads it thinly.
[Pool 9](#one-router-two-networks-fees) runs the same network with a different curve, a flat
+70 bps on trades it scores 28 or more (threshold picked on validation): on the held-out days
ordinary traders pay 14.7% less than under a flat fee rise collecting the same, against 9.5% with
pool 8's curve, and a Rust test replays those days through the contract's fee function and gets
the same totals. A small edge, not yet a fix. Until it does work, a trader can
protect themselves with the [fee-capped swap](#build-on-it):
name the most you will pay, and the trade goes through below it or not at all.
[The full mainnet study.](docs/RESULTS.md#real-mainnet-flow)

### Pool 10: a fee from each side's toxic record

Pool 10 is the same contract built with `--features side`. Besides training the network, every
settle updates a decayed count, per side of the market (buying or selling XLM), of how many recent
trades on that side turned out toxic (half-life 12 hours, integer arithmetic in the contract). The
fee is 30 bps, plus 55 bps when this trade's side has a recent toxic rate of 60% or more and the
network scores the trade 0 or more. Every setting was picked on mainnet validation days
([`training/mainnet/side_fee.py`](training/mainnet/side_fee.py)) and then scored once:

| 4,394 held-out mainnet trades (last four days), **replayed** | Toxic trades charged, of what they took ($211.39) | Ordinary trades pay |
|---|---|---|
| **Pool 10: side fee** | **179.5%** | +9.5 bps, **46% less** than a flat fee rise collecting the same |
| Pool 9: +70 bps on score ≥ 28 | 62.1% | +6.8 bps, 14.7% less |
| Pool 8: 30 + score/2 | 36.3% | +4.5 bps, 9.5% less |

- It clears 100% on each held-out day: 205%, 169%, 186% and 160%.
- On the first 8 days, which picked no pool 10 setting, it charges toxic trades 58% of what they
  took (pool 9: 54%, pool 8: 32%), with ordinary trades paying 36% less than a flat rise.
- **It is a replay, not a live result.** The label comes from Reflector's five-minute price and the
  price five minutes later, as the contract computes it, and the traders in the replay could not
  react to the higher fee; real ones would.
- `python3 training/mainnet/side_fee.py` reruns it and rewrites
  [`evidence/pool10/mainnet-replay.json`](evidence/pool10/mainnet-replay.json);
  `cargo test -p plasticity-net` replays the test days through the contract's own integer side counts
  and must get the same totals, and `python3 -m pytest tests` checks the whole study reproduces.

**Pool 10 live on testnet.** [`pool10-run.yml`](.github/workflows/pool10-run.yml) deploys a fresh
pool 10 with its own test dollar and runs the pool 8 agents against it for 45 minutes. Two runs on
20 Dec ([evidence](evidence/pool10/README.md)):

| | Run 1 | Run 2 |
|---|---|---|
| Pool | [`CAPP7GF2…FXFN`](https://stellar.expert/explorer/testnet/contract/CAPP7GF2HPC4XLJ3K74OQEDGTPOZYEOZTNENHOH2TCVCJBQM2OGOFXFN) | [`CD7HADRI…JQXG`](https://stellar.expert/explorer/testnet/contract/CD7HADRIIW6KC2DWBDGBIK5RRPCE7KKP22IZMWHOAIC4NCV4RHMCJQXG), with settlement at maturity |
| Trades, all settled | 256 | 243 |
| Surcharged (85 bps) | 2, both toxic ([first](https://stellar.expert/explorer/testnet/tx/45d38e6a6396d18764d69c9ea543beaa872bfe4ddfbc255017f84cb299fb97e5)) | 17, 16 of them toxic ([first](https://stellar.expert/explorer/testnet/tx/110c3b7c3691e782e10c80c8e98adef0abfd2d54922557971bd44da048ce7be3)) |
| Average fee, toxic / benign | 30.9 / 30 bps | 37.7 / 30.4 bps |
| Toxic loss charged back | 1.3% | 7.4% |

When it surcharges it is almost always right (18 of 19), but on testnet it rarely fires: our
arbitrage agent trades both sides about equally (44% to 51% toxic per side), while the rule is built
for a market like mainnet's, where one side was toxic 67% of the time. So the live runs show the rule
working on chain, not its economics; the replay is its case.

### Build on it

The network is a public contract function, so any Soroban contract can ask it about a trade in the
same transaction. [`contracts/guard`](contracts/guard/src/lib.rs) is the working example, an
"allow or revert" guard: `swap(..., max_fee_bps)` asks the pool's
network for this trade's fee and swaps only if it is under the trader's cap. Quote and swap run
against the same state, so the fee checked is the fee charged; above the cap, nothing moves. It
holds no tokens and has no admin, and its tests run it against the real pool, including a trader
whose toxic record has raised their fee. A DEX router, a vault or a lending market can read the
network's verdict the same way: [docs/INTEGRATE.md](docs/INTEGRATE.md).

[`contracts/router`](contracts/router/src/lib.rs) is the DEX-side example: it holds several
Plasticity pools for one pair, asks each network for its fee on the trade, and swaps on the pool
that pays out most under the trader's cap. Its seven tests run it against two real pools, one of
which has learned to charge a toxic trader more; on testnet it routes between
[pool 8 and pool 9](#one-router-two-networks-fees).

**From TypeScript.** [`sdk/`](sdk/README.md) is `plasticity-sdk`, typed clients generated from the
contracts (pools 8, 9 and 10, the guard, the router) plus the calls a builder needs: `quoteFee`,
`price`, `net`, `model`, `runModel`, and `buildSwap`, `buildGuardedSwap`, `buildRoutedSwap`,
`buildSettle`, which return simulated transactions for the caller to sign; the SDK holds no keys.
`sdk/scripts/generate.sh --check` runs in CI, so the bindings can't drift from the contracts.

**Verified builds.** [`release.yml`](.github/workflows/release.yml) builds every contract on
GitHub's runners from a tag, stamps the repository into each Wasm and attests it (SEP-55).
v0.2.0 is [released](https://github.com/subheeksh5599/plasticity/releases/tag/v0.2.0), and the guard
was deployed on testnet from its attested file by
[`deploy-release.yml`](.github/workflows/deploy-release.yml): the deployed code's hash equals the
release's ([record](evidence/release/v0.2.0-guard.json), [how](docs/VERIFIED-BUILD.md)).

### Talk to Xork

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
answer. It signs nothing, declines anything off-topic, and a small icon under each reply shows which half wrote it.

The design and the checks are in [docs/CHAT.md](docs/CHAT.md).

## Stellar tools used

Each row: what Plasticity does with the tool, the contract, the exact code, and a transaction anyone can open.

| Tool | What Plasticity does with it | Contract | Code | Proof on chain |
|---|---|---|---|---|
| **Reflector** (ecosystem tool) | Prices every trade's inputs at swap time and labels every trade five minutes later, toxic or benign, from which the network learns | [`CCYOZJCO…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) (testnet, external prices, USD) | [`oracle_price`](https://github.com/subheeksh5599/plasticity/blob/f5ac6f0a9d93155d3ecb7e14838d596c4c0cb772/contracts/pool/src/lib.rs#L318-L334), [`settle`](https://github.com/subheeksh5599/plasticity/blob/f5ac6f0a9d93155d3ecb7e14838d596c4c0cb772/contracts/pool/src/lib.rs#L581-L618) | settle with learning [`12a213a7…`](https://stellar.expert/explorer/testnet/tx/12a213a72082cc5728b4265c571e66255d36fcf2e7e60636915d9c06d2677b70) |
| **Passkey Kit / Smart Wallets** (ecosystem tool) | Every visitor trades from a Smart Account Kit wallet made with a fingerprint or face; our relay pays fees and cannot sign | [pool 8](https://stellar.expert/explorer/testnet/contract/CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF), smart account Wasm `c514d35e…` | [`kit()`](https://github.com/subheeksh5599/plasticity/blob/f5ac6f0a9d93155d3ecb7e14838d596c4c0cb772/dashboard/src/lib/passkey.ts#L18-L31), [relay allow-list](https://github.com/subheeksh5599/plasticity/blob/f5ac6f0a9d93155d3ecb7e14838d596c4c0cb772/relay/src/server.ts#L70-L89) | passkey-wallet swap [`4616e7dc…`](https://stellar.expert/explorer/testnet/tx/4616e7dc7ecb92e0b828333d1a1fee8d4e2241a5596c3164c06beee66a2c890f) |
| **Soroban** | The pool and its neural network, the fee-capped swap and the router that call it, and the chatbot transformer | [pool 8](https://stellar.expert/explorer/testnet/contract/CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF), [pool 9](https://stellar.expert/explorer/testnet/contract/CBWBU3G2VD6NGWED7OWK46FZI2STGWJG577CNYSRDVCDMZMFGBCEFWYW), [fee-capped swap](https://stellar.expert/explorer/testnet/contract/CAFPWFPK5QZOFK3VZ2KYTEDIZAU5CTQAJ7HXCJRGJCH2Y7VLRJUZC4SI), [router](https://stellar.expert/explorer/testnet/contract/CBZGXMTLCY2RI3KM6255KA4MDE5MW2SOQMLNC2G7ZUYGX62VOSIUIRBW) | [`swap`](https://github.com/subheeksh5599/plasticity/blob/f5ac6f0a9d93155d3ecb7e14838d596c4c0cb772/contracts/pool/src/lib.rs#L526-L578), [guarded `swap`](https://github.com/subheeksh5599/plasticity/blob/f5ac6f0a9d93155d3ecb7e14838d596c4c0cb772/contracts/guard/src/lib.rs#L111-L123) | refused [`db9bc130…`](https://stellar.expert/explorer/testnet/tx/db9bc130c7e9653dc4be521f13af7aeef99641e4b3f866d614207b0210932482) / allowed [`6107a989…`](https://stellar.expert/explorer/testnet/tx/6107a98997a65079ff7253ca286f596ab62dd27b3578a230976f1a63a277b00d) |

Two ecosystem tools, Reflector and Smart Wallets, are both on the money path: Reflector prices every trade and every label, and every visitor trade is signed by a passkey smart wallet.

### A swap the network refused, and the same swap allowed

The network prices each trade inside the transaction, so another contract can act on that price
atomically. The [fee-capped swap](https://github.com/subheeksh5599/plasticity/blob/f5ac6f0a9d93155d3ecb7e14838d596c4c0cb772/contracts/guard/src/lib.rs#L111-L123) asks the pool for
this trade's fee and swaps only if it is at or under the trader's cap. On testnet, a fresh trader
sent the same 10 XLM swap twice, one ledger apart ([`evidence/guard/`](evidence/guard/guard-proof.json),
run by [`guard-proof.yml`](.github/workflows/guard-proof.yml)):

| Cap | Network's fee | Result | Transaction |
|---|---|---|---|
| 86 bps | 87 bps | **Failed on chain**, `Error(Contract, #1)` FeeAboveCap: nothing moved | [`db9bc130…`](https://stellar.expert/explorer/testnet/tx/db9bc130c7e9653dc4be521f13af7aeef99641e4b3f866d614207b0210932482) |
| 87 bps | 87 bps | **Swapped** at exactly the quoted fee: trade #6136, 1.1789 PUSD out | [`6107a989…`](https://stellar.expert/explorer/testnet/tx/6107a98997a65079ff7253ca286f596ab62dd27b3578a230976f1a63a277b00d) |

### One router, two networks' fees

A DEX router that splits flow across pools has to know what each pool charges. With Plasticity
that is the network's decision for this trader and this trade, so
[`contracts/router`](contracts/router/src/lib.rs) does what Soroswap's router or an aggregator
would: it asks each pool's network for its fee (`quote`), drops pools above the trader's cap, and
swaps on the one that pays out most, in the same transaction. On testnet it holds two pools for
XLM/PUSD: pool 8, and **pool 9**, the same contract and starting network built with
`--features surcharge` (fee 30, or 30 + 70 bps when the score is 28 or more; `fee_curve` reads it
from the chain). A fresh trader's routed swaps on 20 Dec ([`evidence/pool9/`](evidence/pool9/router-proof.json),
run by [`router-proof.yml`](.github/workflows/router-proof.yml)):

| Trade | Cap | What each network quoted | Result | Transaction |
|---|---|---|---|---|
| 20 XLM, ordinary | 1000 bps | pool 8 deeper, both 30 bps | **Routed to pool 8** at 30 bps | [`69ce04d6…`](https://stellar.expert/explorer/testnet/tx/69ce04d6fd1c557c43f173d6d4605b7b18bfe706d80caeb5e8632b7087f85eea) |
| 20 XLM | 29 bps | every pool above the cap | **Failed on chain**, `Error(Contract, #1)` NoPoolUnderCap: nothing moved | [`a7c3f0db…`](https://stellar.expert/explorer/testnet/tx/a7c3f0dbc746f0dadf088f67405b4ce0e456fe2fa643a25261c408b5d0fa13fe) |
| 0.58 PUSD, buying XLM after pool 9 was pushed 25% below Reflector | 51 bps | pool 8: 51 bps (score 43); pool 9: **100 bps (score 128)** | **Routed to pool 8**, pool 9 left out by the cap: 4.90 XLM out | [`99c7d11c…`](https://stellar.expert/explorer/testnet/tx/99c7d11c3ed6257686ea18b98d0d1f9454ef8f9498e0a4e772af85710bf56f2d) |
| the same | 1000 bps | the same | **Routed to pool 9** at 100 bps: the surcharge charged, and still 6.31 XLM out, the better price | [`e048258e…`](https://stellar.expert/explorer/testnet/tx/e048258e587414b30a8e88f2a61dc3c290cd79b150b2a7c6b49d304be1510e81) |

The trade that pool 9 surcharged is the kind its network was trained to catch: buying back
toward the oracle from a pool that is off it. Pool 9 holds about 193 XLM of seed liquidity and no
agents trade it, so it shows the curve and the routing on chain, not live economics; its case is
the [mainnet replay](docs/RESULTS.md#real-mainnet-flow).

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

One swap and its settle, as a sequence:

```mermaid
sequenceDiagram
    participant T as Trader (passkey wallet)
    participant P as Pool contract
    participant N as Network (in the Wasm)
    participant O as Reflector
    participant K as Anyone (keeper)
    T->>P: swap(trader, token_in, amount_in, min_out)
    P->>O: lastprice(XLM)
    P->>N: 64 input bits from chain state
    N-->>P: score, so fee = 30 + max(0, score)/2 bps
    P-->>T: tokens out, fee kept in the pool
    Note over P: trade stored with the layer-2 units it lit
    K->>P: settle(trader, n), 60 ledgers later, unsigned
    P->>O: price(XLM, swap time + delay)
    P->>N: label toxic or benign, one learning step
    P-->>K: settle event with weights before and after
```

### Cost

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

## The fee loop, step by step

1. A trader calls `swap(trader, token_in, amount_in, min_out)`.
2. The pool reads the inputs: trade size against the reserve, pool price against Reflector's, price movement since the last checkpoint, the trader's gain against the oracle price before the fee, the trader's settled trades and how many were toxic, and whether the trade pushes the price away from the oracle.
3. The network scores the trade: input bits → hidden layer 1 → hidden layer 2 → score. The fee is `min(1000, 30 + max(0, score) / 2)` bps. The trade is stored together with the layer-2 units it lit.
4. After 60 ledgers (about 5 minutes, so at least one Reflector update lands), anyone calls `settle(trader, n)`.
5. The contract values the trade at Reflector's price at the trade's **maturity**: the swap's timestamp plus the delay, read with Reflector's historical `price(asset, timestamp)`, so when someone settles can't change the label. If Reflector has no record for that round yet, settle refuses with `NoMaturityPrice` and the keeper tries again; it never falls back to another price. (Pools 8 and 9 were deployed before this and value the trade at Reflector's latest price when it is settled; pool 10's second testnet run is the first deployment with it, and all 243 of its trades settled at maturity.) If the pool lost, the label is toxic (+1); otherwise benign (−1). The output layer learns from the layer-2 units stored at swap time, and the trader's record updates.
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

## What the audit measures

`npm run audit` is a second, independent implementation reading only public chain data:

| It checks | Against | Result on pool 8 (20 Dec) |
|---|---|---|
| Both hidden layers, recomputed from the input bits every swap emitted | the layers the swap event recorded | match on 5,792 swaps |
| The compiled hidden layers' sha256 | the contract's `model()` | `4dc19fe3…` matches |
| Every score and fee | a TypeScript copy of the network tested bit for bit against the spec | all match |
| Every label and learning step | the settle events, in order | 748 steps, all match |
| The final output layer | the contract's `net()` | bias −3, weights −50..10, equal |

`npm run verify` triggers each reachable refusal on the live contract and passes only on the exact
error; `npm run verify-deployment` hashes each deployed Wasm against the record (14/14 checks).

## Who controls what

| Party | Can | Cannot |
|---|---|---|
| A trader | Swap, quote | Choose the inputs, change the weights |
| Anyone | Settle a matured trade, read every event and weight | Settle early, settle twice, pick the label |
| A liquidity provider | Deposit, withdraw own shares | Withdraw others' shares |
| The deployer | Nothing after the constructor | Change config, weights or code: no admin and no upgrade entry point exist |

## Engineering decisions & the traps that taught me something

- **The inputs come from the chain, never from the caller.** `swap` takes only the trade. If a trader could pass "my edge" or "my history", the network would be scoring what they chose to say.
- **Integers only, and tested bit for bit.** Soroban has no floats, so the network is ternary weights, popcounts and integer biases. One Python spec, golden vectors and 24,000 fresh random cases per run keep the Rust contract, the console's copy and the audit's copy identical.
- **Hidden layers frozen, output layer learning.** Learning every layer on chain would let a few settles swing the fee and cost far more per settle. The trained hidden layers are compiled into the Wasm (their hash is public); only the 32-weight output layer moves, one step per settle.
- **Label at maturity, not at settle.** The first pools valued a trade at the price when someone settled it, so a late keeper could change the label. The contract now reads Reflector's historical price at swap time + delay, and refuses rather than falls back when that round is missing.
- **Storage that only lives as long as it must.** Extending stored trades to 30 days cost 0.128 XLM a swap; trades only need to live until settlement, and the fee fell to 0.032 XLM.
- **A five-minute oracle limits what it can see.** On mainnet, arbitrage trades against the live exchange price within seconds, while Reflector updates every five minutes. That is the main reason the network alone has no edge on real flow, and why Pool 10 adds the side-of-market record the pool already learns at every settle.
- **The chatbot hit the simulation budget.** Asking the chat contract for 16 words per call ran out of budget on longer answers; the page now halves the words per call when that happens, and the agent answers if the contract still can't.
- **Agents commit before they act.** The AI trader writes the SHA-256 of what it saw and said into a memo transaction before it trades, so its reasoning can't be rewritten after the trade settles.

## What's real — the status table

| Item | Status | Proof |
|---|---|---|
| Neural network inside the pool contract, scoring every swap | Live on testnet | [`contracts/pool/src/lib.rs`](contracts/pool/src/lib.rs), pool 8 [`CBJX6HOQ…FSRF`](https://stellar.expert/explorer/testnet/contract/CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF) |
| On-chain learning at settle, labelled by Reflector | Live; 1,308 learning steps on pool 8 by 20 Dec | `call $POOL -- net`, [audit](evidence/pool-8-live/audit.txt) |
| Every fee replays bit for bit from events | Checked every 6 hours by CI | [`live.yml`](.github/workflows/live.yml), `npm run audit` |
| Toxic trades pay more on the live pool | 78 vs 33 bps; 60% of the toxic loss charged back | [report](evidence/pool-8-live/report.txt) |
| Pool 10's 179.5% on mainnet trades | A **replay** of held-out real trades, not a live result | [`evidence/pool10/mainnet-replay.json`](evidence/pool10/mainnet-replay.json) |
| The network alone on real mainnet flow | **No edge yet**: 58.2% vs 57.9% | [docs/RESULTS.md](docs/RESULTS.md#real-mainnet-flow) |
| Passkey wallets with fees sponsored | Live | [`dashboard/src/lib/passkey.ts`](dashboard/src/lib/passkey.ts), [`relay/`](relay/src/server.ts) |
| Fee-capped swap and router | Live on testnet, refused and allowed transactions recorded | [`evidence/guard/`](evidence/guard/guard-proof.json), [`evidence/pool9/`](evidence/pool9/router-proof.json) |
| Provide liquidity from a passkey wallet | Live | [`dashboard/src/pages/Earn.tsx`](dashboard/src/pages/Earn.tsx) |
| AI trader with decisions committed on chain | Live, about every 30 minutes | [`agents/src/ai.ts`](agents/src/ai.ts), [feed](https://plasticity-ai.187.127.137.136.sslip.io/status) |
| Talk to Xork | Live: trained questions from the chat contract, the rest from an agent with read-only chain tools | [`contracts/chat`](contracts/chat/src/lib.rs), [`agents/src/xork.ts`](agents/src/xork.ts) |
| Attested release builds (SEP-55) | v0.2.0 released; guard deployed from its attested file | [docs/VERIFIED-BUILD.md](docs/VERIFIED-BUILD.md) |
| Traders on the pool | Mostly our own agents; outside wallets so far are few | Overview's "Outside traders" tile |
| Mainnet | Nothing deployed or spent; mainnet is read-only training data | [`training/mainnet/`](training/mainnet/) |

## Attack → test

| The abuse | The test that answers it |
|---|---|
| Settle before the price has moved, or twice, or a trade that doesn't exist | `settle_refuses_early_twice_and_unknown` |
| Swap on a stale or zero oracle price | `stale_or_missing_prices_are_refused` |
| Swap someone else's tokens | `swap_needs_the_traders_signature` |
| Swap an unknown token, zero, or past slippage; withdraw shares you don't own | `bad_inputs_are_refused` |
| Feed the network fake inputs | no input argument exists: `swap` takes only the trade |
| Drain the pool through rounding, or let its books drift from its token balances, over many mixed swaps, deposits, withdrawals and settles | `random_use_never_breaks_the_books` (4 seeds, 250 steps each, books checked after every step) |
| Make money from a round trip A → B → A | `a_round_trip_never_makes_money` |
| Deposit and withdraw at once for more than you put in | `deposit_then_withdraw_never_returns_more` |
| Pay a higher fee than you agreed to because the pool moved after your quote | `plasticity-guard`: `a_fee_over_the_cap_reverts_and_nothing_moves` |

## The app

The console ([plasticity-alpha.vercel.app/dashboard](https://plasticity-alpha.vercel.app/dashboard/)) reads everything live from Stellar testnet:

| Page | What it does |
|---|---|
| Overview | One-click first trade; what informed traders took and what the fee charged back; trades, toxic share, learning steps, pool vs Reflector |
| Run the model | Send any trade's inputs to the contract by simulation and see every layer; record the run on chain |
| Talk to Xork | Chat: trained questions answered by the transformer in a contract, live questions by an agent reading the chain |
| AI trader | A language model's decisions, each with its hash committed on chain; "Check on chain" re-hashes it |
| Trade | Swap any size from a passkey wallet |
| Provide liquidity | Deposit, see your share and what trades paid you vs a flat fee, withdraw |
| Trades | Every swap with its fee, score, label and pool result |
| Network | The output layer's weights and every learning step |
| Testnet runs | Pools 1–7, each archived with its trades |
| Pool | Reserves, contract ids, configuration |

## Limitations

- **Our agents, real chain.** Every trade is a real testnet transaction, but the flow comes from agents we wrote, not from a market. The AI trader decides for itself, but it is one more participant, not evidence that the network works.
- **The AI trader runs on our server.** Its reasoning is committed on chain, so it cannot be rewritten afterwards, but the model call itself happens off-chain at the model provider.
- **No edge on real flow yet.** On four held-out days of mainnet trades the network is right 58.2% of the time against 57.9% for always guessing the majority, and its fees barely differ between toxic and benign trades.
- **A five-minute oracle.** The contract can only see Reflector's price, which updates every five minutes. Real arbitrage trades against the live price, so the edge input is noisy on mainnet.
- **No edge on mainnet yet, and learning doesn't fix that.** On four held-out days of real trades, on-chain learning pushes everyone's fee up (59 vs 56 bps for toxic and ordinary trades) instead of separating them, because the inputs carry almost no signal there ([`training/mainnet/replay_learning.py`](training/mainnet/replay_learning.py)). Pool 8's results are testnet results.
- **Frozen layers mean a redeploy to retrain.** There is no upgrade path by design, so better hidden layers need a new pool and liquidity moved to it.
- **The label is one price check.** On a single trade, luck and information look the same. The network learns patterns that tend to precede losses.
- **Short runs.** The longest archived run is 45 minutes. The network was still learning when it ended; step 1 is slow by design, so one settle can't swing the fee.
- **Identity resets.** A trader can move to a fresh address to clear its record; the other five inputs don't depend on identity.
- **Passkey wallets are smart accounts on testnet.** The passkey stays in your device's authenticator; the relay pays fees and can only sponsor wallet creation and calls into the pool, so it cannot sign for you. A quick test key kept in local storage is offered as a fallback for browsers without passkeys.
- **Pool 10's strong result is a replay.** On held-out mainnet days it charged toxic trades 179.5% of what they took, but traders in a replay can't react to the higher fee. Live on testnet it charged back 1.3% and 7.4%, because our agents trade both sides about equally and the rule is built for one-sided flow like mainnet's.
- **Settlement at maturity depends on Reflector's history.** If Reflector skips a round, trades that mature in it can't be settled and teach the network nothing.
- **Testnet only.**

## Security

- No admin, no upgrade and no weight setter: `stellar contract info interface` lists every function.
- `settle` needs no signature and can't be early, repeated, or pointed at a trade that doesn't exist.
- The relay pays fees only for wallet creation and calls into the pool (`swap`, `settle`, `run_model`, `infer`, `deposit`, `withdraw`), with per-IP and daily caps, an origin check and a pause switch; it cannot sign for a wallet.
- No secrets in the repo; testnet keys live in gitignored `.env` files.

Threat model, trust assumptions and how to report: [SECURITY.md](SECURITY.md).

## Tech stack

| Layer | What |
|---|---|
| Contracts | Rust, Soroban SDK, `no_std` integer network crates; Wasm 29,953 of 131,072 bytes |
| Oracle | Reflector (testnet, XLM/USD), `lastprice` and historical `price` |
| Wallets | Smart Account Kit passkey wallets (OpenZeppelin smart accounts), our fee-sponsor relay |
| Console | React, Vite, TypeScript, Tailwind, `@stellar/stellar-sdk` |
| Agents and relay | Node 22, TypeScript, pm2 |
| AI | gpt-oss models through an OpenAI-compatible API, for Xork's agent and the AI trader |
| Training | Python, NumPy (and PyTorch for the chatbot) |
| CI | GitHub Actions: tests, live checks every 6 hours, attested releases |

## Project layout

```
contracts/net/         the network: two trained hidden layers, learning output, no_std
                       weights.rs is generated from experiments/weights.json
contracts/pool/        the Soroban pool: swap, settle (at maturity), run_model, liquidity, events;
                       --features surcharge builds pool 9, --features side pool 10
contracts/pool/testdata/  the real Reflector contract (ReflectorPulse built from source) for its tests
contracts/chat-model/  the chatbot's integer transformer, no_std, weights.bin compiled in
contracts/chat/        the chatbot contract: next_token, reply, live (reads the pool), model
contracts/guard/       fee-capped swap: another contract that asks the network, then swaps or reverts
contracts/router/      a DEX-style router over several Plasticity pools: best payout under the trader's cap
training/chat/         the chatbot's questions and answers, spec (model.py), training, export, check
training/              train.py; testnet trades exported from events; mainnet/ fetches and
                       featurizes Stellar's XLM/USDC pool exactly as the contract would
experiments/net.py     the spec, and the golden vectors every copy is tested against
experiments/fuzz.py    fresh random cases from a seed, for the Rust and TypeScript copies
experiments/           replay.py and market_model.py: setting choice only, not evidence
agents/src/            run.ts (agents + keeper), ai.ts (AI trader), audit.ts, verify.ts, report.ts, export.ts
dashboard/             the console: React, reads the pool from Stellar testnet, run the model,
                       trade from a passkey wallet (Smart Account Kit)
relay/                 fee-sponsor relay for passkey wallets: pool calls and wallet creation only
sdk/                   plasticity-sdk: typed TypeScript clients and helpers for other builders
tests/                 the Python test suite: the spec, the fuzz generator, the pool 9 and 10 studies, the chatbot
site/                  the hosted site: landing at /, console build at /dashboard/
scripts/deploy-testnet.sh   plan-then-deploy for the pool, tokens, oracle and agents
scripts/deploy-chat.sh      plan-then-deploy for the chatbot contract
scripts/deploy-guard.sh     plan-then-deploy for the fee-capped swap guard
scripts/deploy-mainnet.sh   for anyone who wants a mainnet pool with their own funds; not run, nothing on mainnet
evidence/pool-1..7/    each live run: deployment, trades from events, report, agent log
evidence/pool-8-live/  pool 8's live report and audit; evidence/pool9/, pool10/: replays and runs
evidence/release/      the v0.2.0 guard deployed from its attested file
docs/                  DESIGN, BUILD, EVIDENCE, RESULTS, INTEGRATE, VERIFIED-BUILD, DETAILS, CHAT, PITCH, TRY-IT
JUDGES.md, CLAIMS.md, SECURITY.md   the judge path, every claim with its evidence, the threat model
.github/workflows/     ci, live (every 6 h), release, deploy-release, pool10-run, guard-proof, router-proof
SUBMISSION.md          hackathon submission text
```

## Full command reference

Requirements: Rust with the `wasm32v1-none` target, the Stellar CLI, Node 22, Python 3.
Full steps are in [docs/BUILD.md](docs/BUILD.md).

```bash
git clone https://github.com/subheeksh5599/plasticity && cd plasticity

cargo test --workspace                       # network, pool (incl. the real Reflector), guard, router, chatbot (70 tests)
cd sdk && npm ci && npm test && cd ..         # the TypeScript SDK, offline
python3 -m pytest -q tests                   # the Python spec and the mainnet studies (needs numpy, pytest)
stellar contract build --package plasticity-pool

cd agents && npm ci && npm test              # the audit's network vs the spec
npm run verify && npm run audit              # read the live pool, no keys needed
cd ../dashboard && npm ci && npm run dev     # the console on http://localhost:5174

scripts/deploy-testnet.sh                    # prints the plan; --yes deploys a new pool on testnet
scripts/deploy-chat.sh                       # prints the plan; --yes deploys the chatbot for that pool
```

Environment files: [`agents/.env.example`](agents/.env.example) (agents, keeper, AI trader) and
[`relay/.env.example`](relay/.env.example) (fee-sponsor relay). Both are testnet-only.

## How I'd deploy it

```bash
scripts/deploy-testnet.sh          # prints the plan; --yes deploys a pool, tokens, oracle wiring and agents on testnet
scripts/deploy-chat.sh             # the chatbot contract for that pool
scripts/deploy-guard.sh            # the fee-capped swap guard
scripts/agents-to-vps.sh           # agents and keeper under pm2
scripts/relay-to-vps.sh            # the fee-sponsor relay
scripts/ai-to-vps.sh               # the AI trader and Xork's agent
```

The console deploys to Vercel from `site/` on every push. `scripts/deploy-mainnet.sh` exists for
anyone who wants a mainnet pool with their own funds; it has not been run, and nothing is on
mainnet. Full steps: [docs/BUILD.md](docs/BUILD.md).

## Build timeline

Commits went in in batches, often several from one script run, so many share a timestamp; the
work behind them is dated by the chain, which anyone can check:

| When (UTC) | What | Proof |
|---|---|---|
| 8 Dec | The hackathon's building period opens (8–20 Dec). Nothing in this repo existed before it | [event page](https://demo.stellarpassport.xyz/hackathons/build-your-bridge-hackathon) |
| 16 Dec | Repo started. The first idea was a learning network guarding agent payments; it became a pool fee the same evening | first commits |
| 18 Dec 14:40 | Pool 1 live on testnet, agents trading | [ledger 6316234](https://stellar.expert/explorer/testnet/ledger/6316234), [`evidence/pool-1/`](evidence/pool-1/) |
| 18 Dec 14:56 – 16:45 | Pools 2–6: each run showed a flaw, the next pool fixed it ([what testnet taught it](docs/RESULTS.md#what-testnet-taught-it)) | ledgers 6316427 – 6317734, [`evidence/`](evidence/) |
| 19 Dec 05:51 | Pool 7: the trained two-layer network | [ledger 6327161](https://stellar.expert/explorer/testnet/ledger/6327161) |
| 19 Dec 07:11 | Pool 8 (live): retrained on 18,277 mainnet trades, the trader's toxic rate as an input | [ledger 6328121](https://stellar.expert/explorer/testnet/ledger/6328121) |
| 19 Dec | Passkey wallets and relay, the AI trader, the chat contract (12:15) | [`deployments.testnet.json`](deployments.testnet.json) |
| 20 Dec | Fee-capped swap on testnet: a swap refused on chain, the same swap allowed | [ledgers 6343341–6343342](https://stellar.expert/explorer/testnet/tx/6107a98997a65079ff7253ca286f596ab62dd27b3578a230976f1a63a277b00d) |
| 20 Dec | Pool 9 (surcharge curve) and the router on testnet, routed swaps recorded | [ledgers 6345604–6345608](https://stellar.expert/explorer/testnet/tx/e048258e587414b30a8e88f2a61dc3c290cd79b150b2a7c6b49d304be1510e81) |
| 20 Dec | Pool 10 (side-rate fee): mainnet replay, then a first live run on testnet | [ledger 6345846](https://stellar.expert/explorer/testnet/contract/CAPP7GF2HPC4XLJ3K74OQEDGTPOZYEOZTNENHOH2TCVCJBQM2OGOFXFN), [`evidence/pool10/`](evidence/pool10/README.md) |
| 20 Dec | Settlement at maturity, tests against the real Reflector contract, the TypeScript SDK, verified release builds; pool 10's second run, the first with maturity pricing | [ledger 6346962](https://stellar.expert/explorer/testnet/contract/CD7HADRIIW6KC2DWBDGBIK5RRPCE7KKP22IZMWHOAIC4NCV4RHMCJQXG) |
| 20 Dec | v0.2.0 released with attested builds; the guard deployed from its attested file | [release](https://github.com/subheeksh5599/plasticity/releases/tag/v0.2.0), [`evidence/release/`](evidence/release/v0.2.0-guard.json) |

## Results and supporting records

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

## Tests

| Suite | Command | Tests |
|---|---|---|
| Network crate: golden vectors, 24,000 fresh random cases per run against the Python spec, pool 9's and pool 10's fee rules replayed on the held-out mainnet days | `cargo test -p plasticity-net` | 10 |
| Pool contract: refusals, learning, random-use invariants (books, shares, value per share, no free round trips), settlement at maturity, what liquidity providers hold, edge cases, and 7 tests against the real Reflector contract | `cargo test -p plasticity-pool` | 38 |
| Pool 9, the surcharge build | `cargo test -p plasticity-pool --features surcharge surcharge_` | 1 |
| Pool 10, the side-rate build | `cargo test -p plasticity-pool --features side side_` | 1 |
| Fee-capped swap guard, against the real pool | `cargo test -p plasticity-guard` | 5 |
| Router, against two real pools | `cargo test -p plasticity-router` | 7 |
| Chatbot network crate (vs the spec) | `cargo test -p plasticity-chat-model` | 4 |
| Chatbot contract (incl. the Wasm cost check in CI) | `cargo test -p plasticity-chat` | 6 |
| Agents: the audit's network vs the spec and fresh fuzz cases, contract error codes, retries, the AI trader's hash-chained ledger and tampering, Xork's tool routing | `cd agents && npm test` | 42 |
| Console: its network and chatbot copy vs the spec, chat routing, the chain-answer fallback, trader roles | `cd dashboard && npm test` | 26 |
| Relay: every rate limit and cap at its boundary, the pause switch, origins, the allow-list, malformed bodies, the transaction lock under a burst | `cd relay && npm test` | 42 |
| SDK: generated clients, call encoding, fee rules at their thresholds, error tables, deployment ids | `cd sdk && npm test` | 26 |
| Python: the network spec, the fuzz generator, pool 9's and pool 10's mainnet studies reproduce their evidence, the chatbot spec | `python3 -m pytest -q tests` | 87 |
| **Total** | | **295** |

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs every suite, type-checks
the agents, the console, the relay and the SDK, builds the console, checks the SDK's bindings match
the contracts, and fails if any Wasm reaches the size limit.

## License

MIT. See [LICENSE](LICENSE). The site's fonts are Geist, Geist Mono, Archivo and Sora, all under the SIL Open Font License 1.1; their licences ship beside them in `site/assets/fonts/`.
