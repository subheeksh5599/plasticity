<div align="center">

# PLASTICITY

### A neural network that lives in a Stellar contract and learns on-chain. It guards what your AI agent pays for, and it learns from your yes and no.

[![Status](https://img.shields.io/badge/status-design%20stage-f59e0b)](#live-status)
[![Network](https://img.shields.io/badge/network-Stellar%20testnet-7c3aed)](docs/DESIGN.md)
[![Soroban](https://img.shields.io/badge/soroban--sdk-30-0f172a)](docs/DESIGN.md#pieces)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow)](LICENSE)

[![Pitch](https://img.shields.io/badge/read-the%20pitch-2563eb)](docs/PITCH.md)
[![Design](https://img.shields.io/badge/read-the%20design-2563eb)](docs/DESIGN.md)
[![Build plan](https://img.shields.io/badge/read-the%20build%20plan-2563eb)](docs/BUILD.md)
[![Evidence](https://img.shields.io/badge/read-the%20evidence-2563eb)](docs/EVIDENCE.md)

</div>

**Status: design stage. The only thing that has run is the learning simulation in [`experiments/`](experiments/). No contract is written yet.**

Plasticity is a small neural network compiled into a Soroban contract. It sits inside an AI agent's smart wallet as a policy, so every payment the agent makes is scored by the network, on-chain, in the same transaction. When the network is confident you would approve, the payment goes through. When it is not, the payment waits for you, and your answer updates the network's weights on-chain. Over time it asks less, and only you can teach it.

```
THE NETWORK RUNS ON-CHAIN        ≠  A SERVER WITH A WALLET
IT LEARNS FROM YOUR SIGNATURE    ≠  FROM THE AGENT
ITS INPUTS COME FROM THE LEDGER  ≠  FROM WHOEVER CALLS IT
```

## Live status

| Surface | Status | The evidence |
|---|---|---|
| Learning simulation | Run: 10 seeds, 3,000 payments each | [`experiments/`](experiments/README.md) |
| `plasticity-net` crate | Not built | [Build step 2](docs/BUILD.md) |
| `plasticity-policy` contract | Not built | [Build step 4](docs/BUILD.md) |
| Testnet deployment | None | [Build step 6](docs/BUILD.md) |
| Agent and x402 payments | Not built | [Build step 7](docs/BUILD.md) |
| Owner web app | Not built | [Build step 8](docs/BUILD.md) |

## The 20-second pitch

You give your AI agent money so it can pay for things. Today you choose between fixed caps that it will hit or work around, and approving every payment yourself. Plasticity puts a neural network inside the agent's wallet contract. It asks you when it is unsure, learns from each answer on the Stellar ledger itself, and stops asking about what you always approve. A hijacked agent can't talk its way past it: the network is in the contract, not in the agent's prompt, and only your passkey can train it.

## Table of contents

- [Live status](#live-status)
- [The 20-second pitch](#the-20-second-pitch)
- [What Plasticity is NOT](#what-plasticity-is-not)
- [How it works](#how-it-works)
- [Architecture](#architecture)
- [What the simulation shows](#what-the-simulation-shows)
- [Where the guarantee is enforced](#where-the-guarantee-is-enforced)
- [Who controls what](#who-controls-what)
- [Attack → test](#attack--test)
- [Limitations](#limitations)
- [Documentation](#documentation)
- [License](#license)

## What Plasticity is NOT

- **Not a model on a server.** No inference API and no off-chain scoring. The forward pass and the learning step run in Soroban.
- **Not a fixed spending limit.** Caps and allowlists stay the same until someone edits them. Plasticity's weights change with every answer you give.
- **Not trainable by the agent.** Only an owner-signed answer runs a learning step.
- **Not a large model.** It is a 64-unit network with integer weights. We claim a real learning network on-chain, not a big one.

## How it works

1. The agent pays an x402 service on Stellar from its smart account.
2. The policy reads the inputs from the ledger: how often this payee was paid, the amount in dollars (Reflector), the amount against the payee's usual, payments this hour, new payees today, and the time of day.
3. The network scores the payment. A high score pays; anything else is refused with `NeedsOwner`, and the agent files a request.
4. You approve (co-sign the same payment) or reject. Either way, the network learns on-chain.
5. Every learning step is an event with the weights before and after. Anyone can replay the network's whole history.

## Architecture

```mermaid
flowchart TB
    subgraph Off["Off-chain"]
        direction LR
        G[AI agent]
        O[Owner app<br/>approve, reject, chart]
    end
    subgraph Chain["Stellar testnet"]
        direction LR
        A[Smart account<br/>owner passkey + agent key]
        P[plasticity-policy<br/>network, weights, stats]
        R[Reflector<br/>prices]
        T[Token]
        X[x402 service payee]
    end
    G -->|pay| A
    A -->|__check_auth| P
    P -->|price| R
    A --> T --> X
    O -->|co-sign or reject| A
    O -->|reject| P
```

## What the simulation shows

The same integer network, run in Python against a synthetic owner over 3,000 payments and 10 seeds. About 9% of the payments are attacks: unknown payees and spiked amounts.

| | Result |
|---|---|
| Payments the network asked about | 17.2% (the attack rate is 9%) |
| Attacks auto-approved, mean over seeds | 0.11% |
| Attacks auto-approved, worst seed | 0.68% |

Run it with `python3 experiments/learning_sim.py` and `python3 experiments/sweep.py`. The owner in the simulation is a written rule, so this shows the learning rule works. It does not show how real owners answer. [Details](experiments/README.md).

## Where the guarantee is enforced

| Guarantee | Module | Test |
|---|---|---|
| A low-score payment cannot go through without the owner | `plasticity-policy` | planned |
| Only owner signatures change the weights | `plasticity-policy` | planned |
| The caller cannot choose the network's inputs | `plasticity-policy` | planned |
| The contract and the simulation compute the same scores and updates | `plasticity-net` | planned |

## Who controls what

| Party | Can | Cannot |
|---|---|---|
| You | Approve, reject, set how careful it is, reset the weights | Change the network's fixed layer |
| The agent | Pay, file requests | Train, label, change rules |
| Anyone | Read every score, weight and learning step | Change them |
| The Plasticity team | Publish new versions you may opt into | Touch your weights or money. No admin key |

## Attack → test

| The abuse | The test that answers it |
|---|---|
| Injected agent pays a new payee | planned: refused with `NeedsOwner` |
| Agent spikes a known payee's amount | planned: refused with `NeedsOwner` |
| Agent calls `reject` or `learn` | planned: refused, weights unchanged |
| Agent passes fake inputs | planned: no input argument exists |
| Agent uses `approve`, `execute` or another rule | planned: refused or scored |

## Limitations

- **Synthetic owner.** The learning evidence comes from a written rule, not from real people.
- **Rubber-stamping.** An owner who approves everything teaches the network to approve everything.
- **Small network.** It decides from six on-chain inputs, not from the meaning of a request.
- **Testnet only.**

## Documentation

| File | What it holds |
|---|---|
| [docs/PITCH.md](docs/PITCH.md) | The pitch, demo and score |
| [docs/DESIGN.md](docs/DESIGN.md) | Network, learning rule, inputs, payment loop, interface, bypasses, threat model, budget |
| [docs/BUILD.md](docs/BUILD.md) | Build steps with acceptance criteria |
| [docs/EVIDENCE.md](docs/EVIDENCE.md) | Every figure with its source |
| [experiments/README.md](experiments/README.md) | The learning simulation and the setting sweep |

## License

MIT. See [LICENSE](LICENSE).
