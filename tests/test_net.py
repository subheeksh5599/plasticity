"""experiments/net.py: the integer network spec that the contract, the console and the audit match."""
import json
import random
import subprocess
import sys

import pytest

import net
from conftest import NET_WEIGHTS, ROOT, rust_array, rust_const

ZERO = {"size_bps": 0, "dev_bps": 0, "vol_bps": 0, "edge_bps": 0, "trader_trades": 0, "trader_toxic": 0, "away": 0}
OFFSETS = {}
_at = 0
for _name, _bits in net.FIELDS:
    OFFSETS[_name] = (_at, _bits)
    _at += _bits
RATE_AT = _at                              # first toxic-rate bit
DIR_AT = RATE_AT + len(net.RATE_THRESHOLDS)  # first direction bit


def trade(**kw):
    return {**ZERO, **kw}


def field_bits(x, name):
    at, bits = OFFSETS[name]
    return (x >> at) & ((1 << bits) - 1)


def rate_bits(x):
    return (x >> RATE_AT) & ((1 << len(net.RATE_THRESHOLDS)) - 1)


# --- layout and constants shared with the contract -------------------------------------------

def test_input_layout_is_64_bits_and_matches_the_contract():
    widths = dict(net.FIELDS)
    assert net.N_IN == 64 == DIR_AT + net.DIRECTION
    assert [b for _, b in net.FIELDS] == [rust_const(n) for n in ("SIZE_BITS", "DEV_BITS", "VOL_BITS", "EDGE_BITS", "TRADES_BITS")]
    assert widths["size_bps"] == 14 and widths["trader_trades"] == 5
    assert net.RATE_THRESHOLDS == rust_array("RATE_THRESHOLDS")
    assert net.RATE_THRESHOLDS == sorted(net.RATE_THRESHOLDS)
    assert net.WEIGHTS_MATCH


def test_learning_and_fee_constants_match_the_contract():
    for name in ("MARGIN", "STEP", "CLAMP", "BASE_FEE_BPS", "MAX_FEE_BPS"):
        assert getattr(net, name) == rust_const(name), name


def test_weights_json_matches_the_weights_compiled_into_the_contract():
    assert net.L1_POS == rust_array("L1_POS", NET_WEIGHTS)
    assert net.L1_NEG == rust_array("L1_NEG", NET_WEIGHTS)
    assert net.L1_BIAS == rust_array("L1_BIAS", NET_WEIGHTS)
    assert net.L2_POS == rust_array("L2_POS", NET_WEIGHTS)
    assert net.L2_NEG == rust_array("L2_NEG", NET_WEIGHTS)
    assert net.L2_BIAS == rust_array("L2_BIAS", NET_WEIGHTS)
    assert net.OUT_W0 == rust_array("OUT_W0", NET_WEIGHTS)
    assert net.OUT_BIAS0 == rust_const("OUT_BIAS0", NET_WEIGHTS)
    assert (len(net.L1_POS), len(net.L2_POS), len(net.OUT_W0)) == (net.H1, net.H2, net.H2) == (64, 32, 32)
    # a hidden weight is -1, 0 or +1: no input bit is in both masks of a unit
    assert all(p & n == 0 for p, n in zip(net.L1_POS + net.L2_POS, net.L1_NEG + net.L2_NEG))
    assert all(p < 1 << 64 for p in net.L1_POS + net.L1_NEG)
    assert all(p < 1 << 64 for p in net.L2_POS + net.L2_NEG)


# --- encode ------------------------------------------------------------------------------------

@pytest.mark.parametrize("name", [n for n, _ in net.FIELDS])
def test_thermometer_bit_k_is_on_exactly_when_value_reaches_2_pow_k(name):
    at, bits = OFFSETS[name]
    for v in [0, 1, 2, 3, 4, 7, 8, 15, 16, 100, 1023, 1024, 2047, 2048, 4095, 4096, 8191, 8192, 16383]:
        x = net.encode(trade(**{name: v}))
        want = sum(1 << k for k in range(bits) if v >= 1 << k)
        assert field_bits(x, name) == want, v
        # a thermometer: the on bits are a run from the bottom, as many as the value's bit length (capped)
        assert want == (1 << min(bits, v.bit_length())) - 1, v
        # nothing leaks into the other fields; only the direction bit (away=0: toward) is set besides
        assert x & ~(((1 << bits) - 1) << at) == 1 << DIR_AT, v


def test_thermometer_is_monotone_in_every_field():
    rng = random.Random(1)
    for _ in range(2000):
        name = rng.choice([n for n, _ in net.FIELDS])
        a, b = sorted(rng.choice([rng.randrange(64), rng.randrange(20_000), rng.randrange(1 << 32)]) for _ in range(2))
        lo, hi = field_bits(net.encode(trade(**{name: a})), name), field_bits(net.encode(trade(**{name: b})), name)
        assert lo & ~hi == 0, (name, a, b)  # every bit on for a is on for b >= a


@pytest.mark.parametrize("name,bits", net.FIELDS)
def test_thermometer_saturates_at_2_pow_bits_minus_1(name, bits):
    full = (1 << bits) - 1
    assert field_bits(net.encode(trade(**{name: (1 << (bits - 1)) - 1})), name) == full >> 1
    for v in (1 << (bits - 1), 1 << bits, 10 ** 9, (1 << 32) - 1, 1 << 80):
        x = net.encode(trade(**{name: v}))
        assert field_bits(x, name) == full
        assert x < 1 << net.N_IN


def test_encode_accepts_numeric_strings_like_the_json_rows():
    t = {"size_bps": 120, "dev_bps": 250, "vol_bps": 150, "edge_bps": 110, "trader_trades": 20, "trader_toxic": 15, "away": 0}
    assert net.encode({k: str(v) if k != "away" else v for k, v in t.items()}) == net.encode(t)


def test_no_settled_trades_sets_no_rate_bit_whatever_the_toxic_count():
    assert net.toxic_pct(trade(trader_trades=0, trader_toxic=7)) == 0
    assert rate_bits(net.encode(trade(trader_trades=0, trader_toxic=7))) == 0
    assert rate_bits(net.encode(trade(trader_trades=9, trader_toxic=0))) == 0


@pytest.mark.parametrize("th_index,th", list(enumerate(net.RATE_THRESHOLDS)))
def test_toxic_rate_bits_switch_on_at_each_threshold_exactly(th_index, th):
    at = rate_bits(net.encode(trade(trader_trades=100, trader_toxic=th)))
    below = rate_bits(net.encode(trade(trader_trades=100, trader_toxic=th - 1)))
    assert at == (1 << (th_index + 1)) - 1
    assert below == (1 << th_index) - 1


def test_toxic_rate_rounds_down_and_tops_out_at_100_percent():
    assert net.toxic_pct(trade(trader_trades=3, trader_toxic=1)) == 33
    assert rate_bits(net.encode(trade(trader_trades=3, trader_toxic=1))) == 0b11       # 20 and 30
    assert net.toxic_pct(trade(trader_trades=5, trader_toxic=1)) == 20
    assert rate_bits(net.encode(trade(trader_trades=5, trader_toxic=1))) == 0b1
    assert rate_bits(net.encode(trade(trader_trades=7, trader_toxic=7))) == 0b1111111
    # 199/1000 is 19.9%: under the first threshold
    assert rate_bits(net.encode(trade(trader_trades=1000, trader_toxic=199))) == 0


def test_direction_is_one_hot_in_the_top_two_bits():
    toward, away = net.encode(trade(away=0)), net.encode(trade(away=1))
    assert toward == 1 << DIR_AT and away == 1 << (DIR_AT + 1)
    assert net.encode(trade(away=True)) == away and net.encode(trade(away=False)) == toward
    rng = random.Random(2)
    for _ in range(500):
        t = trade(size_bps=rng.randrange(1 << 20), trader_trades=rng.randrange(50), away=rng.randrange(2))
        t["trader_toxic"] = rng.randrange(t["trader_trades"] + 1)
        d = net.encode(t) >> DIR_AT
        assert d == (2 if t["away"] else 1)


def test_committed_mainnet_rows_encode_to_their_stored_x():
    rows = json.loads((ROOT / "training/mainnet/trades.json").read_text())
    assert len(rows) > 10_000
    assert all(net.encode(r["inputs"]) == int(r["x"]) for r in rows)


# --- layer, forward, score ---------------------------------------------------------------------

def test_layer_fires_when_popcount_sum_plus_bias_is_zero_or_more():
    x = 0b1011
    pos, neg = [0b0011, 0b0011, 0b1000, 0], [0b1000, 0b1000, 0b0011, 0]
    # unit 0: 2 - 1 + (-1) = 0 fires; unit 1: 2 - 1 + (-2) = -1 does not;
    # unit 2: 1 - 2 + 1 = 0 fires; unit 3: no inputs, bias 0 fires
    assert net.layer(x, pos, neg, [-1, -2, 1, 0]) == 0b1101
    assert net.layer(0, [1], [0], [-1]) == 0
    assert net.pop(0) == 0 and net.pop((1 << 64) - 1) == 64


def test_forward_is_deterministic_and_in_range():
    rng = random.Random(3)
    for _ in range(300):
        x = rng.getrandbits(64)
        h1, h2 = net.forward(x)
        assert (h1, h2) == net.forward(x)
        assert 0 <= h1 < 1 << net.H1 and 0 <= h2 < 1 << net.H2
        assert h2 == net.layer(h1, net.L2_POS, net.L2_NEG, net.L2_BIAS)


def test_score_adds_or_subtracts_each_weight_by_its_hidden_bit():
    w = [5, -3, 7]
    assert net.score(w, 2, 0b000) == 2 - 5 + 3 - 7
    assert net.score(w, 2, 0b101) == 2 + 5 + 3 + 7
    assert net.score(w, 0, 0b010) == -5 - 3 - 7
    # flipping one hidden bit moves the score by twice that weight
    assert net.score(w, 0, 0b111) - net.score(w, 0, 0b011) == 2 * 7


# --- fee_bps -----------------------------------------------------------------------------------

def test_fee_bps_base_below_zero_halves_and_rounds_down_then_caps():
    for s, fee in [(-10 ** 9, 30), (-1, 30), (0, 30), (1, 30), (2, 31), (3, 31), (60, 60),
                   (1938, 999), (1939, 999), (1940, 1000), (1941, 1000), (10 ** 9, 1000)]:
        assert net.fee_bps(s) == fee, s


def test_fee_bps_is_monotone_and_bounded():
    fees = [net.fee_bps(s) for s in range(-3000, 3000)]
    assert fees == sorted(fees)
    assert min(fees) == net.BASE_FEE_BPS and max(fees) == net.MAX_FEE_BPS


# --- learn -------------------------------------------------------------------------------------

def _w_with_score(target):
    """32 zero weights and a bias so that score == target."""
    return [0] * 32, target


@pytest.mark.parametrize("label", [1, -1])
def test_learn_leaves_everything_alone_once_the_margin_is_met(label):
    w, bias = _w_with_score(label * net.MARGIN)
    w2, b2, changed = net.learn(w, bias, 0, label)
    assert not changed and w2 is w and b2 == bias
    w2, b2, changed = net.learn(w, label * 10 ** 6, 0, label)  # far past the margin
    assert not changed


@pytest.mark.parametrize("label", [1, -1])
def test_learn_steps_when_one_short_of_the_margin(label):
    w, bias = _w_with_score(label * (net.MARGIN - 1))
    w2, b2, changed = net.learn(w, bias, 0, label)
    assert changed and b2 == bias + label


def test_learn_also_steps_when_the_score_has_the_wrong_sign():
    w, bias, h2 = list(net.OUT_W0), 500, 0b1010
    w2, b2, changed = net.learn(w, bias, h2, -1)
    assert changed and b2 == 499


def test_learn_moves_each_weight_one_step_toward_the_label():
    rng = random.Random(4)
    steps = 0
    for _ in range(200):
        w = [rng.randrange(-50, 50) for _ in range(32)]
        h2, label = rng.getrandbits(32), rng.choice([1, -1])
        before = list(w)
        w2, b2, changed = net.learn(w, 0, h2, label)
        if not changed:
            continue
        assert w == before  # the input list is not mutated
        for k in range(32):
            assert w2[k] - w[k] == label * (1 if (h2 >> k) & 1 else -1)
        # every one of the 32 weights and the bias pushes the score by one toward the label
        assert net.score(w2, b2, h2) - net.score(w, 0, h2) == label * 33
        steps += 1
    assert steps > 50


def test_learn_clamps_weights_and_bias_at_plus_minus_2000():
    c = net.CLAMP
    # toxic label with the score held far below the margin by the bias: weights on an on bit go up
    w, bias = [c, -c, c - 1] + [0] * 29, -c
    w2, b2, changed = net.learn(w, bias, 0b001, 1)
    assert changed
    assert w2[0] == c          # already at the clamp, would go to 2001
    assert w2[1] == -c         # off bit, toxic label: would go to -2001
    assert w2[2] == c - 2      # off bit: one step down, inside the range
    assert b2 == -c + 1
    w3, b3, changed = net.learn([-c] * 32, -c, (1 << 32) - 1, -1)  # benign, score -33c: met, no change
    assert not changed and b3 == -c and w3 == [-c] * 32
    w4, b4, changed = net.learn([c] * 32, c, (1 << 32) - 1, -1)  # benign, score at its maximum
    assert changed and w4 == [c - 1] * 32 and b4 == c - 1
    w5, b5, changed = net.learn([c] * 32, c, 0, 1)  # toxic, every bit off: score is c - 32c
    assert changed and w5 == [c - 1] * 32 and b5 == c  # bias already at the clamp


def test_learn_never_leaves_the_clamp_on_a_long_one_sided_run():
    w, bias = [net.CLAMP] * 32, net.CLAMP
    rng = random.Random(5)
    for _ in range(3000):
        w, bias, _ = net.learn(w, bias, rng.getrandbits(32), rng.choice([1, -1]))
        assert all(-net.CLAMP <= v <= net.CLAMP for v in w + [bias])


# --- frozen digest and golden vectors ----------------------------------------------------------

def test_frozen_digest_is_stable_and_equals_the_contracts_hash():
    want = __import__("re").search(r'FROZEN_SHA256: &str = "([0-9a-f]{64})"', NET_WEIGHTS).group(1)
    assert net.frozen_digest() == net.frozen_digest() == want


def test_frozen_digest_changes_with_any_frozen_weight(monkeypatch):
    base = net.frozen_digest()
    monkeypatch.setattr(net, "L2_BIAS", [net.L2_BIAS[0] + 1] + net.L2_BIAS[1:])
    assert net.frozen_digest() != base


def test_xorshift32_is_marsaglias_13_17_5_and_never_hits_zero():
    assert net.xorshift32(1) == 270369
    s = 12345
    for _ in range(10_000):
        s = net.xorshift32(s)
        assert 0 < s < 1 << 32
    assert net.xorshift32(0) == 0


def test_golden_is_reproducible_and_self_consistent():
    g = net.golden()
    assert g == net.golden()
    assert g["n_in"] == 64 and g["frozen_sha256"] == net.frozen_digest() and len(g["steps"]) == 400
    w, bias = list(net.OUT_W0), net.OUT_BIAS0
    for st in g["steps"]:
        assert int(st["x"]) == net.encode(st["t"])
        h1, h2 = net.forward(int(st["x"]))
        assert (str(h1), h2) == (st["h1"], st["h2"])
        assert st["score"] == net.score(w, bias, h2) and st["fee"] == net.fee_bps(st["score"])
        w, bias, changed = net.learn(w, bias, h2, st["label"])
        assert (changed, bias, sum(w)) == (st["changed"], st["bias"], st["w_sum"])
    assert (w, bias) == (g["final_w"], g["final_bias"])
    assert any(s["changed"] for s in g["steps"]) and not all(s["changed"] for s in g["steps"])


def test_golden_cli_prints_the_same_vectors_the_rust_tests_read():
    out = subprocess.run([sys.executable, str(ROOT / "experiments/net.py"), "golden"], capture_output=True, text=True, check=True)
    assert json.loads(out.stdout) == json.loads(json.dumps(net.golden()))
