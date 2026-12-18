import { useEffect, useRef, useState } from "react";
import { HELP, run, type Route } from "@/lib/commands";
import { useApp, type Kind } from "@/lib/store";
import { HiddenLayer } from "@/components/HiddenLayer";
import { AUTO_BAR } from "@/lib/net";
import { cn } from "@/lib/utils";

const COLOR: Record<Kind, string> = {
  sys: "text-ink-2",
  ledger: "text-dim",
  net: "text-ink",
  you: "text-ink",
  err: "text-bad",
  ok: "text-ok",
  ask: "text-ask",
};
const TAG: Record<Kind, string> = { sys: "   ", ledger: "led", net: "net", you: "  $", err: "err", ok: " ok", ask: "ask" };

const time = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour12: false });

export function Session({ go }: { go: (r: Route) => void }) {
  const lines = useApp((s) => s.lines);
  const last = useApp((s) => s.scored[0] ?? null);
  const weights = useApp((s) => s.weights);
  const steps = useApp((s) => s.steps);
  const [input, setInput] = useState("");
  const [hist, setHist] = useState<string[]>([]);
  const [hi, setHi] = useState(-1);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [lines.length]);

  const submit = (cmd: string) => {
    if (!cmd.trim()) return;
    run(cmd, go);
    setHist((h) => [cmd, ...h].slice(0, 50));
    setHi(-1);
    setInput("");
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowUp" && hist.length) { e.preventDefault(); const i = Math.min(hi + 1, hist.length - 1); setHi(i); setInput(hist[i]); }
    if (e.key === "ArrowDown") { e.preventDefault(); const i = hi - 1; setHi(i); setInput(i >= 0 ? hist[i] : ""); }
    if (e.key === "l" && e.ctrlKey) { e.preventDefault(); useApp.getState().clear(); }
  };

  return (
    <div className="grid h-full min-h-0 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px]">
      {/* the transcript and the prompt */}
      <section aria-label="Session" className="flex min-h-0 flex-col" onClick={() => box.current?.focus()}>
        <div role="log" aria-live="polite" className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-[13px] leading-[1.7]">
          {lines.length === 0 && <p className="text-dim">connecting to stellar testnet</p>}
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[72px_32px_minmax(0,1fr)] gap-2 whitespace-pre-wrap">
              <span className="num text-dim">{time(l.t)}</span>
              <span className={cn("text-dim", l.kind === "you" && "text-lime")}>{TAG[l.kind]}</span>
              <span className={cn("break-words", COLOR[l.kind])}>{l.text}</span>
            </div>
          ))}
          <div ref={end} />
        </div>
        <form
          onSubmit={(e) => { e.preventDefault(); submit(input); }}
          className="flex h-11 shrink-0 items-center gap-2 border-t px-4 text-[13px]"
        >
          <label htmlFor="prompt" className="text-lime">owner@plasticity $</label>
          <input
            id="prompt"
            ref={box}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKey}
            placeholder="type help"
            className="h-full min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-dim"
          />
          {!input && <span className="cursor" aria-hidden="true" />}
        </form>
      </section>

      {/* side pane: what the network saw last, and what you can type */}
      <aside aria-label="Last payment" className="hidden min-h-0 flex-col gap-5 overflow-y-auto border-l bg-paper-2 p-4 text-[13px] lg:flex">
        <div>
          <h2 className="mb-2 text-ink-2">hidden layer, last payment</h2>
          <HiddenLayer p={last?.p ?? null} size="sm" />
          {last ? (
            <p className={cn("mt-3 num", last.pays ? "text-ok" : "text-ask")}>
              #{last.id} scored {last.score} {last.pays ? `≥ ${AUTO_BAR}, pays` : `< ${AUTO_BAR}, asks you`}
            </p>
          ) : (
            <p className="mt-3 text-dim">nothing scored yet. type <button className="text-lime underline" onClick={() => submit("pay 40 new")}>pay 40 new</button></p>
          )}
        </div>
        <div className="border-t pt-4">
          <h2 className="mb-2 text-ink-2">local copy</h2>
          <dl className="grid grid-cols-[1fr_auto] gap-y-1 num">
            <dt className="text-dim">bias</dt><dd>{weights.bias}</dd>
            <dt className="text-dim">answers learned</dt><dd>{steps.filter((s) => s.changed).length}</dd>
            <dt className="text-dim">auto bar</dt><dd>{AUTO_BAR}</dd>
          </dl>
          <p className="mt-2 text-dim">This copy runs in your browser. The deployed policy learns only from your passkey.</p>
        </div>
        <div className="border-t pt-4">
          <h2 className="mb-2 text-ink-2">commands</h2>
          <ul className="grid gap-1">
            {HELP.slice(0, 7).map(([c, d]) => (
              <li key={c}>
                {c.startsWith(" ") ? <span className="text-dim">{c.trim()}</span> : (
                  <button className="text-lime hover:underline" onClick={() => submit(c.split(",")[0])}>{c}</button>
                )}
                <span className="block text-dim">{d}</span>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
