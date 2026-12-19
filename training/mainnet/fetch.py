"""Fetch real trades from Stellar mainnet's XLM/USDC constant-product pool (read-only).

Source: Horizon's effects for liquidity pool a468d41d…0088 (XLM/USDC, 30 bps fee, the same
design as the Plasticity pool). Each `liquidity_pool_trade` effect carries the trader account,
what was sold and bought, and the pool reserves right after the trade. Reference prices: Binance
XLMUSDT 1-minute candles (Reflector's external feed aggregates exchange prices like it).

    python3 training/mainnet/fetch.py --days 14     resumable; writes training/mainnet/raw/
"""
import argparse
import json
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

POOL = "a468d41d8e9b8f3c7209651608b74b7db7ac9952dcae0cdf24871d1d9c7b0088"
HORIZON = "https://horizon.stellar.org"
RAW = Path(__file__).resolve().parent / "raw"


def get(url, tries=8):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "plasticity-research"}), timeout=40) as r:
                return json.loads(r.read())
        except Exception as e:  # rate limit or network: back off
            wait = 60 if "429" in str(e) else 2 ** i
            print(f"retry {i + 1} after {wait}s: {e}", flush=True)
            time.sleep(wait)
    raise RuntimeError(url)


def effects(since):
    out = RAW / "effects.jsonl"
    state = RAW / "effects.cursor"
    cursor = state.read_text().strip() if state.exists() else "now"
    n = 0
    with out.open("a") as f:
        while True:
            d = get(f"{HORIZON}/liquidity_pools/{POOL}/effects?limit=200&order=desc&cursor={cursor}")
            recs = d["_embedded"]["records"]
            if not recs:
                break
            stop = False
            for r in recs:
                if datetime.fromisoformat(r["created_at"].replace("Z", "+00:00")) < since:
                    stop = True
                    break
                if r["type"] in ("liquidity_pool_trade", "liquidity_pool_deposited", "liquidity_pool_withdrew"):
                    r.pop("_links", None)
                    f.write(json.dumps(r) + "\n")
                    n += 1
            cursor = recs[-1]["paging_token"]
            state.write_text(cursor)
            f.flush()
            if stop:
                break
            if n and n % 5000 < 200:
                print(f"{n} effects, at {recs[-1]['created_at']}", flush=True)
    (RAW / "effects.done").write_text("1")
    print(f"effects done: {n} new", flush=True)


def klines(since, until):
    out = RAW / "binance_xlmusdt_1m.json"
    rows = []
    t = int(since.timestamp() * 1000) - 3_600_000
    end = int(until.timestamp() * 1000)
    while t < end:
        d = get(f"https://api.binance.com/api/v3/klines?symbol=XLMUSDT&interval=1m&startTime={t}&limit=1000")
        if not d:
            break
        rows += [[k[0], float(k[1]), float(k[4])] for k in d]  # open time ms, open, close
        t = d[-1][0] + 60_000
    out.write_text(json.dumps(rows))
    print(f"klines: {len(rows)} minutes", flush=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=14)
    a = ap.parse_args()
    RAW.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    since = now - timedelta(days=a.days)
    (RAW / "window.json").write_text(json.dumps({"since": since.isoformat(), "fetched_at": now.isoformat(), "pool": POOL}))
    klines(since, now + timedelta(minutes=30))
    if not (RAW / "effects.done").exists():
        effects(since)
