"""Would two more inputs help on real mainnet trades? Oracle age (seconds since the last 5-minute
price the contract can see) and trader timing (seconds since that trader's previous trade).

A plain logistic model on the network's current inputs, with and without each new input, trained
on the earlier mainnet days, picked on validation (the latest 20% of them), scored on the same
4 held-out days as training/train.py. Read-only; changes nothing.

    python3 training/mainnet/try_inputs.py
"""
import json
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
KEYS = ["size_bps", "dev_bps", "vol_bps", "edge_bps", "trader_trades", "trader_toxic", "away"]


def rows():
    d = sorted(json.load(open(ROOT / "training/mainnet/trades.json")), key=lambda r: r["t"])
    last = {}
    for r in d:
        prev = last.get(r["account"])
        r["gap"] = r["t"] - prev if prev else 3 * 86400
        last[r["account"]] = r["t"]
        r["age"] = r["t"] % 300  # the price feed is the latest 5-minute boundary (featurize.py)
    end = d[-1]["t"]
    test = [r for r in d if r["t"] > end - 4 * 86400]
    rest = [r for r in d if r["t"] <= end - 4 * 86400]
    k = int(len(rest) * 0.8)
    return rest[:k], rest[k:], test


def features(rs, extra):
    a = np.array([[float(r["inputs"][k]) for k in KEYS] for r in rs])
    rate = np.where(a[:, 4] > 0, a[:, 5] / np.maximum(a[:, 4], 1), 0.5)
    cols = [np.log1p(a[:, :4]), np.log1p(a[:, 4:5]), rate[:, None], a[:, 6:7]]
    if "oracle age" in extra:
        cols.append(np.array([[r["age"] / 300] for r in rs]))
    if "trader timing" in extra:
        cols.append(np.log1p(np.array([[r["gap"]] for r in rs], dtype=float)))
    return np.hstack(cols)


def labels(rs):
    return (np.array([r["label"] for r in rs]) > 0).astype(float)


def auc(s, y):
    order = np.argsort(s, kind="stable")
    rank = np.empty(len(s)); rank[order] = np.arange(len(s))
    n1 = y.sum(); n0 = len(y) - n1
    return (rank[y == 1].sum() - n1 * (n1 - 1) / 2) / (n1 * n0)


def fit(x, y):
    mu, sd = x.mean(0), x.std(0) + 1e-9
    z = (x - mu) / sd
    w, b = np.zeros(z.shape[1]), 0.0
    for _ in range(3000):
        p = 1 / (1 + np.exp(-(z @ w + b)))
        g = p - y
        w -= 0.1 * (z.T @ g / len(g) + 1e-3 * w)
        b -= 0.1 * g.mean()
    return lambda xx: ((xx - mu) / sd) @ w + b


def main():
    fit_rows, val, test = rows()
    yt = labels(test)
    print(f"test days: {len(test)} trades, majority guess {max(yt.mean(), 1 - yt.mean()):.3f}")
    for extra in ([], ["oracle age"], ["trader timing"], ["oracle age", "trader timing"]):
        m = fit(features(fit_rows, extra), labels(fit_rows))
        sv, st = m(features(val, extra)), m(features(test, extra))
        name = " + ".join(["current inputs"] + extra)
        print(f"{name:44} validation AUC {auc(sv, labels(val)):.3f}  test AUC {auc(st, yt):.3f}  test accuracy {((st > 0) == yt).mean():.3f}")


if __name__ == "__main__":
    main()
