import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { Widget, WidgetHeader } from "@/kit/widgets/widget";
import { HiddenLayer } from "@/components/hidden-layer";
import { AUTO_BAR, BIAS0, CLAMP, FIELDS, HIDDEN, HOUR_BLOCKS, MARGIN, N_IN, SEED, STEP } from "@/lib/net";
import { useApp } from "@/lib/store";

export function Network() {
  const weights = useApp((s) => s.weights);
  const steps = useApp((s) => s.steps);
  const last = useApp((s) => s.scored[0] ?? null);
  const reset = useApp((s) => s.reset);
  const [confirm, setConfirm] = useState(false);
  const learned = steps.filter((s) => s.changed);
  const pos = weights.w.filter((x) => x > 0).length;
  const neg = weights.w.filter((x) => x < 0).length;

  const shape: [string, string][] = [
    ["Inputs", `${N_IN} bits`],
    ["Hidden layer", `${HIDDEN} units, fixed, from seed 0x${SEED.toString(16)}`],
    ["Output", `${HIDDEN} learned weights and a bias`],
    ["Auto bar", String(AUTO_BAR)],
    ["Learning step", `±${STEP} per weight, until ${MARGIN} past the bar`],
    ["Weight limit", `±${CLAMP}`],
    ["New wallet bias", String(BIAS0)],
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Network"
        description="The weights this wallet has learned, and the shape the contract compiles in."
        actions={
          confirm ? (
            <>
              <span className="text-sm text-muted-foreground">Forget every answer?</span>
              <Button variant="outline" onClick={() => setConfirm(false)}>Keep</Button>
              <Button variant="destructive" onClick={() => { reset(); setConfirm(false); toast.add({ type: "success", title: "Reset to a new wallet", description: "All weights 0, bias -200." }); }}>Reset</Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => setConfirm(true)}>Reset weights</Button>
          )
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Widget>
          <WidgetHeader title="Hidden layer" />
          <div className="flex flex-col gap-4 px-5">
            <HiddenLayer p={last?.p ?? null} w={weights.w} />
            <dl className="grid grid-cols-2 gap-x-6 sm:grid-cols-4">
              {[
                ["Bias", String(weights.bias)],
                ["Pushing to pay", String(pos)],
                ["Pushing to ask", String(neg)],
                ["Answers learned", String(learned.length)],
              ].map(([k, v]) => (
                <div key={k} className="flex flex-col gap-1 py-2">
                  <dt className="text-sm text-muted-foreground">{k}</dt>
                  <dd className="num text-xl font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="text-sm text-muted-foreground">Lit units are the ones the last payment turned on. Lime pushes toward paying, amber toward asking; brighter has learned more.</p>
          </div>
        </Widget>

        <Widget>
          <WidgetHeader title="Shape" />
          <dl className="flex flex-col px-5">
            {shape.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 border-b py-2.5 text-sm last:border-b-0">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="num text-end">{v}</dd>
              </div>
            ))}
          </dl>
        </Widget>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <Widget>
          <WidgetHeader title="Inputs" />
          <dl className="flex flex-col px-5">
            {FIELDS.map((f) => (
              <div key={f.key} className="flex justify-between gap-4 border-b py-2.5 text-sm">
                <dt>{f.label[0].toUpperCase() + f.label.slice(1)}</dt>
                <dd className="num text-muted-foreground">{f.bits} bits</dd>
              </div>
            ))}
            <div className="flex justify-between gap-4 py-2.5 text-sm">
              <dt>Time of day</dt>
              <dd className="num text-muted-foreground">{HOUR_BLOCKS} bits</dd>
            </div>
          </dl>
          <p className="px-5 text-sm text-muted-foreground">Read from contract storage, the payment and the ledger clock. The agent passes none of them.</p>
        </Widget>

        <Widget className="pb-0">
          <WidgetHeader title="Learning log" />
          {learned.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-muted-foreground">No answers learned yet. Approve or reject a waiting payment.</p>
          ) : (
            <div className="max-h-96 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="ps-5">Payment</TableHead>
                    <TableHead>Answer</TableHead>
                    <TableHead className="text-end">Score</TableHead>
                    <TableHead className="pe-5 text-end">Bias</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {learned.map((s) => (
                    <TableRow key={s.t}>
                      <TableCell className="num ps-5">#{s.id}</TableCell>
                      <TableCell className={s.label > 0 ? "text-success" : "text-destructive"}>{s.label > 0 ? "Approved, +4" : "Rejected, -4"}</TableCell>
                      <TableCell className="num text-end">{s.scoreBefore} → {s.scoreAfter}</TableCell>
                      <TableCell className="num pe-5 text-end">{s.biasBefore} → {s.biasAfter}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Widget>
      </div>
    </div>
  );
}
