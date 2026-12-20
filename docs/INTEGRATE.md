# Use Plasticity's network from your own contract

The pool's network is a public contract function. Any Soroban contract, a DEX router, a vault or
a lending market, can ask it what a trade would pay and why, in the same transaction, with no
oracle and no server. `contracts/guard` is a working example, tested against the real pool.

## What you can call

| Function | Returns | Changes state |
|---|---|---|
| `quote(trader, token_in, amount_in)` | `Quote`: amount out, `fee_bps`, `score`, the 64 input bits, both hidden layers, and every input the network read | no |
| `run_model(caller, size_bps, dev_bps, vol_bps, edge_bps, trader_trades, trader_toxic, away)` | `Inference`: every layer, `score`, `fee_bps`, learning steps so far | no (emits an `infer` event) |
| `infer(caller, x)` | the same, from 64 raw input bits | no (emits an `infer` event) |
| `trader(address)` | that trader's settled trades and how many were toxic | no |
| `model()` | the network's shape and the SHA-256 of the trained layers in the Wasm | no |

`quote` is what a router wants: the network's verdict on a real trade, from inputs the pool reads
on chain. `run_model` is for asking "what would it charge for a trade like this?".

## Example: a fee-capped swap (`contracts/guard`)

an earlier project's main demo is a guard contract that asks an on-chain model about a swap and reverts it
when the model says no. `plasticity-guard` is the same pattern on Soroban, turned to protect the
trader: Plasticity prices each trade when it lands, and other traders move the pool every few
seconds, so the fee a visitor saw in a quote can differ from the fee they pay.

```rust
pub fn swap(env: Env, trader: Address, token_in: Address, amount_in: i128, min_out: i128, max_fee_bps: u32)
    -> Result<Guarded, Error>
{
    trader.require_auth();
    let pool = PoolClient::new(&env, &Self::pool(env.clone()));
    let q = pool.quote(&trader, &token_in, &amount_in);
    if q.fee_bps > max_fee_bps {
        return Err(Error::FeeAboveCap);          // revert: nothing moves
    }
    let trade = pool.swap(&trader, &token_in, &amount_in, &min_out);   // same state, same fee
    ...
}
```

The quote and the swap run against the same ledger state in one transaction, so the fee checked is
the fee charged. The guard holds no tokens and has no admin. `check(trader, token_in, amount_in,
max_fee_bps)` answers the same question read-only, free by simulation.

Its tests (`cargo test -p plasticity-guard`) register the real pool and show:

- an ordinary trade under the cap goes through at exactly the quoted fee, and the guard holds nothing;
- a trader with a toxic record, whose fee the network has raised, is reverted at a cap one below
  that fee with no balance or trade count changed, and goes through at a cap equal to it;
- `check` agrees with `swap` for both traders;
- the pool still enforces `min_out`, and a guarded swap still needs the trader's signature.

## Example: a router over several pools (`contracts/router`)

A DEX router or aggregator that splits flow across pools for one pair needs each pool's price
for this trade, fee included. `plasticity-router` holds a fixed list of Plasticity pools and:

```rust
fn quotes(env, trader, token_in, amount_in) -> Vec<Leg>                // each network's answer
fn best(env, trader, token_in, amount_in, max_fee_bps) -> Option<Leg>   // what swap would pick
fn swap(env, trader, token_in, amount_in, min_out, max_fee_bps) -> Result<Routed, Error>
```

`swap` asks every pool's network for its fee on this trade, leaves out pools above the cap, and
swaps on the one that pays out most, in the same transaction; if every pool is above the cap it
returns `NoPoolUnderCap` and nothing moves. It holds no tokens and has no admin. Its tests
(`cargo test -p plasticity-router`) run it against two real pools, one of which has learned to
charge a toxic trader more, and check that the cap routes around that pool. On testnet it routes
between pool 8 and pool 9; the swaps are in [`evidence/pool9/`](../evidence/pool9/router-proof.json).

## Calling it from your contract

Declare the two functions you need with `#[contractclient]` and copy the `Quote` type field for
field (Soroban decodes structs by field name), as `contracts/guard/src/lib.rs` does:

```rust
#[contractclient(name = "PoolClient")]
pub trait PoolApi {
    fn quote(env: Env, trader: Address, token_in: Address, amount_in: i128) -> Quote;
}
```

A `quote` costs about the same as the network's forward pass inside a swap, a small fraction of
the 400M-instruction limit (see the [Cost table](DETAILS.md#cost)).

## Calling it from a script or a page

Read-only calls run by simulation, so they cost nothing and need no funded account:

```bash
stellar contract invoke --network testnet --id <pool> --source-account <any key> --send=no -- \
  quote --trader <G...> --token_in <XLM contract> --amount_in 1000000000
```

The console does the same from the browser with `@stellar/stellar-sdk`'s `simulateTransaction`
(`dashboard/src/lib/chain.ts`, `readAt`).

## Deploy the guard

```bash
scripts/deploy-guard.sh          # plan only
scripts/deploy-guard.sh --yes    # deploys plasticity-guard for the pool in deployments.testnet.json
```
