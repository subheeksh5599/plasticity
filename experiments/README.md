# Experiments

`net.py` is the reference copy of the network: the spec the contract and the dashboard follow.
It has no dependencies.

```
python3 experiments/net.py           # one example trade: hidden units, score, fee
python3 experiments/net.py golden    # 400 learning steps as JSON, the vectors the Rust test compares against
```

`cargo test -p plasticity-net` runs it and checks the Rust crate against it bit for bit:
the hidden layer, then every score, fee, learning decision, bias and weight sum. A Python copy
is a test, not evidence; results come from testnet (see [EVIDENCE](../docs/EVIDENCE.md)).
