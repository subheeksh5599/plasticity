"""Turn real mainnet pool trades into the contract's inputs and labels.

For every trade in training/mainnet/raw/effects.jsonl, oldest first, this computes exactly what
the Plasticity contract's `evaluate()` and `settle()` compute (contracts/pool/src/lib.rs), with
the mainnet pool's reserves before the trade and a Reflector-style oracle:

  oracle(t)    Binance XLMUSDT close at the latest 5-minute boundary <= t (Reflector's cadence)
  size_bps     amount_in * 10000 / reserve_in
  dev_bps      |pool price - oracle(t)| / oracle(t)
  vol_bps      |pool price - checkpoint| / checkpoint; checkpoint = pool price before the first
               trade at least 60 s (12 ledgers) after the previous checkpoint
  edge_bps     the trader's gain against oracle(t) before the fee, else 0
  trader_*     this account's settled trades and how many were toxic (a trade settles 300 s later)
  away         the trade (before the fee) pushes the pool price further from oracle(t)
  label        pool result at oracle(t + 300 s) with the real amounts: < 0 -> toxic +1, else -1

Trades under MIN_USD are skipped: dust from path-payment routing, where rounding decides the label.

    python3 training/mainnet/featurize.py      writes training/mainnet/trades.json
"""
import bisect
import json
import sys
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent / "experiments"))
import net  # noqa: E402

MIN_USD = 1.0
SETTLE_S = 300       # settle_ledgers 60 at ~5 s
VOL_WINDOW_S = 60    # vol_window 12 ledgers
BPS = 10_000
ONE = 10**7          # stroops
PRICE_ONE = 10**14


def ts(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def amt(s):
    w, _, f = s.partition(".")
    return int(w) * ONE + int((f + "0000000")[:7])


def main():
    k = json.loads((HERE / "raw/binance_xlmusdt_1m.json").read_text())
    k_open = [r[0] // 1000 for r in k]
    k_close = [r[2] for r in k]

    def oracle(t):
        boundary = int(t) // 300 * 300
        i = bisect.bisect_right(k_open, boundary - 60) - 1  # candle that closes at the boundary
        if i < 0 or k_open[i] < boundary - 600:
            return None
        return int(round(k_close[i] * PRICE_ONE))

    effs = [json.loads(l) for f in sorted((HERE / "raw").glob("effects*.jsonl")) for l in f.open()]
    pool_id = json.loads((HERE / "raw/window.json").read_text())["pool"]
    # a path payment through several pools lists every pool's effects; keep this pool's only
    trades = sorted({e["id"]: e for e in effs if e["type"] == "liquidity_pool_trade" and e["liquidity_pool"]["id"] == pool_id}.values(),
                    key=lambda e: (ts(e["created_at"]), e["paging_token"]))

    stats = {}            # account -> [trades, toxic]
    pending = []          # (settle_time, account, label), kept sorted by time
    checkpoint = None     # (price, time)
    rows, skipped_small, skipped_noprice = [], 0, 0
    for e in trades:
        t = ts(e["created_at"])
        # settle everything that matured before this trade
        while pending and pending[0][0] <= t:
            _, acct, lab = pending.pop(0)
            s = stats.setdefault(acct, [0, 0])
            s[0] += 1
            s[1] += lab == 1

        res = {r["asset"]: amt(r["amount"]) for r in e["liquidity_pool"]["reserves"]}
        ra_after, rb_after = res["native"], next(v for a, v in res.items() if a.startswith("USDC"))
        a_in = e["sold"]["asset"] == "native"
        amount_in, amount_out = amt(e["sold"]["amount"]), amt(e["bought"]["amount"])
        ra, rb = (ra_after - amount_in, rb_after + amount_out) if a_in else (ra_after + amount_out, rb_after - amount_in)
        if ra <= 0 or rb <= 0:
            continue
        p_now = rb * PRICE_ONE // ra
        if checkpoint is None or t - checkpoint[1] >= VOL_WINDOW_S:
            vol_ref = checkpoint[0] if checkpoint else p_now
            checkpoint = (p_now, t)
        else:
            vol_ref = checkpoint[0]

        usd = (amount_in if not a_in else amount_out) / ONE
        o, o_settle = oracle(t), oracle(t + SETTLE_S)
        if usd < MIN_USD:
            skipped_small += 1
            continue
        if not o or not o_settle:
            skipped_noprice += 1
            continue

        r_in, r_out = (ra, rb) if a_in else (rb, ra)
        gross_out = r_out * amount_in // (r_in + amount_in)
        ra2, rb2 = (ra + amount_in, rb - gross_out) if a_in else (ra - gross_out, rb + amount_in)
        away = ra2 > 0 and rb2 > 0 and abs(rb2 * PRICE_ONE // ra2 - o) > abs(p_now - o)
        value_in, value_out = (amount_in * o // PRICE_ONE, gross_out) if a_in else (amount_in, gross_out * o // PRICE_ONE)
        edge = (value_out - value_in) * BPS // value_in if value_in > 0 and value_out > value_in else 0
        st = stats.get(e["account"], [0, 0])
        inputs = {
            "size_bps": min(amount_in * BPS // r_in, 2**32 - 1),
            "dev_bps": abs(p_now - o) * BPS // o,
            "vol_bps": abs(p_now - vol_ref) * BPS // vol_ref if vol_ref else 0,
            "edge_bps": min(edge, 2**32 - 1),
            "trader_trades": st[0], "trader_toxic": st[1], "away": bool(away),
        }
        pnl = amount_in * o_settle // PRICE_ONE - amount_out if a_in else amount_in - amount_out * o_settle // PRICE_ONE
        label = 1 if pnl < 0 else -1
        bisect.insort(pending, (t + SETTLE_S, e["account"], label))
        rows.append({"t": int(t), "account": e["account"], "a_in": a_in, "usd": round(usd, 4), "inputs": inputs,
                     "x": str(net.encode(inputs)), "label": label, "pool_pnl_usd": round(pnl / ONE, 6), "effect": e["id"]})

    (HERE / "trades.json").write_text(json.dumps(rows))
    tox = sum(r["label"] == 1 for r in rows)
    accts = len({r["account"] for r in rows})
    span = (rows[-1]["t"] - rows[0]["t"]) / 86400 if rows else 0
    print(f"{len(rows)} trades over {span:.1f} days from {accts} accounts; toxic {tox} ({tox / max(1, len(rows)):.1%}); "
          f"skipped {skipped_small} under ${MIN_USD}, {skipped_noprice} without a price")


if __name__ == "__main__":
    main()
