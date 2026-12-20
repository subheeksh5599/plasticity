# Pitch

## In one line

A liquidity pool on Stellar with a neural network inside it. The network sets each swap's fee
and learns on-chain from how each trade turned out.

## The problem, measured

On Stellar's biggest XLM/USDC pool, traders took 24 bps of every dollar traded from its
liquidity providers over two weeks in December 2026, measured against the price five minutes
later: $1,997 on $833,038. A flat fee charges that flow the same as everyone else; a
hand-written formula needs someone to retune it as the flow changes.

## The idea

Put the judgement inside the pool and let the market teach it.

- On every swap an integer neural network (64 → 64 → 32 → 1) runs inside the Soroban contract. Its inputs come from on-chain state, the trade and Reflector's price: size, distance from the oracle, recent movement, the trader's edge against the oracle, and the trader's toxic rate. Its score sets the fee.
- After a delay, anyone can settle the trade. The contract prices it at the oracle: if the trader won at the pool's expense, the trade was toxic. The output layer learns from that label in the same transaction.
- The hidden layers were trained on 18,277 real mainnet trades and 776 testnet trades, every one labelled by that same rule. Nobody labels data by hand. No admin, no upgrade key.
- Anyone can run the network on inputs of their own (`run_model`), and every score, fee and learning step is in the pool's events. An independent replay reproduces the contract's weights exactly.
- Traders sign with a passkey (Smart Account Kit); our relay pays the fees and can't sign for them.

## Where it stands, honestly

| | Network | Majority guess | Avg fee toxic / benign |
|---|---|---|---|
| Testnet, pool 7 live | — | — | 107 / 44 bps; extra fees won back 125% of toxic losses |
| Testnet, newest 90 trades held out | 92.2% | 62.2% | 78 / 32 bps |
| Mainnet, last 4 days held out (4,394 trades) | 58.2% | 57.9% | 38 / 36 bps |

On our testnet market it prices informed flow. On real mainnet flow it doesn't beat a guess yet:
the loss there is spread thinly over most traders, and the contract sees a price up to five
minutes old while real arbitrage trades against the live one.

## Why Stellar

| Stellar part | Role |
|---|---|
| Soroban (400M instructions per transaction) | Room for the network on every swap (0.2% of the limit) and a learning step on every settle |
| Reflector | The oracle price the inputs and the settle label are measured against |
| Smart Account Kit + OpenZeppelin smart accounts | Passkey wallets, no seed phrase, fee-sponsored |
| Stellar Asset Contracts | XLM and the test dollar trade as standard tokens |
| 5-second ledgers | A settle delay of 60 ledgers is about 5 minutes |

## Demo (testnet, all real)

1. **Run the model.** On the console's Model page, pick "Arbitrage", then "Ordinary trade": the live contract computes all three layers and the fee for each, and the page's own copy agrees bit for bit.
2. **Trade with a passkey.** On the Trade page, create a passkey wallet: one fingerprint, a smart wallet on testnet, funded. Swap; the network's quote is the fee you pay.
3. **Watch it learn.** Five minutes later the trade settles; the Network page shows the label and the weights moving.
4. **Audit.** `npm run audit` replays every event with a separate implementation and matches the contract's weights exactly.
5. **The AI trader.** A language model trades against the network on its own. Its page shows what it saw, the six quotes, what it chose and why; "Check on chain" re-hashes the record and matches it to the memo it committed before trading.
6. **The mainnet study.** [docs/RESULTS.md, "Real mainnet flow"](RESULTS.md#real-mainnet-flow): what 14 days of Stellar's real pool says, including where the network falls short.

## Limits

- No edge on real mainnet flow yet (58.2% against 57.9%).
- The contract can only see a 5-minute oracle price.
- The testnet agents are ours: real on-chain trading, not a real market's flow.
- The label is one price check after 60 ledgers; luck and skill look the same on a single trade.
- Testnet only.
