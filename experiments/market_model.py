"""Developer check, not evidence: compare network designs in a local model of the testnet market.

Mirrors agents/src/run.ts: a constant-product XLM/USD pool, an oracle that random-walks and
updates every 60 ledgers, three noise traders, an arbitrage agent that quotes and only trades
when the fee leaves a profit, and settles 60 ledgers later labelled by the oracle price.
"""
import random
import sys

sys.path.insert(0, __file__.rsplit("/", 1)[0])
import net  # noqa: E402

H = net.HIDDEN


def run(design, step, bias0, seed, ledgers=6000, vol=0.003):
    rnd = random.Random(seed)
    orc = random.Random(seed * 7919 + 1)  # oracle path: identical across designs
    ra, rb = 5000.0, 575.0
    oracle = rb / ra
    wh, wx, b = [0] * H, [0] * net.N_IN, bias0
    pending, stats, out = [], {}, []
    cp = (rb / ra, 0)

    def inputs(trader, a_in, amt):
        p = rb / ra
        r_in, r_out = (ra, rb) if a_in else (rb, ra)
        gross = r_out * amt / (r_in + amt)
        ra2, rb2 = (ra + amt, rb - gross) if a_in else (ra - gross, rb + amt)
        vin, vout = (amt * oracle, gross) if a_in else (amt, gross * oracle)
        st = stats.get(trader, [0, 0])
        return {"size_bps": int(amt * 1e4 / r_in), "dev_bps": int(abs(p - oracle) * 1e4 / oracle),
                "vol_bps": int(abs(p - cp[0]) * 1e4 / cp[0]), "edge_bps": int(max(0, vout - vin) * 1e4 / vin),
                "trader_trades": st[0], "trader_toxic": st[1], "away": abs(rb2 / ra2 - oracle) > abs(p - oracle)}

    def score(x, h):
        s = b
        if design == "fixed":
            return s
        if design in ("deep", "wide+deep"):
            s += sum(w if hj else -w for w, hj in zip(wh, h))
        if design in ("wide", "wide+deep"):
            s += sum(w for w, xi in zip(wx, x) if xi)
        return s

    for L in range(ledgers):
        if L % 60 == 0 and L:
            oracle *= 1 + orc.gauss(0, vol)
        if L % 12 == 0:
            cp = (rb / ra, L)
        traders = []
        if rnd.random() < 3 / 9:  # noise: ~ every 45 s each, 3 of them, 5 s ledgers
            traders.append(("noise%d" % rnd.randrange(3), None))
        if L % 2 == 0:
            traders.append(("arb", None))
        for who, _ in traders:
            p = rb / ra
            if who == "arb":
                dev = abs(p - oracle) / oracle
                if dev < 0.0035:
                    continue
                k = ra * rb
                ra_t = (k / oracle) ** 0.5
                a_in = ra_t > ra
                amt = 0.8 * ((ra_t - ra) if a_in else (k / ra_t - rb))
            else:
                a_in = rnd.random() < 0.5
                xlm = rnd.uniform(5, 80)
                amt = xlm if a_in else xlm * oracle
            t = inputs(who, a_in, amt)
            x = net.encode(t)
            h = net.hidden(x)
            s = score(x, h)
            fee = net.fee_bps(s)
            r_in, r_out = (ra, rb) if a_in else (rb, ra)
            ain = amt * (1 - fee / 1e4)
            got = r_out * ain / (r_in + ain)
            profit = (got - amt * oracle) if a_in else (got * oracle - amt)
            if who == "arb" and profit <= 0:
                out.append((who, fee, None, True))
                continue
            if a_in:
                ra, rb = ra + amt, rb - got
            else:
                ra, rb = ra - got, rb + amt
            pending.append((L, who, a_in, amt, got, x, h, fee))
        while pending and pending[0][0] <= L - 60:
            _, who, a_in, amt, got, x, h, fee = pending.pop(0)
            pnl = (amt * oracle - got) if a_in else (amt - got * oracle)
            lab = 1 if pnl < 0 else -1
            st = stats.setdefault(who, [0, 0])
            st[0] += 1
            st[1] += lab == 1
            out.append((who, fee, lab, False))
            sc = score(x, h)
            if lab * sc < net.MARGIN:
                if design in ("deep", "wide+deep"):
                    wh = [max(-net.CLAMP, min(net.CLAMP, w + lab * step * (1 if hj else -1))) for w, hj in zip(wh, h)]
                if design in ("wide", "wide+deep"):
                    wx = [max(-net.CLAMP, min(net.CLAMP, w + lab * step * xi)) for w, xi in zip(wx, x)]
                b = max(-net.CLAMP, min(net.CLAMP, b + lab * step))
    value0 = 5000.0 * (575.0 / 5000.0) + 575.0
    lp = (ra * oracle + rb) - value0 * (oracle / (575.0 / 5000.0) + 1) / 2  # vs holding the seed
    late = out[len(out) // 2:]
    avg = lambda xs: sum(xs) / max(1, len(xs))
    return (avg([f for _, f, l, _ in late if l == 1]), avg([f for _, f, l, _ in late if l == -1]),
            avg([f for w, f, l, p in late if w.startswith("noise")]), sum(1 for *_, p in late if p), lp)


if __name__ == "__main__":
    print("design      step bias0 | late fee: toxic benign noise | arb passes | LP vs holding (USD)   (mean of 8 seeds)")
    for design, step, bias0 in [("fixed", 0, -300), ("deep", 16, -300), ("deep", 4, -300), ("deep", 1, -300),
                                ("wide", 4, -300), ("wide", 8, -300), ("wide", 16, -300),
                                ("wide+deep", 4, -300), ("wide+deep", 1, -300)]:
        rs = [run(design, step, bias0, s) for s in range(8)]
        m = [sum(r[i] for r in rs) / len(rs) for i in range(5)]
        print(f"{design:10} {step:5} {bias0:5} | {m[0]:6.0f} {m[1]:6.0f} {m[2]:6.0f} | {m[3]:5.0f} | {m[4]:8.2f}")
