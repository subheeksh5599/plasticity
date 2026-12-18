"""Reference copy of the Plasticity network: the spec the contract and the console follow.

Integer only. Every implementation (Rust crate, console TypeScript) must match this
file bit for bit; `python3 experiments/net.py golden > vectors.json` writes the
vectors their tests compare against.
"""
import json
import sys

HIDDEN = 64
SEED = 0x504C4153          # "PLAS"
AUTO_BAR = 200             # score >= AUTO_BAR pays without asking
MARGIN = 60                # learn when an answer is missed by less than this
STEP = 4
CLAMP = 2000
BIAS0 = -200               # a new wallet asks about everything

FIELDS = [                 # (name, thermometer bits)
    ("seen", 6),           # times this payee was paid before
    ("cents", 16),         # amount in US cents (priced through Reflector)
    ("ratio_x4", 8),       # amount / this payee's usual amount, times 4
    ("calls_hour", 7),     # payments in the last hour
    ("new_today", 4),      # new payees today
]
HOUR_BLOCKS = 6            # time of day, one-hot over 4-hour blocks
N_IN = sum(b for _, b in FIELDS) + HOUR_BLOCKS   # 47


def xorshift32(state):
    state ^= (state << 13) & 0xFFFFFFFF
    state ^= state >> 17
    state ^= (state << 5) & 0xFFFFFFFF
    return state & 0xFFFFFFFF


def projection():
    """Fixed hidden layer: HIDDEN rows of N_IN signs, from the published seed."""
    s, rows = SEED, []
    for _ in range(HIDDEN):
        row = []
        for _ in range(N_IN):
            s = xorshift32(s)
            row.append(1 if s >> 31 else -1)
        rows.append(row)
    return rows


PROJ = projection()


def encode(p):
    x = []
    for name, bits in FIELDS:
        v = int(p[name])
        x += [1 if v >= (1 << k) else 0 for k in range(bits)]
    hour = [0] * HOUR_BLOCKS
    hour[(int(p["hour"]) % 24) // 4] = 1
    return x + hour


def hidden(x):
    return [1 if sum(r if xi else -r for r, xi in zip(row, x)) >= 0 else 0 for row in PROJ]


def score(w, bias, h):
    return bias + sum(wi if hi else -wi for wi, hi in zip(w, h))


def learn(w, bias, h, label):
    """label +1 approve, -1 reject. Returns (w, bias, changed).

    The margin is measured from the auto bar, not from zero: an approval must end up
    at least MARGIN above the bar, a rejection at least MARGIN below it.
    """
    if label * (score(w, bias, h) - AUTO_BAR) >= MARGIN:
        return w, bias, False
    w = [max(-CLAMP, min(CLAMP, wi + label * STEP * (1 if hi else -1))) for wi, hi in zip(w, h)]
    bias = max(-CLAMP, min(CLAMP, bias + label * STEP))
    return w, bias, True


def golden():
    """Deterministic vectors: random payments, scores, and a learning sequence."""
    s = 12345
    def nxt(m):
        nonlocal s
        s = xorshift32(s)
        return s % m
    w, bias = [0] * HIDDEN, BIAS0
    out = {"seed": SEED, "n_in": N_IN, "proj_row0": PROJ[0], "steps": []}
    for _ in range(400):
        p = {"seen": nxt(70), "cents": nxt(70000), "ratio_x4": nxt(300), "calls_hour": nxt(140),
             "new_today": nxt(20), "hour": nxt(24)}
        label = 1 if nxt(3) else -1
        h = hidden(encode(p))
        before = score(w, bias, h)
        w, bias, changed = learn(w, bias, h, label)
        out["steps"].append({"p": p, "label": label, "hidden": "".join(map(str, h)),
                             "score": before, "changed": changed, "bias": bias, "w_sum": sum(w)})
    out["final_w"] = w
    out["final_bias"] = bias
    return out


if __name__ == "__main__":
    if sys.argv[1:] == ["golden"]:
        json.dump(golden(), sys.stdout)
    else:
        x = encode({"seen": 0, "cents": 4000, "ratio_x4": 0, "calls_hour": 1, "new_today": 1, "hour": 3})
        print("n_in", N_IN, "hidden", "".join(map(str, hidden(x))), "score", score([0] * HIDDEN, BIAS0, hidden(x)))
