"""Fetch the rest of the mainnet window in parallel ledger ranges (Horizon paging cursors encode
the ledger: cursor = ledger << 32), so 14 days take minutes instead of a day.

    python3 training/mainnet/fetch_parallel.py --workers 8     resumable; writes raw/effects_part*.jsonl
"""
import argparse
import json
import threading
import time
from datetime import datetime
from pathlib import Path

from fetch import HORIZON, POOL, RAW, get

LEDGERS_PER_DAY = 17_280


def worker(i, top, bottom, since):
    out = RAW / f"effects_part{i}.jsonl"
    state = RAW / f"effects_part{i}.cursor"
    if (RAW / f"effects_part{i}.done").exists():
        return
    cursor = state.read_text().strip() if state.exists() else str(top << 32)
    n = 0
    with out.open("a") as f:
        while True:
            d = get(f"{HORIZON}/liquidity_pools/{POOL}/effects?limit=200&order=desc&cursor={cursor}")
            recs = d["_embedded"]["records"]
            if not recs:
                break
            done = False
            for r in recs:
                ledger = int(r["paging_token"].split("-")[0]) >> 32
                if ledger < bottom or datetime.fromisoformat(r["created_at"].replace("Z", "+00:00")) < since:
                    done = True
                    break
                if r["type"] in ("liquidity_pool_trade", "liquidity_pool_deposited", "liquidity_pool_withdrew"):
                    r.pop("_links", None)
                    f.write(json.dumps(r) + "\n")
                    n += 1
            cursor = recs[-1]["paging_token"]
            state.write_text(cursor)
            f.flush()
            if done:
                break
    (RAW / f"effects_part{i}.done").write_text("1")
    print(f"part {i} done: {n} effects", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workers", type=int, default=8)
    a = ap.parse_args()
    window = json.loads((RAW / "window.json").read_text())
    since = datetime.fromisoformat(window["since"])
    plan_file = RAW / "parallel_plan.json"
    if plan_file.exists():
        plan = json.loads(plan_file.read_text())
    else:
        # start where the serial fetch stopped, end at the window start
        top = int((RAW / "effects.cursor").read_text().split("-")[0]) >> 32
        days_left = (datetime.fromisoformat(json.loads(json.dumps(window))["fetched_at"]).timestamp() - since.timestamp()) / 86400
        bottom = top - int(days_left * LEDGERS_PER_DAY)  # generous: the time check stops each worker too
        step = (top - bottom) // a.workers + 1
        plan = [[top - k * step, max(bottom, top - (k + 1) * step)] for k in range(a.workers)]
        plan_file.write_text(json.dumps(plan))
    print("plan", plan, flush=True)
    threads = [threading.Thread(target=worker, args=(i, t, b, since)) for i, (t, b) in enumerate(plan)]
    for t in threads:
        t.start()
        time.sleep(0.5)
    for t in threads:
        t.join()
    (RAW / "effects.done").write_text("1")
    print("all parts done", flush=True)


if __name__ == "__main__":
    main()
