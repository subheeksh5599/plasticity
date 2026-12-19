# Talk to Xork: a transformer that runs in a Soroban contract

The console's **Talk to Xork** page is a chat with two halves.

- **The on-chain half** is a network inside a Soroban contract. Every word is one call to the
  contract, run by a Stellar RPC node as a free simulation, and the page shows that call and its
  result as it goes. It answers when a message matches one of the 357 phrasings it was trained on
  (`dashboard/src/lib/chat-route.ts`, list written by `training/chat/topics.py`).
- **Xork's agent** answers everything else: a language model on our server
  (`agents/src/xork.ts`, `POST /chat` on the AI trader's feed) that can only learn about the pool
  through five read-only tools: `market`, `quote`, `recent_trades`, `network`, `ai_trader`. The page
  lists each call and its result under the answer. Six messages a minute per visitor, a daily cap,
  and it signs nothing. Any on-chain answer also has a button to ask the agent to go deeper.

The rest of this page is about the on-chain half.

It is tied to the pool: answers about the price, the trades and the learning read the pool contract.

## What runs where

| Part | Where |
|---|---|
| The network: 2 layers, 2 heads, d=48, feed-forward 96, context 80, ~71k int8 weights | `contracts/chat-model` (no_std, no dependencies), compiled into the `plasticity-chat` contract |
| `next_token(history) -> { token, logit }` | contract, called by simulation once per word |
| `reply(history, max_new)` | contract: up to 16 tokens of the answer in one call, with a key/value cache; reason 2 means call again |
| `live()`: the pool's price, Reflector's price, the trade count, the learning steps | contract, cross-contract reads of the pool |
| `model()`: weights SHA-256, shape, pool address | contract |
| Tokenizer (byte-level BPE, 320 tokens) | the browser, `dashboard/src/lib/chat.ts` |
| Evidence panel: contract, step, token, logit, history length, ledger, instructions, raw call and result | the browser, `dashboard/src/pages/Ask.tsx` |
| A second copy of the network that re-runs every step from the published weights | the browser, `ChatModel` in `chat.ts` |

## The integer network

`training/chat/model.py` is the spec. Everything is an integer:

- **Embeddings.** Token plus position, both int8, added and clipped to [-127, 127].
- **Shift instead of layer norm.** After every projection the vector is shifted right by the
  smallest amount that brings its largest magnitude to 127, then clipped.
- **A table instead of softmax.** For each query, a key's weight is `2^(-d/2)` from a 32-entry
  table, where `d` is how far its score sits below the best score, in units of 4096. Keys 32 or
  more units back get zero. The head's output is the weighted mean of the values, floored.
- **Residuals** add and clip. The feed-forward block is ReLU between two shifted projections.
- **Fixed slots.** A question always fills 24 slots (padded), so every answer starts at the same
  position. `[BOS] question+padding [SEP] answer...`.

`training/chat/train.py` trains with this exact forward pass in the loop: float64 holds every
integer it sees exactly, and rounding, flooring, the shifts and the attention table pass gradients
straight through. `export.py` refuses to write weights unless the integer spec gives every
training question its answer back word for word.

## Tool tokens: answers that read the chain

Four tokens stand for live values: `[price]`, `[oracle]`, `[trades]`, `[steps]`. Ask "what is the
price?" and the model writes "the pool's price is [price] pusd per xlm. reflector says [oracle]."
The page then calls the chat contract's `live()`, which reads `price()`, `trades()` and `net()`
from the pool contract, and puts the numbers in. The words come from the network; the numbers
come from the pool, as it is now.

## How it is checked

| Check | Where |
|---|---|
| The integer spec answers every training question word for word | `training/chat/export.py` (refuses to write otherwise) |
| The committed weights still give the committed answers, with numpy only | `training/chat/check.py`, in CI |
| The Rust crate matches the spec, token and logit | `cargo test -p plasticity-chat-model` |
| The contract matches the spec; bad histories are refused; `live()` reads the pool | `cargo test -p plasticity-chat` |
| The built Wasm fits 128 KiB; `next_token` on a full 80-token context and a 16-token `reply` fit the 400M instruction limit, metered as Wasm | CI, contracts job |
| The console's tokenizer and network copy match the spec | `dashboard/test/chat.test.ts` |
| The deployed contract's code and weights hash are this checkout's | `npm run verify-deployment` |

## Cost

Measured in CI with the built Wasm in Soroban's metered VM (`wasm_fits_the_instruction_limit`).
Reads run by simulation, so a visitor pays nothing.

| Call | CPU instructions |
|---|---|
| `next_token` on a 26-token question | 108M |
| `next_token` for the last word of the longest answer (75 tokens) | 362M |
| `next_token` on a full 80-token context | 390M of the 400M limit |
| `reply`, 16 tokens after a question | 266M |
| Wasm | 84,978 of 131,072 bytes |

Getting there took three changes: projections stored one output row at a time so each output is
one contiguous dot product, the feed-forward down projection visits only non-zero inputs (about
70% are zero after the ReLU), and the model crate builds at `opt-level = 3`.

## Limits, plainly

- **37 topics.** It was trained on 357 ways of asking about Plasticity and answers those. Anything else gets
  "i only know about plasticity". It is a demonstration that a transformer runs in a contract, not
  a general chatbot.
- **Exact on what it was taught, rougher beyond it.** Every one of the 326 training questions, as
  written in `training/chat/corpus.py`, gets its answer back word for word (`export.py` refuses to
  write weights otherwise). On 31 held-out phrasings it never saw it gets 14 right; the rest get a
  fluent answer to a different question. `training/chat/report.json` lists both.
- **The tokenizer runs in the browser.** The contract sees token ids.
- **Testnet only**, like the pool.

## Deploy

```bash
scripts/deploy-chat.sh          # plan only
scripts/deploy-chat.sh --yes    # deploys with the plas-deployer key, adds "chat" to deployments.testnet.json
```

Then rebuild the console so the Ask page uses the contract.

## Retrain

```bash
python3 -m pip install torch numpy
STEPS=12000 python3 training/chat/train.py                                    # ~25 min on 4 cores
INIT=training/chat/chat.pt PLAIN=10 LR=0.15 WARMUP=0.05 STEPS=3000 python3 training/chat/train.py
INIT=training/chat/chat.pt PLAIN=20 LR=0.05 WARMUP=0.05 STEPS=1500 python3 training/chat/train.py
python3 training/chat/export.py     # checks, then writes weights.bin, meta.rs, golden.rs, the console's JSON
python3 training/chat/check.py      # numpy only: the committed weights still give the committed answers
```

The two short runs at the end weight the questions as written (`PLAIN`) at a low learning rate,
so that every one of them round-trips. Rounding makes runs differ, so a retrain gives different
weights and a different hash; the checks hold for whatever `export.py` writes.
