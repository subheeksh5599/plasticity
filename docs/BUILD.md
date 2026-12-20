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

## A demo pool on mainnet (not deployed)

Plasticity runs on testnet only; nothing has been deployed or spent on mainnet. For anyone who
wants to run the same contract there with their own funds:

`scripts/deploy-mainnet.sh` deploys the same pool contract on Stellar mainnet with real XLM and
Circle's USDC, priced by Reflector's mainnet feed of external exchange prices
(`CAFJZQWS…DLN`). It seeds a small pool, makes one swap and settles it about six minutes later,
then writes `deployments.mainnet.json`. It spends real money from a key you create, so it only
plans unless you pass `--yes`:

```bash
stellar keys generate plas-mainnet
stellar keys address plas-mainnet          # send this address XLM from your own wallet
stellar tx new change-trust --source plas-mainnet \
  --line USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN --network mainnet
# send it a few USDC, then:
scripts/deploy-mainnet.sh                  # plan: balances, Reflector price, amounts
scripts/deploy-mainnet.sh --yes            # deploy, seed 20 XLM + matching USDC, swap 1 XLM, settle
```

`SEED_XLM` and `SWAP_XLM` change the amounts, `RPC` the mainnet RPC endpoint. The seed stays
withdrawable by `plas-mainnet` with `withdraw`; the pool has no admin key. This is a
demonstration that the contract, Reflector's mainnet feed and settlement work on mainnet with
real assets, not a pool for other people's money: on real flow the network has no edge yet
([docs/RESULTS.md](RESULTS.md#real-mainnet-flow)).

## The chatbot contract

```bash
scripts/deploy-chat.sh                 # prints the plan, spends nothing
scripts/deploy-chat.sh --yes           # deploys plasticity-chat for the pool in deployments.testnet.json
```

It builds `plasticity-chat`, deploys it with the pool's address as its only constructor argument,
calls `model()` once, and adds a `chat` entry (contract, Wasm hash, weights hash, ledger) to
`deployments.testnet.json`. Rebuild the console afterwards; the Ask page reads the address at
build time. `npm run verify-deployment` then checks the chat contract's code and weights too.
Design and retraining: [CHAT.md](CHAT.md).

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

### The AI trader

```
cd agents
npm run ai                             # needs SECRET_AI, LLM_API_KEY, LLM_BASE_URL, LLM_MODEL in .env
scripts/ai-to-vps.sh                   # run it on the server under pm2 as plasticity-ai
```

Every 2–3 minutes it reads the pool and Reflector, asks the pool to quote six trades (sell or buy
XLM, 10 / 50 / 150 XLM), and sends all of it to an OpenAI-compatible model, which answers with
`trade <n>` or `wait` and a reason. Before acting it sends a commit transaction from its own
account: a manage-data op with memo = SHA-256 of the decision record. Soroban calls cannot carry a
memo, so the commit is a separate transaction. It can only take a trade the pool quoted, at the
quoted size, with 1% slippage. Each record carries `prev`, the SHA-256 of the record before it
(`agents/src/ledger.ts`), so a record dropped, reordered or rewritten in the feed breaks the chain;
the console checks the link along with the memo. Its feed (`/decisions`, `/status`) is read-only; the console's AI
trader page hashes each record in the browser and compares it with the memo on Horizon.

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

## Passkey wallets and the relay

The console's passkey wallets use Smart Account Kit with the OpenZeppelin smart-account build
`c514d35e…` and its WebAuthn verifier, both already on testnet. A smart wallet can't pay its own
fees, so `relay/` pays them. It accepts the kit's `{ func, auth }`, sponsors only smart-wallet
creation, calls into the pool and token transfers from smart wallets, and simulates in enforcing
mode before paying, so a bad passkey signature costs nothing. `POST /faucet` sends a new smart
wallet test XLM and PUSD once.

```
cd relay && npm ci && npm run typecheck
scripts/relay-to-vps.sh     # builds, ships to the server under pm2, HTTPS through Caddy
```

The relay guards the sponsor account: per-IP and daily
caps on both routes (`RELAY_DAILY_CAP`, `RELAY_FAUCET_DAILY_CAP`), one faucet drip per wallet per
day, browser requests only from `ALLOWED_ORIGINS`, `RELAY_PAUSED=1` to turn the POST routes off
without a redeploy, and one sponsor transaction at a time so concurrent requests never race on
its sequence number. `cd relay && npm test` covers all of it.

The relay's account is a testnet key (`plas-relay`, funded from friendbot); the PUSD issuer key
lets the faucet mint. Both stay on the server in a 0600 file.

## Retrain the network

Read-only mainnet data; nothing is deployed or spent on mainnet.

```
python3 training/mainnet/fetch.py --days 14              # Horizon effects of the XLM/USDC pool + Binance 1-minute prices
python3 training/mainnet/fetch_parallel.py --workers 8   # the rest of the window in parallel ledger ranges
python3 training/mainnet/featurize.py                    # each trade's inputs and label, exactly as the contract computes them
cd agents && node --experimental-strip-types src/export.ts ../evidence/pool-7 > ../training/pool-7.json; cd ..
python3 training/testnet_rows.py                         # testnet trades, re-encoded with replayed trader records
python3 training/train.py                                # validation picks settings; held-out tests scored once
python3 experiments/gen_weights.py                       # compiles the trained layers into contracts/net
cargo test --workspace                                   # the crate must match the spec bit for bit
```

Frozen layers mean a retrain ships as a new pool: there is no upgrade path.
