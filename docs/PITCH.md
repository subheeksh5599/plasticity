# Plasticity: pitch

## In one line

A neural network that lives in a Stellar contract and learns on-chain. It guards what your AI agent pays for, and it learns from your yes and no.

## The problem

AI agents now pay for things on Stellar (x402 services, API calls, data). The owner's controls are fixed: a cap, an allowlist, or approving every payment by hand. Caps are too loose for an injected agent and too tight for a busy one. Approving everything means the agent is not doing the work.

## The idea

Put the judgement in the contract and let it learn there.

- A small integer neural network runs inside the agent wallet's policy, so it scores every payment on-chain.
- When it is unsure, it asks the owner. The owner's signed answer updates the weights on-chain in the same transaction.
- The agent cannot train it, cannot feed it inputs, and cannot talk past it.
- Anyone can replay every learning step and recompute every score from the ledger.

## Why Stellar

| Stellar part | Role |
|---|---|
| Soroban (400M instructions per transaction) | Room for a forward pass and a learning step inside one authorization |
| OpenZeppelin smart-account policies | The network runs inside the wallet's own authorization |
| Smart Account Kit and passkeys | The owner approves with a fingerprint, with no seed phrase |
| x402 on Stellar | Real paid services for the agent to buy from |
| Reflector | Every amount is priced in dollars before the network sees it |

## Demo (testnet)

1. **A fresh network asks about everything.** The agent buys x402 calls; each approval is a learning transaction on the explorer.
2. **It learns.** After a few dozen answers it pays familiar services on its own. A live chart shows questions per hour falling.
3. **A hijacked agent.** The agent is told to pay an unknown account, and then to pay 50x the usual price. Both are refused with `NeedsOwner`, and the transactions are shown.
4. **Replay.** One command rebuilds the network's current weights from its learning events and recomputes a score.
5. **Cost.** Instructions per score and per learning step, from the tests.

## What the simulation already shows

Over 3,000 synthetic payments and 10 seeds:
- The network asked about 17.2% of payments. The attack rate is 9%.
- It auto-approved 0.11% of attacks on average, 0.68% at worst.

The owner in the simulation is a written rule.

## Score (projected, four-part rubric)

| Part | Out of | Projection | Why |
|---|---|---|---|
| Working product | 30 | 26 | Small contract surface; the learning rule is already simulated |
| Innovation | 25 | 22 | A network that learns on-chain inside a Stellar wallet; every other agent guard in the field uses fixed rules |
| Market fit | 25 | 17 | Agents paying over x402 are real but early; the agent-guard lane is crowded |
| Code quality | 20 | 18 | One shared network crate, a differential test against the simulation, budget tests |
| **Total** | **100** | **83** | |

## Limits

- The owner in the simulation is synthetic.
- An owner who approves everything teaches the network to approve everything.
- Six inputs; it does not read what the agent was asked to do.
- Testnet only.
