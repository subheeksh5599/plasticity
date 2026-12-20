import TRAINED from "./chat-topics.json" with { type: "json" };

// The on-chain half answers only what it was trained on: every trained phrasing comes back word for
// word, but off them the small model often answers a different question. Anything else goes to the agent.
const norm = (q: string) => q.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\b(hey|hello|xork|please|ok|so)\b/g, " ").replace(/\s+/g, " ").trim();
const TRAINED_SET = new Set((TRAINED as string[]).map(norm));
const ORIGINAL = new Map((TRAINED as string[]).map((t) => [norm(t), t]));
const words = (q: string) => new Set(norm(q).split(" ").filter(Boolean));
// Content words: what a question is about, with the filler and common rewordings folded away.
const STOP = new Set("a an the is are was were be do does did can could would should will i you we it its this that of to in on for with and or how what why when who which me my your about there tell explain please get gets".split(" "));
const SAME: Record<string, string> = { decided: "set", determined: "set", calculated: "set", computed: "set", chosen: "set", priced: "set", works: "work", fees: "fee", trades: "trade", trading: "trade", swaps: "swap" };
const content = (q: string) => new Set(norm(q).split(" ").filter((x) => x && !STOP.has(x)).map((x) => SAME[x] ?? x));
const TRAINED_CONTENT = [...TRAINED_SET].map((t) => ({ t, c: content(t) })).filter((x) => x.c.size > 0);

/** The trained question this message matches (the contract is asked that, word for word), or null. */
export function trainedMatch(q: string): string | null {
  const n = norm(q);
  if (!n) return TRAINED_SET.has("hi") ? ORIGINAL.get("hi")! : null;
  if (TRAINED_SET.has(n)) return ORIGINAL.get(n)!;
  // the same content words as a trained question, nothing more and nothing less
  const c = content(q);
  for (const { t, c: tc } of TRAINED_CONTENT) {
    if (c.size === tc.size && [...tc].every((x) => c.has(x))) return ORIGINAL.get(t)!;
  }
  const w = words(q);
  for (const t of TRAINED_SET) {
    const tw = new Set(t.split(" "));
    if (tw.size < 2) continue;
    const inter = [...w].filter((x) => tw.has(x)).length;
    if (inter / new Set([...w, ...tw]).size >= 0.8) return ORIGINAL.get(t)!;
  }
  return null;
}

export const onChainKnows = (q: string) => trainedMatch(q) !== null;
