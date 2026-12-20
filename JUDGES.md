# For judges

Plasticity is a trading pool on Stellar whose fee is set, trade by trade, by a neural network
inside the Soroban contract, so that traders who take money from liquidity providers pay more.
Everything below runs on **Stellar testnet** in a browser; nothing to install for the first path.
Every number is backed in [CLAIMS.md](CLAIMS.md).

## Two minutes

| Time | Do this | What you should see |
|---|---|---|
| 0:00 | Open the console: **[plasticity-alpha.vercel.app/dashboard](https://plasticity-alpha.vercel.app/dashboard/)** | The Overview of pool 8 on testnet: trades, how many settled toxic, learning steps, the pool's price against Reflector's, and what informed traders took against what the network charged them back |
| 0:10 | Press **Try it: one passkey, one trade** on the Overview and approve the passkey prompt (fingerprint, face or device PIN) | Four steps tick off: your passkey wallet, 200 test XLM and 2,000 test dollars (PUSD), the network's fee for your trade, and a 10 XLM swap. Fees are paid for you, no seed phrase. Note the fee you were charged and the stellar.expert link under the steps |
| 0:40 | Open **[Model](https://plasticity-alpha.vercel.app/dashboard/#/model)** and run "Arbitrage", then "Ordinary trade" | The live contract computes every layer and the fee for each; the arbitrage-shaped trade is charged more. The page's own copy of the network agrees bit for bit |
| 1:00 | Open **[Network](https://plasticity-alpha.vercel.app/dashboard/#/network)** | The output layer's weights and its learning steps, each one a `settle` on chain |
| 1:15 | Open the two guarded swaps: [refused `db9bc130…`](https://stellar.expert/explorer/testnet/tx/db9bc130c7e9653dc4be521f13af7aeef99641e4b3f866d614207b0210932482) and [allowed `6107a989…`](https://stellar.expert/explorer/testnet/tx/6107a98997a65079ff7253ca286f596ab62dd27b3578a230976f1a63a277b00d) | The same 10 XLM swap through the fee-capped swap contract, one ledger apart. With a cap of 86 bps against the network's 87, it **failed** with `Error(Contract, #1)` and nothing moved; with a cap of 87 it **succeeded** at exactly 87. Another contract acted on the network's verdict in the same transaction |
| 1:35 | Open [`evidence/pool10/mainnet-replay.json`](evidence/pool10/mainnet-replay.json) and look at `test.side_fee` | Pool 10's fee, on a **replay** of four held-out days of real trades from Stellar's main XLM/USDC pool: `recovered_pct` 179.5 (toxic trades charged 179.5% of what they took), `benign_extra_bps` 9.5, `benign_pays_less_than_flat_pct` 46.1. Pool 9's curve recovers 62%, pool 8's 36% (`test.pool9_surcharge`, `test.pool8_curve`) |
| 1:50 | Open pool 10's [first surcharged trade `b43de86d…`](https://stellar.expert/explorer/testnet/tx/b43de86d0e8ecb45176805bef9cb472c1276c70bbbfcf27e7dd6fe7a9c0041a9) from its one-sided testnet run | A sell of XLM charged **85 bps**, the 30 base plus the 55 surcharge, because sells had turned toxic in that run. All 45 surcharged trades in that run settled toxic and no ordinary trade was surcharged ([run 3](evidence/pool10/README.md)) |
| ~5:00 | Come back to **[Trades](https://plasticity-alpha.vercel.app/dashboard/#/trades)** | Your swap has been settled about five minutes after it landed: the contract labelled it toxic or benign from Reflector's price, and the network took a learning step on that label |

**Read this with the Pool 10 number.** It is a replay, not a live result: the label comes from
Reflector's five-minute price and the price five minutes later, the traders in the replay could not
react to the higher fee, and on the first 8 days (no pool 10 setting was picked there) it charges
toxic trades 58% of what they took, not 179.5%. Pool 10 has run live on testnet twice for
45 minutes with our agents ([evidence](evidence/pool10/README.md)): 18 of its 19 surcharged trades
settled toxic, but our agents trade both sides about equally, so it rarely fires there and charged
back 1.3% and 7.4% of the toxic loss. The network alone does not beat a
guess on mainnet (58.2% vs 57.9%). On testnet, where the informed flow is our arbitrage bot, pool 8
charged toxic trades 78 bps against 33 and won back 60% of what they took
([report](evidence/pool-8-live/report.txt)).

### Rerun the Pool 10 replay

From a clone, with Python 3 and numpy (the mainnet trades are in the repo,
[`training/mainnet/trades.json`](training/mainnet/trades.json)):

```bash
python3 training/mainnet/side_fee.py
```

It picks every setting on the validation days, checks them against the constants compiled into
`contracts/net`, scores the held-out days once, and rewrites the evidence file. What you should see:

```
chosen on validation: half-life 12 h, theta 60%, score >= 0, surcharge 55 bps
  ...
  test         side_fee         recovers   180% of $211 toxic loss; ordinary + 9.5 bps, toxic + 27.3 bps; ordinary pay  46.1% less than a flat rise
  test         pool9_surcharge  recovers    62% of $211 toxic loss; ordinary + 6.8 bps, toxic +  9.4 bps; ordinary pay  14.7% less than a flat rise
  test         pool8_curve      recovers    36% of $211 toxic loss; ordinary + 4.5 bps, toxic +  5.5 bps; ordinary pay   9.5% less than a flat rise
  test day 0: recovers 205% of $43; ordinary +10.9 bps; 49.2% less than flat
  ...
```

`git diff evidence/pool10/` should then show nothing: the same numbers again. `cargo test -p
plasticity-net` replays the same days in Rust with the contract's integer arithmetic.

## Ten minutes

You need Rust with the `wasm32v1-none` target, the Stellar CLI and Node 22. No keys with funds.

| Step | Command | What you should see |
|---|---|---|
| 1. Verify in 6 calls | `scripts/verify-in-6.sh` | Six read-only calls against the live testnet contracts, each compared with this repo: the frozen layers' hash `4dc19fe3…` from `model()`, the deployed Wasm's sha256 equal to `wasmSha256` in [`deployments.testnet.json`](deployments.testnet.json), an interface with no admin, setter or upgrade function, the network's learning `steps`, the fee-capped swap pointing at pool 8, and the full replay. The calls are listed one by one in the [README](README.md#verify-in-6-calls) |
| 2. Replay every fee | `cd agents && npm ci && npm run audit` | Every `swap` and `settle` event of pool 8 replayed by a separate TypeScript copy of the network; ends with `every layer, score, fee, learning step and the final weights match the independent replay` ([20 Dec output](evidence/pool-8-live/audit.txt)) |
| 3. Refusals on the live contract | `npm run verify` (in `agents/`) | `7/7 refusals confirmed`: each reachable error (unknown trade, unknown token, zero amount, slippage, shares you don't own, settle twice, settle too early) triggered against the deployed pool ([output](evidence/pool-8-live/verify.txt)) |
| 4. The tests | `cargo test --workspace` (from the repo root) | The network against its spec bit for bit, the pool (including random-use invariants on the books and value per share, and tests against the real Reflector contract), the guard, the router and the chatbot. The other suites and their commands are in the [README](README.md#tests) |

Then, if you have time: [SECURITY.md](SECURITY.md) for what you have to trust, and
[docs/RESULTS.md](docs/RESULTS.md#real-mainnet-flow) for the full mainnet study, including where the
network falls short.
