"""The chatbot's network, integer only. This file is the spec: the Soroban contract
(contracts/chat-model) and the console's copy are tested against vectors it produces.

A 2-layer decoder-only transformer. D=48, 2 heads of 24, feed-forward 96, context 80.
Weights are int8, biases int32. No floats, no softmax, no layer norm:
  - every projection is followed by a *shift*: the smallest right shift that brings the vector's
    largest magnitude to 127 or less (the same idea as an earlier project's the earlier chatbot "dynshift");
  - attention weights come from a 32-entry table of 2^(-d/2), where d is how far a score sits
    below the row's best score, in units of 4096;
  - residuals add and clip to [-127, 127].
"""
import numpy as np

D, H, HD, FF, CTX, L = 48, 2, 24, 96, 80, 2
ASH = 12  # attention table unit: 2^12 = 4096. 10 trained far worse (too sharp), 14 too flat.
LUT = [int(65536 * 2 ** (-d / 2)) for d in range(32)]
LOGIT_SCALE = 1024.0  # training only: logits / LOGIT_SCALE go into the softmax loss

SHAPES = [("E", None, D), ("P", CTX, D)]
for l in range(L):
    SHAPES += [(f"l{l}.{n}", D, D) for n in ("wq", "wk", "wv", "wo")]
    SHAPES += [(f"l{l}.wup", D, FF), (f"l{l}.wdown", FF, D)]
SHAPES += [("head", D, None)]
BIASES = []
for l in range(L):
    BIASES += [(f"l{l}.{n}", D) for n in ("bq", "bk", "bv", "bo")] + [(f"l{l}.bup", FF), (f"l{l}.bdown", D)]
BIASES += [("bhead", None)]


def shift_to_127(v):
    """v: int64 vector. Smallest s >= 0 with max|v| >> s <= 127; returns clip(v >> s)."""
    amax = int(np.max(np.abs(v))) if len(v) else 0
    s = 0
    while (amax >> s) > 127:
        s += 1
    return np.clip(v >> s, -127, 127)


def floordiv(a, b):
    return a // b  # python/numpy floor division


def forward(W, ids):
    """Logits (int64, length VOCAB) for the token after `ids`."""
    n = len(ids)
    assert 0 < n <= CTX
    x = np.clip(W["E"][ids].astype(np.int64) + W["P"][:n].astype(np.int64), -127, 127)
    for l in range(L):
        p = f"l{l}."
        q = np.stack([shift_to_127(x[i] @ W[p + "wq"] + W[p + "bq"]) for i in range(n)])
        k = np.stack([shift_to_127(x[i] @ W[p + "wk"] + W[p + "bk"]) for i in range(n)])
        v = np.stack([shift_to_127(x[i] @ W[p + "wv"] + W[p + "bv"]) for i in range(n)])
        out = np.zeros_like(x)
        rows = range(n) if l < L - 1 else [n - 1]
        for i in rows:
            z = np.zeros(D, dtype=np.int64)
            for h in range(H):
                sl = slice(h * HD, (h + 1) * HD)
                s = k[: i + 1, sl] @ q[i, sl]
                d = (s.max() - s) >> ASH
                w = np.array([LUT[int(t)] if t < 32 else 0 for t in d], dtype=np.int64)
                z[sl] = floordiv(w @ v[: i + 1, sl], w.sum())
            o = shift_to_127(z @ W[p + "wo"] + W[p + "bo"])
            r = np.clip(x[i] + o, -127, 127)
            hdn = shift_to_127(np.maximum(r @ W[p + "wup"] + W[p + "bup"], 0))
            dn = shift_to_127(hdn @ W[p + "wdown"] + W[p + "bdown"])
            out[i] = np.clip(r + dn, -127, 127)
        x = out
    return x[n - 1] @ W["head"] + W["bhead"]


def next_token(W, ids):
    logits = forward(W, ids)
    t = int(np.argmax(logits))  # ties go to the lowest id
    return t, int(logits[t])
