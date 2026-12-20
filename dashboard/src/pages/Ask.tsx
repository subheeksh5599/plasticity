import { useEffect, useRef, useState } from "react";
import { ArrowUpIcon, BotIcon, LinkIcon, SparklesIcon, SquareIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readFrom, u32, u32s } from "@/lib/chain";
import { ChatModel, CTX, EOS, WEIGHTS_SHA256, fillTool, history, isTool, tokenText } from "@/lib/chat";
import { contractUrl, deployment, short } from "@/lib/deployment";
import { useApp, useMe } from "@/lib/store";
import { chainAnswer } from "@/lib/chain-answer";
import { AI_FEED } from "@/pages/Agent";
import { trainedMatch } from "@/lib/chat-route";
import weightsUrl from "../../../contracts/chat-model/src/weights.bin?url";

type Live = { pool_price: bigint; oracle_price: bigint; trades: bigint; steps: number };
type StepEv = { step: number; token: number; logit: number; text: string; historyLen: number; ledger: number | null; cpu: number | null; raw: string | null; agrees: boolean | null; args: number[] };
type ToolUse = { name: string; args: Record<string, unknown>; result: unknown };
type AgentAns = { pending: boolean; reply?: string; tools?: ToolUse[]; model?: string; error?: string };
type Turn = { q: string; asked?: string; tokens: number[]; done: string | null; agent?: AgentAns };

// The on-chain model's answer for anything outside the 37 topics it was trained on.
const OUT_OF_SCOPE = /only know about plasticity/i;
const TOOL_LABEL: Record<string, string> = { market: "pool and oracle prices", quote: "a fee quote from the network", recent_trades: "recent trades", network: "the network's state", ai_trader: "the AI trader's record" };

const CHAT = deployment.chat?.contract ?? null;
let modelPromise: Promise<ChatModel> | null = null;
const loadModel = () => (modelPromise ??= fetch(weightsUrl).then((r) => r.arrayBuffer()).then((b) => new ChatModel(new Uint8Array(b))));

export function Ask() {
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [, setEv] = useState<StepEv | null>(null);
  const [steps, setSteps] = useState<StepEv[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [onchainSha, setOnchainSha] = useState<string | null>(null);
  const stop = useRef(false);
  const liveAsked = useRef(false);
  const [oneCall] = useState(true);
  const me = useMe();
  const storeTrades = useApp((s) => s.trades);

  const answerText = (t: Turn) => t.agent?.reply ?? t.tokens.map((id) => (isTool(id) ? fillTool(id, live) : tokenText(id))).join("").trim();

  /** Xork's agent: the conversation so far goes to our server, which answers with live chain reads. */
  const askAgent = async (index: number, list: Turn[] = turns) => {
    const upto = list.slice(0, index + 1);
    const messages = upto.flatMap((t, i) => {
      const m: { role: string; content: string }[] = [{ role: "user", content: t.q }];
      if (i < index) m.push({ role: "assistant", content: answerText(t) });
      return m;
    });
    setTurns((ts) => ts.map((t, i) => (i === index ? { ...t, agent: { pending: true } } : t)));
    try {
      const r = await fetch(`${AI_FEED}/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages, visitor: me ?? undefined }), signal: AbortSignal.timeout(40_000) });
      const d = await r.json() as { reply?: string; tools?: ToolUse[]; model?: string; error?: string };
      if (!r.ok || !d.reply) throw new Error(d.error ?? `error ${r.status}`);
      const agent: AgentAns = { pending: false, reply: d.reply, tools: d.tools, model: d.model };
      setTurns((ts) => ts.map((t, i) => (i === index ? { ...t, agent } : t)));
    } catch {
      // the agent's model is busy or unreachable: answer from the chain instead of showing an error
      const recent = storeTrades.slice(0, 5).map((t) => ({ id: Number(t.id), fee_bps: Number(t.fee_bps), settled: t.settle ? (t.settle.label > 0 ? "toxic" : "benign") : "waiting" }));
      try {
        const a = await chainAnswer(upto[index].q, me, recent);
        setTurns((ts) => ts.map((t, i) => (i === index ? { ...t, agent: { pending: false, ...a } } : t)));
      } catch {
        // the chain read failed too: still a plain answer, never a red error
        const reply = "I'm busy right now and couldn't read the pool either. Ask me again in a minute; the Trades and Network pages show the live numbers meanwhile.";
        setTurns((ts) => ts.map((t, i) => (i === index ? { ...t, agent: { pending: false, reply } } : t)));
      }
    }
  };

  // When the contract says the question is outside what it knows, hand it to the agent.
  useEffect(() => {
    const i = turns.length - 1, t = turns[i];
    if (t && t.done && !t.agent && OUT_OF_SCOPE.test(answerText(t))) void askAgent(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns]);

  useEffect(() => {
    if (!CHAT) return;
    readFrom<{ weights_sha256: string }>(CHAT, "model").then((r) => setOnchainSha(r.result.weights_sha256)).catch(() => setOnchainSha(null));
  }, []);

  const ask = async (question: string) => {
    if (busy || !question.trim()) return;
    const asked = trainedMatch(question);
    if (!asked) {
      const list = [...turns, { q: question, tokens: [], done: "agent", agent: { pending: true } }];
      setTurns(list); setQ("");
      await askAgent(list.length - 1, list);
      return;
    }
    setBusy(true); setErr(null); setSteps([]); setEv(null); stop.current = false;
    setTurns((t) => [...t, { q: question, asked, tokens: [], done: null }]);
    const update = (f: (t: Turn) => Turn) => setTurns((ts) => ts.map((t, i) => (i === ts.length - 1 ? f(t) : t)));
    try {
      const model = await loadModel();
      const ids = history(asked);
      let n = 0;
      if (CHAT && oneCall) {
        // reply() writes up to 16 words a call; reason 2 means "call again with the longer history".
        // A call's cost grows with the history, so when one runs out of the simulation budget the
        // page halves the words per call and asks again, down to one word a call.
        let per = 16;
        let reason = 2;
        for (let calls = 0; reason === 2 && ids.length < CTX && calls < 60; calls++) {
          if (stop.current) { update((t) => ({ ...t, done: "stopped" })); return; }
          let r: { result: { tokens: number[]; reason: number }; ledger: number; rawXdr: string; cpu: number | null };
          try {
            r = await readFrom<{ tokens: number[]; reason: number }>(CHAT, "reply", u32s(ids), u32(per));
          } catch (e) {
            if (/Budget|ExceededLimit/i.test((e as Error).message) && per > 1) { per = Math.max(1, per >> 1); continue; }
            throw e;
          }
          reason = Number(r.result.reason);
          const toks = r.result.tokens.map(Number);
          if (toks.length === 0) break;
          for (const token of toks) {
            // every word re-checked in the browser from the published weights
            const local = model.next(ids);
            const e: StepEv = { step: n, token, logit: local.logit, text: tokenText(token), historyLen: ids.length, ledger: r.ledger, cpu: r.cpu, raw: r.rawXdr, agrees: token === local.token, args: [...ids] };
            setEv(e); setSteps((st) => [...st, e]);
            if (isTool(token) && !liveAsked.current) {
              liveAsked.current = true;
              readFrom<Live>(CHAT, "live").then((x) => setLive(x.result)).catch(() => { liveAsked.current = false; });
            }
            ids.push(token); n++;
            update((t) => ({ ...t, tokens: [...t.tokens, token] }));
          }
        }
        update((t) => ({ ...t, done: ["end of answer", "context full", "max tokens"][reason] ?? "end of answer" }));
        return;
      }
      for (;;) {
        if (stop.current) { update((t) => ({ ...t, done: "stopped" })); break; }
        if (ids.length >= CTX) { update((t) => ({ ...t, done: "context full" })); break; }
        const local = model.next(ids);
        let token = local.token, logit = local.logit, ledger: number | null = null, cpu: number | null = null, raw: string | null = null, agrees: boolean | null = null;
        if (CHAT) {
          const r = await readFrom<{ token: number; logit: number }>(CHAT, "next_token", u32s(ids));
          token = Number(r.result.token); logit = Number(r.result.logit);
          ledger = r.ledger; cpu = r.cpu; raw = r.rawXdr;
          agrees = token === local.token && logit === local.logit;
        }
        const e: StepEv = { step: n, token, logit, text: tokenText(token), historyLen: ids.length, ledger, cpu, raw, agrees, args: [...ids] };
        setEv(e); setSteps((s) => [...s, e]);
        if (token === EOS) { update((t) => ({ ...t, done: "end of answer" })); break; }
        if (isTool(token) && CHAT && !liveAsked.current) {
          liveAsked.current = true;
          readFrom<Live>(CHAT, "live").then((r) => setLive(r.result)).catch(() => { liveAsked.current = false; });
        }
        ids.push(token); n++;
        update((t) => ({ ...t, tokens: [...t.tokens, token] }));
      }
    } catch (e) {
      // the contract could not answer this time (RPC or budget): the agent answers instead, and the
      // turn says so, so the conversation never stops at an error
      console.warn("on-chain half failed:", (e as Error).message);
      setTurns((ts) => {
        const list = ts.map((t, i) => (i === ts.length - 1 ? { ...t, tokens: [], done: "agent", agent: { pending: true } } : t));
        void askAgent(list.length - 1, list);
        return list;
      });
    } finally {
      setBusy(false);
      setQ("");
    }
  };

  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }); }, [turns]);
  useEffect(() => { const el = box.current; if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 200)}px`; } }, [q]);
  const waiting = busy || turns.some((t) => t.agent?.pending);
  const allAgree = steps.length > 0 && steps.every((s) => s.agrees);

  const composer = (
    <form
      className="flex w-full items-end gap-2 rounded-[28px] border bg-card p-2 ps-5 shadow-(--surface-shadow) focus-within:ring-2 focus-within:ring-ring/30"
      onSubmit={(e) => { e.preventDefault(); void ask(q); }}
    >
      <textarea
        ref={box}
        rows={1}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(q); } }}
        placeholder="Message Xork"
        maxLength={500}
        aria-label="Your question"
        className="max-h-50 min-h-10 flex-1 resize-none bg-transparent py-2 text-base outline-none placeholder:text-muted-foreground"
      />
      {busy
        ? <Button type="button" size="icon" className="size-10 shrink-0 rounded-full" aria-label="Stop" onClick={() => (stop.current = true)}><SquareIcon className="fill-current" /></Button>
        : <Button type="submit" size="icon" className="size-10 shrink-0 rounded-full" aria-label="Send" disabled={!q.trim() || waiting}><ArrowUpIcon /></Button>}
    </form>
  );

  return (
    <div className="mx-auto flex h-[calc(100svh-7.5rem)] w-full max-w-3xl flex-col">
      {turns.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-8 pb-16">
          <XorkMark className="size-14" />
          {composer}
        </div>
      ) : (
        <>
          <div ref={scroller} className="-mx-2 flex-1 overflow-y-auto px-2">
            <div className="flex flex-col gap-8 py-6">
              {turns.map((t, i) => {
                const chain = t.done !== "agent";
                const thinking = chain ? t.tokens.length === 0 && !t.done : false;
                return (
                  <div key={i} className="flex flex-col gap-8">
                    <div className="max-w-[80%] self-end rounded-3xl bg-muted px-4 py-2.5 whitespace-pre-wrap">{t.q}</div>
                    {chain && (
                      <div className="flex gap-3">
                        <XorkMark className="mt-0.5 size-7 shrink-0" />
                        <div className="flex min-w-0 flex-col gap-2 pt-0.5">
                          {thinking ? <Dots /> : (
                            <p className="leading-7 text-pretty">
                              {t.tokens.map((id, j) =>
                                isTool(id)
                                  ? <span key={j} className="num font-medium text-primary">{fillTool(id, live)}</span>
                                  : <span key={j}>{tokenText(id)}</span>)}
                            </p>
                          )}
                          {t.done && (
                            <div className="flex items-center gap-1 text-muted-foreground">
                              {CHAT && (
                                <a href={contractUrl(CHAT)} target="_blank" rel="noreferrer" className="rounded-md p-1 hover:bg-muted hover:text-foreground" title={`Written by the on-chain model, contract ${short(CHAT, 6)}${t.asked && t.asked !== t.q.trim().toLowerCase() ? `, asked as "${t.asked}"` : ""}${onchainSha === WEIGHTS_SHA256 ? ", weights hash matches" : ""}${allAgree ? "; your browser re-ran every word and agrees" : ""}`} aria-label="On-chain answer">
                                  <LinkIcon className="size-4" />
                                </a>
                              )}
                              {!t.agent && !waiting && (
                                <button type="button" className="rounded-md p-1 hover:bg-muted hover:text-foreground" title="Ask Xork's agent to go deeper" aria-label="Go deeper" onClick={() => askAgent(i)}>
                                  <SparklesIcon className="size-4" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                    {t.agent && (
                      <div className="flex gap-3">
                        <XorkMark className="mt-0.5 size-7 shrink-0" />
                        <div className="flex min-w-0 flex-col gap-2 pt-0.5">
                          {t.agent.pending && <Dots />}
                          {t.agent.error && <p className="text-destructive">{t.agent.error}</p>}
                          {t.agent.reply && <p className="leading-7 whitespace-pre-line text-pretty">{t.agent.reply}</p>}
                          {!t.agent.pending && !t.agent.error && (
                            <div className="flex items-center gap-1 text-muted-foreground">
                              <button
                                type="button"
                                className="rounded-md p-1 hover:bg-muted hover:text-foreground"
                                title={`Xork's agent (${t.agent.model?.split("/").pop()}, read-only)${t.agent.tools?.length ? ": read " + t.agent.tools.map((u) => TOOL_LABEL[u.name] ?? u.name).join(", ") + " live from the chain" : ""}`}
                                aria-label="What it read"
                                aria-expanded={open === i}
                                onClick={() => setOpen(open === i ? null : i)}
                              >
                                <BotIcon className="size-4" />
                              </button>
                            </div>
                          )}
                          {open === i && t.agent.tools && t.agent.tools.length > 0 && (
                            <pre className="num max-h-64 overflow-auto rounded-xl bg-muted p-3 text-[11px] whitespace-pre-wrap break-all">{t.agent.tools.map((u) => `${u.name}(${JSON.stringify(u.args)})\n→ ${JSON.stringify(u.result, null, 1)}`).join("\n\n")}</pre>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              {err && <p className="text-sm text-destructive">{err}</p>}
            </div>
          </div>
          <div className="pt-2 pb-1">{composer}</div>
        </>
      )}
    </div>
  );
}

function Dots() {
  return (
    <span className="inline-flex h-7 items-center gap-1" aria-label="Thinking">
      {[0, 1, 2].map((k) => <span key={k} className="size-1.5 animate-pulse rounded-full bg-muted-foreground" style={{ animationDelay: `${k * 150}ms` }} />)}
    </span>
  );
}

/** Xork's mark: a small node graph, the network it talks for. */
function XorkMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <circle cx="16" cy="16" r="16" className="fill-primary" />
      <g className="stroke-primary-foreground" strokeWidth="1.6" strokeLinecap="round">
        <path d="M9 11 L16 16 L9 21 M23 11 L16 16 L23 21" fill="none" />
      </g>
      <g className="fill-primary-foreground">
        <circle cx="9" cy="11" r="2" /><circle cx="9" cy="21" r="2" /><circle cx="23" cy="11" r="2" /><circle cx="23" cy="21" r="2" /><circle cx="16" cy="16" r="2.6" />
      </g>
    </svg>
  );
}
