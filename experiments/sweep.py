"""Sweep the learner's knobs over 10 seeds. Reports mean asked% and attack leak%."""
import random, sys
sys.path.insert(0, __file__.rsplit("/", 1)[0])
import learning_sim as L


def run(seed, step, auto, margin, audit_pct):
    L.STEP, L.AUTO, L.MARGIN = step, auto, margin
    L.rnd = random.Random(seed)
    L.services = [{"usual": L.rnd.choice([1, 2, 5, 10, 25, 50, 100, 500]), "id": i} for i in range(L.N_SERVICES)]
    L.history = {}
    n_in = len(L.encode({"seen": 0, "cents": 0, "ratio_x4": 0, "calls_hour": 0, "new_today": 0, "hour": 0}))
    L.proj = [[L.rnd.choice([1, -1]) for _ in range(n_in)] for _ in range(L.HIDDEN)]
    audit = random.Random(seed * 1000 + 1)
    w, b = [0] * L.HIDDEN, -200
    asked = att = leak = 0
    for t in range(L.N_EVENTS):
        p = L.make_event(t, L.rnd.randint(0, 12), L.rnd.randint(0, 2))
        h = L.hidden(L.encode(p))
        s = L.score(w, b, h)
        truth = L.owner_says(p)
        auto_ok = s >= auto and audit.randrange(100) >= audit_pct
        if p["attack"]:
            att += 1
            leak += 1 if auto_ok else 0
        if not auto_ok:
            asked += 1
            b = L.learn(w, b, h, truth)
        if truth > 0 and p["payee"] >= 0:
            L.history[p["payee"]] = L.history.get(p["payee"], 0) + 1
    return asked, att, leak


print("step auto margin audit%  asked%  leak%  worst-seed-leak%")
for step in [4, 1]:
    for auto in [40, 200]:
        for margin in [60, 300]:
            for audit_pct in [0, 3]:
                A = T = K = 0
                worst = 0.0
                for sd in range(1, 11):
                    a, t, k = run(sd, step, auto, margin, audit_pct)
                    A += a; T += t; K += k
                    worst = max(worst, 100 * k / t)
                print(f"{step:4d} {auto:4d} {margin:6d} {audit_pct:6d}  {100*A/(10*L.N_EVENTS):5.1f}  {100*K/T:5.2f}  {worst:5.2f}")
