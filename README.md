<div align="center">

# FLINCH

### The first AI that runs inside a Stellar wallet. A neural network on-chain decides, inside the payment's own authorization, whether your money goes now or waits 24 hours so you can pull it back.

[![Status](https://img.shields.io/badge/status-design%20stage-f59e0b)](#live-status)
[![Network](https://img.shields.io/badge/network-Stellar%20testnet-7c3aed)](docs/DESIGN.md)
[![Soroban](https://img.shields.io/badge/soroban--sdk-30-0f172a)](docs/DESIGN.md#pieces)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow)](LICENSE)

[![Pitch](https://img.shields.io/badge/read-the%20pitch-2563eb)](docs/PITCH.md)
[![Design](https://img.shields.io/badge/read-the%20design-2563eb)](docs/DESIGN.md)
[![Build plan](https://img.shields.io/badge/read-the%20build%20plan-2563eb)](docs/BUILD.md)
[![Evidence](https://img.shields.io/badge/read-the%20evidence-2563eb)](docs/EVIDENCE.md)

</div>

**Status: design stage. No code is written yet. Every row below says what is missing; nothing on this page describes a shipped product.**

Flinch puts a neural network inside a Stellar smart contract. It is not a server with a wallet, not a model run off-chain with a proof attached: the network's weights are compiled into the contract, and every forward pass runs on-chain inside the authorization of the payment it is judging. Nothing like it runs on Stellar today. Its job is to stop scam payments. It reads your own payment history from the contract's storage, scores the payment you are about to make, and decides. Ordinary payments go straight through. A payment that looks like a scam (a new person, an unusual amount, a burst of new payees) cannot be sent directly: it has to wait 24 hours in a hold, and only you can pull it back during that time. A payee becomes trusted once a held payment to them clears without being recalled.

```
THE MODEL RUNS ON-CHAIN   ≠  A SERVER WITH A WALLET
ITS INPUTS COME FROM STATE ≠  FROM WHOEVER CALLS IT
HELD                       ≠  LOST
```

## Live status

| Surface | Status | The evidence |
|---|---|---|
| Inference crate | Not built | [Build step 2](docs/BUILD.md) |
| Policy contract | Not built | [Build step 5](docs/BUILD.md) |
| Hold contract | Not built | [Build step 4](docs/BUILD.md) |
| Testnet deployment | None | [Build step 7](docs/BUILD.md) |
| Web app | Not built | [Build step 8](docs/BUILD.md) |
| Dataset and trained model | Not built | [Build steps 10 to 12](docs/BUILD.md) |
| Platform limits | Read from the live network | [Evidence: platform facts](docs/EVIDENCE.md#platform-facts) |
| Scam labels | 17,744 tagged accounts pulled from a public directory | [Evidence: scam labels](docs/EVIDENCE.md#scam-labels-on-stellar) |

## The 20-second pitch

Almost every "AI agent" in crypto today is a model on a server holding a key. You trust the server. Flinch puts the model inside the chain: a binary neural network compiled into a Stellar contract, run on every payment, with inputs it reads from the ledger itself, so nobody can feed it a fake picture. Its first job is the oldest problem in payments. Someone texts from a "new number" and asks for money today; you send it, and on a blockchain that payment is final. The on-chain model scores it from your own history, and if it looks wrong the wallet refuses to send it straight away. It holds it for 24 hours instead, and the Pull back button works until then. No server decides, no operator can touch the money, and anyone can recompute the verdict from public state.

## Table of contents

- [Live status](#live-status)
- [The 20-second pitch](#the-20-second-pitch)
- [What Flinch is NOT](#what-flinch-is-not)
- [The problem I set out to solve](#the-problem-i-set-out-to-solve)
- [What I am building](#what-i-am-building)
- [Architecture](#architecture)
- [The payment loop, step by step](#the-payment-loop-step-by-step)
- [Where the guarantee is enforced](#where-the-guarantee-is-enforced)
- [What the model measures](#what-the-model-measures)
- [Where the model sits](#where-the-model-sits)
- [Who controls what](#who-controls-what)
- [Attack → test](#attack--test)
- [Limitations](#limitations)
- [Build plan](#build-plan)
- [Documentation](#documentation)
- [License](#license)

## What Flinch is NOT

- **Not the first neural network in any smart contract.** Small networks have run in contracts on other chains. In those, the model's inputs were typed in by a trusted party or the model judged nothing of value. Flinch is the first on Stellar, its inputs come only from on-chain state, and it decides real payments.
- **Not an AI that calls an API.** No model runs off-chain, nothing is uploaded, and there is no inference server to trust or to go down.
- **Not a new idea in banking.** Banks already hold or cap first payments to new payees, and some countries force refunds for scam payments. Flinch claims the on-chain version only: the wallet enforces the hold, nobody operates it, and the decision is recomputable.
- **Not a blocklist.** It does not look addresses up in a database. It reads how this payment compares with your own history.
- **Not custody.** The hold contract has no admin and no upgrade path. Money in it can go only back to you or to the payee you chose.
- **Not a warning.** A warning can be clicked through. A held payment cannot be sent directly, and there is no override button.

## The problem I set out to solve

Scam payments are payments the owner authorized, so signature checks and address blocklists do not stop them. On bank rails there is sometimes a way back. On a public chain a stablecoin payment is final the moment it lands. The full figures and sources are in [EVIDENCE.md](docs/EVIDENCE.md#the-problem-is-real).

## What I am building

- `flinch-policy`: a smart-account policy contract that runs on every token payment the wallet authorizes, keeps the wallet's statistics, runs the model and allows or refuses.
- `flinch-model`: an integer-only binary neural network crate compiled into the policy, shared with the trainer so there is one implementation of inference.
- `flinch-hold`: a 24-hour hold the sender can recall and anyone can release after the window.
- A web app with a passkey wallet, the score and its reasons before you send, and a list of held payments with a Pull back button.
- A trainer that builds a dataset from public ledger history, trains the network, and compares it with a plain rule.

Details: [DESIGN.md](docs/DESIGN.md).

## Architecture

```mermaid
flowchart TB
    subgraph User
        direction LR
        P[Passkey]
    end
    subgraph App["Web app"]
        direction LR
        W[Wallet screen<br/>score, reasons, pay or hold]
        L[Held payments<br/>Pull back]
    end
    subgraph Chain["Stellar testnet"]
        direction LR
        A[Smart account<br/>context rules]
        F[flinch-policy<br/>stats, model, decision]
        H[flinch-hold<br/>deposit, recall, claim]
        T[Token contract]
    end
    P --> W
    W -->|score, read-only| F
    W -->|transfer or deposit| A
    A -->|__check_auth| F
    H -->|record_matured| F
    A --> T
    A --> H
    L -->|recall| H
```

The app crosses into the chain twice: a read-only score before you send, and the signed payment. The policy never calls out during authorization; it reads only its own storage, the payment's arguments and the ledger clock.

## The payment loop, step by step

1. The app asks the policy for a score (read-only simulation) and shows it with reasons.
2. Low score: the app sends a direct transfer. The policy recomputes the score during authorization, allows it and updates your statistics.
3. High score: the app sends the payment into the hold. A direct transfer at this score would be refused with `RequiresHold`.
4. During the 24 hours, only you can recall it.
5. After the window, anyone can release it to the payee. The hold tells the policy the payment matured, and that payee becomes trusted.

The sequence diagram is in [DESIGN.md](docs/DESIGN.md#the-payment-loop).

## Where the guarantee is enforced

| Guarantee | Module | Test |
|---|---|---|
| A risky payment cannot be sent directly | `flinch-policy` | planned |
| Only the sender can recall, and only before release | `flinch-hold` | planned |
| Released money goes only to the recorded payee | `flinch-hold` | planned |
| Trust comes only from a matured payment above the trust floor | `flinch-policy`, `flinch-hold` | planned |
| The caller cannot choose the model's inputs | `flinch-policy` | planned |
| The contract and the trainer compute the same score | `flinch-model` | planned |

## What the model measures

Twelve features, all from the wallet's own storage, the payment's arguments and the ledger clock: whether the payee is new, how often you have paid them, whether they are trusted, the amount against your usual amount, the absolute amount, payments in the last hour, new payees in the last day, volume in the last day, time since your last payment, hour of day, wallet age, and whether the payee is a contract. The full table and encodings are in [DESIGN.md](docs/DESIGN.md#features-the-model-reads).

## Where the model sits

Inside the policy contract, compiled in as packed bits. One inference is a few thousand integer operations; the network allows 400 million instructions per transaction. The weights of a deployed policy cannot be changed by anyone. A new model is a new policy version that each wallet owner chooses to move to.

The model ships only if it beats a plain rule on the same data. If it does not, the rule ships and this page says so. Method: [DESIGN.md](docs/DESIGN.md#training-data-and-the-benchmark).

## Who controls what

| Party | Can | Cannot |
|---|---|---|
| You, with your passkey | Pay, hold, recall, pick how careful the wallet is | Remove the policy without your guardian and a delay |
| The payee | Claim a held payment after release | Claim early or stop your recall |
| Anyone | Release a matured payment (to the recorded payee only), read every score | Move money anywhere else |
| The Flinch team | Publish new policy versions you may opt into | Change your policy, your wallet or held money. There is no admin key |

## Attack → test

| The abuse | The test that answers it |
|---|---|
| "Send it directly, not through the hold" | planned: direct transfer above the cutoff is refused |
| Fake feature values from the caller | planned: no caller input can change the score |
| Split one big payment into many small ones | planned: velocity features push the split payments into the hold |
| Buy trust with one tiny matured payment | planned: dust below the trust floor does not make a payee trusted |
| Rotate muxed ids to look new each time | planned: muxed payees count as their base address |
| Move funds through an allowance | planned: `approve` refused except to the hold |
| Authorize under a rule without the policy | planned: every token-capable rule runs the policy |
| Call the token through the account's `execute` | planned: refused or scored |

## Limitations

- **Old idea outside crypto.** Holding first payments is standard in banking. The new part is where it runs.
- **Weak labels.** Training labels come from a public community directory, and public history covers about 13 months.
- **Holds cost time.** A first payment to a real new person waits a day, unless you pick the relaxed setting.
- **Testnet only.**

## Build plan

The first cut runs contracts, wallet and the hold on testnet with a plain rule. The final version swaps in the trained network if it wins. Step by step, with acceptance criteria: [BUILD.md](docs/BUILD.md).

## Documentation

| File | What it holds |
|---|---|
| [docs/PITCH.md](docs/PITCH.md) | The full pitch: problem, mechanism, demo, score, limits, day-one checks |
| [docs/DESIGN.md](docs/DESIGN.md) | Contracts, features, model, hold, bypass closures, threat model, training and benchmark |
| [docs/BUILD.md](docs/BUILD.md) | Build steps, each with what ships and when it is accepted |
| [docs/EVIDENCE.md](docs/EVIDENCE.md) | Every figure with its source; the neighbours and the gap each leaves |

## License

MIT. See [LICENSE](LICENSE).
