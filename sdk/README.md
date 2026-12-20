# plasticity-sdk

TypeScript client for [Plasticity](https://github.com/subheeksh5599/plasticity) on **Stellar
testnet**: pools whose swap fee is set by a neural network running inside the contract, a
fee-capped swap (the guard) and a router across the pools. Reads are simulated, so they are free
and need no account. Swaps come back as transactions for you to sign. The package never holds a
key.

Everything here is on testnet. Nothing is deployed on mainnet.

## Install

The package is not on npm yet; publishing is pending. Install it from the repo:

```sh
git clone https://github.com/subheeksh5599/plasticity && cd plasticity/sdk
npm ci && npm pack                       # makes plasticity-sdk-0.1.0.tgz
cd /your/app && npm install /path/to/plasticity/sdk/plasticity-sdk-0.1.0.tgz
```

It needs Node 20 or later (or a bundler) and brings `@stellar/stellar-sdk` 16.4 with it.

## Example: the network's fee for a trade, then a fee-capped swap

```ts
import { TESTNET, UNIT, quoteFee, buildGuardedSwap, minOut } from "plasticity-sdk";

const trader = "G...";  // your testnet account
const trade = { trader, tokenIn: TESTNET.tokens.XLM, amountIn: 10n * UNIT };

const q = await quoteFee(trade);  // pool 8's network, for this trader, now
console.log(`fee ${q.fee_bps} bps, score ${q.score}, out ${q.amount_out}`);

const tx = await buildGuardedSwap({ ...trade, minOut: minOut(q.amount_out, 50), maxFeeBps: 40 });
await tx.signAndSend({ signTransaction });  // your wallet's signer, e.g. basicNodeSigner(keypair, TESTNET.networkPassphrase)
```

If the network's fee is above 40 bps when the swap lands, the guard reverts and nothing moves. If
the fee is already above the cap when the transaction is built, `tx.result` is the guard's error 1
(`FeeAboveCap`). The account needs a PUSD trustline to receive PUSD.

## What is in it

| Function | What it does |
|---|---|
| `quoteFee(trade, { pool? })` | The network's fee, score and inputs for this trader and trade (`Quote`) |
| `price()`, `net()`, `model()` | Pool and oracle price (14 decimals); the learned weights; the network's shape and the hash of its frozen layers |
| `runModel(inputs)` | Run the pool's network on inputs you choose |
| `guardCheck(trade & { maxFeeBps })` | Would the guard let this trade through? |
| `routerQuotes(trade)`, `routerBest(trade & { maxFeeBps })` | Each pool's answer; the pool the router would pick |
| `buildSwap`, `buildGuardedSwap`, `buildRoutedSwap`, `buildSettle` | Simulated transactions to sign |
| `feeRules.pool8/pool9/pool10` | The pools' fee rules as pure functions, mirrored from `contracts/net` |
| `PoolClient`, `Pool9Client`, `Pool10Client`, `GuardClient`, `RouterClient` | The full generated clients, also at `plasticity-sdk/pool`, `/pool9`, `/pool10`, `/guard`, `/router` |

Every function takes an optional last argument `{ rpcUrl, networkPassphrase, server, publicKey }`
plus the contract id to use (`pool`, `guard`, `router`), so it also works with your own
deployment of these contracts.

## Contracts (testnet)

| | Contract |
|---|---|
| Pool 8 (live, fee `30 + score/2`) | `CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF` |
| Pool 9 (surcharge curve) | `CBWBU3G2VD6NGWED7OWK46FZI2STGWJG577CNYSRDVCDMZMFGBCEFWYW` |
| Pool 10 (side-rate fee) | not recorded yet: pass its id as `{ pool }` to `pool10Client` |
| Guard (fee-capped swap, on pool 8) | `CAFPWFPK5QZOFK3VZ2KYTEDIZAU5CTQAJ7HXCJRGJCH2Y7VLRJUZC4SI` |
| Router (pools 8 and 9) | `CBZGXMTLCY2RI3KM6255KA4MDE5MW2SOQMLNC2G7ZUYGX62VOSIUIRBW` |
| Reflector XLM/USD oracle | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` |
| XLM (token A) | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| PUSD, a test dollar (token B) | `CCSDJNCAYOYSVLJXGOTYZHNW745OM373TZE2NAPVO5C543HFQ7WY5ZBX` |

They are also exported as `TESTNET` and `deployments`, generated from the repo's
`deployments.testnet.json`.

## How the bindings are made

`src/generated/` is the output of `stellar contract bindings typescript` for each contract's wasm,
built from the source in this repo, copied in unchanged. `src/deployments.ts` is generated from
`deployments.testnet.json`. To regenerate after a contract changes (needs cargo with the
`wasm32v1-none` target and the stellar CLI):

```sh
sdk/scripts/generate.sh          # rewrite src/generated and src/deployments.ts
sdk/scripts/generate.sh --check  # fail if they are out of date
```

The bindings describe the contracts as the source is now. The contracts on testnet were deployed
from earlier commits. A function or field added to the source since a contract was deployed does
not exist on that contract.

## Develop

```sh
npm ci && npm run build && npm test && npm run typecheck
```

The tests run offline against the built package. A stand-in RPC server checks the contract,
function and argument encoding of every call, and decodes canned answers with each contract's
own spec.

MIT licensed.
