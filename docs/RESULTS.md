# Results

Detailed results behind the README: the archived pool 7 run, the 14-day mainnet study, and what each testnet pool taught the next.


## On testnet: pool 7, the trained two-layer network

331 swaps and 304 settles from three noise traders, one arbitrage agent working against
Reflector's price, and visitors. Read from the pool's own events
([`evidence/pool-7/results.json`](../evidence/pool-7/results.json), audit
[`evidence/pool-7/audit.txt`](../evidence/pool-7/audit.txt)).

| | Average fee |
|---|---|
| Trades that settled toxic | **107 bps** |
| Trades that settled benign | **44 bps** |
| Arbitrage agent | 113 bps |
| Noise traders | 47 bps |

- The contract's label matched who was trading: 82 of 87 settled arbitrage trades were toxic, against 30 of 213 noise trades.
- The fees above the 30 bps base won back **125%** of what toxic trades took from the pool. Pool 2, with the first settings, won back 2%.

## Real mainnet flow

We took 14 days of trades from Stellar mainnet's XLM/USDC constant-product pool (30 bps fee,
the same design as ours) and computed, for each one, exactly what our contract would have seen
and how it would have labelled it ([`training/mainnet/featurize.py`](../training/mainnet/featurize.py)):
the pool's reserves before the trade, a Reflector-style 5-minute price, and the result at the
price five minutes later.

| | |
|---|---|
| Trades of $1 or more | 18,277 from 345 accounts, $833k of volume in the 13.5 days with prices |
| What traders took from liquidity providers before fees | **24 bps** of volume ($1,997) |
| The pool's flat 30 bps fee | covered it, leaving providers +6 bps |
| Held-out test, last 4 days (4,394 trades) | network **58.2%**, majority guess 57.9% |
| Average fee it would charge toxic / benign trades | 38 / 36 bps |

The network does not separate real toxic trades from benign ones yet. Three reasons we can see:

1. **The loss is spread thin.** Over 14 days it came from most traders a little at a time, not from a few the network can recognise. The pool's two largest traders were profitable for it.
2. **The contract sees an old price.** Reflector's feed updates every five minutes; real arbitrage trades against the live exchange price. With a fresh one-minute price the same network reaches 61% against 57%, still without separating fees.
3. **On testnet, informed flow is easy to recognise.** Our arbitrage agent trades whenever the pool drifts from the oracle. That's why the testnet numbers are strong and why they don't transfer.

**Learning on chain doesn't rescue it.** We replayed the same four days through pool 8's exact
network with `settle`'s learning step after each trade's five minutes
([`training/mainnet/replay_learning.py`](../training/mainnet/replay_learning.py)):

| Pool 8's network on 4,394 mainnet trades | Avg fee toxic / benign | Extra fee from toxic / benign |
|---|---|---|
| Frozen at its trained weights | 38 / 36 bps | $76.83 / $74.85 |
| Learning on chain, 1,548 steps | 59 / 56 bps | $391.09 / $408.60 |

With no signal in its inputs, the learning rule follows the majority label (57.9% toxic in those
days) and raises everyone's fee. That is the honest state: pool 8 works on testnet, where the
informed flow is our arbitrage bot, and it would overcharge ordinary traders on today's mainnet.
Until the inputs carry real signal (a fresher price than a five-minute feed is the first thing to
try), a trader can cap their own fee with the
[fee-capped swap](../docs/INTEGRATE.md).

**What did predict toxic trades in the test days was the market's direction.** On the four held-out
days, which way a trade went (buying or selling XLM) separated toxic from benign trades far better
than any input the network reads (area under the curve 0.78 for direction alone, against 0.39 to
0.57 for each input). That is the trend of those four days showing through the five-minute label,
not a skill: it flips when the market turns, so no fee should be built on it, and the network does
not read it.

**Two more inputs, tested and not adopted.** We tried the two causes this page names, on the same
held-out days ([`training/mainnet/try_inputs.py`](../training/mainnet/try_inputs.py)): oracle age
(seconds since the last five-minute price the contract can see) and trader timing (seconds since
that trader's previous trade).

| A logistic model on | Validation AUC | Test AUC | Test accuracy (guess: 57.9%) |
|---|---|---|---|
| The network's current inputs | 0.587 | 0.626 | 56.1% |
| + oracle age | 0.537 | 0.654 | 59.7% |
| + trader timing | 0.594 | 0.621 | 55.9% |
| + both | 0.541 | 0.652 | 60.7% |

Oracle age helped on the test days but hurt on validation, and the settings are picked on
validation, so the gain isn't one we can rely on; trader timing changed nothing. The network keeps
its inputs, and real mainnet flow stays an open problem.

**Signals without the five-minute price, and a different fee curve.** We tried inputs the contract
could read at swap time without Reflector: the pool's own recent flow (same-direction volume in the
last 60 and 300 seconds), trade counts and time since the last trade
([`training/mainnet/fee_rules.py`](../training/mainnet/fee_rules.py)). They separate toxic trades
no better than a coin (area under the curve 0.52 on validation and on test), and adding them to
the current inputs makes things worse.

The deployed network's own score does rank real trades somewhat better than chance: 0.605 on
validation and 0.604 on the held-out days. Pool 8's curve (30 + score/2 once the score is above
0) uses that ranking only thinly: real scores sit just above zero (median 12 on the held-out
days), so the fee moves a few bps for most trades and charges toxic trades little more than
ordinary ones. A flat surcharge on the top-scored trades does better. Against a flat fee rise
that collects the same total, ordinary traders pay:

| Fee curve | Validation | Held-out test |
|---|---|---|
| Pool 8: 30 + score/2 | 18.7% less | 9.5% less |
| +70 bps on score >= 16 (top 30% on validation) | 20.5% less | 15.9% less |
| +70 bps on score >= 20 (top 20%) | 21.9% less | 15.0% less |
| **+70 bps on score >= 28 (top 10%): pool 9** | **24.9% less** | **14.7% less** |

The threshold is the one that did best on validation; the surcharge size scales both sides and
does not change the split. On the held-out days pool 9's curve charges 19% of trades and collects
$131 from toxic trades and $114 from ordinary ones (the pool lost $211 to toxic trades); a flat
rise collecting the same would take $134 from ordinary traders
([`training/mainnet/surcharge_pool.py`](../training/mainnet/surcharge_pool.py),
[`evidence/pool9/mainnet-replay.json`](../evidence/pool9/mainnet-replay.json); the Rust test
`surcharge_curve_replays_the_mainnet_study` replays the same days through the contract's fee
functions and gets the same totals). That is a small, real edge on real flow, not yet the fix:
most of what a surcharge collects still comes from ordinary traders. Pool 8 keeps its curve;
pool 9, live on testnet, is the same contract built with `--features surcharge`.

What the mainnet data did change: it showed that the trader's record saturated (a bot toxic
75% of the time looked like one toxic 40%), so pool 8 reads the trader's **toxic rate**.


## What testnet taught it

Eight deployments. Each run exposed something the tests had not, and the next pool fixed it.
Every run is archived in [`evidence/`](../evidence/) with its trades and agent log.

| Pool | What the live run showed | What changed |
|---|---|---|
| 1 | 10 swaps failed on chain: two agents in one ledger both wrote `Trade(next_id)` | Trades keyed per trader |
| 2 | Labels were right (26 of 27 arbitrage trades toxic, 7 of 51 noise), learning too slow | Larger step, chosen from a replay of these trades |
| 3 | Noise traders paid more than arbitrage. The arb agent quotes first and skips high fees, so only misjudged arb trades executed | New input: the trader's edge against the oracle |
| 4 | Toxic trades paid more than benign (69 vs 52 bps), arb skipped 30 trades, but fees swung: one settle moved every score by up to 1,024 | Step 1, chosen in a local model of this market on held-out seeds |
| 5 | Toxic trades paid 80 bps against 37 for benign in the later half; the arb agent skipped 40 trades. Each swap paid 0.128 XLM, mostly rent for a stored trade kept 30 days | Stored trades keep the network's minimum lifetime instead |
| 6 | Toxic trades paid 73 bps against 32 for benign in the later half; extra fees won back 29% of toxic losses; swap fee 0.032 XLM. But the network starts from zero, so it priced nothing for its first ~100 settles, and it had no way to be queried directly | Two hidden layers trained on pools 5–6's labelled trades, compiled in; `run_model` |
| 7 | Toxic trades paid 107 bps against 44 for benign; extra fees won back 125% of toxic losses. Tested on 14 days of real mainnet flow, it had no edge, and the trader's record saturated | The trader's toxic rate replaces the count (64 inputs); retrained on 18,277 mainnet trades plus testnet |
| 8 | Running, open to anyone in the console, passkey wallets | — |

Across pools 2–7 the contract's own label matched the agents' roles: 297 of 334 settled
arbitrage trades were toxic, against 93 of 654 noise trades.

