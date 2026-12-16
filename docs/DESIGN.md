# Plasticity: design

Status: design stage. Only the learning simulation in `experiments/` has run. Any platform behaviour we have not run ourselves is marked **day-one check**.

## Contents

- [Pieces](#pieces)
- [The network](#the-network)
- [How it learns](#how-it-learns)
- [Inputs](#inputs)
- [The payment loop](#the-payment-loop)
- [Contract interface](#contract-interface)
- [Making the check unavoidable](#making-the-check-unavoidable)
- [Who controls what](#who-controls-what)
- [Threat model](#threat-model)
- [Budget](#budget)
- [Day-one checks](#day-one-checks)

## Pieces

| Piece | What it is |
|---|---|
| `plasticity-net` | A `no_std` Rust crate: integer-only forward pass and learning step. Used by the contract, the simulation's export check and the tests, so there is one implementation |
| `plasticity-policy` | An OpenZeppelin smart-account policy contract. Runs on every payment the agent authorizes; holds each wallet's weights, payment statistics and pending requests |
| Smart account | An OpenZeppelin Stellar smart account from Smart Account Kit. Two signers: the owner's passkey and the agent's key |
| Agent | An AI agent that pays x402 services on Stellar testnet from the smart account |
| Web app | Owner screen: pending requests with Approve / Reject, the network's confidence and reasons, a live chart of questions per hour, the weight history |

## The network

- **Shape:** inputs (about 48 bits) → 64 hidden bits → one score.
- **Hidden layer:** fixed binary weights (+1/−1), generated from a published seed and compiled into the contract. A hidden bit is 1 when its signed sum is at least 0. This layer never changes.
- **Output layer:** 64 integer weights plus a bias, stored per wallet. This is the part that learns.
- **Score:** `bias + Σ (hidden_j ? w_j : −w_j)`.
- **Decision:** score ≥ auto bar → pays; otherwise → asks the owner.
- **No floating point anywhere.** Soroban rejects it at load time.

A fixed random hidden layer with a trained output layer is a known design (random features). We chose it because only a small set of weights has to change on-chain, and one learning step is a few hundred integer operations.

## How it learns

The owner's answer is the label: approve = +1, reject = −1.

```
s = score(h)
if label * s < MARGIN:
    for j in 0..64:  w_j += label * STEP * (h_j ? 1 : -1)   (clamped to ±2000)
    bias += label * STEP
```

- New wallets start with all weights at 0 and bias −200, so they ask about everything.
- Only an owner-signed answer can run a learning step. The agent cannot train its own guard.
- Every learning step is an event with the weights before and after, so anyone can replay how the network reached its current weights.

**Chosen setting:** STEP 4, auto bar 200, MARGIN 60. This came from a 16-setting sweep over 10 seeds (`experiments/sweep.py`), using a synthetic owner:

| Setting | Asked | Attacks auto-approved (mean) | Worst seed |
|---|---|---|---|
| STEP 4, bar 40, margin 60 | 9.5% | 3.29% | 7.61% |
| **STEP 4, bar 200, margin 60** | **17.2%** | **0.11%** | **0.68%** |
| STEP 1, bar 200, margin 60 | 59.8% | 0.00% | 0.00% |

About 9% of the simulated payments are attacks, so 17.2% asked means roughly 8% of normal payments still need the owner. Asking for a random sample of auto-approvals did not reduce leakage.

**Limit of this evidence:** the owner here is a written rule. This shows that the learning rule works and roughly how fast. It does not show how real owners answer.

## Inputs

All inputs come from the policy's own storage, the payment's arguments and the ledger clock. Nothing is passed in by the caller as a feature.

| Input | Source | Encoding |
|---|---|---|
| Times this payee was paid before | wallet stats | thermometer, 6 bits |
| Amount in cents | payment args, priced through Reflector | thermometer, 16 bits |
| Amount ÷ this payee's usual amount | wallet stats | thermometer, 8 bits |
| Payments in the last hour | hour ring | thermometer, 7 bits |
| New payees today | day ring | thermometer, 4 bits |
| Time of day | ledger time + owner offset | one-hot, 6 four-hour blocks |

- Thermometer form: `bit k = value ≥ 2^k`.
- Payees given as muxed addresses are folded to their base address first.

## The payment loop

```mermaid
sequenceDiagram
    participant G as Agent
    participant A as Smart account
    participant P as plasticity-policy
    participant T as Token
    participant O as Owner (passkey)
    G->>A: pay x402 service
    A->>P: enforce (agent signer only)
    alt score >= auto bar
        P-->>A: allow, update stats
        A->>T: transfer
    else score < auto bar
        P-->>A: refuse NeedsOwner
        G->>P: propose(payment) stores its input bits
        O->>A: approve: same payment, owner co-signs
        A->>P: enforce (owner signer present): allow, learn(+1)
        O->>P: or reject(id): learn(-1)
    end
```

A policy can only allow or refuse; it cannot park a payment. So "ask the owner" means:
1. The agent's payment is refused with `NeedsOwner`.
2. The agent files a request whose inputs are stored as the bits the network saw.
3. The owner's co-signed retry is both the approval and the training label.

## Contract interface

| Function | Caller | Effect |
|---|---|---|
| `enforce(...)` | the smart account | Score; allow, or refuse with `NeedsOwner`; if the owner co-signed, learn +1 |
| `propose(account, token, to, amount)` | agent signer | Stores the request and its input bits; emits `asked` |
| `reject(account, id)` | owner signer | Learns −1 from the stored bits; closes the request |
| `score(account, token, to, amount)` | anyone, read-only | Returns score, decision and the three strongest reasons |
| `weights(account)` | anyone | Current weights, bias and version |

## Making the check unavoidable

These are the same bypass paths found in the earlier design review:
1. The policy is on every context rule that can reach a token.
2. Rule and policy changes need the owner's passkey plus a delay.
3. `approve` is refused for agent-signed calls.
4. The account's `execute` path is decoded or absent (**day-one check**).
5. Unknown token functions are refused.

## Who controls what

| Party | Can | Cannot |
|---|---|---|
| Owner | Approve, reject, change the auto bar within fixed bounds, reset the weights | Change the network's fixed layer |
| Agent | Pay; file requests | Label, train, change rules, approve spenders |
| Anyone | Read scores, weights and their full history | Change any of them |
| Plasticity team | Publish new policy versions an owner may opt into | Touch any wallet's weights or money. No admin key |

## Threat model

| Attack | Answer |
|---|---|
| Prompt-injected agent sends to a new payee | Unknown payee scores low → owner |
| Agent raises one known payee's amount | Ratio-to-usual input → owner |
| Agent trains its own guard | Only owner signatures can label |
| Agent feeds fake inputs | No input argument exists; inputs come from storage, args and the clock |
| Agent splits a big payment | Hour ring and amount inputs; the simulation's spike attacks leaked 0.11% |
| Owner rubber-stamps every request | Not solvable on-chain; the app shows the reasons and the amount in dollars, and caps how fast the bias can rise |
| Rotating muxed ids | Folded to the base address |

## Budget

| Item | Figure |
|---|---|
| Per-transaction CPU | 400,000,000 instructions (read live) |
| Forward pass | 64 × 48 sign sums plus 64 adds: target under 0.5M instructions (**day-one check**) |
| Learning step | 65 integer adds plus one storage write of about 130 bytes |
| Per-wallet storage | weights + bias (≈130 B), stats, rings, open requests |

## Day-one checks

| Check | Passes when |
|---|---|
| Forward pass and learning step cost | Measured with the Soroban budget in tests |
| Reflector read inside `enforce` | Works without re-entry, and its cost is measured |
| `execute` path | A direct `execute(token, transfer, …)` from the agent is refused or scored |
| x402 facilitator | An x402 payment from a smart account settles through a Stellar testnet facilitator |
| Contract matches simulation | Rust and Python agree bit for bit on 10,000 random inputs and learning sequences |
