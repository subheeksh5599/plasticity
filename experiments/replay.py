"""Replay real testnet trades (hidden units + settle labels from chain events) under other settings.

Developer tool for choosing STEP / BIAS0 / fee slope. Its numbers are not reported as results;
the chosen settings are judged on a fresh pool with fresh trades.
"""
import json
import sys

rows = [r for r in json.load(open(sys.argv[1])) if r["label"] is not None]
H = 64


def bits(h):
    v = int(h)
    return [(v >> j) & 1 for j in range(H)]


def replay(step, bias0, slope, margin=60, delay=18, clamp=2000):
    w, b = [0] * H, bias0
    out = []
    queue = []
    for i, r in enumerate(rows):
        h = bits(r["hidden"])
        s = b + sum(wj if hj else -wj for wj, hj in zip(w, h))
        fee = min(1000, 30 + max(0, s) * slope // 2)
        out.append((r, fee))
        queue.append((i, h, r["label"]))
        while queue and queue[0][0] <= i - delay:
            _, hh, lab = queue.pop(0)
            sc = b + sum(wj if hj else -wj for wj, hj in zip(w, hh))
            if lab * sc < margin:
                w = [max(-clamp, min(clamp, wj + lab * step * (1 if hj else -1))) for wj, hj in zip(w, hh)]
                b = max(-clamp, min(clamp, b + lab * step))
    half = out[len(out) // 2:]
    tox = [f for r, f in half if r["label"] == 1]
    ben = [f for r, f in half if r["label"] == -1]
    return sum(tox) / max(1, len(tox)), sum(ben) / max(1, len(ben))


# how separable are the hidden features at all: a perceptron trained to convergence on everything
w, b = [0] * H, 0
for _ in range(200):
    for r in rows:
        h = bits(r["hidden"])
        s = b + sum(wj if hj else -wj for wj, hj in zip(w, h))
        if r["label"] * s <= 0:
            w = [wj + r["label"] * (1 if hj else -1) for wj, hj in zip(w, h)]
            b += r["label"]
acc = sum(1 for r in rows if r["label"] * (b + sum(wj if hj else -wj for wj, hj in zip(w, bits(r["hidden"])))) > 0) / len(rows)
print(f"{len(rows)} labelled trades, {sum(r['label'] == 1 for r in rows)} toxic; best-case training accuracy {acc:.0%}")
print("step bias0 slope | 2nd-half avg fee: toxic  benign  gap")
res = []
for step in (4, 8, 16, 32):
    for bias0 in (-200, -100, -60, 0):
        for slope in (1, 2):
            t, bn = replay(step, bias0, slope)
            res.append((t - bn, step, bias0, slope, t, bn))
for gap, step, bias0, slope, t, bn in sorted(res, reverse=True)[:10]:
    print(f"{step:4} {bias0:5} {slope:5} | {t:7.1f} {bn:7.1f} {gap:6.1f}")
print("current (4, -200, 1):", replay(4, -200, 1))
