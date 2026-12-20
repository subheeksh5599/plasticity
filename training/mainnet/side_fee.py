"""A fee that uses what the pool itself has learned about each side of the market.

The pool already labels every trade toxic or benign when it settles. Besides training the network,
it can keep, for each direction (selling XLM, buying XLM), a decayed count of how many recent
settled trades on that side were toxic. On Stellar's XLM/USDC pool that rate is informative: over
these 14 days one side was toxic far more often than the other, and when that changes the decayed
count follows within hours. The fee rule (`side_fee_bps` in contracts/net/src/lib.rs):

    30 bps, plus a surcharge when this trade's side has a recent toxic rate >= theta and the
    network's score is >= s0.

Everything is chosen on the validation days, in this order: the half-life (by how well the rate
ranks validation trades), theta and s0 (by how much less ordinary traders pay than under a flat
fee rise collecting the same), then the surcharge (the smallest that recovers all of the
validation days' toxic loss). Then the rule is scored once on the held-out test days, and on the
first 8 days (also unused for any choice: nothing here is trained there). The decayed counts use
the same integer arithmetic as the contract.

Writes evidence/pool10/mainnet-replay.json; `cargo test -p plasticity-net` replays the test days
in Rust and must get the same totals.

    python3 training/mainnet/side_fee.py
"""
import heapq
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fee_rules import auc, labels, load  # noqa: E402

SRC = (ROOT / "contracts/net/src/lib.rs").read_text()
const = lambda name: int(re.search(rf"pub const {name}: \w+ = (-?\d+);", SRC).group(1))
FP = 1_000_000
HALVES = [round(2 ** (-i / 8) * FP) for i in range(9)]  # 2^(-i/8), i = 0..8, as in the contract
LEDGER_S = 5
SETTLE_S = 300
BASE = 30


def decay(v, dl, h):
    """v * 2^(-dl/h) in integers: whole halvings by shift, the rest from an 8-step table."""
    k = dl // h
    if k >= 64:
        return 0
    v >>= k
    r = dl % h
    i, rem = r * 8 // h, r * 8 % h
    f = HALVES[i] - (HALVES[i] - HALVES[i + 1]) * rem // h
    return v * f // FP


def side_counts(rows, h):
    """For each trade, its side's decayed (toxic, all) counts from trades settled before it."""
    st = {True: [0, 0, None], False: [0, 0, None]}
    pend, out = [], {}
    for r in rows:  # sorted by time
        led = r["t"] // LEDGER_S
        while pend and pend[0][0] <= r["t"]:
            ts, a, tox = heapq.heappop(pend)
            s = st[a]
            sl = ts // LEDGER_S
            if s[2] is not None:
                s[0], s[1] = decay(s[0], sl - s[2], h), decay(s[1], sl - s[2], h)
            s[2] = sl
            s[0] += tox * FP
            s[1] += FP
        s = st[r["a_in"]]
        tox, n = (s[0], s[1]) if s[2] is None else (decay(s[0], led - s[2], h), decay(s[1], led - s[2], h))
        out[r["effect"]] = (tox, n)
        heapq.heappush(pend, (r["t"] + SETTLE_S, r["a_in"], int(r["label"] > 0)))
    return out


def side_rate_hits(tox, n, theta_pct):  # (tox + 1) / (n + 2) >= theta, in integers
    return 100 * (tox + FP) >= theta_pct * (n + 2 * FP)


def surcharged(rs, counts, theta_pct, s0):
    return np.array([side_rate_hits(*counts[r["effect"]], theta_pct) and r["score"] >= s0 for r in rs])


def split(rs, extra_bps):
    """Extra fees above the base, sequential sums as the Rust test does."""
    benign = toxic = vol = vol_b = vol_t = 0.0
    for r, e in zip(rs, extra_bps):
        x = e / 1e4 * r["usd"]
        vol += r["usd"]
        if r["label"] > 0:
            toxic += x; vol_t += r["usd"]
        else:
            benign += x; vol_b += r["usd"]
    loss = -sum(r["pool_pnl_usd"] for r in rs if r["label"] > 0)
    flat = (benign + toxic) * vol_b / vol
    return {"trades": len(rs), "charged_share": float(np.mean(np.array(extra_bps) > 0)),
            "from_benign_usd": benign, "from_toxic_usd": toxic, "pool_lost_to_toxic_usd": loss,
            "recovered_pct": 100 * toxic / loss, "benign_extra_bps": benign / vol_b * 1e4, "toxic_extra_bps": toxic / vol_t * 1e4,
            "flat_rise_from_benign_usd": flat, "benign_pays_less_than_flat_pct": 100 * (1 - benign / flat) if flat else 0.0}


def main():
    fit, val, test = load()
    rows = sorted(fit + val + test, key=lambda r: r["t"])
    # 1. half-life, by how well the side's rate ranks validation trades
    hl_auc = {}
    for hours in (3, 12, 24, 48):
        c = side_counts(rows, hours * 3600 // LEDGER_S)
        rate = np.array([(c[r["effect"]][0] + FP) / (c[r["effect"]][1] + 2 * FP) for r in val])
        hl_auc[hours] = auc(rate, labels(val))
    hours = max(hl_auc, key=hl_auc.get)
    h = hours * 3600 // LEDGER_S
    counts = side_counts(rows, h)
    # 2. theta and s0, by ordinary traders' saving against a flat rise (the surcharge size scales both sides)
    grid = {(th, s0): split(val, 70 * surcharged(val, counts, th, s0))["benign_pays_less_than_flat_pct"]
            for th in (45, 50, 55, 60, 65, 70) for s0 in (-100_000, 0, 16, 28)}
    theta, s0 = max(grid, key=grid.get)
    mask_v = surcharged(val, counts, theta, s0)
    # 3. the smallest surcharge that recovers all of validation's toxic loss
    extra = next(e for e in range(5, 205, 5) if split(val, e * mask_v)["recovered_pct"] >= 100)
    chosen = {"half_life_ledgers": h, "theta_pct": theta, "min_score": s0, "surcharge_bps": extra}
    for k, name in (("half_life_ledgers", "SIDE_HALF_LIFE"), ("theta_pct", "SIDE_THETA_PCT"), ("min_score", "SIDE_MIN_SCORE"), ("surcharge_bps", "SIDE_SURCHARGE_BPS")):
        if "--pick" not in sys.argv: assert chosen[k] == const(name), f"validation picks {k} = {chosen[k]}; contracts/net says {const(name)}"

    def score_set(rs):
        m = surcharged(rs, counts, theta, s0)
        return {"side_fee": split(rs, extra * m),
                "pool9_surcharge": split(rs, [70 if r["score"] >= 28 else 0 for r in rs]),
                "pool8_curve": split(rs, [min(1000, BASE + max(0, r["score"]) // 2) - BASE for r in rs])}

    days = defaultdict(list)
    for r in test:
        days[(r["t"] - test[0]["t"]) // 86400].append(r)
    out = {
        "rule": {**chosen, "half_life_hours": hours, "base_bps": BASE, "ledger_seconds": LEDGER_S, "settle_seconds": SETTLE_S},
        "chosen_on_validation": {"half_life_auc": {str(k): round(v, 4) for k, v in hl_auc.items()},
                                 "theta_min_score_saving_pct": {f"{th}/{s}": round(v, 2) for (th, s), v in grid.items()}},
        "validation": score_set(val), "test": score_set(test), "first_8_days": score_set(fit),
        "test_by_day": {str(d): split(rs, extra * surcharged(rs, counts, theta, s0)) for d, rs in sorted(days.items())},
    }
    (ROOT / "evidence/pool10").mkdir(parents=True, exist_ok=True)
    (ROOT / "evidence/pool10/mainnet-replay.json").write_text(json.dumps(out, indent=2) + "\n")
    print(f"chosen on validation: half-life {hours} h, theta {theta}%, score >= {s0}, surcharge {extra} bps")
    for name in ("first_8_days", "validation", "test"):
        for rule in ("side_fee", "pool9_surcharge", "pool8_curve"):
            c = out[name][rule]
            print(f"  {name:12} {rule:16} recovers {c['recovered_pct']:5.0f}% of ${c['pool_lost_to_toxic_usd']:.0f} toxic loss; ordinary +{c['benign_extra_bps']:4.1f} bps, toxic +{c['toxic_extra_bps']:5.1f} bps; ordinary pay {c['benign_pays_less_than_flat_pct']:5.1f}% less than a flat rise")
    for d, c in out["test_by_day"].items():
        print(f"  test day {d}: recovers {c['recovered_pct']:.0f}% of ${c['pool_lost_to_toxic_usd']:.0f}; ordinary +{c['benign_extra_bps']:.1f} bps; {c['benign_pays_less_than_flat_pct']:.1f}% less than flat")


if __name__ == "__main__":
    main()
