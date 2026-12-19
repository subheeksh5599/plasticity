"""Byte-level BPE for the chatbot. The contract only sees token ids. The
console (dashboard/src/lib/chat.ts) and this file must agree, and both are tested on the same
golden prompts.

Ids: 0 EOS, 1 BOS, 2 SEP, 3 PAD, 4..7 tool tokens, 8..102 printable ASCII (0x20..0x7e),
103..VOCAB-1 merges in rank order.
"""
import re

EOS, BOS, SEP, PAD = 0, 1, 2, 3
MAXQ = 24  # a question always fills 24 slots, padded with PAD, so every answer starts at position 26


def history(q_ids: list[int]) -> list[int]:
    q = q_ids[:MAXQ]
    return [BOS] + q + [PAD] * (MAXQ - len(q)) + [SEP]
TOOLS = ["[price]", "[oracle]", "[trades]", "[steps]"]
TOOL0 = 4
BYTE0 = 8
MERGE0 = BYTE0 + 95  # 103
VOCAB = 320


def normalize(text: str) -> str:
    text = text.lower()
    text = "".join(c if 0x20 <= ord(c) <= 0x7E else " " for c in text)
    return re.sub(r"\s+", " ", text).strip()


def bytes_of(text: str) -> list[int]:
    return [ord(c) - 0x20 + BYTE0 for c in text]


def apply_merges(ids: list[int], ranks: dict) -> list[int]:
    while len(ids) > 1:
        best, at = None, -1
        for i in range(len(ids) - 1):
            r = ranks.get((ids[i], ids[i + 1]))
            if r is not None and (best is None or r < best):
                best, at = r, i
        if best is None:
            break
        ids = ids[:at] + [MERGE0 + best] + ids[at + 2:]
    return ids


def learn_merges(texts: list[str], n: int) -> list[tuple[int, int]]:
    seqs = [bytes_of(t) for t in texts]
    merges = []
    for k in range(n):
        counts = {}
        for s in seqs:
            for a, b in zip(s, s[1:]):
                counts[(a, b)] = counts.get((a, b), 0) + 1
        if not counts:
            break
        pair = max(counts, key=lambda p: (counts[p], -p[0], -p[1]))
        if counts[pair] < 2:
            break
        merges.append(pair)
        new = MERGE0 + k
        out = []
        for s in seqs:
            t, i = [], 0
            while i < len(s):
                if i + 1 < len(s) and (s[i], s[i + 1]) == pair:
                    t.append(new); i += 2
                else:
                    t.append(s[i]); i += 1
            out.append(t)
        seqs = out
    return merges


class Tokenizer:
    def __init__(self, merges):
        self.merges = [tuple(m) for m in merges]
        self.ranks = {m: i for i, m in enumerate(self.merges)}
        self.text = {TOOL0 + i: t for i, t in enumerate(TOOLS)}
        for i in range(95):
            self.text[BYTE0 + i] = chr(0x20 + i)
        for i, (a, b) in enumerate(self.merges):
            self.text[MERGE0 + i] = self.text[a] + self.text[b]

    def encode(self, text: str) -> list[int]:
        """A question: plain text, tool markers are not special."""
        return apply_merges(bytes_of(normalize(text)), self.ranks)

    def encode_answer(self, text: str) -> list[int]:
        out = []
        for part in re.split(r"(\[price\]|\[oracle\]|\[trades\]|\[steps\])", text):
            if part in TOOLS:
                out.append(TOOL0 + TOOLS.index(part))
            elif part:
                out += apply_merges(bytes_of(part), self.ranks)
        return out

    def decode(self, ids) -> str:
        return "".join(self.text.get(i, "") for i in ids)


def segments(text: str) -> list[str]:
    return [p for p in re.split(r"\[price\]|\[oracle\]|\[trades\]|\[steps\]", text) if p]
