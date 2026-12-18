import { useMemo, useState } from "react";
import { CheckIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toast";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { StatusBadge } from "@/kit/ui-patterns/status-badge";
import { Widget, WidgetHeader } from "@/kit/widgets/widget";
import { HiddenLayer } from "@/components/hidden-layer";
import { useAnswer } from "@/components/use-answer";
import { featuresFor, payees, usd } from "@/lib/features";
import { AUTO_BAR, encode, hidden, reasons, score } from "@/lib/net";
import { useApp, type Scored } from "@/lib/store";

const NONE: Scored[] = [];

export function TryPayment() {
  const history = useApp((s) => s.scored) ?? NONE;
  const weights = useApp((s) => s.weights);
  const scorePayment = useApp((s) => s.scorePayment);
  const answer = useAnswer();
  const known = useMemo(() => payees(history), [history]);

  const [payee, setPayee] = useState("");
  const [amount, setAmount] = useState("0.25");
  const [lastId, setLastId] = useState<number | null>(null);

  const cents = Math.round(Number(amount) * 100);
  const valid = payee.trim().length > 0 && Number.isFinite(cents) && cents > 0;
  const p = valid ? featuresFor(history, payee.trim(), cents) : null;
  const s = p ? score(weights, hidden(encode(p))) : null;
  const last = history.find((x) => x.id === lastId) ?? null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!p) return;
    const item = scorePayment(payee.trim(), p);
    setLastId(item.id);
    toast.add({
      type: item.pays ? "success" : "warning",
      title: item.pays ? `#${item.id} pays on its own` : `#${item.id} needs your answer`,
      description: `${payee.trim()}, ${usd(cents)}, scored ${item.score}.`,
    });
  };

  const rows: [string, string][] = p
    ? [
        ["Times paid before", String(p.seen)],
        ["Amount", usd(p.cents)],
        ["Against its usual", p.seen ? `${(p.ratio_x4 / 4).toFixed(2)}x` : "no usual yet"],
        ["Payments this hour", String(p.calls_hour)],
        ["New payees today", String(p.new_today)],
        ["Hour of day", `${p.hour}:00`],
      ]
    : [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Try a payment" description="Your agent wants to pay someone. See what the network decides, then answer it." />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Widget>
          <WidgetHeader title="The payment" />
          <form onSubmit={submit} className="flex flex-col gap-4 px-5">
            <div className="flex flex-col gap-2">
              <Label htmlFor="payee">Pay to</Label>
              <Input id="payee" list="known-payees" className="h-10 bg-background" placeholder="search-api.example" value={payee} onChange={(e) => setPayee(e.target.value)} autoComplete="off" />
              <datalist id="known-payees">{known.map((k) => <option key={k.name} value={k.name} />)}</datalist>
              {known.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {known.slice(0, 6).map((k) => (
                    <Button key={k.name} type="button" size="sm" variant="secondary" onClick={() => setPayee(k.name)}>
                      {k.name}
                    </Button>
                  ))}
                </div>
              )}
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="amount">Amount in USD</Label>
              <Input id="amount" inputMode="decimal" className="num h-10 bg-background" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <Button type="submit" size="lg" disabled={!valid} className="h-10">Score this payment</Button>
            <p className="text-sm text-muted-foreground">The inputs come from this wallet’s own history, as the contract reads them from storage. You only choose who and how much.</p>
          </form>
        </Widget>

        <Widget>
          <WidgetHeader title="What the network sees" action={s !== null && <StatusBadge tone={s >= AUTO_BAR ? "success" : "warning"}>{s >= AUTO_BAR ? "Would pay" : "Would ask you"}</StatusBadge>} />
          <div className="flex flex-col gap-5 px-5">
            <div className="flex items-baseline gap-3">
              <span className="num text-4xl font-semibold">{s ?? "?"}</span>
              <span className="text-sm text-muted-foreground">score, auto bar {AUTO_BAR}</span>
            </div>
            <HiddenLayer p={p} />
            {p ? (
              <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                {rows.map(([k, v]) => (
                  <div key={k} className="flex justify-between border-b py-2 text-sm">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="num">{v}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">Enter who to pay and how much.</p>
            )}
            {p && reasons(p).length > 0 && (
              <ul className="flex flex-col gap-1 text-sm text-warning">
                {reasons(p).map((r) => <li key={r}>{r[0].toUpperCase() + r.slice(1)}</li>)}
              </ul>
            )}
          </div>
        </Widget>
      </div>

      {last && !last.pays && !last.answered && (
        <Widget className="border-warning/40">
          <WidgetHeader title={`#${last.id} is waiting for you`} />
          <div className="flex flex-col gap-4 px-5 sm:flex-row sm:items-center">
            <p className="flex-1 text-sm text-muted-foreground">
              {last.payee}, <span className="num text-foreground">{usd(last.p.cents)}</span>, scored <span className="num text-foreground">{last.score}</span>. Your answer is the label the network learns from.
            </p>
            <div className="flex gap-2">
              <Button size="lg" onClick={() => answer(last.id, 1)}><CheckIcon data-icon="inline-start" />Approve</Button>
              <Button size="lg" variant="outline" onClick={() => answer(last.id, -1)}><XIcon data-icon="inline-start" />Reject</Button>
            </div>
          </div>
        </Widget>
      )}
    </div>
  );
}
