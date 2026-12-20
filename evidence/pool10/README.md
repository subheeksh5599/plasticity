# Pool 10 evidence

Pool 10 is the pool contract built with `--features side`: 30 bps, plus 55 bps when this trade's
side of the market has a recent toxic rate of 60% or more (decayed counts, half-life 12 h) and the
network scores the trade 0 or more.

## A replay of real mainnet trades

[`mainnet-replay.json`](mainnet-replay.json), written by `python3 training/mainnet/side_fee.py`:
on four held-out days of Stellar's XLM/USDC pool, the side fee charged toxic trades 179.5% of what
they took, while ordinary trades paid 9.5 bps more. A replay: traders could not react to the fee.

## Two live runs on testnet

The commit ids are the ones each run built; the repository's history was later edited for wording
only, and the second id in brackets is the same commit after that edit. Each run deploys a fresh pool 10 on testnet with its own test dollar, priced by Reflector's
testnet feed, and runs the same agents as pool 8 (three noise traders, an arbitrage agent, a
keeper) for 45 minutes, by [`pool10-run.yml`](../../.github/workflows/pool10-run.yml).

| | Run 1 | Run 2 | Run 3: one-sided |
|---|---|---|---|
| Workflow run | [50598015803](https://github.com/subheeksh5599/plasticity/actions/runs/50598015803) | [50606710014](https://github.com/subheeksh5599/plasticity/actions/runs/50606710014) | [50640295250](https://github.com/subheeksh5599/plasticity/actions/runs/50640295250) |
| Commit built (after the history edit) | `94d2eb1` (`c20cabb`) | `f55e2da` (`35fb5ed`), the first deployment that prices each trade at its maturity | `19bdc96` (`6578bdd`), arbitrage agent on the buy side only (`ARB_SIDE=buy`) |
| Pool | [`CAPP7GF2…FXFN`](https://stellar.expert/explorer/testnet/contract/CAPP7GF2HPC4XLJ3K74OQEDGTPOZYEOZTNENHOH2TCVCJBQM2OGOFXFN) | [`CD7HADRI…JQXG`](https://stellar.expert/explorer/testnet/contract/CD7HADRIIW6KC2DWBDGBIK5RRPCE7KKP22IZMWHOAIC4NCV4RHMCJQXG) | [`CBRWVO6V…ACJO`](https://stellar.expert/explorer/testnet/contract/CBRWVO6VBQU2NJAQHOM4GB3LOGW334PRCYWQSUFV7OX4YVLJ6M72ACJO) |
| Trades, all settled | 256 | 243 | 160 |
| Settled toxic | 123 | 115 | 72: sells 63 of 72 (87%), buys 9 of 88 (10%) |
| Trades surcharged (85 bps) | 2, both toxic | 17: 16 toxic, 1 benign | 45, all toxic, all sells ([first](https://stellar.expert/explorer/testnet/tx/b43de86d0e8ecb45176805bef9cb472c1276c70bbbfcf27e7dd6fe7a9c0041a9)) |
| Average fee, toxic / benign | 30.9 / 30 bps | 37.7 / 30.4 bps | 64.4 / 30 bps; later half 85 / 30 |
| Toxic loss charged back above the base fee | 1.3% (0.09 of 7.32 PUSD) | 7.4% (0.52 of 7.09 PUSD) | 2.2% (1.38 of 62.04 PUSD) |

Files: [`testnet-run-1.json`](testnet-run-1.json), [`testnet-run-2.json`](testnet-run-2.json) and
[`testnet-run-3-buy-side.json`](testnet-run-3-buy-side.json)
(the side report read from the chain), [`testnet-run-1.txt`](testnet-run-1.txt) and
[`testnet-run-2.txt`](testnet-run-2.txt), [`testnet-run-3-buy-side.txt`](testnet-run-3-buy-side.txt) (the pool report: per role, fees, pool result).

**What the live runs show, and what they don't.**

- When pool 10 surcharges, it is almost always right: 18 of 19 surcharged trades across runs 1
  and 2 settled toxic, and 45 of 45 in run 3, and each surcharged trade is a real transaction (first ones: run 1
  [`45d38e6a…`](https://stellar.expert/explorer/testnet/tx/45d38e6a6396d18764d69c9ea543beaa872bfe4ddfbc255017f84cb299fb97e5),
  run 2 [`110c3b7c…`](https://stellar.expert/explorer/testnet/tx/110c3b7c3691e782e10c80c8e98adef0abfd2d54922557971bd44da048ce7be3)).
- It rarely surcharges here, so it charges back little: 1.3% and 7.4% of the toxic loss, far from
  the replay's 179.5%. The rule fires when one side of the market has been toxic 60% of the time or
  more. Our testnet arbitrage agent trades both sides about equally (toxic rates of 44% to 51% per
  side), while on mainnet buying XLM settled toxic 67% of the time and selling it 30%
  (`training/mainnet/trades.json`, 18,277 trades). Testnet's agent flow is not mainnet's flow, so
  this is a check that the rule runs on chain and picks toxic trades, not a test of its economics.
- Run 2 is the first live check of settlement at maturity against Reflector's real testnet feed:
  the keeper's early settles were refused with `NoMaturityPrice` until Reflector published the
  record for each trade's maturity round, then all 243 trades settled.
- **Run 3, a one-sided market (simulated on testnet, not mainnet and not the replay).** The
  arbitrage agent only bought XLM, so nothing corrected the pool when it drifted the other way, and
  selling XLM into it became the toxic side: 63 of 72 sells settled toxic, 9 of 88 buys. Pool 10 found
  that side from its own settles and surcharged it: 45 trades, all toxic, all sells, and not one
  ordinary trade. In the second half of the run every toxic trade paid 85 bps and every benign one 30.
  It still charged back only 2.2% of the loss, because most of the loss (62 PUSD) came from the pool
  drifting far from Reflector's price on the uncorrected side, more than a 55 bps surcharge recovers.
  The arbitrage agent itself traded 8 times. So run 3 shows the rule picking the toxic side live and
  sparing ordinary trades, not that it covers the loss.
- 45-minute runs, our agents only, no real users. Testnet only.
