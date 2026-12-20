"""training/mainnet/surcharge_pool.py (pool 9) and fee_rules.py (the shared split and helpers)."""
import json

import numpy as np
import pytest

import fee_rules as F
import net
import surcharge_pool as P
from conftest import ROOT, rust_const

EVIDENCE = ROOT / "evidence/pool9/mainnet-replay.json"


def test_pool9_constants_come_from_the_contract():
    assert (P.BASE, P.MAX, P.THR, P.EXTRA) == (rust_const("BASE_FEE_BPS"), rust_const("MAX_FEE_BPS"),
                                               rust_const("SURCHARGE_SCORE"), rust_const("SURCHARGE_BPS"))
    assert (P.BASE, P.THR, P.EXTRA) == (30, 28, 70)


def test_pool9_surcharge_switches_on_at_score_28():
    assert P.surcharge(27) == 30 and P.surcharge(28) == 100 and P.surcharge(29) == 100
    assert P.surcharge(-10 ** 6) == 30 and P.surcharge(10 ** 6) == 100
    assert P.surcharge(27, thr=27) == 100  # the threshold argument is what the validation sweep varies


def test_pool8_curve_in_the_study_is_the_spec_fee():
    for s in range(-500, 2500):
        assert P.current(s) == net.fee_bps(s)


def test_split_on_a_hand_worked_example():
    rs = [{"score": 40, "usd": 1000.0, "label": 1}, {"score": 0, "usd": 1000.0, "label": -1},
          {"score": 30, "usd": 2000.0, "label": -1}]
    out = P.split(rs, P.surcharge)
    # 70 bps on the two trades scored >= 28: $7 toxic, $14 benign
    assert out["from_toxic_usd"] == pytest.approx(7.0) and out["from_benign_usd"] == pytest.approx(14.0)
    assert out["avg_extra_bps"] == pytest.approx(21.0 / 4000 * 1e4)
    assert out["flat_rise_from_benign_usd"] == pytest.approx(21.0 * 3000 / 4000)
    assert out["benign_pays_less_than_flat_pct"] == pytest.approx(100 * (1 - 14.0 / 15.75))


def test_auc_perfect_reversed_and_tied():
    y = np.array([0, 0, 1, 1], dtype=float)
    assert F.auc(np.array([0.1, 0.2, 0.3, 0.4]), y) == 1.0
    assert F.auc(np.array([0.4, 0.3, 0.2, 0.1]), y) == 0.0
    assert F.auc(np.array([0.1, 0.4, 0.2, 0.3]), y) == pytest.approx(0.5)


def test_fee_rules_surcharge_charges_scores_at_or_above_the_threshold():
    rs = [{"score": 27, "usd": 100.0, "label": 1, "pool_pnl_usd": -1.0},
          {"score": 28, "usd": 100.0, "label": 1, "pool_pnl_usd": -1.0},
          {"score": 50, "usd": 200.0, "label": -1, "pool_pnl_usd": 0.5}]
    out = F.surcharge(rs, 28, 70)
    assert out["charged"] == pytest.approx(2 / 3)
    assert out["from_toxic"] == pytest.approx(0.7) and out["from_benign"] == pytest.approx(1.4)
    assert out["toxic_loss"] == 2.0 and out["flat_bps"] == pytest.approx(2.1 / 400 * 1e4)
    assert F.labels(rs).tolist() == [1.0, 1.0, 0.0]


def test_split_is_by_time_last_4_days_test_then_80_20(mainnet_split):
    fit, val, test = mainnet_split
    assert len(fit) + len(val) + len(test) == len(json.loads((ROOT / "training/mainnet/trades.json").read_text()))
    assert len(test) == 4394 == json.loads((ROOT / "experiments/weights.json").read_text())["report"]["data"]["test_mainnet"]
    assert len(fit) == int((len(fit) + len(val)) * 0.8)
    assert max(r["t"] for r in fit) <= min(r["t"] for r in val)
    assert max(r["t"] for r in val) < min(r["t"] for r in test)
    assert test[-1]["t"] - test[0]["t"] < 4 * 86400
    for rs in (fit, val, test):
        assert [r["t"] for r in rs] == sorted(r["t"] for r in rs)


def test_each_rows_score_is_the_deployed_networks(mainnet_split):
    for r in mainnet_split[2][:500]:
        _, h2 = net.forward(int(r["x"]))
        assert r["score"] == net.score(net.OUT_W0, net.OUT_BIAS0, h2)


def test_rerunning_the_pool9_study_reproduces_its_evidence(mainnet_split, monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(P, "ROOT", tmp_path)
    monkeypatch.setattr(P, "load", lambda: mainnet_split)
    P.main()  # also asserts that validation picks the contract's SURCHARGE_SCORE
    got = json.loads((tmp_path / "evidence/pool9/mainnet-replay.json").read_text())
    want = json.loads(EVIDENCE.read_text())
    assert got["curve"] == want["curve"]
    assert got["curve"]["threshold"] == rust_const("SURCHARGE_SCORE")
    for part in ("validation", "test"):
        for k, v in want[part].items():
            if isinstance(v, dict):
                for kk, vv in v.items():
                    assert got[part][k][kk] == pytest.approx(vv, rel=1e-12), (part, k, kk)
            else:
                assert got[part][k] == pytest.approx(v, rel=1e-12), (part, k)
    assert "surcharge applies to" in capsys.readouterr().out
