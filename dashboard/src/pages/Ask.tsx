import { useEffect, useRef, useState } from "react";
import { CheckIcon, ExternalLinkIcon, SendIcon, SquareIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { StatusBadge } from "@/kit/ui-patterns/status-badge";
import { Widget, WidgetHeader } from "@/kit/widgets/widget";
import { readFrom, u32, u32s } from "@/lib/chain";
import { ChatModel, CTX, EOS, MAX_Q, WEIGHTS_SHA256, encode, fillTool, history, isTool, tokenText } from "@/lib/chat";
import { contractUrl, deployment, short } from "@/lib/deployment";
import weightsUrl from "../../../contracts/chat-model/src/weights.bin?url";

const PRESETS = [
  "how is the fee set?",
  "what is a toxic trade?",
  "what is the price?",
  "is there an admin key?",
  "is the ai trader on chain?",
  "how does this chatbot work?",
];

type Live = { pool_price: bigint; oracle_price: bigint; trades: bigint; steps: number };
type StepEv = { step: number; token: number; logit: number; text: string; historyLen: number; ledger: number | null; cpu: number | null; raw: string | null; agrees: boolean | null; args: number[] };
type Turn = { q: string; tokens: number[]; done: string | null };

const CHAT = deployment.chat?.contract ?? null;
let modelPromise: Promise<ChatModel> | null = null;
const loadModel = () => (modelPromise ??= fetch(weightsUrl).then((r) => r.arrayBuffer()).then((b) => new ChatModel(new Uint8Array(b))));

export function Ask() {
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [ev, setEv] = useState<StepEv | null>(null);
  const [steps, setSteps] = useState<StepEv[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [onchainSha, setOnchainSha] = useState<string | null>(null);
  const stop = useRef(false);
  const liveAsked = useRef(false);
  const [oneCall, setOneCall] = useState(false);

  useEffect(() => {
    if (!CHAT) return;
    readFrom<{ weights_sha256: string }>(CHAT, "model").then((r) => setOnchainSha(r.result.weights_sha256)).catch(() => setOnchainSha(null));
  }, []);

  const ask = async (question: string) => {
    if (busy || !question.trim()) return;
    setBusy(true); setErr(null); setSteps([]); setEv(null); stop.current = false;
    setTurns((t) => [...t, { q: question, tokens: [], done: null }]);
    const update = (f: (t: Turn) => Turn) => setTurns((ts) => ts.map((t, i) => (i === ts.length - 1 ? f(t) : t)));
    try {
      const model = await loadModel();
      const ids = history(question);
      let n = 0;
      if (CHAT && oneCall) {
        // the whole answer from one reply() call, then every token re-checked in the browser
        // reply() writes up to 16 tokens a call; reason 2 means "call again with the longer history"
        let r = await readFrom<{ tokens: number[]; reason: number }>(CHAT, "reply", u32s(ids), u32(CTX));
        const toks = r.result.tokens.map(Number);
        for (let calls = 1; Number(r.result.reason) === 2 && calls < 6; calls++) {
          r = await readFrom<{ tokens: number[]; reason: number }>(CHAT, "reply", u32s([...ids, ...toks]), u32(CTX));
          toks.push(...r.result.tokens.map(Number));
        }
        for (const token of toks) {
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
        update((t) => ({ ...t, done: ["end of answer", "context full", "max tokens"][Number(r.result.reason)] ?? "end of answer" }));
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
      setErr((e as Error).message);
      update((t) => ({ ...t, done: "error" }));
    } finally {
      setBusy(false);
      setQ("");
    }
  };

  const qTokens = encode(q).length;
  const allAgree = steps.length > 0 && steps.every((s) => s.agrees);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Ask the pool"
        description="A small transformer that lives in a Soroban contract and answers questions about Plasticity. Every word is one call to the contract, run free by simulation; your browser runs the same step from the published weights and checks that both agree."
        meta={CHAT ? <StatusBadge tone="success">On testnet</StatusBadge> : <StatusBadge tone="warning">Browser copy only</StatusBadge>}
      />

      {!CHAT && (
        <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
          The chat contract isn’t deployed yet, so answers below come from this page’s copy of the same weights. Running <span className="num">scripts/deploy-chat.sh --yes</span> deploys it and the page switches to the contract.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Widget>
          <WidgetHeader title="Conversation" action={busy ? <span className="num text-xs text-muted-foreground">token {steps.length} of up to {CTX - 2 - MAX_Q}</span> : undefined} />
          <div className="flex flex-col gap-4 px-5">
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <Button key={p} size="sm" variant="outline" disabled={busy} onClick={() => ask(p)}>{p}</Button>
              ))}
            </div>
            <div className="flex min-h-48 flex-col gap-3">
              {turns.length === 0 && <p className="text-sm text-muted-foreground">Pick a question or type your own. It knows Plasticity and nothing else.</p>}
              {turns.map((t, i) => (
                <div key={i} className="flex flex-col gap-2">
                  <div className="self-end rounded-2xl bg-primary px-3 py-2 text-sm text-primary-foreground">{t.q}</div>
                  <div className="max-w-[90%] self-start rounded-2xl bg-muted px-3 py-2 text-sm">
                    {t.tokens.length === 0 && !t.done ? <span className="text-muted-foreground">thinking on chain…</span> : null}
                    {t.tokens.map((id, j) =>
                      isTool(id)
                        ? <span key={j} className="num rounded bg-primary/15 px-1 font-medium" title="Read live from the pool by the chat contract's live()">{fillTool(id, live)}</span>
                        : <span key={j}>{tokenText(id)}</span>)}
                    {t.done && t.done !== "end of answer" && <span className="ms-2 text-xs text-muted-foreground">({t.done})</span>}
                  </div>
                </div>
              ))}
            </div>
            {err && <p className="text-sm text-destructive">{err}</p>}
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); ask(q); }}>
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about the fee, settling, the oracle, the AI trader…" maxLength={120} disabled={busy} aria-label="Your question" />
              {busy
                ? <Button type="button" variant="outline" onClick={() => (stop.current = true)}><SquareIcon data-icon="inline-start" />Stop</Button>
                : <Button type="submit" disabled={!q.trim()}><SendIcon data-icon="inline-start" />Ask</Button>}
            </form>
            {CHAT && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={oneCall} onChange={(e) => setOneCall(e.target.checked)} disabled={busy} className="size-3.5 accent-[var(--primary)]" />
                Whole answer from reply(), up to 16 words a call (faster; your browser still re-checks every word)
              </label>
            )}
            {qTokens > MAX_Q && <p className="text-xs text-muted-foreground">Only the first {MAX_Q} tokens of a question are read.</p>}
          </div>
        </Widget>

        <Widget>
          <WidgetHeader title="On-chain evidence" action={steps.length > 0 && CHAT ? <StatusBadge tone={allAgree ? "success" : "warning"}>{allAgree ? "Browser agrees on every token" : "Checking"}</StatusBadge> : undefined} />
          <div className="flex flex-col gap-3 px-5 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
              <dt className="text-muted-foreground">Contract</dt>
              <dd>{CHAT ? <a className="num inline-flex items-center gap-1 hover:underline" href={contractUrl(CHAT)} target="_blank" rel="noreferrer">{short(CHAT, 6)} <ExternalLinkIcon className="size-3.5" /></a> : "not deployed"}</dd>
              <dt className="text-muted-foreground">Weights</dt>
              <dd className="num">{WEIGHTS_SHA256.slice(0, 16)}…{onchainSha && (onchainSha === WEIGHTS_SHA256 ? <CheckIcon className="ms-1 inline size-3.5 text-primary" aria-label="same hash on chain" /> : <XIcon className="ms-1 inline size-3.5 text-destructive" aria-label="different hash on chain" />)}</dd>
              <dt className="text-muted-foreground">Step</dt><dd className="num">{ev ? ev.step + 1 : "–"}</dd>
              <dt className="text-muted-foreground">Token</dt><dd className="num">{ev ? `${ev.token} ${JSON.stringify(ev.text)}` : "–"}</dd>
              <dt className="text-muted-foreground">Logit</dt><dd className="num">{ev ? ev.logit.toLocaleString("en-US") : "–"}</dd>
              <dt className="text-muted-foreground">History</dt><dd className="num">{ev ? `${ev.historyLen} tokens` : "–"}</dd>
              <dt className="text-muted-foreground">Ledger</dt><dd className="num">{ev?.ledger ? ev.ledger.toLocaleString("en-US") : "–"}</dd>
              <dt className="text-muted-foreground">Instructions</dt><dd className="num">{ev?.cpu ? ev.cpu.toLocaleString("en-US") : "–"}</dd>
              <dt className="text-muted-foreground">Browser copy</dt>
              <dd>{ev?.agrees == null ? "–" : ev.agrees ? <span className="inline-flex items-center gap-1"><CheckIcon className="size-4 text-primary" />same token and logit</span> : <span className="inline-flex items-center gap-1 text-destructive"><XIcon className="size-4" />differs</span>}</dd>
            </dl>
            <p className="text-muted-foreground">Each step is a simulation: a Stellar RPC node runs the deployed contract’s full forward pass and returns one token. Nothing is written and nobody pays.</p>
            {ev && (
              <details>
                <summary className="cursor-pointer text-xs text-muted-foreground">Raw call and result</summary>
                <pre className="num mt-2 overflow-x-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap break-all">{`next_token([${ev.args.join(", ")}])
→ { token: ${ev.token}, logit: ${ev.logit} }${ev.raw ? `\nresult XDR ${ev.raw}` : ""}`}</pre>
              </details>
            )}
          </div>
        </Widget>
      </div>

      <Widget>
        <WidgetHeader title="What it is, and what it isn’t" />
        <ul className="flex flex-col gap-2 px-5 text-sm text-muted-foreground">
          <li><span className="font-medium text-foreground">A real transformer in a contract.</span> Two layers, two attention heads, 48 dimensions, a context of 80 tokens. About 71,000 int8 weights compiled into the Wasm, integer maths only: a right shift stands in for layer norm and a 32-entry table for softmax.</li>
          <li><span className="font-medium text-foreground">It reads the pool.</span> When an answer needs the price, the trade count or the learning steps, the model writes a placeholder token and the chat contract’s <span className="num">live()</span> reads the value from the pool.</li>
          <li><span className="font-medium text-foreground">Small on purpose.</span> It was trained on 37 topics about Plasticity and answers those. Ask it anything else and it says so. It is not a general chatbot.</li>
          <li><span className="font-medium text-foreground">Modelled on an earlier project’s demo demo</span>, which runs an INT8 transformer in a Hedera contract one token per call. This one runs on Soroban, reads the pool, and can also write up to 16 words of an answer in one <span className="num">reply()</span> call.</li>
        </ul>
      </Widget>
    </div>
  );
}
