# Security

Plasticity runs on **Stellar testnet only**, with test tokens. It has **not been audited by a third
party**. What it has instead: no admin or upgrade path, a full replay of every fee from chain
events (`npm run audit`), every reachable refusal triggered on the live contract (`npm run verify`),
and the tests listed below. This page says what you have to trust, what each attack runs into,
and what is still weak.

## Reporting a vulnerability

Please report privately through a GitHub security advisory on this repository
(**Security → Advisories → Report a vulnerability** on
[github.com/subheeksh5599/plasticity](https://github.com/subheeksh5599/plasticity/security/advisories/new)).
Include the contract or file, the call sequence and what you expected. Testnet funds are test
tokens, so you may reproduce on testnet; please don't drain the live pools other people are trying.

## Trust assumptions and the threat model

| Assumption | What it means | Where it is enforced or checked |
|---|---|---|
| **No admin, no upgrade** | The deployer can do nothing after the constructor. Config (tokens, oracle, settle delay, oracle age limit) is set once; no function sets weights, pauses or upgrades a pool | `stellar contract info interface` lists every function ([Verify in 6 calls](README.md#verify-in-6-calls), step 3) |
| **Frozen hidden layers** | Both hidden layers are compiled into the Wasm; `model()` returns their sha256. Only `settle` changes the output layer, by one perceptron step from a label the contract computes. Weights are clamped to ±2000, so the fee stays between 30 and 1000 bps | `weights_and_fee_stay_bounded`; `npm run verify-deployment` hashes the deployed Wasm and `model()` against this repo |
| **Settle is permissionless** | Anyone can settle a matured trade, without a signature, so learning doesn't depend on our keeper. Nobody can settle early, settle twice, or choose the label | `settle_needs_no_signature`, `settle_refuses_early_twice_and_unknown` |
| **Oracle: you trust Reflector** | Every input that uses a price, and every label, comes from Reflector's XLM/USD feed. A swap is refused when Reflector has no price, or the price is zero or older than the pool's `max_price_age` (900 s by default in `scripts/deploy-testnet.sh`). If Reflector reported a wrong price, fees and labels would be wrong too: the contract has no second source | `stale_or_missing_prices_are_refused`; `NoOraclePrice`, `StaleOraclePrice` in [docs/DESIGN.md](docs/DESIGN.md#refusals). Since the 20 Dec source, tests also run against the real Reflector contract, built from reflector-network/reflector-contract inside the Soroban test environment |
| **Oracle lag: five minutes** | Reflector updates every five minutes. Real arbitrage trades against the live exchange price within seconds, so a trader can know more than the contract sees. This is the main reason the network alone has no edge on mainnet | [docs/RESULTS.md](docs/RESULTS.md#real-mainnet-flow) |
| **Maturity-time pricing** | In the current source, `settle` values each trade at Reflector's price at the trade's maturity time (swap time plus the settle delay), read with Reflector's historical `price(asset, timestamp)`, so a keeper that settles late cannot change the label. It relies on Reflector's history holding a price for that time: if Reflector skipped that round, or the record it returns is from before the swap, settle refuses with `NoMaturityPrice` (error 12) and never falls back to another price, so such a trade stays unsettled and teaches the network nothing. **The live testnet pools 8 and 9 were built before this**: they value a trade at Reflector's latest price when it is settled, so whoever settles chooses, within the price's age limit, which later price labels it | `contracts/pool/src/lib.rs` (`settle`) |
| **The relay can't sign** | The fee-sponsor relay pays network fees for passkey wallets. It sponsors only smart-wallet creation (one pinned account Wasm hash), calls into the pool, and token transfers; it refuses any request that asks its own account to authorize anything. It has rate limits, daily caps, a pause switch, an origin check and one transaction at a time | [`relay/src/server.ts`](relay/src/server.ts) `checkFunc`; `cd relay && npm test` |
| **Passkey wallets** | Visitors trade from Smart Account Kit wallets (OpenZeppelin smart accounts). The passkey stays in the device's authenticator. For browsers without passkeys the console offers a throwaway test key kept in local storage, which is weaker: anything that can read that page's storage can use it | [`dashboard/src/lib/passkey.ts`](dashboard/src/lib/passkey.ts) |
| **Identity resets** | A trader can move to a fresh address to clear its toxic record. The other inputs (size, distance from the oracle, recent movement, edge against the oracle, direction) don't depend on identity, and a fresh address starts with zero settled trades, which is itself an input. Pool 10's side counts are kept per side of the market, not per trader, so a new address doesn't reset them | [docs/DESIGN.md](docs/DESIGN.md#limits-of-the-design) |
| **Rounding** | Integer division rounds down everywhere: shares minted on deposit, tokens paid on withdraw, and the swap's output. Each rounding is in the pool's favour | `random_use_never_breaks_the_books`, `a_round_trip_never_makes_money`, `deposit_then_withdraw_never_returns_more`, and value-per-share invariant tests |
| **Quote then swap** | Another contract (the fee-capped swap, the router) quotes and swaps against the same state in one transaction, so the fee it checks is the fee charged; above the cap nothing moves | `a_fee_over_the_cap_reverts_and_nothing_moves`; on chain: refused [`db9bc130…`](https://stellar.expert/explorer/testnet/tx/db9bc130c7e9653dc4be521f13af7aeef99641e4b3f866d614207b0210932482), allowed [`6107a989…`](https://stellar.expert/explorer/testnet/tx/6107a98997a65079ff7253ca286f596ab62dd27b3578a230976f1a63a277b00d) |
| **Off-chain parts hold no keys to the pool** | The AI trader is a market participant with its own testnet key; it commits a SHA-256 of each decision on chain before trading. Xork's agent reads through read-only tools and signs nothing. Neither can change a fee or a weight | [`agents/src/ai.ts`](agents/src/ai.ts), [`agents/src/xork.ts`](agents/src/xork.ts) |
| **The deployed code is this repo's** | `verify-deployment` hashes each deployed Wasm against `deployments.testnet.json`. A release workflow now builds attested Wasm (SEP-55) so stellar.expert can show "source verified"; the contracts deployed today predate it and won't show verified until redeployed from a release | `npm run verify-deployment`, [docs/VERIFIED-BUILD.md](docs/VERIFIED-BUILD.md) |

## Where the guarantee is enforced

| Guarantee | Module | The test that covers it |
|---|---|---|
| The contract computes what the spec computes, bit for bit | `contracts/net` | `matches_the_spec_bit_for_bit` |
| A new pool charges an ordinary trade the base fee, scoring with the trained weights | `contracts/pool` | `a_new_pool_charges_an_ordinary_trade_the_base_fee` |
| The trained network prices arbitrage above ordinary flow before any on-chain learning | `contracts/net` | `trained_network_prices_arbitrage_above_ordinary_flow` |
| `run_model` is the exact network the swap uses | `contracts/pool` | `run_model_is_the_network_the_swap_uses` |
| `run_model` changes no state | `contracts/pool` | `run_model_changes_nothing_and_records_an_event` |
| A trade that beats the pool is labelled toxic and its flow's fee rises | `contracts/pool` | `an_informed_trade_is_labelled_toxic_and_the_fee_rises` |
| Ordinary flow keeps the base fee | `contracts/pool` | `benign_flow_keeps_the_base_fee` |
| Settling needs no signature, so the network learns even if the keeper stops | `contracts/pool` | `settle_needs_no_signature` |
| Weights and fees stay bounded | `contracts/net` | `weights_and_fee_stay_bounded` |
| Concurrent traders never collide on storage | `contracts/pool` | `trades_are_numbered_per_trader` |
| Learning beats the same pool without learning on the same flow | `contracts/pool` | `learning_pool_loses_less_to_informed_flow` |

## Who controls what

| Party | Can | Cannot |
|---|---|---|
| A trader | Swap, quote | Choose the inputs, change the weights |
| Anyone | Settle a matured trade, read every event and weight | Settle early, settle twice, pick the label |
| A liquidity provider | Deposit, withdraw own shares | Withdraw others' shares |
| The deployer | Nothing after the constructor | Change config, weights or code: no admin and no upgrade entry point exist |

## Attack → test

| The abuse | The test that answers it |
|---|---|
| Settle before the price has moved, or twice, or a trade that doesn't exist | `settle_refuses_early_twice_and_unknown` |
| Swap on a stale or zero oracle price | `stale_or_missing_prices_are_refused` |
| Swap someone else's tokens | `swap_needs_the_traders_signature` |
| Swap an unknown token, zero, or past slippage; withdraw shares you don't own | `bad_inputs_are_refused` |
| Feed the network fake inputs | no input argument exists: `swap` takes only the trade |
| Drain the pool through rounding, or let its books drift from its token balances, over many mixed swaps, deposits, withdrawals and settles | `random_use_never_breaks_the_books` (4 seeds, 250 steps each, books checked after every step) |
| Make money from a round trip A → B → A | `a_round_trip_never_makes_money` |
| Deposit and withdraw at once for more than you put in | `deposit_then_withdraw_never_returns_more` |
| Pay a higher fee than you agreed to because the pool moved after your quote | `plasticity-guard`: `a_fee_over_the_cap_reverts_and_nothing_moves` |

Tests added with the 20 Dec source, beside the ones above: the pool against the real Reflector
contract inside the Soroban test environment, the Rust network against the Python spec on
thousands of fresh random inputs, and pool-value (value per share) invariants. Run everything with
`cargo test --workspace`; the per-suite commands are in the [README](README.md#tests).

## Known limitations

- **Testnet only, not audited.** Nothing is deployed or spent on mainnet. The mainnet study is read-only.
- **The label is one price check.** On a single trade, luck and information look the same.
- **A five-minute oracle.** See above; it limits what the network can see, and it is one source.
- **Live pools predate maturity-time pricing.** On pools 8 and 9 the settler's timing can pick among later prices.
- **The test key fallback** in the console is weaker than a passkey.
- **Frozen layers mean a redeploy to retrain**, with liquidity moved by its providers; there is no upgrade path by design.

The full list, with the economic limits, is in [docs/DETAILS.md](docs/DETAILS.md#limitations).
