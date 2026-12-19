import { ExternalLinkIcon } from "lucide-react";
import { Bar, BarChart, Cell, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { StatusBadge } from "@/kit/ui-patterns/status-badge";
import { StepLines } from "@/kit/charts/step-lines";
import { Widget, WidgetHeader, WidgetValue } from "@/kit/widgets/widget";
import { fmt } from "@/lib/chain";
import { deployment, txUrl } from "@/lib/deployment";
import { BIAS0, CLAMP, FIELDS, H1, H2, MARGIN, N_IN, RATE_THRESHOLDS, STEP } from "@/lib/net";
import { useApp } from "@/lib/store";

const wConfig = { w: { label: "Weight", color: "var(--chart-1)" } } satisfies ChartConfig;

const INPUTS: [string, string][] = [
  ["size_bps", "Trade size against the input-side reserve"],
  ["dev_bps", "Pool price against Reflector's price"],
  ["vol_bps", "Pool price against the last checkpoint"],
  ["edge_bps", "The trader's gain against Reflector's price, before the fee"],
  ["trader_trades", "The trader's settled trades, stored by the pool"],

];

export function Network() {
  const { net, settles } = useApp();
  const w = net?.w ?? new Array(H2).fill(0);
  const data = w.map((v, j) => ({ unit: String(j + 1), w: v }));
  const bias = [{ n: "0", bias: BIAS0 }, ...settles.filter((s) => s.learned).map((s, i) => ({ n: String(i + 1), bias: s.bias }))];
  const recent = [...settles].reverse().slice(0, 30);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Network" description="The network inside the pool: the output layer it keeps learning, read live from the contract, and every settle that taught it." />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Widget><WidgetHeader title="Learning steps" /><WidgetValue value={net?.steps ?? 0} caption={`${settles.length} settles so far`} /></Widget>
        <Widget><WidgetHeader title="Bias" /><WidgetValue value={net?.bias ?? BIAS0} caption={`started at ${BIAS0} from training`} /></Widget>
        <Widget><WidgetHeader title="Weight range" /><WidgetValue value={`${Math.min(...w)} to ${Math.max(...w)}`} caption={`clamped to ±${CLAMP}`} /></Widget>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Widget>
          <WidgetHeader title="Learned output weights, one per layer-2 unit" />
          <div className="px-5">
            <ChartContainer config={wConfig} className="aspect-auto h-64 w-full">
              <BarChart data={data} margin={{ top: 8, left: 0, right: 8, bottom: 0 }}>
                <XAxis dataKey="unit" tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} className="num" />
                <YAxis tickLine={false} axisLine={false} width={40} className="num" />
                <ReferenceLine y={0} stroke="var(--border)" />
                <ChartTooltip cursor={{ fill: "var(--muted)", opacity: 0.4 }} content={<ChartTooltipContent labelFormatter={(v) => `Unit ${v}`} />} />
                <Bar dataKey="w" radius={2} isAnimationActive={false}>
                  {data.map((d) => <Cell key={d.unit} fill={d.w >= 0 ? "var(--chart-1)" : "var(--chart-2)"} />)}
                </Bar>
              </BarChart>
            </ChartContainer>
          </div>
        </Widget>
        <Widget>
          <WidgetHeader title="Bias after each learning step" />
          <div className="px-5"><StepLines data={bias} xKey="n" series={[{ key: "bias", label: "Bias", color: "var(--chart-1)" }]} className="h-64" /></div>
        </Widget>
      </div>

      <Widget>
        <WidgetHeader title="How it decides and learns" />
        <div className="grid grid-cols-1 gap-6 px-5 text-sm lg:grid-cols-2">
          <div className="flex flex-col gap-2">
            <p><span className="font-medium">Inputs, {N_IN} bits, all read on-chain.</span> Each number is thermometer-encoded: bit k is on when the value is at least 2<sup>k</sup>. The trader’s toxic rate uses linear thresholds instead.</p>
            <Table>
              <TableHeader><TableRow><TableHead>Input</TableHead><TableHead>What it is</TableHead><TableHead className="text-end">Bits</TableHead></TableRow></TableHeader>
              <TableBody>
                {INPUTS.map(([k, d]) => (
                  <TableRow key={k}><TableCell className="num">{k}</TableCell><TableCell className="text-muted-foreground">{d}</TableCell><TableCell className="num text-end">{FIELDS.find((f) => f[0] === k)?.[1]}</TableCell></TableRow>
                ))}
                <TableRow><TableCell className="num">toxic_rate</TableCell><TableCell className="text-muted-foreground">Of the trader’s settled trades, the share that settled toxic: on at {RATE_THRESHOLDS.join(", ")}%</TableCell><TableCell className="num text-end">{RATE_THRESHOLDS.length}</TableCell></TableRow>
                <TableRow><TableCell className="num">away</TableCell><TableCell className="text-muted-foreground">The trade pushes the price away from Reflector’s</TableCell><TableCell className="num text-end">2</TableCell></TableRow>
              </TableBody>
            </Table>
          </div>
          <ul className="flex flex-col gap-2 text-muted-foreground">
            <li><span className="font-medium text-foreground">Hidden layer 1.</span> {H1} units over the input bits. Each weight is −1, 0 or +1, trained offline on real testnet trades and compiled into the contract. A unit fires when its weighted sum plus its bias is at least zero.</li>
            <li><span className="font-medium text-foreground">Hidden layer 2.</span> {H2} units over layer 1, trained and frozen the same way.</li>
            <li><span className="font-medium text-foreground">Score.</span> The output bias plus each learned weight whose layer-2 unit fired, minus each one that didn’t.</li>
            <li><span className="font-medium text-foreground">Fee.</span> 30 bps plus half of any positive score, capped at 1,000 bps.</li>
            <li><span className="font-medium text-foreground">Label.</span> After {useApp.getState().config?.settle_ledgers ?? 60} ledgers anyone can settle a trade. If the pool lost on it at Reflector's price then, it is toxic (+1), otherwise benign (−1).</li>
            <li><span className="font-medium text-foreground">Learning.</span> If the label times the score is under {MARGIN}, every output weight moves by {STEP}: toward the label for layer-2 units that fired, away from it for the rest. The bias moves {STEP} toward the label.</li>
            <li><span className="font-medium text-foreground">Integers only.</span> Soroban has no floating point; the contract, the spec and this page's copy agree bit for bit.</li>
          </ul>
        </div>
      </Widget>

      <Widget>
        <WidgetHeader title="Latest settles" />
        {recent.length === 0 ? (
          <p className="px-5 text-sm text-muted-foreground">No trade has settled yet. Each settles about five minutes after it lands.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Trade</TableHead><TableHead>Label</TableHead><TableHead className="text-end">Pool result</TableHead>
                  <TableHead>Learned</TableHead><TableHead className="text-end">Bias after</TableHead><TableHead className="w-10"><span className="sr-only">Explorer</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recent.map((s) => (
                  <TableRow key={s.tx}>
                    <TableCell className="num">#{s.id}</TableCell>
                    <TableCell>{s.label > 0 ? <StatusBadge tone="danger">Toxic</StatusBadge> : <StatusBadge tone="success">Benign</StatusBadge>}</TableCell>
                    <TableCell className="num text-end">{s.pool_pnl >= 0n ? "+" : ""}{fmt(s.pool_pnl, 4)} {deployment.tokenB.code}</TableCell>
                    <TableCell className="text-muted-foreground">{s.learned ? "Yes, weights moved" : "No, already right by the margin"}</TableCell>
                    <TableCell className="num text-end">{s.bias}</TableCell>
                    <TableCell><a href={txUrl(s.tx)} target="_blank" rel="noreferrer" aria-label={`Settle of trade ${s.id} on the explorer`} className="text-muted-foreground hover:text-foreground"><ExternalLinkIcon className="size-4" /></a></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Widget>
    </div>
  );
}
