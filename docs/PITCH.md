# Pitch

## In one line

A liquidity pool on Stellar with a neural network inside it. The network sets each swap's fee
and learns on-chain from how each trade turned out.

## The problem

AI trading agents and bots now do most of the trading on DEXes. Some of that flow is ordinary.
Some of it knows the price is about to move: arbitrage against a lagging pool, or a trade
that pushes a thin pool to move an oracle. Liquidity providers pay for that second kind, and
a fixed fee charges both kinds the same. Fees set by a hand-written formula need someone to
retune them as the flow changes.

## The idea

Put the judgement inside the pool and let the market teach it.

- On every swap a small integer neural network runs inside the Soroban contract. Its inputs come from on-chain state, the trade and Reflector's price: size, distance from the oracle, recent movement, the trader's edge against the oracle, and the trader's record. Its score sets the fee.
- After a delay, anyone can settle the trade. The contract prices it at the oracle's price at that point: if the trader won at the pool's expense, the trade was toxic. The network learns from that label in the same transaction.
- Nobody labels data. No admin, no server, no upgrade key. The weights change only through `settle`, from a label the contract computes.
- Every score, fee and learning step is in the pool's events. An independent replay of those events reproduces the contract's weights exactly.

## Why Stellar

| Stellar part | Role |
|---|---|
| Soroban (400M instructions per transaction) | Room for the network on every swap and a learning step on every settle, at well under 1% of the limit each |
| Reflector | The oracle price the inputs and the settle label are measured against |
| Stellar Asset Contracts | XLM and the test dollar trade as standard tokens |
| 5-second ledgers | A settle delay of 60 ledgers is about 5 minutes |

## Demo (testnet, all real)

1. **Five agents trade a live pool, and so can you.** The console at plasticity-alpha.vercel.app reads the pool from the chain; its trade page gives any visitor a funded testnet wallet in one click. Three noise traders, one arbitrage agent working against Reflector's price, and a keeper that settles. Every swap and settle has an explorer link.
2. **The fee moves.** A new pool starts from the trained network: ordinary trades pay 30 bps, arbitrage-shaped ones more from the first swap. As settles come in, the output layer keeps adjusting, and the arbitrage agent starts skipping trades the fee makes unprofitable.
3. **Audit.** `npm run audit` replays every event with a separate implementation and matches the contract's weights exactly.
4. **Refusals.** `npm run verify` triggers each refusal on the live contract.
5. **Run the model.** On the console's Model page, pick "Arbitrage", then "Ordinary trade": the live contract computes all three layers and the fee for each, and the page's own copy agrees bit for bit. Record one run on-chain and open the transaction.
6. **What testnet taught it.** Seven deployments, each fixing what the last run exposed (see EVIDENCE). On pool 5, trades that settled toxic paid 80 bps in the later half against 37 for benign ones, and the extra fees won back 27% of what toxic flow took.

## Limits

- The agents are ours. The flow is real on-chain trading, but not a real market's flow.
- The label is one price check after 60 ledgers; luck and skill look the same on a single trade.
- Testnet only.
