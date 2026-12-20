"""training/mainnet/side_fee.py: pool 10's side-rate fee study and its integer decay."""
import json
import random

import pytest

import side_fee as S
from conftest import ROOT, rust_array, rust_const

H = rust_const("SIDE_HALF_LIFE")
FP = S.FP
EVIDENCE = ROOT / "evidence/pool10/mainnet-replay.json"


def test_fixed_point_and_halving_table_match_the_contract():
    assert FP == rust_const("SIDE_ONE")
    assert S.HALVES == rust_array("SIDE_HALVES")
    assert S.HALVES[0] == FP and S.HALVES[-1] == FP // 2
    for i, v in enumerate(S.HALVES):
        assert abs(v / FP - 2 ** (-i / 8)) < 1e-6


# --- decay -------------------------------------------------------------------------------------

def test_zero_ledgers_is_the_identity():
    for v in (0, 1, 7, FP, 123_456_789, 1 << 60, 1 << 100):
        assert S.decay(v, 0, H) == v


def test_one_half_life_halves_and_whole_half_lives_shift():
    assert S.decay(FP, H, H) == FP // 2
    assert S.decay(8 * FP, 3 * H, H) == FP
    for v in (1, 3, 999_999, 10 ** 15):
        for k in range(5):
            assert S.decay(v, k * H, H) == v >> k
    # the same examples the contract's own test checks
    assert S.decay(FP, H // 2, H) == 707_107
    assert S.decay(FP, 2 ** 32 - 1, H) == 0


def test_64_or_more_half_lives_give_zero_even_for_huge_counts():
    assert S.decay(1 << 200, 64 * H, H) == 0
    assert S.decay(1 << 200, 1000 * H, H) == 0
    assert S.decay(1 << 200, 64 * H - 1, H) > 0  # 63.99 half-lives still leaves something of 2^200


def test_decay_is_monotone_non_increasing_in_time_and_non_decreasing_in_value():
    for v in (FP, 37 * FP + 12_345, 10 ** 13):
        prev = v
        for dl in range(0, 20 * H, 97):
            d = S.decay(v, dl, H)
            assert 0 <= d <= prev, (v, dl)
            prev = d
    rng = random.Random(8)
    for _ in range(2000):
        a, b, dl = sorted([rng.randrange(1 << 50), rng.randrange(1 << 50)]) + [rng.randrange(30 * H)]
        assert S.decay(a, dl, H) <= S.decay(b, dl, H)


def test_decay_tracks_the_real_exponential():
    """Linear steps between eighths of a half-life sit slightly above the curve (it is convex),
    by under 0.1%."""
    v = 10 ** 15
    for dl in list(range(0, 30 * H, 53)) + [H // 16, H // 8 + H // 16]:
        exact = v * 2 ** (-dl / H)
        rel = (S.decay(v, dl, H) - exact) / exact
        assert -1e-6 < rel < 1e-3, (dl, rel)


def test_decay_works_for_other_half_lives():
    for h in (1, 8, 3600, 17280):
        assert S.decay(FP, h, h) == FP // 2 and S.decay(FP, 0, h) == FP
        assert S.decay(FP, 64 * h, h) == 0


# --- side_rate_hits ----------------------------------------------------------------------------

def test_side_rate_hits_at_its_exact_boundary():
    # (tox + 1) / (n + 2) >= 60%: with n = 3 trades, (tox + 1) / 5 >= 0.6 needs tox = 2 trades
    assert S.side_rate_hits(2 * FP, 3 * FP, 60)
    assert not S.side_rate_hits(2 * FP - 1, 3 * FP, 60)
    assert S.side_rate_hits(3 * FP, 3 * FP, 80) and not S.side_rate_hits(3 * FP - 1, 3 * FP, 80)


def test_a_side_with_no_history_counts_as_50_percent():
    assert S.side_rate_hits(0, 0, 50) and not S.side_rate_hits(0, 0, 51)
    assert not S.side_rate_hits(0, 0, rust_const("SIDE_THETA_PCT"))
    assert S.side_rate_hits(0, 0, 0)


def test_side_rate_hits_matches_the_float_rate_away_from_the_boundary():
    rng = random.Random(9)
    for _ in range(5000):
        n = rng.randrange(1, 100 * FP)
        tox, th = rng.randrange(n + 1), rng.randrange(101)
        rate = 100 * (tox + FP) / (n + 2 * FP)
        if abs(rate - th) > 1e-6:
            assert S.side_rate_hits(tox, n, th) == (rate >= th)


# --- side_counts -------------------------------------------------------------------------------

def _row(t, a_in, label, effect):
    return {"t": t, "a_in": a_in, "label": label, "effect": effect}


def test_side_counts_see_a_trade_only_once_it_has_settled():
    rows = [_row(1000, True, 1, "a"), _row(1000 + S.SETTLE_S - 1, True, -1, "b"), _row(1000 + S.SETTLE_S, True, -1, "c")]
    c = S.side_counts(rows, H)
    assert c["a"] == (0, 0)
    assert c["b"] == (0, 0)                    # one second before the first trade settles
    assert c["c"] == (FP, FP)                  # settled at exactly this time: one toxic of one


def test_side_counts_keep_the_two_sides_apart():
    # each later trade arrives in the same ledger as the earlier one settles, so nothing decays
    rows = [_row(0, True, 1, "a"), _row(10, False, -1, "b"), _row(S.SETTLE_S, True, -1, "c"), _row(10 + S.SETTLE_S, False, 1, "d")]
    c = S.side_counts(rows, H)
    assert c["c"] == (FP, FP)                  # only "a" on its side
    assert c["d"] == (0, FP)                   # only "b" on its side, benign


def test_side_counts_decay_with_the_ledgers_since_the_last_settle():
    t0 = 0
    rows = [_row(t0, True, 1, "a"), _row(t0 + S.SETTLE_S + H * S.LEDGER_S, True, 1, "b")]
    c = S.side_counts(rows, H)
    # "a" settles at ledger 60; "b" arrives one half-life of ledgers later
    assert c["b"] == (FP // 2, FP // 2)


# --- split -------------------------------------------------------------------------------------

def test_split_on_a_hand_worked_example():
    rs = [{"usd": 1000.0, "label": 1, "pool_pnl_usd": -2.0}, {"usd": 3000.0, "label": -1, "pool_pnl_usd": 1.0}]
    out = S.split(rs, [50, 10])
    assert out["trades"] == 2 and out["charged_share"] == 1.0
    assert out["from_toxic_usd"] == pytest.approx(5.0) and out["from_benign_usd"] == pytest.approx(3.0)
    assert out["pool_lost_to_toxic_usd"] == 2.0 and out["recovered_pct"] == pytest.approx(250.0)
    assert out["toxic_extra_bps"] == pytest.approx(50.0) and out["benign_extra_bps"] == pytest.approx(10.0)
    assert out["flat_rise_from_benign_usd"] == pytest.approx(8.0 * 3000 / 4000)
    assert out["benign_pays_less_than_flat_pct"] == pytest.approx(100 * (1 - 3.0 / 6.0))


def test_split_with_no_extra_fee_reports_no_saving_instead_of_dividing_by_zero():
    rs = [{"usd": 10.0, "label": 1, "pool_pnl_usd": -1.0}, {"usd": 10.0, "label": -1, "pool_pnl_usd": 0.0}]
    out = S.split(rs, [0, 0])
    assert out["charged_share"] == 0.0 and out["recovered_pct"] == 0.0
    assert out["benign_pays_less_than_flat_pct"] == 0.0


# --- the committed evidence --------------------------------------------------------------------

def test_evidence_rule_matches_the_contract_constants():
    rule = json.loads(EVIDENCE.read_text())["rule"]
    assert rule["half_life_ledgers"] == rust_const("SIDE_HALF_LIFE")
    assert rule["theta_pct"] == rust_const("SIDE_THETA_PCT")
    assert rule["min_score"] == rust_const("SIDE_MIN_SCORE")
    assert rule["surcharge_bps"] == rust_const("SIDE_SURCHARGE_BPS")
    assert rule["base_bps"] == rust_const("BASE_FEE_BPS")
    assert rule["half_life_hours"] * 3600 // rule["ledger_seconds"] == rule["half_life_ledgers"]


def test_test_days_side_fee_totals_reproduce_from_the_rule(mainnet_split):
    fit, val, test = mainnet_split
    rule = json.loads(EVIDENCE.read_text())["rule"]
    counts = S.side_counts(sorted(fit + val + test, key=lambda r: r["t"]), rule["half_life_ledgers"])
    mask = S.surcharged(test, counts, rule["theta_pct"], rule["min_score"])
    got = S.split(test, rule["surcharge_bps"] * mask)
    want = json.loads(EVIDENCE.read_text())["test"]["side_fee"]
    assert got["trades"] == want["trades"] == 4394
    for k, v in want.items():
        assert got[k] == pytest.approx(v, rel=1e-12, abs=1e-12), k


def test_rerunning_the_study_reproduces_the_whole_evidence_file(mainnet_split, monkeypatch, tmp_path, capsys):
    """main() picks every constant on validation again (asserting each equals contracts/net) and
    writes the file under ROOT, which is pointed at a temporary directory here."""
    monkeypatch.setattr(S, "ROOT", tmp_path)
    monkeypatch.setattr(S, "load", lambda: mainnet_split)
    monkeypatch.setattr("sys.argv", ["side_fee.py"])
    S.main()
    got = json.loads((tmp_path / "evidence/pool10/mainnet-replay.json").read_text())
    want = json.loads(EVIDENCE.read_text())
    assert _close(got, want)
    assert "half-life 12 h, theta 60%, score >= 0, surcharge 55 bps" in capsys.readouterr().out


def _close(a, b, path="$"):
    """Deep equality with float tolerance (summation order is fixed, so this is near exact)."""
    if isinstance(a, dict):
        assert set(a) == set(b), path
        return all(_close(a[k], b[k], f"{path}.{k}") for k in a)
    if isinstance(a, float) or isinstance(b, float):
        assert a == pytest.approx(b, rel=1e-12, abs=1e-12), path
        return True
    assert a == b, path
    return True


def test_test_by_day_adds_up_to_the_test_totals():
    ev = json.loads(EVIDENCE.read_text())
    days = ev["test_by_day"].values()
    assert sum(d["trades"] for d in days) == ev["test"]["side_fee"]["trades"]
    for k in ("from_benign_usd", "from_toxic_usd", "pool_lost_to_toxic_usd"):
        assert sum(d[k] for d in days) == pytest.approx(ev["test"]["side_fee"][k], rel=1e-9), k
