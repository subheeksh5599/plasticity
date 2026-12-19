"""Reference copy of the Plasticity network: the spec the contract, the audit and the console follow.

The network lives inside a Soroban liquidity pool. Before each swap it scores the trade from
on-chain inputs and the score sets the fee. After a settle delay anyone can settle the trade:
the contract prices it at the oracle and labels it toxic (+1) if the trader won at the pool's
expense, otherwise benign (-1). The output layer learns from that label in the same transaction.

    x    61 input bits, thermometer-encoded from six on-chain numbers and a direction pair
    h1   64 units   popcount(x  & P1_j) - popcount(x  & N1_j) + B1_j >= 0   trained offline, frozen
    h2   32 units   popcount(h1 & P2_k) - popcount(h1 & N2_k) + B2_k >= 0   trained offline, frozen
    s    bias + sum_k (h2_k ? w_k : -w_k)                                  starts trained, learns on-chain
    fee  min(1000, 30 + max(0, s) // 2) bps

Layers 1-2 and the starting output layer come from experiments/weights.json, written by
training/train.py from real testnet trades. Integer only. Every implementation must match this
file bit for bit; `python3 experiments/net.py golden` prints the vectors they compare against.
"""
import hashlib
import json
import sys
from pathlib import Path

WEIGHTS_FILE = Path(__file__).with_name("weights.json")
W = json.loads(WEIGHTS_FILE.read_text())

H1, H2 = W["h1"], W["h2"]
MARGIN = 60                # learn when the label is not met by this margin
STEP = 1
CLAMP = 2000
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
assert N_IN == W["n_in"]

L1_POS = [int(v) for v in W["l1_pos"]]; L1_NEG = [int(v) for v in W["l1_neg"]]; L1_BIAS = W["l1_bias"]
L2_POS = [int(v) for v in W["l2_pos"]]; L2_NEG = [int(v) for v in W["l2_neg"]]; L2_BIAS = W["l2_bias"]
OUT_W0 = W["out_w"]; OUT_BIAS0 = W["out_bias"]


def frozen_digest():
    """sha256 over the frozen layers, in a fixed byte layout the contract reproduces."""
    b = bytearray()
    for v in L1_POS + L1_NEG + L2_POS + L2_NEG:
        b += v.to_bytes(8, "little")
    for v in L1_BIAS + L2_BIAS:
        b += int(v).to_bytes(4, "little", signed=True)
    return hashlib.sha256(bytes(b)).hexdigest()


def encode(t):
    x, at = 0, 0
    for name, bits in FIELDS:
        v = int(t[name])
        for k in range(bits):
            if v >= (1 << k):
                x |= 1 << (at + k)
        at += bits
    return x | ((2 if t["away"] else 1) << at)


def pop(v):
    return bin(v).count("1")


def layer(x, pos, neg, bias):
    h = 0
    for j, (p, n, b) in enumerate(zip(pos, neg, bias)):
        if pop(x & p) - pop(x & n) + b >= 0:
            h |= 1 << j
    return h


def forward(x):
    h1 = layer(x, L1_POS, L1_NEG, L1_BIAS)
    h2 = layer(h1, L2_POS, L2_NEG, L2_BIAS)
    return h1, h2


def score(w, bias, h2):
    return bias + sum(wk if (h2 >> k) & 1 else -wk for k, wk in enumerate(w))


def fee_bps(s):
    return min(MAX_FEE_BPS, BASE_FEE_BPS + max(0, s) // 2)


def learn(w, bias, h2, label):
    """label +1 toxic, -1 benign. Returns (w, bias, changed)."""
    if label * score(w, bias, h2) >= MARGIN:
        return w, bias, False
    w = [max(-CLAMP, min(CLAMP, wk + label * STEP * (1 if (h2 >> k) & 1 else -1))) for k, wk in enumerate(w)]
    bias = max(-CLAMP, min(CLAMP, bias + label * STEP))
    return w, bias, True


def xorshift32(s):
    s ^= (s << 13) & 0xFFFFFFFF
    s ^= s >> 17
    s ^= (s << 5) & 0xFFFFFFFF
    return s & 0xFFFFFFFF


def golden():
    s = 12345

    def nxt(m):
        nonlocal s
        s = xorshift32(s)
        return s % m

    w, bias = list(OUT_W0), OUT_BIAS0
    out = {"n_in": N_IN, "frozen_sha256": frozen_digest(), "steps": []}
    for _ in range(400):
        t = {"size_bps": nxt(20000), "dev_bps": nxt(5000), "vol_bps": nxt(5000), "edge_bps": nxt(3000),
             "trader_trades": nxt(40), "trader_toxic": nxt(20), "away": nxt(2)}
        label = 1 if nxt(3) == 0 else -1
        x = encode(t)
        h1, h2 = forward(x)
        before = score(w, bias, h2)
        w, bias, changed = learn(w, bias, h2, label)
        out["steps"].append({"t": t, "x": str(x), "h1": str(h1), "h2": h2, "label": label, "score": before,
                             "fee": fee_bps(before), "changed": changed, "bias": bias, "w_sum": sum(w)})
    out["final_w"] = w
    out["final_bias"] = bias
    return out


if __name__ == "__main__":
    if sys.argv[1:] == ["golden"]:
        json.dump(golden(), sys.stdout)
    else:
        for name, t in [("small ordinary trade", {"size_bps": 40, "dev_bps": 10, "vol_bps": 10, "edge_bps": 0, "trader_trades": 5, "trader_toxic": 0, "away": 1}),
                        ("arbitrage back to the oracle", {"size_bps": 120, "dev_bps": 250, "vol_bps": 150, "edge_bps": 110, "trader_trades": 20, "trader_toxic": 15, "away": 0})]:
            x = encode(t); h1, h2 = forward(x); s0 = score(OUT_W0, OUT_BIAS0, h2)
            print(f"{name}: h1 {pop(h1)}/64 on, h2 {pop(h2)}/32 on, score {s0}, fee {fee_bps(s0)} bps")
        print("frozen layers sha256", frozen_digest())
