# Experiments (developer test only)

This folder is not evidence. Every result the project reports comes from real runs on Stellar testnet (see [EVIDENCE](../docs/EVIDENCE.md#live-results)).

`learning_sim.py` is a plain-Python copy of the integer network and learning rule. It has two jobs:

1. **Differential test.** The Rust crate is checked against it bit for bit, on random inputs and learning sequences, so the contract and an independent implementation compute the same scores and the same weight updates.
2. **Picking a starting setting.** `sweep.py` was used once to pick the starting STEP, auto bar and margin. It uses a scripted owner, so its numbers are not quoted anywhere as results.

```
python3 experiments/learning_sim.py
python3 experiments/sweep.py
```
