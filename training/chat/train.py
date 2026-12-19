"""Train the chatbot with the integer forward pass in the loop.

The forward pass below computes exactly what model.py computes (float64 holds every integer it
sees exactly); rounding, flooring, shifts and the attention table pass gradients straight through.
So the weights that come out run the same in the contract as they did here, and export.py checks
that on every prompt before writing anything.

    python3 training/chat/train.py      # the full recipe, with its settings, is in docs/CHAT.md
"""
import json, math, os, random, sys
import numpy as np
import torch

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import corpus, model as M, tokenizer as T

torch.set_default_dtype(torch.float64)
SEED = int(os.environ.get("SEED", "7"))
random.seed(SEED); np.random.seed(SEED); torch.manual_seed(SEED)
MAXQ = T.MAXQ


def build_tokenizer():
    texts = []
    for _, a, qs in corpus.TOPICS:
        texts += T.segments(a) * 8
        for q in qs:
            texts.append(T.normalize(q))
    return T.Tokenizer(T.learn_merges(texts, T.VOCAB - T.MERGE0))


def examples(tok, held_out):
    train, test = [], []
    for name, a, qs in corpus.TOPICS:
        ans = tok.encode_answer(a)
        for j, q in enumerate(qs):
            dst = test if (name, j) in held_out else train
            variants = {q} | {p + q + s for p in corpus.PREFIXES for s in corpus.SUFFIXES} if dst is train else {q}
            plain = [q] * int(os.environ.get("PLAIN", "1")) if dst is train else []
            for v in list(variants) + plain:
                seq = T.history(tok.encode(v)) + ans + [T.EOS]
                assert len(seq) - 1 <= M.CTX, (name, len(seq))
                dst.append((seq, MAXQ + 1, name))
    return train, test


def ste(x, y):
    return x + (y - x).detach()


def q8(w):
    return torch.clamp(ste(w, torch.round(w)), -127, 127)


def qb(b):
    return torch.clamp(ste(b, torch.round(b)), -(2 ** 24), 2 ** 24)


def shift127(v):
    amax = v.detach().abs().amax(-1, keepdim=True)
    s = torch.ceil(torch.log2(torch.clamp(amax, min=1) / 127.0)).clamp(min=0)
    # exact integer fix-up: smallest s with floor(amax / 2^s) <= 127
    s = torch.where(torch.floor(amax / 2 ** s) > 127, s + 1, s)
    s = torch.where((s > 0) & (torch.floor(amax / 2 ** (s - 1)) <= 127), s - 1, s)
    y = v / 2 ** s
    return torch.clamp(ste(y, torch.floor(y)), -127, 127)


LUT = torch.tensor(M.LUT + [0], dtype=torch.float64)


class Net(torch.nn.Module):
    def __init__(self):
        super().__init__()
        P = torch.nn.ParameterDict()
        P["E"] = torch.nn.Parameter(torch.randn(T.VOCAB, M.D) * 30)
        P["P"] = torch.nn.Parameter(torch.randn(M.CTX, M.D) * 10)
        for name, i, o in M.SHAPES[2:]:
            o = o or T.VOCAB
            P[name.replace(".", "_")] = torch.nn.Parameter(torch.randn(i, o) * (110 / math.sqrt(i)))
        for name, n in M.BIASES:
            P[name.replace(".", "_")] = torch.nn.Parameter(torch.zeros(n or T.VOCAB))
        self.p = P

    def w(self, name):
        t = self.p[name.replace(".", "_")]
        return qb(t) if name.split(".")[-1].startswith("b") else q8(t)

    def forward(self, ids):  # ids [B, n] -> logits [B, n, V]
        B, n = ids.shape
        x = torch.clamp(self.w("E")[ids] + self.w("P")[:n], -127, 127)
        mask = torch.tril(torch.ones(n, n, dtype=torch.bool))
        for l in range(M.L):
            p = f"l{l}."
            q = shift127(x @ self.w(p + "wq") + self.w(p + "bq"))
            k = shift127(x @ self.w(p + "wk") + self.w(p + "bk"))
            v = shift127(x @ self.w(p + "wv") + self.w(p + "bv"))
            zs = []
            for h in range(M.H):
                sl = slice(h * M.HD, (h + 1) * M.HD)
                s = q[..., sl] @ k[..., sl].transpose(1, 2)  # [B, i, j]
                m = s.masked_fill(~mask, -1e18).amax(-1, keepdim=True).detach()
                df = (m - s) / 2 ** M.ASH
                di = torch.floor(df.detach()).clamp(min=0, max=32).long()
                wt = LUT[di]
                ws = 65536 * torch.pow(2.0, -df.clamp(min=0) / 2) * (df < 32)
                w = ste(ws, wt).masked_fill(~mask, 0)
                num = w @ v[..., sl]
                den = w.sum(-1, keepdim=True)
                z = num / den
                zs.append(ste(z, torch.floor(z.detach())))
            z = torch.cat(zs, -1)
            o = shift127(z @ self.w(p + "wo") + self.w(p + "bo"))
            r = torch.clamp(x + o, -127, 127)
            hd = shift127(torch.relu(r @ self.w(p + "wup") + self.w(p + "bup")))
            dn = shift127(hd @ self.w(p + "wdown") + self.w(p + "bdown"))
            x = torch.clamp(r + dn, -127, 127)
        return x @ self.w("head") + self.w("bhead")

    def export(self):
        W = {}
        with torch.no_grad():
            for name, _, _ in M.SHAPES:
                W[name] = self.w(name).numpy().astype(np.int64)
            for name, _ in M.BIASES:
                W[name] = self.w(name).numpy().astype(np.int64)
        return W


def batchify(exs):
    n = max(len(s) - 1 for s, _, _ in exs)
    ids = torch.zeros(len(exs), n, dtype=torch.long)
    tgt = torch.full((len(exs), n), -100, dtype=torch.long)
    for b, (s, start, _) in enumerate(exs):
        ids[b, : len(s) - 1] = torch.tensor(s[:-1])
        for i in range(start, len(s) - 1):
            tgt[b, i] = s[i + 1]
    return ids, tgt


def greedy(W, tok, q, maxn=M.CTX):
    ids = T.history(tok.encode(q))
    out = []
    while len(ids) < maxn:
        t, _ = M.next_token(W, ids)
        if t == T.EOS:
            break
        out.append(t); ids.append(t)
    return out


def main():
    tpath = os.path.join(HERE, "tokenizer.json")
    # continuing from a checkpoint keeps its token ids
    tok = T.Tokenizer(json.load(open(tpath))["merges"]) if os.environ.get("INIT") else build_tokenizer()
    held = set()
    for name, _, qs in corpus.TOPICS:
        if len(qs) >= 8:
            held.add((name, len(qs) - 1))
    train, test = examples(tok, held)
    print(f"vocab {T.VOCAB}, merges {len(tok.merges)}, train {len(train)}, held out {len(test)}")
    print("longest sequence", max(len(s) for s, _, _ in train))
    net = Net()
    if os.environ.get("INIT"):  # continue from a checkpoint, e.g. INIT=training/chat/chat.pt
        net.load_state_dict(torch.load(os.environ["INIT"]))
    steps = int(os.environ.get("STEPS", "6000"))
    opt = torch.optim.Adam(net.parameters(), lr=1.0)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=float(os.environ.get("LR", "1.0")), total_steps=steps, pct_start=float(os.environ.get("WARMUP", "0.1")))
    bs = 64
    for step in range(steps):
        batch = random.sample(train, bs)
        ids, tgt = batchify(batch)
        logits = net(ids) / M.LOGIT_SCALE
        loss = torch.nn.functional.cross_entropy(logits.reshape(-1, T.VOCAB), tgt.reshape(-1), ignore_index=-100)
        opt.zero_grad(); loss.backward(); opt.step(); sched.step()
        if step % 250 == 0 or step == steps - 1:
            with torch.no_grad():
                pred = logits.argmax(-1)
                ok = ((pred == tgt) | (tgt == -100)).all(-1).float().mean().item()
                first = (pred[:, MAXQ + 1] == tgt[:, MAXQ + 1]).float().mean().item()
            print(f"step {step} loss {loss.item():.4f} first-token {first:.2f} exact-answers-in-batch {ok:.2f}", flush=True)
    torch.save(net.state_dict(), os.environ.get("OUT", os.path.join(HERE, "chat.pt")))
    json.dump({"merges": tok.merges}, open(os.path.join(HERE, "tokenizer.json"), "w"))
    print("saved chat.pt and tokenizer.json")


if __name__ == "__main__":
    main()
