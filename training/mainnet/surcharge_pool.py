"""Pool 9's fee curve, chosen and scored on real mainnet trades.

Pool 8 charges 30 + score/2 bps once the network's score is above zero. Pool 9 runs the same
network but charges a flat surcharge on the trades it scores highest (`surcharge_fee_bps` in
contracts/net/src/lib.rs). This script picks the score threshold on the validation days, then
replays the held-out test days (the last 4 days, never used for any choice) through both curves,
starting from the network both pools deploy with. For each curve it compares what ordinary
(benign) traders pay with a flat fee rise that would collect the same total.

Writes evidence/pool9/mainnet-replay.json; `cargo test -p plasticity-net` replays the same days
in Rust and must get the same totals. Read-only otherwise.

    python3 training/mainnet/surcharge_pool.py
"""
import json
import re
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fee_rules import load  # noqa: E402  (same split as training/train.py)

SRC = (ROOT / "contracts/net/src/lib.rs").read_text()
const = lambda name: int(re.search(rf"pub const {name}: \w+ = (-?\d+);", SRC).group(1))
BASE, MAX, THR, EXTRA = const("BASE_FEE_BPS"), const("MAX_FEE_BPS"), const("SURCHARGE_SCORE"), const("SURCHARGE_BPS")


def current(s):  # pool 8, net::fee_bps
    return min(MAX, BASE + max(0, s) // 2)


def surcharge(s, thr=THR):  # pool 9, net::surcharge_fee_bps
    return BASE + EXTRA if s >= thr else BASE


def split(rs, fee):
    """Extra fees above the base, from benign and toxic trades, and what a flat rise collecting
    the same total would take from benign trades. Plain sequential sums, as the Rust test does."""
    benign = toxic = vol = vol_benign = 0.0
    for r in rs:
        extra = (fee(r["score"]) - BASE) / 1e4 * r["usd"]
        vol += r["usd"]
        if r["label"] > 0:
            toxic += extra
        else:
            benign += extra
            vol_benign += r["usd"]
    flat = (benign + toxic) * vol_benign / vol
    return {"from_benign_usd": benign, "from_toxic_usd": toxic, "avg_extra_bps": (benign + toxic) / vol * 1e4,
            "flat_rise_from_benign_usd": flat, "benign_pays_less_than_flat_pct": 100 * (1 - benign / flat)}


def main():
    _, val, test = load()
    # threshold: of the top 30/20/10% of validation scores, the one that leaves benign traders
    # the largest saving against a flat rise (the surcharge size only scales both sides)
    sv = np.array([r["score"] for r in val])
    cands = sorted({int(np.quantile(sv, q)) for q in (0.7, 0.8, 0.9)})
    on_val = {t: split(val, lambda s, t=t: surcharge(s, t))["benign_pays_less_than_flat_pct"] for t in cands}
    best = max(on_val, key=on_val.get)
    assert best == THR, f"validation picks {best}; contracts/net says {THR}"
    toxic_loss = -sum(r["pool_pnl_usd"] for r in test if r["label"] > 0)
    out = {
        "curve": {"base_bps": BASE, "threshold": THR, "surcharge_bps": EXTRA,
                  "chosen_on": "validation days", "validation_saving_by_threshold_pct": {str(k): round(v, 2) for k, v in on_val.items()}},
        "validation": {"trades": len(val), "current": split(val, current), "surcharge": split(val, surcharge)},
        "test": {"trades": len(test), "pool_lost_to_toxic_usd": toxic_loss,
                 "charged_share": sum(r["score"] >= THR for r in test) / len(test),
                 "current": split(test, current), "surcharge": split(test, surcharge)},
    }
    (ROOT / "evidence/pool9").mkdir(parents=True, exist_ok=True)
    (ROOT / "evidence/pool9/mainnet-replay.json").write_text(json.dumps(out, indent=2) + "\n")
    for name in ("validation", "test"):
        for curve in ("current", "surcharge"):
            c = out[name][curve]
            print(f"{name:10} {curve:9} benign ${c['from_benign_usd']:7.2f}  toxic ${c['from_toxic_usd']:7.2f}  "
                  f"flat rise would take ${c['flat_rise_from_benign_usd']:7.2f} from benign: benign pays {c['benign_pays_less_than_flat_pct']:.1f}% less")
    print(f"test: surcharge applies to {out['test']['charged_share']:.0%} of trades; pool lost ${toxic_loss:.0f} to toxic trades")


if __name__ == "__main__":
    main()
