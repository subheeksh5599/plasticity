import { Bar, BarChart, Cell, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { roleOf } from "@/lib/deployment";
import type { Trade } from "@/lib/store";

const config = { fee: { label: "Fee (bps)", color: "var(--chart-1)" } } satisfies ChartConfig;

/** One bar per trade, oldest left: the fee the network charged, coloured by how the trade settled. */
export function FeeBars({ trades, className }: { trades: Trade[]; className?: string }) {
  const data = [...trades].reverse().map((t) => ({
    id: `#${t.id}`,
    fee: t.fee_bps,
    tone: !t.settle ? "var(--muted-foreground)" : t.settle.label > 0 ? "var(--destructive)" : "var(--chart-1)",
    label: `${roleOf(t.trader).name}, score ${t.score}, ${!t.settle ? "waiting to settle" : t.settle.label > 0 ? "settled toxic" : "settled benign"}`,
  }));
  return (
    <ChartContainer config={config} className={className}>
      <BarChart data={data} margin={{ top: 8, left: 0, right: 8, bottom: 0 }}>
        <XAxis dataKey="id" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} className="num" />
        <YAxis tickLine={false} axisLine={false} width={40} className="num" />
        <ReferenceLine y={30} stroke="var(--muted-foreground)" strokeDasharray="4 4" label={{ value: "base fee 30", position: "insideTopLeft", fill: "var(--muted-foreground)", fontSize: 11 }} />
        <ChartTooltip
          cursor={{ fill: "var(--muted)", opacity: 0.4 }}
          content={<ChartTooltipContent labelFormatter={(_, p) => (p?.[0]?.payload as { label: string })?.label} />}
        />
        <Bar dataKey="fee" radius={3} maxBarSize={14} isAnimationActive={false}>
          {data.map((d) => <Cell key={d.id} fill={d.tone} />)}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
