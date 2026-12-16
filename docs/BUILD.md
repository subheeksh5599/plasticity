# Plasticity: build plan

The first cut is due **20 December 2026**: the network learning on testnet inside a smart account, with an agent paying. The final version is due **28 December 2026**: the x402 agent, the owner app, replay and measured costs.

| # | Step | Ships | Accepted when |
|---|---|---|---|
| 1 | Workspace | Cargo workspace (`plasticity-net`, `plasticity-policy`); `soroban-sdk` 30; the smart-account library pinned at a fixed commit | `cargo test` runs green |
| 2 | Network crate | Integer forward pass and learning step, `no_std` | Differential test: Rust and the Python copy in `experiments/` agree bit for bit on 10,000 random inputs and learning sequences |
| 3 | Cost | Soroban budget tests | Instructions per score and per learning step are printed; both are far under 400M |
| 4 | Policy | Inputs from storage, `NeedsOwner`, `propose`, `reject`, owner co-sign learning, events | Tests through the real `__check_auth`: low score refused; owner co-sign allows and learns; agent cannot `reject`; weights change only on owner answers |
| 5 | Bypasses | Rule set and tests for `approve`, `execute`, other rules, muxed payees | Each one is refused or scored |
| 6 | Testnet | Policy deployed; ids in `deployments.testnet.json` | Ids resolve on the explorer; a scripted learn round trip succeeds |
| 7 | Agent | A real AI agent paying live third-party x402 services on Stellar testnet from the smart account | A paid call settles; a refused call files a request; transactions on the explorer |
| 8 | Owner app | Passkey approvals, requests with Approve / Reject, reasons, questions-per-hour chart read from policy events, weight history | The demo in PITCH runs in a browser with explorer links |
| 9 | Live run | The agent runs for a real session with the owner answering on a phone, plus hijack attempts through injected instructions | Results in EVIDENCE "Live results", every figure with a transaction link |
| 10 | Replay | A script that rebuilds the weights from events and recomputes a score | It matches `weights(account)` and `score(...)` on testnet |
| 11 | Final | README with real ids, transactions, test counts and costs | A fresh clone builds and every command prints what the README shows |
