"""Train the Plasticity network on real testnet trades.

Data: every swap the pool contract recorded (the exact 61 input bits it saw) joined with the
settle label the contract computed (toxic +1 / benign -1). Exported from chain events by
agents/src/export.ts into training/pool-N.json.

Network (all integer at inference, as the contract runs it):
    x   61 bits
    h1  64 units: popcount(x & P1) - popcount(x & N1) + B1 >= 0      weights -1/0/+1, trained here
    h2  32 units: popcount(h1 & P2) - popcount(h1 & N2) + B2 >= 0    weights -1/0/+1, trained here
    s   bias + sum_k (h2_k ? w_k : -w_k)                              trained here, then learns on-chain
    fee min(1000, 30 + max(0, s) / 2) bps

Training uses a straight-through estimator: the forward pass is the exact integer network (so
what is measured here is what the contract computes), the backward pass treats the step and the
ternary rounding as identity. Test set = the latest 30% of the newest pool, in time order, never
seen during training.

    python3 training/train.py            trains, prints the report, writes experiments/weights.json
"""
import json
import sys
from pathlib import Path

import numpy as np

np.seterr(all="ignore")  # Apple Accelerate raises spurious matmul warnings; results are checked below

ROOT = Path(__file__).resolve().parent.parent
N_IN, H1, H2 = 61, 64, 32
SEED = 7
SCORE_SCALE = 100   # logit 1.0 -> score 100 -> fee 80 bps
TERNARY = 0.5       # |w| below TERNARY * mean|w| of the unit becomes 0


def load():
    rows = []
    for f in sorted((ROOT / "training").glob("pool-*.json")):
        for r in json.load(open(f)):
            if r["label"] is not None and r["x"] is not None:
                rows.append({**r, "source": f.stem})
    return rows


def bits(x, n):
    v = int(x)
    return np.array([(v >> i) & 1 for i in range(n)], dtype=np.float64)


def split(rows):
    newest = max(r["source"] for r in rows)
    new = sorted([r for r in rows if r["source"] == newest], key=lambda r: r["ledger"])
    cut = int(len(new) * 0.7)
    train = [r for r in rows if r["source"] != newest] + new[:cut]
    test = new[cut:]
    return train, test


def ternary(w):
    """Per-unit ternary rounding: returns integer weights in {-1,0,1} and the unit's scale."""
    a = np.abs(w).mean(axis=1, keepdims=True) + 1e-9
    t = np.where(np.abs(w) > TERNARY * a, np.sign(w), 0.0)
    scale = (np.abs(w) * (t != 0)).sum(axis=1, keepdims=True) / np.maximum((t != 0).sum(axis=1, keepdims=True), 1)
    return t, np.maximum(scale, 1e-6)


def int_bias(b, scale):
    """The unit fires when scale*sum + b >= 0, i.e. sum >= -b/scale; sum is an integer."""
    return -np.ceil(-b / scale.ravel()).astype(np.int64)


def forward_int(X, T1, B1, T2, B2):
    h1 = ((X @ T1.T + B1) >= 0).astype(np.float64)
    h2 = ((h1 @ T2.T + B2) >= 0).astype(np.float64)
    return h1, h2


def train(Xtr, ytr, epochs=800, lr=0.05, wd=1e-2):  # chosen on a validation slice of the training data
    rng = np.random.default_rng(SEED)
    W1 = rng.normal(0, 0.3, (H1, N_IN)); b1 = rng.normal(0, 0.3, H1)
    W2 = rng.normal(0, 0.3, (H2, H1)); b2 = rng.normal(0, 0.3, H2)
    w3 = rng.normal(0, 0.1, H2); b3 = 0.0
    yb = (ytr > 0).astype(np.float64)
    pos_w = (1 - yb.mean()) / yb.mean()  # balance the classes
    sw = np.where(yb == 1, pos_w, 1.0); sw /= sw.mean()
    for ep in range(epochs):
        T1, s1 = ternary(W1); T2, s2 = ternary(W2)
        z1 = Xtr @ (T1 * s1).T + b1
        h1 = (z1 >= 0).astype(np.float64)
        z2 = h1 @ (T2 * s2).T + b2
        h2 = (z2 >= 0).astype(np.float64)
        pm = 2 * h2 - 1                       # output sees +/-1, like the contract
        logit = pm @ w3 + b3
        p = 1 / (1 + np.exp(-logit))
        g = (p - yb) * sw / len(yb)           # dL/dlogit
        gw3 = pm.T @ g + wd * w3; gb3 = g.sum()
        gpm = np.outer(g, w3)
        gz2 = 2 * gpm * (np.abs(z2) < 1.0)    # STE through the step
        gW2 = gz2.T @ h1 + wd * W2; gb2 = gz2.sum(0)
        gh1 = gz2 @ (T2 * s2)
        gz1 = gh1 * (np.abs(z1) < 1.0)
        gW1 = gz1.T @ Xtr + wd * W1; gb1 = gz1.sum(0)
        W1 -= lr * gW1; b1 -= lr * gb1; W2 -= lr * gW2; b2 -= lr * gb2; w3 -= lr * gw3; b3 -= lr * gb3
    T1, s1 = ternary(W1); T2, s2 = ternary(W2)
    return T1.astype(np.int64), int_bias(b1, s1), T2.astype(np.int64), int_bias(b2, s2), w3, b3


def masks(T):
    pos, neg = [], []
    for row in T:
        p = sum(1 << i for i, v in enumerate(row) if v > 0)
        n = sum(1 << i for i, v in enumerate(row) if v < 0)
        pos.append(p); neg.append(n)
    return pos, neg


def metrics(score, y):
    pred = np.where(score > 0, 1, -1)
    tp = int(((pred == 1) & (y == 1)).sum()); fp = int(((pred == 1) & (y == -1)).sum())
    fn = int(((pred == -1) & (y == 1)).sum()); tn = int(((pred == -1) & (y == -1)).sum())
    fee = np.minimum(1000, 30 + np.maximum(0, score) // 2)
    return {
        "n": int(len(y)), "accuracy": round((tp + tn) / len(y), 3),
        "toxic_caught": f"{tp}/{tp + fn}", "benign_flagged": f"{fp}/{fp + tn}",
        "avg_fee_toxic": round(float(fee[y == 1].mean()), 1), "avg_fee_benign": round(float(fee[y == -1].mean()), 1),
    }


def main():
    rows = load()
    tr, te = split(rows)
    Xtr = np.array([bits(r["x"], N_IN) for r in tr]); ytr = np.array([r["label"] for r in tr])
    Xte = np.array([bits(r["x"], N_IN) for r in te]); yte = np.array([r["label"] for r in te])

    T1, B1, T2, B2, w3, b3 = train(Xtr, ytr)
    w_int = np.round(w3 * SCORE_SCALE).astype(np.int64)
    b_int = int(round(b3 * SCORE_SCALE))

    def score_int(X):
        _, h2 = forward_int(X, T1, B1, T2, B2)
        return b_int + ((2 * h2 - 1) @ w_int)

    sys.path.insert(0, str(ROOT / "experiments"))
    report = {
        "data": {"train": len(tr), "test": len(te), "train_toxic": int((ytr == 1).sum()), "test_toxic": int((yte == 1).sum()),
                 "sources": sorted({r["source"] for r in rows}), "test_is": "the latest 30% of the newest pool, by ledger, unseen in training"},
        "new_network_train": metrics(score_int(Xtr), ytr),
        "new_network_test": metrics(score_int(Xte), yte),
        "baseline_test": {
            "always_benign": metrics(np.full(len(yte), -1), yte),
            "fee_charged_live": metrics(np.array([2 * (r["fee_bps"] - 30) if r["fee_bps"] > 30 else -1 for r in te]), yte),
        },
        "weights_nonzero": {"layer1": int((T1 != 0).sum()), "layer2": int((T2 != 0).sum())},
    }
    print(json.dumps(report, indent=2))

    p1, n1 = masks(T1); p2, n2 = masks(T2)
    out = {
        "about": "Trained by training/train.py on real testnet trades (chain events). Layers 1-2 are frozen in the contract; the output layer starts here and keeps learning on-chain.",
        "n_in": N_IN, "h1": H1, "h2": H2,
        "l1_pos": [str(v) for v in p1], "l1_neg": [str(v) for v in n1], "l1_bias": [int(v) for v in B1],
        "l2_pos": [str(v) for v in p2], "l2_neg": [str(v) for v in n2], "l2_bias": [int(v) for v in B2],
        "out_w": [int(v) for v in w_int], "out_bias": b_int,
        "report": report,
    }
    (ROOT / "experiments/weights.json").write_text(json.dumps(out, indent=1) + "\n")
    print("wrote experiments/weights.json")


if __name__ == "__main__":
    main()
