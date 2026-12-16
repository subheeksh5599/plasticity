# Plasticity: evidence

Every figure the other documents use, with where it came from. Checked on 16 December 2026.

## Platform facts

| Fact | Value | Source |
|---|---|---|
| Per-transaction CPU instructions | 400,000,000 (ledger max 580,000,000) | Read live with RPC `getLedgerEntries` on `CONTRACT_COMPUTE_V0`, testnet and mainnet |
| Per-transaction memory | 41,943,040 bytes | Same read |
| Contract Wasm size limit | 131,072 bytes | Live config read |
| No floating point in contracts | Rejected at instantiation | stellar-docs `docs/learn/fundamentals/contract-development/rust-dialect.mdx` |
| Contract re-entry | Refused by the host | `rs-soroban-env`, `soroban-env-host/src/host/frame.rs` |
| Smart-account policy interface | `enforce(context, authenticated_signers, context_rule, smart_account)`; may write storage; panics to refuse | OpenZeppelin `stellar-contracts`, `packages/accounts/src/policies/mod.rs` |
| Fixed-rule policies in the library | Spending limit, recipient guard (allowlist of up to 20) | Same repository, `policies/` |
| Passkey signature check | About 3.09M instructions | stellar-docs `docs/build/quantum-readiness/upgrade-existing-accounts.mdx` |
| x402 on Stellar | Facilitator with Stellar testnet support | https://github.com/Vellar-Wallet/vellar-facilitator |
| Prices | Reflector oracle contracts on Stellar | https://reflector.network |

## The learning simulation

| Figure | Value | Source |
|---|---|---|
| Payments asked about | 17.2% | `experiments/sweep.py`, STEP 4, bar 200, margin 60, seeds 1–10 |
| Attacks auto-approved | 0.11% mean, 0.68% worst seed | Same run |
| Share of attacks among payments | About 9% | `experiments/learning_sim.py`, event mix |

## Other agent guards

| Where | Approach |
|---|---|
| OpenZeppelin smart-account policies | Fixed spending limit; fixed recipient list |
| Agent-wallet repositories created for this month's Stellar events (101 matched by description) | Caps, allowlists, approvals; none learns |
| Neural networks inside contracts on other chains | Run only; weights fixed at deploy; inputs supplied by a trusted party |

Search for learning on-chain: GitHub repository search returned 0 results each for "perceptron soroban", "onchain perceptron", "learns from approvals agent wallet" and "neural soroban" on 16 Dec 2026.
