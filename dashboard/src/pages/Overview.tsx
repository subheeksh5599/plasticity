import { ArrowRightIcon, CheckIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StepLines } from "@/kit/charts/step-lines";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { StatusBadge } from "@/kit/ui-patterns/status-badge";
import { Widget, WidgetHeader, WidgetValue } from "@/kit/widgets/widget";
import { HiddenLayer } from "@/components/hidden-layer";
import { ScoreBars } from "@/components/score-bars";
import { useAnswer } from "@/components/use-answer";
import { usd } from "@/lib/features";
import { href, go } from "@/lib/router";
import { useApp } from "@/lib/store";

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "none yet");

export function Overview() {
  const scored = useApp((s) => s.scored);
  const steps = useApp((s) => s.steps);
  const weights = useApp((s) => s.weights);
  const health = useApp((s) => s.health);
  const network = useApp((s) => s.network);
  const answer = useAnswer();

  const paid = scored.filter((x) => x.pays).length;
  const asked = scored.length - paid;
  const learned = steps.filter((s) => s.changed);
  const waiting = scored.filter((x) => !x.pays && !x.answered);
  const biasSeries = [...learned].reverse().reduce<{ n: string; bias: number }[]>((acc, s, i) => [...acc, { n: String(i + 1), bias: s.biasAfter }], [{ n: "0", bias: -200 }]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Overview"
        description="What the network has scored, asked and learned in this wallet."
        actions={<Button nativeButton={false} render={<a href={href("try")} />}>Try a payment <ArrowRightIcon data-icon="inline-end" /></Button>}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Widget>
          <WidgetHeader title="Payments scored" />
          <WidgetValue value={scored.length} caption={`${paid} paid on their own`} />
        </Widget>
        <Widget>
          <WidgetHeader title="Asked you" />
          <WidgetValue value={asked} caption={`${pct(asked, scored.length)} of payments`} />
        </Widget>
        <Widget>
          <WidgetHeader title="Answers learned" />
          <WidgetValue value={learned.length} caption={`bias now ${weights.bias}`} />
        </Widget>
        <Widget>
          <WidgetHeader title="Stellar testnet" />
          <WidgetValue value={health ? health.latestLedger.toLocaleString("en-US") : "Reading"} caption={network ? `ledger, protocol ${network.protocolVersion}` : "latest ledger"} />
        </Widget>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Widget>
          <WidgetHeader title="Scores" action={<span className="text-xs text-muted-foreground">one bar per payment</span>} />
          {scored.length === 0 ? (
            <div className="mx-5 flex h-64 flex-col items-center justify-center gap-3 rounded-xl border border-dashed text-center">
              <p className="text-sm text-muted-foreground">No payments scored yet.</p>
              <Button variant="outline" onClick={() => go("try")}>Score the first one</Button>
            </div>
          ) : (
            <div className="px-5"><ScoreBars items={scored.slice(0, 40)} className="aspect-auto h-64 w-full" /></div>
          )}
        </Widget>
        <Widget>
          <WidgetHeader title="Hidden layer" action={<a className="text-sm text-muted-foreground hover:text-foreground" href={href("network")}>Open</a>} />
          <div className="flex flex-col gap-3 px-5">
            <HiddenLayer p={scored[0]?.p ?? null} w={weights.w} />
            <p className="text-sm text-muted-foreground">
              {scored[0] ? `Units lit by #${scored[0].id}, ${scored[0].payee}. Brighter units have learned more.` : "Lights up with the next payment you score."}
            </p>
          </div>
        </Widget>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Widget>
          <WidgetHeader title="Bias after each answer" />
          {learned.length === 0 ? (
            <p className="px-5 pb-2 text-sm text-muted-foreground">Starts at -200, so a new wallet asks about everything. Each approval raises it by 4.</p>
          ) : (
            <div className="px-5"><StepLines data={biasSeries} xKey="n" series={[{ key: "bias", label: "Bias", color: "var(--chart-1)" }]} className="h-48" /></div>
          )}
        </Widget>
        <Widget>
          <WidgetHeader title="Waiting for you" action={waiting.length > 0 && <a className="text-sm text-muted-foreground hover:text-foreground" href={href("approvals")}>All {waiting.length}</a>} />
          {waiting.length === 0 ? (
            <p className="px-5 pb-2 text-sm text-muted-foreground">Nothing is waiting. Payments that score below the bar land here.</p>
          ) : (
            <ul className="flex flex-col px-5">
              {waiting.slice(0, 4).map((x) => (
                <li key={x.id} className="flex items-center gap-3 border-b py-3 last:border-b-0">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium">{x.payee}</span>
                      <span className="num text-muted-foreground">{usd(x.p.cents)}</span>
                    </div>
                    <p className="truncate text-sm text-muted-foreground">{x.why[0] ?? "score below the bar"}</p>
                  </div>
                  <StatusBadge tone="warning" className="num">{x.score}</StatusBadge>
                  <Button size="icon" aria-label={`Approve #${x.id}`} onClick={() => answer(x.id, 1)}><CheckIcon /></Button>
                  <Button size="icon" variant="outline" aria-label={`Reject #${x.id}`} onClick={() => answer(x.id, -1)}><XIcon /></Button>
                </li>
              ))}
            </ul>
          )}
        </Widget>
      </div>
    </div>
  );
}
