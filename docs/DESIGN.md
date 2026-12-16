# Flinch: design

Status: design stage. Nothing here is built yet. Any platform behaviour we have not run ourselves is marked **day-one check**. Figures are cited in [EVIDENCE.md](EVIDENCE.md).

## Contents

- [Pieces](#pieces)
- [The payment loop](#the-payment-loop)
- [Features the model reads](#features-the-model-reads)
- [The model](#the-model)
- [Decision rule and reason codes](#decision-rule-and-reason-codes)
- [The hold contract](#the-hold-contract)
- [Making the check unavoidable](#making-the-check-unavoidable)
- [Who controls what](#who-controls-what)
- [Threat model](#threat-model)
- [Training data and the benchmark](#training-data-and-the-benchmark)
- [Budget](#budget)
- [Platform traps we already know about](#platform-traps-we-already-know-about)
- [Day-one checks](#day-one-checks)

## Pieces

| Piece | What it is | Notes |
|---|---|---|
| Smart account | An OpenZeppelin Stellar smart account with a passkey signer, created from the web app | Built from the audited account line. Custom build without the `execute` entry point if the policy cannot cover it (see [Making the check unavoidable](#making-the-check-unavoidable)) |
| `flinch-policy` | A smart-account policy contract. It runs on every authorization of a token payment, keeps the wallet's own payment statistics, runs the model and allows or refuses | One deployment serves many wallets; per-wallet state is keyed by account address |
| `flinch-model` | A Rust crate with the integer-only forward pass, compiled into the policy. Weights are bit-packed into the policy's Wasm at build time | The same crate is used by the trainer's export check and the contract tests, so there is one implementation of inference |
| `flinch-hold` | A contract that holds a payment for a fixed window. The sender can recall it before the window ends; after it, anyone can release it to the payee | No admin, no upgrade path, no pause |
| Web app | Creates the wallet, shows the score and reasons before sending, routes the payment, and shows held payments with a Pull back button | Testnet only |
| Trainer | Python scripts that build the dataset from public ledger history, train the binary network, compare it with a baseline rule and export packed weights | Reproducible: script plus dataset hash committed |

## The payment loop

```mermaid
sequenceDiagram
    participant U as Sender (passkey)
    participant A as Web app
    participant P as flinch-policy
    participant T as Token contract
    participant H as flinch-hold
    U->>A: Pay 50 USDC to G...XYZ
    A->>P: score(account, token, to, amount) (simulated, read-only)
    P-->>A: score 812, reasons [new payee, 6x usual amount, 3rd new payee today]
    alt score at or below cutoff
        A->>T: transfer(account, to, amount)
        T->>P: __check_auth -> enforce: recompute, allow, update stats
    else score above cutoff
        A->>H: deposit(account, to, token, amount)
        H->>P: __check_auth -> enforce: hold path allowed, update stats
        H-->>A: hold id, release time
        U->>H: recall(id) before release, money comes back
        Note over H,P: or after release: claim(id) pays the payee and calls record_matured
    end
```

A policy can only allow or refuse an authorization; it cannot reroute a payment. So the app scores first with a read-only simulation, then builds either a direct transfer or a hold deposit. The policy recomputes the same score on-chain at authorization time. If a direct transfer arrives with a score above the cutoff, the policy refuses it with `RequiresHold`. The app's pre-score is a convenience; the policy's score is the decision.

## Features the model reads

Every feature comes from three sources only: the policy's own storage for this wallet, the arguments of the payment being authorized, and the ledger clock. Nothing comes from the caller as a separate input and nothing comes from an off-chain service, so a caller cannot choose the features.

This is forced by the platform as well as chosen. Soroban refuses contract re-entry, so during `enforce` the policy cannot call the token contract (it is already on the call stack in the direct path) or the hold contract (on the stack in the hold path). See [EVIDENCE.md](EVIDENCE.md#platform-facts).

| # | Feature | Source | Encoding |
|---|---|---|---|
| f1 | Payee seen before by this wallet | payee record | 1 bit |
| f2 | Times this wallet has paid this payee | payee record | thermometer, 8 bits |
| f3 | Payee trusted (a held payment to them matured without recall, above the trust floor) | payee record, written only by `flinch-hold` | 1 bit |
| f4 | Amount relative to this wallet's typical payment (running median estimate, per token) | wallet stats | log2 ratio thermometer, 12 bits |
| f5 | Absolute amount | payment args | log2 thermometer, 16 bits |
| f6 | Payments in the last hour | hour ring (12 buckets of 5 minutes) | thermometer, 8 bits |
| f7 | New payees in the last 24 hours | day ring | thermometer, 8 bits |
| f8 | Volume in the last 24 hours relative to typical | day ring and wallet stats | log2 ratio thermometer, 8 bits |
| f9 | Seconds since this wallet's last payment | wallet stats, ledger time | log2 thermometer, 16 bits |
| f10 | Hour of day in the owner's time zone | ledger time plus owner-set offset | one-hot, 24 bits |
| f11 | Wallet age since install | wallet stats | log2 thermometer, 8 bits |
| f12 | Payee is a contract rather than an account | address type | 1 bit (**day-one check**: confirm the SDK exposes this) |

The thermometer form (`bit k = value >= 2^k`) turns integers into bits without floating point, which Soroban does not allow. Muxed payees are normalised to their base address first, so splitting one scammer across many muxed ids does not reset "new payee".

