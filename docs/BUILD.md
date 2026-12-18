# Build and run

Everything runs on Stellar testnet. No step spends real money.

## Requirements

| Tool | Used for |
|---|---|
| Rust (stable) with the `wasm32v1-none` target | the network crate and the pool contract |
| `stellar` CLI 23+ | building, deploying, funding testnet accounts |
| Python 3 | the reference network (`experiments/net.py`), used by the Rust tests |
| Node 22+ | the agents, keeper, report, live checks and the console |

## Test

```
cargo test --workspace                 # network = spec bit for bit; 12 pool tests incl. a market run and measured cost
cd agents && npm ci && npm run typecheck && npm test
cd dashboard && npm ci && npm test && npm run build   # console's network vs the spec, then type check and build
```

CI runs both on every push (`.github/workflows/ci.yml`), and fails if the Wasm reaches the 131,072-byte limit.

## Deploy

```
scripts/deploy-testnet.sh              # prints the plan, spends nothing
scripts/deploy-testnet.sh --yes        # deploys
```

What `--yes` does:

1. Builds the pool Wasm.
2. Creates and friendbot-funds the deployer, issuer, LP, three noise traders, the arbitrage agent and the keeper.
3. Issues the test dollar `PUSD`, deploys its Stellar Asset Contract, and gives each trading account 100,000 PUSD.
4. Reads Reflector's live XLM/USD price.
5. Deploys the pool: XLM/PUSD, oracle = Reflector testnet `CCYOZJCO…RN63`, settle delay 60 ledgers, max price age 900 s, volatility window 12 ledgers.
6. Seeds 5,000 XLM and the matching PUSD at Reflector's price.

It writes `deployments.testnet.json` (public addresses, Wasm hash) and `agents/.env`
(testnet secrets, gitignored, mode 600).

## Run the market

```
cd agents
npm run agents                         # all five: noise-1..3, arb, keeper
npm run agents:forever                 # same, restarted by a supervisor if it ever stalls
npm run agents -- keeper               # just the keeper; anyone can run one
```

Every action prints with its explorer link and is appended to `agents/runs/<date>.jsonl`.

| Agent | What it does |
|---|---|
| `noise-1..3` | random side, 5–80 XLM, every 20–70 s |
| `arb` | every 8–15 s: if the pool is more than 35 bps off Reflector's price, quotes 80% of the trade back to that price and takes it only if the quoted fee still leaves a profit |
| `keeper` | reads swap and settle events from the chain and settles every matured trade |

## Check it

```
npm run verify                         # triggers each reachable refusal on the live pool, by simulation
npm run report                         # results from the pool's on-chain events
npm run report -- --write              # also writes docs/live-results.json
```

`report` reads nothing from the agents' logs. It pages the pool's `swap` and `settle` events
from the RPC, groups trades by agent role, and reads the declared instructions and fee of the
latest swap and settle transactions.

## The site and console

```
cd dashboard && npm ci && npm run build   # builds the console into site/dashboard/
cd site && vercel deploy --prod           # static hosting: landing at /, console at /dashboard/
```

The console needs no server and no keys. It reads the pool from Stellar testnet's public RPC
in the browser: reserves, prices and weights by simulation, swaps and settles from events. Its
trade page makes a throwaway testnet key in the visitor's browser, funds it from friendbot,
adds the PUSD trustline, and signs real swaps and settles with it.

Live at [plasticity-alpha.vercel.app](https://plasticity-alpha.vercel.app).
