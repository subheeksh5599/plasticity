# Experiments

## `learning_sim.py`

The network Plasticity will put on-chain, written in plain integer Python:
- **Inputs:** thermometer-encoded integers, about 48 bits.
- **Hidden layer:** a fixed random ±1 layer of 64 bits.
- **Output layer:** 64 weights plus a bias, learned with a perceptron-with-margin rule.

It runs 3,000 payments against a **synthetic owner**, a written rule that approves known payees at up to 3x their usual amount, outside early-morning bursts. About 9% of the payments are attacks: unknown payees, or known payees at 20x to 100x the usual amount.

```
python3 experiments/learning_sim.py
```

## `sweep.py`

Runs 16 settings × 10 seeds:

```
python3 experiments/sweep.py
```

| STEP | Auto bar | Margin | Audit | Asked | Attacks auto-approved | Worst seed |
|---|---|---|---|---|---|---|
| 4 | 40 | 60 | 0% | 9.5% | 3.29% | 7.61% |
| 4 | 40 | 300 | 0% | 10.1% | 0.87% | 3.85% |
| **4** | **200** | **60** | **0%** | **17.2%** | **0.11%** | **0.68%** |
| 4 | 200 | 300 | 0% | 10.2% | 0.94% | 3.85% |
| 1 | 40 | 300 | 0% | 11.3% | 0.29% | 1.04% |
| 1 | 200 | 60 | 0% | 59.8% | 0.00% | 0.00% |

Rows with a 3% random audit of auto-approvals are in the script output. The audit did not lower leakage in any setting.

## What this does and does not show

- **It shows:** a learning rule cheap enough for a contract learns a consistent owner within the first few hundred payments, and lets few attacks through.
- **It does not show:** how real owners answer. The owner here is a rule, and a rule-shaped owner is the easiest case.
