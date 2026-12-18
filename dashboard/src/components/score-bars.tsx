import { Bar, BarChart, Cell, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { AUTO_BAR } from "@/lib/net";
import type { Scored } from "@/lib/store";
import { usd } from "@/lib/features";

const config = { score: { label: "Score", color: "var(--chart-1)" } } satisfies ChartConfig;

/** One bar per payment, oldest left. Lime pays on its own, amber asked you. */
export function ScoreBars({ items, className }: { items: Scored[]; className?: string }) {
  const data = [...items].reverse().map((x) => ({ id: `#${x.id}`, score: x.score, pays: x.pays, label: `${x.payee}, ${usd(x.p.cents)}` }));
  return (
    <ChartContainer config={config} className={className}>
      <BarChart data={data} margin={{ top: 8, left: 0, right: 8, bottom: 0 }}>
        <XAxis dataKey="id" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} className="num" />
        <YAxis tickLine={false} axisLine={false} width={44} className="num" />
        <ReferenceLine y={AUTO_BAR} stroke="var(--muted-foreground)" strokeDasharray="4 4" label={{ value: `auto bar ${AUTO_BAR}`, position: "insideTopLeft", fill: "var(--muted-foreground)", fontSize: 11 }} />
        <ReferenceLine y={0} stroke="var(--border)" />
        <ChartTooltip
          cursor={{ fill: "var(--muted)", opacity: 0.4 }}
          content={<ChartTooltipContent labelFormatter={(_, p) => (p?.[0]?.payload as { label: string })?.label} />}
        />
        <Bar dataKey="score" radius={4} maxBarSize={28} isAnimationActive={false}>
          {data.map((d) => <Cell key={d.id} fill={d.pays ? "var(--chart-1)" : "var(--chart-2)"} />)}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
