"""experiments/fuzz.py: the fresh random cases `cargo test -p plasticity-net fuzz_` checks against."""
import importlib.util
import random
import sys

import fuzz
import net
import side_fee
from conftest import ROOT, rust_const

STEP_KEYS = {"t", "x", "h1", "h2", "score", "fee", "surcharge_fee", "side", "side_hit", "side_fee", "label", "changed", "bias", "w"}


def test_output_has_one_case_and_one_decay_row_per_step():
    out = fuzz.main(11, 120)
    assert out["seed"] == 11
    assert len(out["steps"]) == 120 and len(out["decay"]) == 120
    assert all(set(st) == STEP_KEYS for st in out["steps"])
    assert all(len(d) == 3 and isinstance(d[0], str) and isinstance(d[2], str) for d in out["decay"])
    assert out["final_w"] == out["steps"][-1]["w"] and out["final_bias"] == out["steps"][-1]["bias"]


def test_same_seed_same_cases_and_different_seeds_differ():
    assert fuzz.main(42, 200) == fuzz.main(42, 200)
    a, b = fuzz.main(42, 200), fuzz.main(43, 200)
    assert a["steps"] != b["steps"] and a["decay"] != b["decay"]


def test_seed_is_taken_mod_2_pow_32_and_zero_becomes_one():
    # xorshift32 is stuck at 0 from 0, so seed 0 must not start there
    strip = lambda o: {k: v for k, v in o.items() if k != "seed"}
    assert strip(fuzz.main(0, 50)) == strip(fuzz.main(1, 50))
    assert strip(fuzz.main(1 << 32, 50)) == strip(fuzz.main(1, 50))
    assert strip(fuzz.main((1 << 32) + 5, 50)) == strip(fuzz.main(5, 50))


def test_every_case_follows_the_spec_and_the_three_fee_rules():
    sur_score, sur_bps = rust_const("SURCHARGE_SCORE"), rust_const("SURCHARGE_BPS")
    min_score, side_bps, theta = rust_const("SIDE_MIN_SCORE"), rust_const("SIDE_SURCHARGE_BPS"), rust_const("SIDE_THETA_PCT")
    out = fuzz.main(7, 600)
    w, bias = list(net.OUT_W0), net.OUT_BIAS0
    labels = set()
    for st in out["steps"]:
        x = net.encode(st["t"])
        assert str(x) == st["x"] and x < 1 << 64
        h1, h2 = net.forward(x)
        assert (str(h1), h2) == (st["h1"], st["h2"])
        assert st["score"] == net.score(w, bias, h2) and st["fee"] == net.fee_bps(st["score"])
        assert st["surcharge_fee"] == (30 + sur_bps if st["score"] >= sur_score else 30)
        tox, n = st["side"]
        assert 0 <= tox <= n
        assert st["side_hit"] == side_fee.side_rate_hits(tox, n, theta)
        assert st["side_fee"] == (30 + side_bps if st["side_hit"] and st["score"] >= min_score else 30)
        w, bias, changed = net.learn(w, bias, h2, st["label"])
        assert (w, bias, changed) == (st["w"], st["bias"], st["changed"])
        assert all(-net.CLAMP <= v <= net.CLAMP for v in w + [bias])
        labels.add(st["label"])
    assert labels == {1, -1}


def test_inputs_reach_every_thermometer_top_bit():
    """The generator is meant to saturate every field: with a few hundred cases each field's top
    bit is on somewhere."""
    seen = 0
    for st in fuzz.main(3, 400)["steps"]:
        seen |= int(st["x"])
    assert seen == (1 << 64) - 1


def test_decay_rows_match_the_study_and_the_contract_half_life():
    half = rust_const("SIDE_HALF_LIFE")
    for v, dl, got in fuzz.main(9, 300)["decay"]:
        assert int(got) == side_fee.decay(int(v), dl, half)


def test_with_numpy_fuzz_uses_the_studys_own_functions():
    assert fuzz.decay is side_fee.decay and fuzz.side_rate_hits is side_fee.side_rate_hits


def _fuzz_without_side_fee(monkeypatch):
    """Load fuzz.py as if numpy (and so side_fee) were missing, to get its own copies."""
    monkeypatch.setitem(sys.modules, "side_fee", None)  # makes `import side_fee` raise ImportError
    spec = importlib.util.spec_from_file_location("fuzz_fallback", ROOT / "experiments/fuzz.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_fallback_copy_of_decay_and_side_rate_hits_equals_the_studys(monkeypatch):
    fb = _fuzz_without_side_fee(monkeypatch)
    assert fb.decay is not side_fee.decay and fb.HALVES == side_fee.HALVES and fb.FP == side_fee.FP
    rng = random.Random(6)
    for h in (1, 7, 8, 8640, 3 * 8640, 12345):
        for _ in range(2000):
            v = rng.choice([0, 1, rng.randrange(1 << 20), rng.randrange(1 << 51), rng.randrange(1 << 90)])
            dl = rng.choice([0, h - 1, h, rng.randrange(h), rng.randrange(10 * h), rng.randrange(1 << 32), 64 * h - 1, 64 * h])
            assert fb.decay(v, dl, h) == side_fee.decay(v, dl, h), (v, dl, h)
    for _ in range(5000):
        n = rng.randrange(50 * side_fee.FP)
        tox, th = rng.randrange(n + 1), rng.randrange(101)
        assert fb.side_rate_hits(tox, n, th) == side_fee.side_rate_hits(tox, n, th)
    # and the whole fuzz output is the same either way
    assert fb.main(21, 150) == fuzz.main(21, 150)
