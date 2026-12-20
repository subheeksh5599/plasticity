"""training/chat: the chatbot transformer spec (model.py), its tokenizer and check.py's replay of
the committed weights. Everything here needs only numpy; training needs torch and is skipped
without it."""
import hashlib
import json
import re

import numpy as np
import pytest

import check
import model as M
import tokenizer as T
from conftest import ROOT

WEIGHTS = ROOT / "contracts/chat-model/src/weights.bin"


@pytest.fixture(scope="module")
def weights():
    return check.load(str(WEIGHTS))


@pytest.fixture(scope="module")
def tok():
    return T.Tokenizer(json.loads((ROOT / "dashboard/src/lib/chat-vocab.json").read_text())["merges"])


def test_weights_file_is_exactly_the_shapes_and_its_hash_is_in_meta_rs(weights):
    W, sha = weights
    meta = (ROOT / "contracts/chat-model/src/meta.rs").read_text()
    assert re.search(r'WEIGHTS_SHA256: &str = "([0-9a-f]+)"', meta).group(1) == sha
    assert sha == hashlib.sha256(WEIGHTS.read_bytes()).hexdigest()
    assert W["E"].shape == (T.VOCAB, M.D) and W["P"].shape == (M.CTX, M.D) and W["head"].shape == (M.D, T.VOCAB)
    assert W["l0.wup"].shape == (M.D, M.FF) and W["l1.wdown"].shape == (M.FF, M.D)
    assert W["bhead"].shape == (T.VOCAB,)
    assert all(np.abs(W[n]).max() <= 128 for n, _, _ in M.SHAPES)  # int8


def test_shift_to_127_uses_the_smallest_shift():
    v = np.array([127, -127, 5], dtype=np.int64)
    assert M.shift_to_127(v).tolist() == [127, -127, 5]                     # already fits: no shift
    assert M.shift_to_127(np.array([128, 3], dtype=np.int64)).tolist() == [64, 1]
    assert M.shift_to_127(np.array([255, -255], dtype=np.int64)).tolist() == [127, -127]  # -255 >> 1 is -128: clipped
    assert M.shift_to_127(np.array([], dtype=np.int64)).tolist() == []
    rng = np.random.default_rng(0)
    for _ in range(200):
        v = rng.integers(-(1 << 40), 1 << 40, size=rng.integers(1, 50))
        out = M.shift_to_127(v)
        assert np.abs(out).max() <= 127
        s = next(s for s in range(64) if (int(np.abs(v).max()) >> s) <= 127)
        assert out.tolist() == np.clip(v >> s, -127, 127).tolist()


def test_attention_table_halves_every_two_steps():
    assert len(M.LUT) == 32 and M.LUT[0] == 65536 and M.LUT[2] == 32768 and M.LUT[4] == 16384
    assert all(a >= b > 0 for a, b in zip(M.LUT, M.LUT[1:]))  # truncation makes d = 29 and 30 both 2
    assert all(abs(v - 65536 * 2 ** (-d / 2)) < 1 for d, v in enumerate(M.LUT))


def test_history_pads_or_truncates_the_question_to_24_slots():
    h = T.history([10, 11, 12])
    assert len(h) == T.MAXQ + 2 == 26
    assert h[0] == T.BOS and h[-1] == T.SEP and h[1:4] == [10, 11, 12] and h[4:-1] == [T.PAD] * 21
    long = list(range(8, 8 + 30))
    assert T.history(long)[1:-1] == long[:24]


def test_tokenizer_normalizes_and_round_trips(tok):
    assert T.normalize("  What IS\tthe\n fee?  ") == "what is the fee?"
    assert T.normalize("caf\u00e9 \u2014 ok") == "caf ok"  # non-ASCII becomes a space, then collapses
    for q in ("What is the fee?", "how does the pool learn", "  Who   settles trades?? ", "a"):
        ids = tok.encode(q)
        assert tok.decode(ids) == T.normalize(q)
        assert all(0 <= i < T.VOCAB for i in ids)
    assert len(tok.encode("the pool")) < len("the pool")  # merges shorten common text
    assert tok.encode_answer("now [price] and [steps]")[-1] == T.TOOL0 + T.TOOLS.index("[steps]")


def test_next_token_is_deterministic_and_in_vocab(weights, tok):
    W, _ = weights
    ids = T.history(tok.encode("what is plasticity"))
    t1, logit1 = M.next_token(W, ids)
    t2, logit2 = M.next_token(W, ids)
    assert (t1, logit1) == (t2, logit2) and 0 <= t1 < T.VOCAB
    logits = M.forward(W, ids)
    assert logits.dtype == np.int64 and logits.shape == (T.VOCAB,) and logits[t1] == logits.max()
    with pytest.raises(AssertionError):
        M.forward(W, [])
    with pytest.raises(AssertionError):
        M.forward(W, [T.PAD] * (M.CTX + 1))


def test_committed_weights_reproduce_every_golden_answer(capsys):
    """check.py's whole run: every question in dashboard/src/lib/chat-golden.json, token for token."""
    check.main()
    golden = json.loads((ROOT / "dashboard/src/lib/chat-golden.json").read_text())
    assert f"{len(golden)} answers reproduced" in capsys.readouterr().out
    assert len(golden) >= 30


def test_training_code_imports_with_torch():
    pytest.importorskip("torch")
    import export  # noqa: F401
    import train  # noqa: F401
