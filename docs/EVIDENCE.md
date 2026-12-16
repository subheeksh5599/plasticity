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

## The problem is real

| Claim | Figure | Source |
|---|---|---|
| UK mandatory reimbursement for authorized push payment scams | In force 7 Oct 2024; cap £85,000 per claim | Payment Systems Regulator PS24/7: https://www.psr.org.uk/publications/policy-statements/ps247-faster-payments-app-scams-reimbursement-requirement-confirming-the-maximum-level-of-reimbursement |
| UK push-payment scam losses, 2025 | £576.4m, 248,070 cases | **secondary**: https://www.fintechfutures.com/financial-crime-fraud-prevention/uk-payment-fraud-losses-top-1-28bn-in-2025-new-uk-finance-report-finds (the UK Finance report page did not render: **unverified** at source) |
| Brazil's Pix special return mechanism | Created by Resolução BCB nº 103 (8 Jun 2021), live since 16 Nov 2021 | Banco Central do Brasil, Voto 7/2026: https://normativos.bcb.gov.br/Votos/BCB/20267/Voto_do_BC_7_2026.pdf ; Pix page https://www.bcb.gov.br/estabilidadefinanceira/pix |
| Pix return mechanism version 2 | Resolução BCB nº 493 (28 Aug 2025); mandatory from 2 Feb 2026 | BCB Voto 7/2026 (above) |
| Bank cooling period for new payees, India | ₹50,000 cap on a newly added beneficiary for the first 24 hours | HDFC Bank: https://www.hdfc.bank.in/security-measures/cooling-period |
| Reversal windows proposed for tokens | ERC-20R, a reversal window of a few days decided by a judge process | Wang, Wang, Boneh (2022): https://arxiv.org/abs/2208.00543 |
| Stellar wallets scan before signing | LOBSTR and Freighter run per-transaction security checks | Blockaid: https://blockaid.io/blog/stellar-bolsters-ecosystem-wide-security-with-blockaid |

What the off-chain precedent tells us: banks and payment systems already hold or claw back risky first payments, by rule or by regulation. Flinch does not claim the idea. It claims the version where the hold is enforced by the wallet itself on a public chain, with no bank in the middle and a decision anyone can recompute.

## Scam labels on Stellar

| Fact | Value | Source |
|---|---|---|
| Accounts tagged malicious in the StellarExpert directory | 17,744 (17,742 accounts, 2 contracts) | Paginated `https://api.stellar.expert/explorer/directory?tag[]=malicious&limit=200`, 16 Dec 2026 |
| Most common label names | "Scam" 4,757; serial scam-token minter accounts 2,125 + 1,773 + 833 + 676; "SCAM" 1,394; counterfeiter 1,267 + 1,200 + 488; "Fraud" 463; "Stolen Funds" 69 | Same pull |
| Label groups (our keyword grouping) | generic scam 6,898; minter infrastructure 6,522; counterfeit issuers 3,181; fraud 466; spam or airdrop 429; theft 89; phishing 30 | Same pull |
| Payment history retained by the public Horizon | From ledger 59,720,401 (closed 6 Nov 2025), about 13 months | `https://horizon.stellar.org` root, `history_elder_ledger` |
| Labelled accounts with payment history | 25 of a random 30 returned payment records, 21 had at least one incoming payment, 5 returned 404 | `/accounts/{id}/payments`, read-only |
| Dust | Incoming payments to labelled accounts include 0.0000001 XLM spam, which must be filtered | Same sample |

Limits we state up front: most labels describe scam-token infrastructure, not accounts victims pay; only an estimated one to three thousand labelled accounts look like payment-receiving scam payees; the labels carry no dates.

