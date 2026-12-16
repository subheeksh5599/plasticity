<div align="center">

# FLINCH

### A Stellar wallet that flinches before a scam: a tiny neural network inside the wallet holds risky payments for 24 hours so you can pull them back.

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

Flinch is a passkey wallet for stablecoins with a policy contract installed on it. Every payment you authorize passes through that policy. It keeps your own payment history in its storage and runs a small binary neural network over it, inside the authorization itself. Ordinary payments go straight through. A payment that looks like a scam (a new person, an unusual amount, a burst of new payees) cannot be sent directly: it has to wait 24 hours in a hold, and only you can pull it back during that time. A payee becomes trusted once a held payment to them clears without being recalled.

```
SCORED BY THE WALLET  ≠  SCORED BY A SERVER
HELD                  ≠  LOST
TRUSTED               =  A PAYMENT THAT CLEARED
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

