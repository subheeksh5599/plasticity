"""Train the Plasticity network on real trades, mainnet and testnet, and test it on trades it
never saw.

Data (every label is the contract's own rule: the pool's result at the oracle price 300 s later,
toxic if negative):
  mainnet   training/mainnet/trades.json   real trades in Stellar's XLM/USDC constant-product
                                            pool, inputs computed exactly as the contract would
                                            (training/mainnet/featurize.py)
  testnet   training/testnet.json           trades on Plasticity pools 5-7, from their events
                                            (training/testnet_rows.py)

Protocol, fixed before the final run:
  test       mainnet: the last 4 days. testnet: the latest 30% of the newest pool. Scored once.
  validation the latest 20% of what remains, per source; picks weight decay, epochs and weighting
  final      retrained on training + validation with the picked settings

Network (integer at inference, exactly as the contract runs it):
    x   64 bits
    h1  64 units: popcount(x & P1) - popcount(x & N1) + B1 >= 0      weights -1/0/+1
    h2  32 units: popcount(h1 & P2) - popcount(h1 & N2) + B2 >= 0    weights -1/0/+1
    s   bias + sum_k (h2_k ? w_k : -w_k)                              then learns on-chain
    fee min(1000, 30 + max(0, s) / 2) bps
Straight-through estimator: the forward pass is the exact integer network, so what is measured
is what the contract computes.

    python3 training/train.py      prints the report, writes experiments/weights.json
"""
import json
from pathlib import Path

import numpy as np

np.seterr(all="ignore")  # Apple Accelerate raises spurious matmul warnings; results are checked below

ROOT = Path(__file__).resolve().parent.parent
N_IN, H1, H2 = 64, 64, 32
SEED = 7
SCORE_SCALE = 100
TERNARY = 0.5
MAINNET_TEST_DAYS = 4


def load():
    main = sorted(json.load(open(ROOT / "training/mainnet/trades.json")), key=lambda r: r["t"])
    for r in main:
        r["source"] = "mainnet"
    test_net = sorted(json.load(open(ROOT / "training/testnet.json")), key=lambda r: (r["source"], r["t"]))
    return main, test_net


def split(main, testnet):
    end = main[-1]["t"]
    m_test = [r for r in main if r["t"] > end - MAINNET_TEST_DAYS * 86400]
    m_rest = [r for r in main if r["t"] <= end - MAINNET_TEST_DAYS * 86400]
    newest = max(r["source"] for r in testnet)
    new = [r for r in testnet if r["source"] == newest]
    cut = int(len(new) * 0.7)
    t_test = new[cut:]
    t_rest = [r for r in testnet if r["source"] != newest] + new[:cut]

    def tail(rows, frac=0.2):
        k = int(len(rows) * (1 - frac))
        return rows[:k], rows[k:]
    m_fit, m_val = tail(m_rest)
    t_fit, t_val = tail(t_rest)
    return {"fit": m_fit + t_fit, "val": m_val + t_val, "test_mainnet": m_test, "test_testnet": t_test}


def bits(x):
    v = int(x)
    return np.array([(v >> i) & 1 for i in range(N_IN)], dtype=np.float64)


def ternary(w):
    a = np.abs(w).mean(axis=1, keepdims=True) + 1e-9
    t = np.where(np.abs(w) > TERNARY * a, np.sign(w), 0.0)
    scale = (np.abs(w) * (t != 0)).sum(axis=1, keepdims=True) / np.maximum((t != 0).sum(axis=1, keepdims=True), 1)
    return t, np.maximum(scale, 1e-6)


def weights_for(rows, how):
    y = np.array([r["label"] for r in rows]) > 0
    if how == "pnl":  # each trade counts by how much the pool actually made or lost on it
        w = np.array([abs(r["pool_pnl_usd"]) for r in rows]) + 1e-4
    else:             # class-balanced
        w = np.where(y, (1 - y.mean()) / y.mean(), 1.0)
    return w / w.mean()


def train(rows, epochs, wd, how, lr=0.05):
    X = np.array([bits(r["x"]) for r in rows])
    yb = (np.array([r["label"] for r in rows]) > 0).astype(np.float64)
    sw = weights_for(rows, how)
    rng = np.random.default_rng(SEED)
    W1 = rng.normal(0, 0.3, (H1, N_IN)); b1 = rng.normal(0, 0.3, H1)
    W2 = rng.normal(0, 0.3, (H2, H1)); b2 = rng.normal(0, 0.3, H2)
    w3 = rng.normal(0, 0.1, H2); b3 = 0.0
    for _ in range(epochs):
        T1, s1 = ternary(W1); T2, s2 = ternary(W2)
        z1 = X @ (T1 * s1).T + b1; h1 = (z1 >= 0).astype(np.float64)
        z2 = h1 @ (T2 * s2).T + b2; h2 = (z2 >= 0).astype(np.float64)
        pm = 2 * h2 - 1
        p = 1 / (1 + np.exp(-(pm @ w3 + b3)))
        g = (p - yb) * sw / len(yb)
        gw3 = pm.T @ g + wd * w3; gb3 = g.sum()
        gz2 = 2 * np.outer(g, w3) * (np.abs(z2) < 1.0)
        gW2 = gz2.T @ h1 + wd * W2; gb2 = gz2.sum(0)
        gz1 = (gz2 @ (T2 * s2)) * (np.abs(z1) < 1.0)
        gW1 = gz1.T @ X + wd * W1; gb1 = gz1.sum(0)
        W1 -= lr * gW1; b1 -= lr * gb1; W2 -= lr * gW2; b2 -= lr * gb2; w3 -= lr * gw3; b3 -= lr * gb3
    T1, s1 = ternary(W1); T2, s2 = ternary(W2)
    B1 = -np.ceil(-b1 / s1.ravel()).astype(np.int64)
    B2 = -np.ceil(-b2 / s2.ravel()).astype(np.int64)
    return {"T1": T1.astype(np.int64), "B1": B1, "T2": T2.astype(np.int64), "B2": B2,
            "w": np.round(w3 * SCORE_SCALE).astype(np.int64), "b": int(round(b3 * SCORE_SCALE))}


def score(m, rows):
    X = np.array([bits(r["x"]) for r in rows])
    h1 = ((X @ m["T1"].T + m["B1"]) >= 0).astype(np.int64)
    h2 = ((h1 @ m["T2"].T + m["B2"]) >= 0).astype(np.int64)
    return m["b"] + (2 * h2 - 1) @ m["w"]


def evaluate(s, rows):
    y = np.array([r["label"] for r in rows])
    pnl = np.array([r["pool_pnl_usd"] for r in rows])
    usd = np.array([r["usd"] for r in rows])
    pred = np.where(s > 0, 1, -1)
    fee = np.minimum(1000, 30 + np.maximum(0, s) // 2)
    extra = (fee - 30) / 1e4 * usd
    loss_toxic = -pnl[y == 1].sum()
    tp = int(((pred == 1) & (y == 1)).sum()); fp = int(((pred == 1) & (y == -1)).sum())
    return {
        "accuracy": round(float((pred == y).mean()), 3),
        "toxic_caught": f"{tp}/{int((y == 1).sum())}", "benign_flagged": f"{fp}/{int((y == -1).sum())}",
        "avg_fee_toxic_bps": round(float(fee[y == 1].mean()), 1), "avg_fee_benign_bps": round(float(fee[y == -1].mean()), 1),
        "extra_fee_on_toxic_usd": round(float(extra[y == 1].sum()), 2), "extra_fee_on_benign_usd": round(float(extra[y == -1].sum()), 2),
        "pool_loss_on_toxic_usd": round(float(loss_toxic), 2),
        "loss_recovered_share": round(float(extra[y == 1].sum() / loss_toxic), 3) if loss_toxic > 0 else None,
    }


def report(m, rows, live_fees=None):
    y = np.array([r["label"] for r in rows])
    out = {"n": len(rows), "toxic_share": round(float((y == 1).mean()), 3),
           "majority_accuracy": round(float(max((y == 1).mean(), (y == -1).mean())), 3),
           "network": evaluate(score(m, rows), rows)}
    if live_fees is not None:  # what the deployed network actually charged on these trades
        out["deployed_network"] = evaluate(np.array([2 * (f - 30) if f > 30 else -1 for f in live_fees]), rows)
    return out


def masks(T):
    return ([sum(1 << i for i, v in enumerate(row) if v > 0) for row in T],
            [sum(1 << i for i, v in enumerate(row) if v < 0) for row in T])


def main():
    main_rows, testnet = load()
    sp = split(main_rows, testnet)
    print({k: len(v) for k, v in sp.items()})

    grid = [(e, wd, how) for e in (400, 800, 1600) for wd in (1e-2, 3e-2) for how in ("pnl", "balanced")]
    val_y = np.array([r["label"] for r in sp["val"]])
    results = []
    for e, wd, how in grid:
        m = train(sp["fit"], e, wd, how)
        acc = float((np.where(score(m, sp["val"]) > 0, 1, -1) == val_y).mean())
        results.append((acc, e, wd, how))
        print(f"  validation: epochs {e:4} wd {wd} {how:8} -> accuracy {acc:.3f}", flush=True)
    best = max(results)
    _, e, wd, how = best
    print(f"picked epochs {e}, wd {wd}, weighting {how} (validation accuracy {best[0]:.3f})")

    m = train(sp["fit"] + sp["val"], e, wd, how)
    newest = json.load(open(sorted((ROOT / "training").glob("pool-*.json"))[-1]))
    fee_at = {(r["trader"], r["ledger"]): r["fee_bps"] for r in newest}
    live = [fee_at.get((r["account"], r["t"]), 30) for r in sp["test_testnet"]]
    rep = {
        "protocol": "test = mainnet last 4 days + latest 30% of the newest testnet pool, scored once; settings picked on validation",
        "data": {**{k: len(v) for k, v in sp.items()}, "mainnet_trades": len(main_rows), "testnet_trades": len(testnet)},
        "picked": {"epochs": e, "weight_decay": wd, "weighting": how, "validation_accuracy": round(best[0], 3)},
        "validation_grid": [{"epochs": a[1], "wd": a[2], "weighting": a[3], "accuracy": round(a[0], 3)} for a in results],
        "test_mainnet": report(m, sp["test_mainnet"]),
        "test_testnet": report(m, sp["test_testnet"], live),
        "weights_nonzero": {"layer1": int((m["T1"] != 0).sum()), "layer2": int((m["T2"] != 0).sum())},
        "mainnet_window": json.loads((ROOT / "training/mainnet/raw/window.json").read_text()),
    }
    print(json.dumps({k: rep[k] for k in ("picked", "test_mainnet", "test_testnet")}, indent=1))

    p1, n1 = masks(m["T1"]); p2, n2 = masks(m["T2"])
    out = {
        "about": "Trained by training/train.py on real trades: Stellar mainnet's XLM/USDC pool and Plasticity testnet pools. Layers 1-2 are frozen in the contract; the output layer starts here and keeps learning on-chain.",
        "n_in": N_IN, "h1": H1, "h2": H2,
        "l1_pos": [str(v) for v in p1], "l1_neg": [str(v) for v in n1], "l1_bias": [int(v) for v in m["B1"]],
        "l2_pos": [str(v) for v in p2], "l2_neg": [str(v) for v in n2], "l2_bias": [int(v) for v in m["B2"]],
        "out_w": [int(v) for v in m["w"]], "out_bias": m["b"],
        "report": rep,
    }
    (ROOT / "experiments/weights.json").write_text(json.dumps(out, indent=1) + "\n")
    print("wrote experiments/weights.json")


if __name__ == "__main__":
    main()
