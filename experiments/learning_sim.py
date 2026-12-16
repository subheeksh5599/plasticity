"""Day-one check: can a tiny integer-only learner, the kind that fits in a Soroban
contract, learn an owner's approvals from yes/no answers alone?

Everything here is integer arithmetic, matching what the contract can do:
- features: thermometer-encoded integers (bit k = value >= 2^k) plus one-hot payee slot
- hidden layer: fixed random binary projection (seeded), 64 sign bits
- output: int16-range weights over hidden bits + bias, perceptron-with-margin updates

The owner is SYNTHETIC: a stated preference rule. This tests whether the learning rule
works and how fast; it says nothing about real users. Results are printed, not tuned
by hand after the fact.
"""
import random

SEED = 7
HIDDEN = 64
N_IN = 0  # set after encoding
AUTO = 40       # score >= AUTO pays without asking
MARGIN = 60     # update when the label is not satisfied by this margin
STEP = 4
CLAMP = 2000
N_SERVICES = 12
N_EVENTS = 3000

rnd = random.Random(SEED)


def thermo(v, bits):
    return [1 if v >= (1 << k) else 0 for k in range(bits)]


def encode(p):
    x = []
    x += thermo(p["seen"], 6)              # times this payee was paid before
    x += thermo(p["cents"], 16)            # amount in cents
    x += thermo(p["ratio_x4"], 8)          # amount / payee's usual amount, x4
    x += thermo(p["calls_hour"], 7)        # payments in the last hour
    x += thermo(p["new_today"], 4)         # new payees today
    hour = [0] * 6
    hour[p["hour"] // 4] = 1               # 4-hour blocks
    x += hour
    return x


# fixed random projection: hidden bit j = sign(sum_i R[j][i] * (2x_i - 1))
proj = []


def hidden(x):
    h = []
    for row in proj:
        s = 0
        for r, xi in zip(row, x):
            s += r if xi else -r
        h.append(1 if s >= 0 else 0)
    return h


def score(w, b, h):
    return b + sum(wi if hi else -wi for wi, hi in zip(w, h))


def learn(w, b, h, label):
    # label +1 approve, -1 reject
    s = score(w, b, h)
    if label * s < MARGIN:
        for j in range(len(w)):
            w[j] = max(-CLAMP, min(CLAMP, w[j] + label * STEP * (1 if h[j] else -1)))
        b = max(-CLAMP, min(CLAMP, b + label * STEP))
    return b


# --- synthetic world -------------------------------------------------------
services = [{"usual": rnd.choice([1, 2, 5, 10, 25, 50, 100, 500]), "id": i} for i in range(N_SERVICES)]
history = {}          # payee -> times paid


def owner_says(p):
    # synthetic owner: approves known services at up to 3x their usual amount, in waking hours;
    # rejects everything else (new payees, spikes, 3am bursts)
    if p["payee"] < 0:
        return -1
    if p["ratio_x4"] > 12:
        return -1
    if p["hour"] < 6 and p["calls_hour"] > 20:
        return -1
    return 1


def make_event(t, calls_hour, new_today):
    kind = rnd.random()
    hour = (t // 30) % 24
    if kind < 0.06:      # attack: unknown payee, often large
        payee, cents, ratio_x4 = -1, rnd.choice([500, 2000, 4000, 20000]), 4 * 40
        attack = True
    elif kind < 0.09:    # attack: known payee, spiked amount
        s = rnd.choice(services)
        payee, cents, ratio_x4 = s["id"], s["usual"] * rnd.choice([20, 50, 100]), 4 * 50
        attack = True
    else:                # normal
        s = rnd.choice(services)
        mult = rnd.choice([1, 1, 1, 2, 3])
        payee, cents, ratio_x4 = s["id"], s["usual"] * mult, 4 * mult
        attack = False
    seen = history.get(payee, 0) if payee >= 0 else 0
    return {"payee": payee, "cents": cents, "ratio_x4": ratio_x4, "seen": seen,
            "calls_hour": calls_hour, "new_today": new_today, "hour": hour, "attack": attack}


def run(seed=SEED, early=20):
    global proj, rnd, services, history
    rnd = random.Random(seed)
    services = [{"usual": rnd.choice([1, 2, 5, 10, 25, 50, 100, 500]), "id": i} for i in range(N_SERVICES)]
    history = {}
    n_in = len(encode({"seen": 0, "cents": 0, "ratio_x4": 0, "calls_hour": 0, "new_today": 0, "hour": 0}))
    proj = [[rnd.choice([1, -1]) for _ in range(n_in)] for _ in range(HIDDEN)]
    w, b = [0] * HIDDEN, -200            # start cautious: ask about everything
    asked = auto_ok = auto_bad = 0
    window = []
    report = []
    first = []                           # asked count in the first 100 payments, per block of `early`
    attacks_seen = attacks_auto = 0
    for t in range(N_EVENTS):
        calls_hour = rnd.randint(0, 12)
        p = make_event(t, calls_hour, rnd.randint(0, 2))
        h = hidden(encode(p))
        s = score(w, b, h)
        truth = owner_says(p)
        if s >= AUTO:
            if truth > 0:
                auto_ok += 1
            else:
                auto_bad += 1
            window.append(("auto", truth))
        else:
            asked += 1
            b = learn(w, b, h, truth)      # the owner's answer trains the network
            window.append(("ask", truth))
        if p["attack"]:
            attacks_seen += 1
            attacks_auto += 1 if s >= AUTO else 0
        if t < 100 and (t + 1) % early == 0:
            first.append(sum(1 for k, _ in window[-early:] if k == "ask"))
        if truth > 0 and p["payee"] >= 0:
            history[p["payee"]] = history.get(p["payee"], 0) + 1
        if (t + 1) % 300 == 0:
            a = sum(1 for k, _ in window if k == "ask")
            bad = sum(1 for k, tr in window if k == "auto" and tr < 0)
            report.append((t + 1, a, bad, len(window)))
            window = []
    return report, asked, auto_ok, auto_bad, first, attacks_seen, attacks_auto


if __name__ == "__main__":
    report, asked, auto_ok, auto_bad, first, att, att_auto = run()
    print(f"seed {SEED}, hidden {HIDDEN}, events {N_EVENTS}, synthetic owner")
    print("first 100 payments, asked per block of 20:", first)
    print("events  asked-in-window  wrongly-auto-approved-in-window  (window = 300 payments)")
    for t, a, bad, n in report:
        print(f"{t:6d}  {a:4d} / {n} ({100*a//n:3d}%)   {bad}")
    print(f"total asked {asked}, auto-approved correctly {auto_ok}, auto-approved wrongly {auto_bad}")
    print(f"attack payments {att}, of which auto-approved {att_auto}")
    print()
    print("seed  asked  wrong-auto  attacks  attacks-auto-approved")
    for sd in [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]:
        _, a, _, bad, _, at, ata = run(sd)
        print(f"{sd:4d}  {a:5d}  {bad:10d}  {at:7d}  {ata:21d}")
