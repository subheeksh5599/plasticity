# Flinch: build plan

Two milestones. The first cut is due **20 December 2026**: contracts, wallet and the hold working end to end on testnet with the baseline rule. The final version is due **28 December 2026**: the trained network in place of the rule (if it wins), measured, with the full test suite.

| # | Step | Ships | Accepted when |
|---|---|---|---|
| 1 | Workspace | Cargo workspace (`flinch-model`, `flinch-policy`, `flinch-hold`), pinned `soroban-sdk` 30 and the smart-account library at a fixed commit | `cargo test` runs green on an empty suite; versions written in the README |
| 2 | Inference crate | Integer forward pass with packed weights, plus a reference implementation in the trainer | Differential test: Rust and Python agree on 10,000 random inputs, bit for bit |
| 3 | Inference cost | Budget test in the Soroban test environment | One score measured and printed; under 1M instructions |
| 4 | Hold contract | `deposit`, `recall`, `claim`, `get`, events, trust floor call | Tests: recall before release works; recall after release refused; recall by anyone but the sender refused; claim before release refused; claim pays only the recorded payee |
| 5 | Policy, rule only | Storage, rings, payee records, decision with the baseline rule, `RequiresHold` refusal, `record_matured` callable only by the hold | Tests through the real `__check_auth` with the library's harness: direct transfer above cutoff refused; hold path allowed; trusted payee instant |
| 6 | Bypass tests | Rule configuration and tests for every path in DESIGN | Tests: other rule ids, `approve`, `burn`, `execute`, muxed payees, split payments, dust trust; each refused or scored |
| 7 | Testnet deploy | Policy and hold deployed; contract ids in `deployments.testnet.json` | Contract ids resolve on the explorer; a scripted payment round trip succeeds |
| 8 | Web app | Passkey wallet, pre-score with reasons, pay or hold, held list with Pull back, trust list | The demo steps in PITCH run in a browser on testnet, with explorer links |
| 9 | First cut | README updated with real ids, transactions and test counts | Everything claimed in the README re-reads from chain or test output |
| 10 | Dataset | Read-only pull of labelled payees and their incoming payments, payer histories, feature extraction through the shared feature module | Dataset hash committed; at least 1,000 positives after filtering, or the shortfall stated |
| 11 | Training and benchmark | Binary network trained with a time split; baseline rule scored on the same split | Precision, recall and false-hold rate for both, in the README |
| 12 | Model in the policy | Exported weights compiled in, `model_hash` emitted | Differential test passes on the shipped weights; budget re-measured |
| 13 | Final | README, measurements, demo script | Fresh clone builds and every command in the README prints what it shows |

## Out of scope

- Mainnet deployment.
- Cross-chain anything.
- A scam-address database. Flinch learns from the wallet's own behaviour, not from a list.
