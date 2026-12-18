"""Reference copy of the Plasticity network: the spec the contract and the dashboard follow.

The network lives inside a Soroban liquidity pool. Before each swap it scores the trade
from on-chain inputs and the score sets the fee. After a settle delay anyone can settle
the trade: the contract compares the execution price with the oracle price then, and if
the trader profited at the pool's expense the trade is labelled toxic (+1), otherwise
benign (-1). The output layer learns from that label in the same transaction.

Integer only. Every implementation (Rust crate, dashboard TypeScript) must match this
file bit for bit; `python3 experiments/net.py golden` prints the vectors they compare against.
"""
import json
import sys

HIDDEN = 64
SEED = 0x504C4153          # "PLAS"
MARGIN = 60                # learn when the label is not met by this margin
STEP = 16
CLAMP = 2000
BIAS0 = -300               # a new pool trusts flow: base fee until it learns otherwise
BASE_FEE_BPS = 30
MAX_FEE_BPS = 1000

FIELDS = [                 # (name, thermometer bits); all read on-chain at swap time
    ("size_bps", 14),      # trade size against the input reserve, basis points
    ("dev_bps", 12),       # pool price vs oracle price, basis points
    ("vol_bps", 12),       # pool price move since the last checkpoint, basis points
    ("edge_bps", 12),      # the trader's gain against the oracle price at swap time (0 if none), basis points
    ("trader_trades", 5),  # this trader's settled trades
    ("trader_toxic", 4),   # of those, how many were toxic
]
DIRECTION = 2              # one-hot: trade moves the pool price toward / away from the oracle
N_IN = sum(b for _, b in FIELDS) + DIRECTION   # 61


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


def encode(t):
    x = []
    for name, bits in FIELDS:
        v = int(t[name])
        x += [1 if v >= (1 << k) else 0 for k in range(bits)]
    return x + ([0, 1] if t["away"] else [1, 0])


def hidden(x):
    return [1 if sum(r if xi else -r for r, xi in zip(row, x)) >= 0 else 0 for row in PROJ]


def score(w, bias, h):
    return bias + sum(wi if hi else -wi for wi, hi in zip(w, h))


def fee_bps(s):
    return min(MAX_FEE_BPS, BASE_FEE_BPS + max(0, s) // 2)


def learn(w, bias, h, label):
    """label +1 toxic, -1 benign. Returns (w, bias, changed)."""
    if label * score(w, bias, h) >= MARGIN:
        return w, bias, False
    w = [max(-CLAMP, min(CLAMP, wi + label * STEP * (1 if hi else -1))) for wi, hi in zip(w, h)]
    bias = max(-CLAMP, min(CLAMP, bias + label * STEP))
    return w, bias, True


def golden():
    s = 12345

    def nxt(m):
        nonlocal s
        s = xorshift32(s)
        return s % m

    masks = []
    for row in PROJ:
        m = 0
        for i, r in enumerate(row):
            if r > 0:
                m |= 1 << i
        masks.append(str(m))
    w, bias = [0] * HIDDEN, BIAS0
    out = {"seed": SEED, "n_in": N_IN, "proj_masks": masks, "steps": []}
    for _ in range(400):
        t = {"size_bps": nxt(20000), "dev_bps": nxt(5000), "vol_bps": nxt(5000), "edge_bps": nxt(3000),
             "trader_trades": nxt(40), "trader_toxic": nxt(20), "away": nxt(2)}
        label = 1 if nxt(3) == 0 else -1
        h = hidden(encode(t))
        before = score(w, bias, h)
        w, bias, changed = learn(w, bias, h, label)
        out["steps"].append({"t": t, "label": label, "hidden": "".join(map(str, h)),
                             "score": before, "fee": fee_bps(before), "changed": changed,
                             "bias": bias, "w_sum": sum(w)})
    out["final_w"] = w
    out["final_bias"] = bias
    return out


if __name__ == "__main__":
    if sys.argv[1:] == ["golden"]:
        json.dump(golden(), sys.stdout)
    else:
        t = {"size_bps": 900, "dev_bps": 40, "vol_bps": 20, "edge_bps": 0, "trader_trades": 0, "trader_toxic": 0, "away": 0}
        h = hidden(encode(t))
        s0 = score([0] * HIDDEN, BIAS0, h)
        print("n_in", N_IN, "hidden", "".join(map(str, h)), "score", s0, "fee", fee_bps(s0))
