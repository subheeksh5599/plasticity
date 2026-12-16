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

## The model

- Binary neural network: inputs about 128 bits, one hidden layer of 64 neurons, one output. Weights are +1 or −1, stored as packed `u64` words; each neuron has an integer threshold.
- Inference: for each neuron, `dot = 2 * popcount(!(x ^ w) & mask) - fan_in`, then compare with the threshold. In Rust, `u64::count_ones` compiles to a single Wasm popcount instruction. No heap allocation and no byte-by-byte parsing.
- Output: `score = clamp(512 + 4 * margin, 0, 1000)`.
- Weights are a `const` array generated by the trainer and compiled into the policy Wasm. `model_hash` (SHA-256 of the packed weights and thresholds) and `schema_hash` (the feature spec) are constants in the contract and are emitted with every decision.
- A new model is a new policy deployment. Wallets move to it through their admin rule (see [Who controls what](#who-controls-what)). Nobody can change the weights of a deployed policy.
- Size check: 128×64 + 64 bits of weights plus 65 int16 thresholds is about 1.2 KB, far under the 128 KiB Wasm limit.

## Decision rule and reason codes

| Score | Outcome |
|---|---|
| Payee trusted (f3), and amount within the trusted payee's usual range | Instant, model skipped |
| score ≤ cutoff | Instant |
| score > cutoff | Must go through the hold |

The cutoff is set per wallet by the owner (Careful, Normal or Relaxed), within bounds fixed in the contract.

Each decision returns up to three reason codes: the features whose bits moved the output neuron most toward "hold". The app shows them in plain words ("first payment to this person", "6x your usual amount", "third new person today"). The same codes are in the decision event, so a held payment always says why on-chain.

## The hold contract

| Function | Who may call | What it does |
|---|---|---|
| `deposit(from, to, token, amount)` | `from` (the wallet, via its authorization) | Moves the amount into the hold, records it with `release_ts = now + window`, emits `held` |
| `recall(id)` | the original sender only, before `release_ts` | Marks recalled, returns the full amount, emits `recalled` |
| `claim(id)` | anyone, after `release_ts` | Marks claimed, pays the payee, calls `flinch-policy.record_matured(from, to, token, amount)`, emits `released` |
| `get(id)` | anyone | Read the record |

- The window is 24 hours in the shipped configuration. The demo uses a separate deployment with a two-minute window, labelled as such everywhere it appears.
- State changes before every token transfer.
- `to` may not be the sender or the hold itself.
- Trust floor: a payee becomes trusted only when a matured payment is at least the wallet's typical amount. One matured dust payment does not buy trust.
- Built-in alternatives were checked and do not fit: native claimable balances cannot be created by a contract account, the token allowance is not custody, and the timelock example has no sender recall ([EVIDENCE.md](EVIDENCE.md#platform-facts)).

## Making the check unavoidable

The account's client chooses which context rule authorizes each call, and a Default rule matches everything. A rule without our policy would let a payment skip the model. The configuration below closes the paths we know about:

1. The policy is installed on every rule that can match a token call: the Default rule and any rule targeting a token or the hold contract.
2. Admin calls on the account itself (add or remove rules or policies, upgrade) live on a separate admin rule that needs the passkey plus a guardian and a delay. The everyday rule refuses self-admin calls and calls to the policy contract.
3. `approve` is refused unless the spender is the hold contract. Otherwise a spender could later move funds with `transfer_from`, and the policy would never see the final payee. `burn` is refused on the everyday rule.
4. The account's `execute` entry point would let the account call a token itself, and that inner call is never authorized through the policy. Either the policy decodes `execute` and applies the same rules to token targets, or the wallet uses an account build without that entry point. **Day-one check**: decide which one, with a test that a direct `execute(token, transfer, ...)` is refused.
5. Functions on token contracts that the policy does not recognise are refused (default deny).

## Who controls what

| Party | Can | Cannot |
|---|---|---|
| Wallet owner (passkey, everyday rule) | Pay; pay through the hold; recall their own held payments; choose Careful, Normal or Relaxed | Remove the policy, change rules, or approve arbitrary spenders without the admin rule |
| Wallet owner plus guardian (admin rule, with delay) | Move to a new policy version, change rules, add or remove signers | Change the weights of a deployed policy |
| Payee | Receive instant payments; claim held payments after release | Claim before release; stop a sender's recall |
| Anyone | Call `claim` after release (money still goes only to the recorded payee); read scores and events | Move money anywhere else |
| Flinch team | Publish new policy versions that owners may opt into | Change a deployed policy, touch any wallet, or move held funds. There is no admin key in the policy or the hold |
| Fee relayer | Pay network fees for the wallet | Change what is signed |

## Threat model

| Attack | Answer |
|---|---|
| Scammer talks the victim into "send it directly, not through the hold" | The wallet refuses a direct transfer above the cutoff. The app has no override button that skips the hold |
| Caller supplies fake feature values | There is no feature input. Features come from storage, payment args and the ledger clock |
| Split a large payment into many small ones | Hour and day rings count frequency and volume; f6, f7 and f8 rise with each piece |
| Get trusted with one tiny matured payment | Trust floor: the matured amount must reach the wallet's typical payment |
| Rotate muxed ids to look new each time | Muxed payees normalised to the base address |
| Route through an allowance | `approve` refused except to the hold contract |
| Use a rule without the policy | Policy on every token-capable rule; admin changes need a guardian and a delay |
| Stolen passkey | The thief faces the same holds; the owner can recall from another device during the window. Removing the policy needs the guardian |
| Model admin swaps in a permissive model | No admin can change a deployed model; moving to a new version is the owner's choice |
| State expires and blocks payments | Every read extends TTL; nothing in the payment path has a deadline that can lapse |

## Training data and the benchmark

**Source.** Public ledger history read through Horizon, read-only, plus the public StellarExpert directory of accounts tagged malicious (17,744 at time of writing). No transaction is ever sent on mainnet. **Decision pending with the owner**: if reading public mainnet history is ruled out, the model has no real labels; we then ship the baseline rule as the decision and say so, rather than train on invented data.

**Positives.** Non-dust payments into labelled payee accounts whose label names fraud, theft, phishing or a generic scam. Labels for token-minter and counterfeit-issuer infrastructure are excluded, because victims do not pay those accounts directly.

**Negatives.** Payments to accounts tagged as exchanges, anchors or custodians, and payments within long two-way payer–payee histories.

**Features.** For every payment, the same twelve features are computed from the paying account's own history up to that moment, exactly as the policy would have stored them. One Rust feature module is shared by the trainer (through Python bindings or a small CLI) and the contract, so the two cannot drift.

**Split.** By time: train on the oldest months, test on the newest. Horizon keeps about 13 months of payment history.

**Benchmark.** A hand-written baseline rule: hold if the payee is new and the amount is above three times typical, or if three or more new payees were paid in 24 hours. We report precision, recall and false-hold rate for both the rule and the network, at the same false-hold rate. If the network does not beat the rule, the README says so and the shipped policy uses the rule.

**Honest limits.** The labels are weak (a community directory, not court findings), the window is about 13 months, and payment-receiving scam accounts are a minority of the labelled set. The numbers are reported as what they are.

## Budget

| Item | Figure | Source |
|---|---|---|
| Per-transaction CPU limit | 400,000,000 instructions | Read live from network config |
| Per-transaction memory | 40 MiB | Read live |
| Contract Wasm limit | 128 KiB | Read live |
| Passkey signature check | about 3.1M instructions | Platform docs |
| Model inference | target under 1M instructions | **day-one check**: measure with the SDK budget in tests |
| Storage entries per payment | about 5 to 8 (weights are in Wasm; wallet stats, rings, payee record) | **day-one check** |

## Platform traps we already know about

- Simulating a transaction in recording mode skips `__check_auth`, so the policy's footprint and cost only appear when the signed entries are simulated again. The app re-simulates before submitting.
- A policy that is removed with `remove_policy` leaves a rule that falls back to plain signer matching. We remove whole rules instead.
- Counters update at authorization time, even if the authorized call later fails in the same transaction. The transaction is atomic, so a failed transaction rolls them back; an authorized but unexecuted entry does not. Signature expiry is kept short.
- Floating point is rejected when a contract loads. Everything is integer.
- The recipient allowlist policy and the newer SDK are on the library's main branch, not its latest release. We pin a commit and say which.

## Day-one checks

| Check | Passes when |
|---|---|
| Inference cost | A test with the SDK budget shows one score under 1M instructions |
| Re-entry | A test confirms `enforce` gets everything it needs from its own storage, with no cross-contract call |
| `execute` path | A direct `execute(token, transfer, ...)` from the wallet is refused or scored |
| Rule bypass | A transfer authorized under every configured rule id hits the policy |
| Contract vs account payee | The SDK exposes the address type, or f12 is dropped |
| Dataset | At least 1,000 usable positive payments after filtering, with payer histories |
| Model vs rule | The network beats the baseline rule at equal false-hold rate, or the rule ships |
