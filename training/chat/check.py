"""Re-run the committed chatbot weights through the spec, with nothing but numpy.

    python3 training/chat/check.py

Loads contracts/chat-model/src/weights.bin (the bytes the contract compiles in), checks its hash
against meta.rs, then answers every question in dashboard/src/lib/chat-golden.json with model.py
and compares token for token. CI runs this, so the spec, the weights, the Rust tests and the
console tests all hang off the same file.
"""
import hashlib, json, os, re, struct, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import model as M, tokenizer as T


def load(path):
    b = open(path, "rb").read()
    W, o = {}, 0
    for name, i, j in M.SHAPES:
        i, j = i or T.VOCAB, j or T.VOCAB
        a = np.frombuffer(b, dtype=np.int8, count=i * j, offset=o).astype(np.int64)
        W[name] = a.reshape(i, j) if name in ("E", "P") else a.reshape(j, i).T  # projections stored [out][in]
        o += i * j
    for name, n in M.BIASES:
        n = n or T.VOCAB
        W[name] = np.array(struct.unpack_from(f"<{n}i", b, o), dtype=np.int64); o += 4 * n
    assert o == len(b), (o, len(b))
    return W, hashlib.sha256(b).hexdigest()


def main():
    W, sha = load(os.path.join(ROOT, "contracts/chat-model/src/weights.bin"))
    meta = open(os.path.join(ROOT, "contracts/chat-model/src/meta.rs")).read()
    assert re.search(r'WEIGHTS_SHA256: &str = "([0-9a-f]+)"', meta).group(1) == sha, "meta.rs hash"
    tok = T.Tokenizer(json.load(open(os.path.join(ROOT, "dashboard/src/lib/chat-vocab.json")))["merges"])
    golden = json.load(open(os.path.join(ROOT, "dashboard/src/lib/chat-golden.json")))
    for g in golden:
        h = T.history(tok.encode(g["q"]))
        assert h == g["history"], g["q"]
        ids, out = list(h), []
        while len(ids) < M.CTX:
            t, _ = M.next_token(W, ids)
            if t == T.EOS:
                break
            out.append(t); ids.append(t)
        assert out == g["reply"], (g["q"], tok.decode(out))
    print(f"{len(golden)} answers reproduced from weights {sha[:16]}…")


if __name__ == "__main__":
    main()
