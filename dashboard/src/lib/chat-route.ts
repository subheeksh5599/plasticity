import TRAINED from "./chat-topics.json" with { type: "json" };

// The on-chain half answers only what it was trained on: every trained phrasing comes back word for
// word, but off them the small model often answers a different question. Anything else goes to the agent.
const norm = (q: string) => q.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").replace(/\b(hey|hello|xork|please|ok|so)\b/g, " ").replace(/\s+/g, " ").trim();
const TRAINED_SET = new Set((TRAINED as string[]).map(norm));
const words = (q: string) => new Set(norm(q).split(" ").filter(Boolean));
export function onChainKnows(q: string) {
  const n = norm(q);
  if (!n) return TRAINED_SET.has("hi");
  if (TRAINED_SET.has(n)) return true;
  const w = words(q);
  for (const t of TRAINED_SET) {
    const tw = new Set(t.split(" "));
    if (tw.size < 2) continue;
    const inter = [...w].filter((x) => tw.has(x)).length;
    if (inter / new Set([...w, ...tw]).size >= 0.8) return true;
  }
  return false;
}

