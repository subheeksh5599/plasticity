"""Rebuild testnet training rows (training/pool-N.json, exported from chain events) with the
current 64-bit input layout.

The exported `x` holds the 61-bit layout the pools ran. Bits 0-54 (size, deviation, movement,
edge, trader's trades) are unchanged; the trader's toxic count (4 bits) becomes the toxic rate
(7 bits) and the direction pair moves up. The rate is replayed exactly from the pool's own
settle events: a trader's record at swap time is its settles in earlier ledgers.

    python3 training/testnet_rows.py      writes training/testnet.json
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "experiments"))
import net  # noqa: E402

KEEP = 55                      # bits 0..54 carry over
OLD_AWAY_AT = 59               # old layout: ... trader_toxic (4 bits at 55) | away pair at 59
ONE = 10**7


def rebuild(rows):
    settles = sorted((r["settle_ledger"], r["trader"], r["label"]) for r in rows if r["label"] is not None)
    out = []
    for r in rows:
        if r["label"] is None or r["x"] is None:
            continue
        before = [s for s in settles if s[1] == r["trader"] and s[0] < r["ledger"]]
        t = {"trader_trades": len(before), "trader_toxic": sum(1 for s in before if s[2] == 1)}
        old = int(r["x"])
        x = old & ((1 << KEEP) - 1)
        pct = net.toxic_pct(t)
        for k, th in enumerate(net.RATE_THRESHOLDS):
            if t["trader_trades"] > 0 and pct >= th:
                x |= 1 << (KEEP + k)
        x |= ((old >> OLD_AWAY_AT) & 3) << (KEEP + len(net.RATE_THRESHOLDS))
        usd = (int(r["amount_out"]) if r["a_in"] else int(r["amount_in"])) / ONE
        out.append({"source": f"testnet-{Path(r['pool']).name[:8]}", "pool": r["pool"], "t": r["ledger"], "account": r["trader"],
                    "role": r["role"], "x": str(x), "label": r["label"], "usd": usd, "pool_pnl_usd": int(r["pool_pnl"]) / ONE})
    return out


def main():
    rows = []
    for f in sorted(HERE.glob("pool-*.json")):
        part = rebuild(json.load(open(f)))
        for p in part:
            p["source"] = f"testnet-{f.stem}"
        rows += part
        print(f"{f.stem}: {len(part)} labelled rows")
    (HERE / "testnet.json").write_text(json.dumps(rows))


if __name__ == "__main__":
    main()
