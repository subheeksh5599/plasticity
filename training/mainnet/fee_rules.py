"""Real mainnet trades, held-out days: (1) do inputs the contract could read without Reflector's
five-minute price (the pool's own recent flow and timing) separate toxic trades, and (2) does the
deployed network's own score, used with a different fee curve, charge toxic trades more than a flat
fee rise would?

Same split as training/train.py: the last 4 days are the test; the latest 20% of the rest is
validation. Anything chosen (thresholds, surcharges) is chosen on validation, then scored on test.
Read-only; changes nothing.

    python3 training/mainnet/fee_rules.py
"""
import bisect
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "experiments"))
import net  # noqa: E402

BASE = ["size_bps", "dev_bps", "vol_bps", "edge_bps", "trader_trades", "trader_toxic", "away"]
FLOW = ["same_dir_60s", "same_dir_300s", "trades_60s", "trades_300s", "usd_300s", "since_last", "prev_same_dir"]


def load():
    d = sorted(json.load(open(ROOT / "training/mainnet/trades.json")), key=lambda r: r["t"])
    t = np.array([r["t"] for r in d]); sign = np.array([1 if r["a_in"] else -1 for r in d]); usd = np.array([r["usd"] for r in d])
    for i, r in enumerate(d):
        def window(w):  # pool trades strictly before this one, within w seconds
            lo, hi = bisect.bisect_left(t, r["t"] - w), bisect.bisect_left(t, r["t"])
            return (sign[lo:hi] * usd[lo:hi]).sum(), usd[lo:hi].sum(), hi - lo
        f60, v60, n60 = window(60); f300, v300, n300 = window(300)
        j = bisect.bisect_left(t, r["t"]) - 1
        r.update(same_dir_60s=sign[i] * f60 / (v60 + 1), same_dir_300s=sign[i] * f300 / (v300 + 1),
                 trades_60s=n60, trades_300s=n300, usd_300s=np.log1p(v300),
                 since_last=np.log1p(r["t"] - t[j]) if j >= 0 else np.log1p(3600),
                 prev_same_dir=float(sign[j] == sign[i]) if j >= 0 else 0.5)
        _, h2 = net.forward(int(r["x"]))
        r["score"] = net.score(net.W["out_w"], net.W["out_bias"], h2)
    end = d[-1]["t"]
    test = [r for r in d if r["t"] > end - 4 * 86400]
    rest = [r for r in d if r["t"] <= end - 4 * 86400]
    k = int(len(rest) * 0.8)
    return rest[:k], rest[k:], test


def base_x(rs, oracle=True):
    a = np.array([[float(r["inputs"][q]) for q in BASE] for r in rs])
    rate = np.where(a[:, 4] > 0, a[:, 5] / np.maximum(a[:, 4], 1), 0.5)
    cols = [np.log1p(a[:, [0, 2]]), np.log1p(a[:, 4:5]), rate[:, None]]
    if oracle:
        cols += [np.log1p(a[:, [1, 3]]), a[:, 6:7]]
    return np.hstack(cols)


def flow_x(rs):
    return np.array([[r[k] for k in FLOW] for r in rs], dtype=float)


def labels(rs):
    return (np.array([r["label"] for r in rs]) > 0).astype(float)


def auc(s, y):
    order = np.argsort(s, kind="stable"); rank = np.empty(len(s)); rank[order] = np.arange(len(s))
    n1 = y.sum(); n0 = len(y) - n1
    return (rank[y == 1].sum() - n1 * (n1 - 1) / 2) / (n1 * n0)


def fit(x, y):
    mu, sd = x.mean(0), x.std(0) + 1e-9; z = (x - mu) / sd; w, b = np.zeros(z.shape[1]), 0.0
    for _ in range(3000):
        p = 1 / (1 + np.exp(-(z @ w + b))); g = p - y
        w -= 0.1 * (z.T @ g / len(g) + 1e-3 * w); b -= 0.1 * g.mean()
    return lambda xx: ((xx - mu) / sd) @ w + b


def surcharge(rs, threshold, extra_bps):
    """Charge extra_bps above the base fee on trades the network scores at or above threshold.
    Compare with a flat fee rise that collects the same total from the same trades."""
    y = labels(rs); usd = np.array([r["usd"] for r in rs]); s = np.array([r["score"] for r in rs])
    pnl = np.array([r["pool_pnl_usd"] for r in rs])
    extra = extra_bps / 1e4 * usd * (s >= threshold)
    total = extra.sum()
    return {"charged": (s >= threshold).mean(), "from_toxic": extra[y == 1].sum(), "from_benign": extra[y == 0].sum(),
            "toxic_loss": -pnl[y == 1].sum(), "flat_bps": total / usd.sum() * 1e4,
            "flat_from_benign": total * usd[y == 0].sum() / usd.sum()}


def main():
    fit_rows, val, test = load()
    print("1. Which inputs separate toxic trades? (area under the curve; 0.5 is a coin)")
    sets = {"the network's current inputs": base_x, "current inputs without the oracle ones": lambda r: base_x(r, False),
            "pool's recent flow and timing only": flow_x, "current inputs + flow and timing": lambda r: np.hstack([base_x(r), flow_x(r)])}
    for name, f in sets.items():
        m = fit(f(fit_rows), labels(fit_rows))
        print(f"   {name:42} validation {auc(m(f(val)), labels(val)):.3f}   test {auc(m(f(test)), labels(test)):.3f}")
    sv, st = np.array([r["score"] for r in val]), np.array([r["score"] for r in test])
    print(f"   {'pool 8 network, as deployed (its score)':42} validation {auc(sv, labels(val)):.3f}   test {auc(st, labels(test)):.3f}")

    print("2. The deployed score with a surcharge on its top-scored trades (threshold set on validation)")
    for q in (0.7, 0.8, 0.9):
        thr = float(np.quantile(sv, q))
        for extra in (30, 70):
            v, t = surcharge(val, thr, extra), surcharge(test, thr, extra)
            print(f"   +{extra} bps on score >= {thr:.0f} (top {100 - int(q * 100)}% on validation): "
                  f"test charges {t['charged']:.0%} of trades, ${t['from_toxic']:.0f} from toxic (pool lost ${t['toxic_loss']:.0f} to them), "
                  f"${t['from_benign']:.0f} from benign; a flat +{t['flat_bps']:.1f} bps collecting the same takes ${t['flat_from_benign']:.0f} from benign "
                  f"(validation: ${v['from_benign']:.0f} vs ${v['flat_from_benign']:.0f})")


if __name__ == "__main__":
    main()
