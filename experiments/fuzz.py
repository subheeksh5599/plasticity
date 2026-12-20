"""Fresh random cases for the Rust network to match, beyond the committed golden vectors.

    python3 experiments/fuzz.py <seed> <steps>

Prints JSON. Every case comes from this file's own generator, so each run with a new seed is
a new set: inputs across the whole u32 range (to saturate every thermometer), learning runs long
and one-sided enough to drive weights into the clamp, and pool 9's and pool 10's fee rules,
including the side counts' integer decay. Everything is computed with the spec
(experiments/net.py) and the study's code (training/mainnet/side_fee.py, when numpy is there), so
`cargo test -p plasticity-net fuzz_` checks the contract's crate against both.
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
import net  # noqa: E402

SRC = (ROOT / "contracts/net/src/lib.rs").read_text()
const = lambda name: int(re.search(rf"pub const {name}: \w+ = (-?\d+);", SRC).group(1))

# pool 10's integer side counts: the mainnet study's own functions when its imports are
# available (it needs numpy), otherwise this copy of them, which the import check keeps honest
FP = 1_000_000
HALVES = [round(2 ** (-i / 8) * FP) for i in range(9)]


def decay(v, dl, h):
    k = dl // h
    if k >= 64:
        return 0
    v >>= k
    r = dl % h
    i, rem = r * 8 // h, r * 8 % h
    f = HALVES[i] - (HALVES[i] - HALVES[i + 1]) * rem // h
    return v * f // FP


def side_rate_hits(tox, n, theta_pct):
    return 100 * (tox + FP) >= theta_pct * (n + 2 * FP)


try:
    sys.path.insert(0, str(ROOT / "training/mainnet"))
    import side_fee  # noqa: E402

    assert side_fee.HALVES == HALVES and side_fee.FP == FP
    decay, side_rate_hits = side_fee.decay, side_fee.side_rate_hits  # noqa: F811
except ImportError:
    pass


def main(seed, steps):
    s = seed & 0xFFFFFFFF or 1

    def nxt(m):
        nonlocal s
        s = net.xorshift32(s)
        return s % m

    def value():
        k = nxt(4)  # small, mid, large, full range
        return [nxt(64), nxt(20_000), nxt(1 << 20), nxt(1 << 32)][k]

    sur_score, sur_bps = const("SURCHARGE_SCORE"), const("SURCHARGE_BPS")
    half, theta, min_score, side_bps = const("SIDE_HALF_LIFE"), const("SIDE_THETA_PCT"), const("SIDE_MIN_SCORE"), const("SIDE_SURCHARGE_BPS")
    w, bias = list(net.OUT_W0), net.OUT_BIAS0
    out = {"seed": seed, "steps": [], "decay": []}
    phase = steps // 4
    for i in range(steps):
        trades = [nxt(40), nxt(1 << 32)][nxt(2)]
        t = {"size_bps": value(), "dev_bps": value(), "vol_bps": value(), "edge_bps": value(),
             "trader_trades": trades, "trader_toxic": nxt(trades + 1) if trades < (1 << 31) else trades // (1 + nxt(8)),
             "away": nxt(2)}
        # one-sided stretches push the output layer to its clamp, then back
        label = [1, -1, 1 if nxt(3) == 0 else -1, 1][min(3, i // max(1, phase))]
        x = net.encode(t)
        h1, h2 = net.forward(x)
        sc = net.score(w, bias, h2)
        tox, n = nxt(50 * FP), nxt(50 * FP)
        tox = min(tox, n)
        hit = side_rate_hits(tox, n, theta)
        w, bias, changed = net.learn(w, bias, h2, label)
        out["steps"].append({
            "t": t, "x": str(x), "h1": str(h1), "h2": h2, "score": sc, "fee": net.fee_bps(sc),
            "surcharge_fee": net.BASE_FEE_BPS + sur_bps if sc >= sur_score else net.BASE_FEE_BPS,
            "side": [tox, n], "side_hit": hit,
            "side_fee": net.BASE_FEE_BPS + side_bps if hit and sc >= min_score else net.BASE_FEE_BPS,
            "label": label, "changed": changed, "bias": bias, "w": w,
        })
    for _ in range(steps):
        v = nxt(1 << 31) * nxt(1 << 20)  # up to ~2^51, like years of side counts
        dl = [nxt(half), nxt(10 * half), nxt(1 << 32)][nxt(3)]
        out["decay"].append([str(v), dl, str(decay(v, dl, half))])
    out["final_w"], out["final_bias"] = w, bias
    return out


if __name__ == "__main__":
    json.dump(main(int(sys.argv[1]), int(sys.argv[2])), sys.stdout)
