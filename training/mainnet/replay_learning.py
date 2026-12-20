"""What pool 8's network would charge on real mainnet flow, with and without on-chain learning.

Replays the last 4 days of Stellar mainnet's XLM/USDC trades (the held-out test days in
training/train.py) through the exact integer network the contract runs (experiments/net.py,
frozen layers hash 4dc19fe3..., the same as pool 8's model()). With learning on, each trade is
settled 300 seconds after it happened and the output layer takes the contract's learning step
(margin 60, step 1), as `settle` would.

    python3 training/mainnet/replay_learning.py

Read-only: it uses the trades in training/mainnet/trades.json and changes nothing.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "experiments"))
import net  # noqa: E402

TEST_DAYS = 4
SETTLE_DELAY_S = 300


def run(rows, learn):
    w, b, steps, queue, out = list(net.W["out_w"]), net.W["out_bias"], 0, [], []
    for r in rows:
        while queue and queue[0][0] <= r["t"] - SETTLE_DELAY_S:
            _, h2, label = queue.pop(0)
            if learn:
                w, b, changed = net.learn(w, b, h2, label)
                steps += changed
        _, h2 = net.forward(int(r["x"]))
        out.append((r, net.fee_bps(net.score(w, b, h2))))
        queue.append((r["t"], h2, r["label"]))
    return out, steps


def summary(out):
    tox = [(r, f) for r, f in out if r["label"] == 1]
    ben = [(r, f) for r, f in out if r["label"] == -1]
    extra = lambda xs: round(sum((f - net.BASE_FEE_BPS) / 1e4 * r["usd"] for r, f in xs), 2)
    avg = lambda xs: round(sum(f for _, f in xs) / max(1, len(xs)), 1)
    return {"trades": len(out), "avg_fee_toxic_bps": avg(tox), "avg_fee_benign_bps": avg(ben),
            "extra_fee_on_toxic_usd": extra(tox), "extra_fee_on_benign_usd": extra(ben),
            "pool_loss_on_toxic_usd": round(-sum(r["pool_pnl_usd"] for r, _ in tox), 2)}


def main():
    rows = sorted(json.load(open(ROOT / "training/mainnet/trades.json")), key=lambda r: r["t"])
    end = rows[-1]["t"]
    test = [r for r in rows if r["t"] > end - TEST_DAYS * 86400]
    print("frozen layers", net.frozen_digest()[:8])
    for learn in (False, True):
        out, steps = run(test, learn)
        print(json.dumps({"learning": learn, "learning_steps": steps, **summary(out)}))


if __name__ == "__main__":
    main()
