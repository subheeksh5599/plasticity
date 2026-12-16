# Flinch: evidence

Every figure the other documents lean on, with where it came from. Lines marked **secondary** come from a report about the source rather than the source itself; lines marked **unverified** could not be opened. This is the one document that names existing products, because a "nobody ships this" claim needs the neighbours on the record.

Checked on 16 December 2026.

## Contents

- [Platform facts](#platform-facts)
- [The problem is real](#the-problem-is-real)
- [Scam labels on Stellar](#scam-labels-on-stellar)
- [Neighbours and the gap each leaves](#neighbours-and-the-gap-each-leaves)
- [On-chain models elsewhere](#on-chain-models-elsewhere)

## Platform facts

| Fact | Value | Source |
|---|---|---|
| Per-transaction CPU instructions | 400,000,000 (ledger max 580,000,000) | Read live from testnet and mainnet with RPC `getLedgerEntries` on the `CONTRACT_COMPUTE_V0` config setting (key `AAAACAAAAAE=`) |
| Per-transaction memory | 41,943,040 bytes (40 MiB) | Same read |
| Contract Wasm size limit | 131,072 bytes | Live config read |
| Contract data entry size | 65,536 bytes | Live config read |
| Per-transaction reads and writes | 200 entries / 200,000 bytes read; 200 entries / 132,096 bytes written | Live config read; matches stellar-docs `docs/build/guides/storage/storage-strategies.mdx` |
| Events plus return value per transaction | 16,384 bytes | Live config read |
| No floating point in contracts | Rejected at instantiation | stellar-docs `docs/learn/fundamentals/contract-development/rust-dialect.mdx` |
| Contract re-entry | Refused by the host ("Contract re-entry is not allowed") | `rs-soroban-env`, `soroban-env-host/src/host/frame.rs` |
| Contracts cannot use claimable balances | "cannot interact with the SDEX, claimable balances, or sponsorships" | stellar-docs `docs/build/smart-contracts/overview.mdx` |
| Recording-mode simulation skips `__check_auth` | Footprint appears only after signed re-simulation | stellar-docs `transaction-simulation.mdx` |
| Smart account policy interface | `enforce(context, authenticated_signers, context_rule, smart_account)`, may write storage, panics to deny | OpenZeppelin `stellar-contracts`, `packages/accounts/src/policies/mod.rs` (commit a3725b8) |
| Recipient allowlist policy | Added 4 Dec 2026 (PR #1008); in `v0.9.0-rc.1` and main, not in the `v0.8.0` release | GitHub releases and commit history of `OpenZeppelin/stellar-contracts` |
| Passkey signature check cost | about 3.09M instructions (Ed25519 about 0.84M) | stellar-docs `docs/build/quantum-readiness/upgrade-existing-accounts.mdx` |
| Current SDK | `soroban-sdk` 30.0.0 | crates.io |
| Wallet kit for policies | `smart-account-kit` 0.11.1 (built on the OpenZeppelin account); `passkey-kit` does not support context rules | npm; `stellar/passkey-kit` README |

