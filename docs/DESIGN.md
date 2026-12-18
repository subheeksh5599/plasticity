# Design

Plasticity is a liquidity pool on Stellar whose swap fee is decided, trade by trade, by a
neural network that runs inside the pool contract. The network learns on-chain: every trade
is settled later against the oracle price, and the settlement is the training label.

## The loop

```
 swap(trader, token_in, amount_in, min_out)            settle(trader, n)   — anyone, after settle_ledgers
 ───────────────────────────────────────────            ─────────────────────────────────────────────
 read inputs from state, the trade, the oracle          read the oracle price now
 x  = encode(inputs)            61 bits                 pool_pnl = value of what the pool got
 h  = hidden(x)                 64 bits, fixed                   − value of what it gave, at that price
 s  = score(w, h)               integer                 label = +1 (toxic) if pool_pnl < 0, else −1
 fee = fee_bps(s)               30 … 1000 bps           w, bias ← learn(w, bias, h_stored, label)
 store Trade{…, h, fee, score}; move tokens             trader's record: trades += 1, toxic += label==+1
```

The hidden units `h` are stored with the trade, so `settle` trains on exactly what the
network saw at swap time, even though the pool has moved since.

## Inputs, all read on-chain

| Input | Source | Bits |
|---|---|---|
| `size_bps` | `amount_in` against the input-side reserve | 14 |
| `dev_bps` | pool price against Reflector's price | 12 |
| `vol_bps` | pool price against the last checkpoint (rolled every `vol_window` ledgers) | 12 |
| `edge_bps` | the trader's gain against Reflector's price at swap time, before the fee (0 if the trade loses) | 12 |
| `trader_trades` | the trader's settled trades, stored by the pool | 5 |
| `trader_toxic` | of those, how many settled toxic | 4 |
| `away` | whether the trade pushes the pool price further from Reflector's | 2 (one-hot) |

Each number is thermometer-encoded: bit `k` is on when the value is at least `2^k`, so the
network sees magnitude on a log scale. Nobody types an input in. A caller controls only its
own trade.

## The network

| Layer | Shape | Values | Learns |
|---|---|---|---|
| Input | 61 bits | 0/1 | — |
| Hidden | 64 units | each unit is a ±1 projection of the 61 bits, on when the sum ≥ 0 | no: fixed, generated from seed `0x504C4153` with xorshift32 |
| Output | 64 weights + bias | `i32`, clamped to ±2000 | yes, on every settle that misses the margin |

- **Score:** `bias + Σ (h_j ? w_j : −w_j)`.
- **Fee:** `min(1000, 30 + max(0, score) / 2)` bps. A new pool starts with bias −300, so it charges the 30 bps base fee until settlements teach it otherwise.
- **Learning rule:** perceptron with margin. If `label · score < 60`, then every `w_j += label · (h_j ? 1 : −1)` and `bias += label`.
- **Integers only.** Soroban has no floating point. The hidden layer is built at compile time as one `u64` mask per unit, so a unit costs one XOR, one popcount and one compare.

`experiments/net.py` is the spec. The Rust crate (`contracts/net`) and the dashboard copy
are tested against it bit for bit: the hidden layer, every score, fee, learning decision and
weight over 400 steps.

## Who controls what

| Thing | Who can change it |
|---|---|
| Weights and bias | only `settle`, only from a label the contract computes from the oracle price |
| A trader's record | only `settle` of that trader's trades |
| Reserves | swaps, deposits, withdrawals, all by the contract's own rules |
| Config (tokens, oracle, delays) | set once in the constructor; no setter exists |
| Contract code | nobody: there is no admin and no upgrade entry point |

`settle` needs no signature. If the keeper stops, anyone can settle; the network just
learns later.

## Storage

| Key | Kind | Why |
|---|---|---|
| `Config`, `Reserves`, `Net`, `NextId`, `Checkpoint`, `TotalShares` | instance | read on every swap |
| `Trade(trader, n)` | persistent, never extended | keyed per trader, so two traders swapping in the same ledger never write the same entry; keeps the network's minimum persistent lifetime, which outlasts the settle delay many times over, so a swap pays no extra rent |
| `TraderNext(trader)`, `Trader(trader)`, `Shares(provider)` | persistent | per account |

The per-trader trade key comes from a testnet failure: with a global `Trade(next_id)` key,
two agents that simulated in the same ledger both declared the same entry, and the second
transaction failed with "access outside of the footprint". Pool `CA34V5ZU…7TVS` was the
first deployment and holds that run. `CB4ITYQZ…4IGO` was the first pool with the fix. Up to pool 5 each trade was extended to 30 days, which was most of a swap's fee; pool 6 dropped the extension and the swap fee fell from 0.128 to 0.032 XLM.

## Refusals

| Error | When |
|---|---|
| `BadAmount` (1) | zero or negative amount, or a deposit that mints no shares |
| `UnknownToken` (2) | `token_in` is neither pool token |
| `NoLiquidity` (3) | swap or quote before the first deposit |
| `Slippage` (4) | output below `min_out` |
| `NoOraclePrice` (5) | Reflector has no price for the asset |
| `StaleOraclePrice` (6) | price is zero or older than `max_price_age` |
| `NoSuchTrade` (7) | settle of a trade that does not exist |
| `AlreadySettled` (8) | settle twice |
| `TooEarly` (9) | settle before `settle_ledgers` have passed |
| `NotEnoughShares` (10) | withdraw more shares than you own |
| `SameToken` (11) | constructor with token A = token B |

Each one has a unit test, and `agents/src/verify.ts` triggers each reachable one against the
deployed pool.

## Limits of the design

- **The label is one price check.** A trade that lost the pool money over `settle_ledgers` is called toxic, even if the move was luck. The network learns the patterns that tend to precede losses; it can't know intent.
- **Reflector updates every 5 minutes on testnet.** `settle_ledgers = 60` (~5 minutes) makes sure at least one update lands between swap and settle. Faster feeds would allow shorter delays.
- **One output unit.** The network separates two classes. More output units or a learned hidden layer would cost more instructions; the current cost leaves a lot of room (see EVIDENCE).
- **A trader can split across addresses** to reset their record. The other five inputs don't depend on identity, and a fresh address starts with zero settled trades, which is itself an input.
