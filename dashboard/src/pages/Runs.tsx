import { ExternalLinkIcon } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { Widget, WidgetHeader } from "@/kit/widgets/widget";
import { contractUrl, deployment, short } from "@/lib/deployment";

type Role = { role: string; trades: number; settled: number; toxic: number; avgFeeFirstHalf: number; avgFeeSecondHalf: number; poolPnl: number };
type Result = {
  pool: string; trades: number; settled: number; toxic: number; learningSteps: number; byRole: Role[];
  avgFeeToxicLaterHalf?: number; avgFeeBenignLaterHalf?: number; arbPassesFromAgentLog?: number | null; lossRecoveredShare?: number | null;
};

// Each archived live run, committed under evidence/pool-N/ by the agents' report.
const results = import.meta.glob<{ default: Result }>("../../../evidence/pool-*/results.json", { eager: true });
const deployments = import.meta.glob<{ default: { pool: string } }>("../../../evidence/pool-*/deployment.json", { eager: true });

const LESSONS: Record<number, { setting: string; showed: string; changed: string }> = {
  1: { setting: "step 4", showed: "10 swaps failed on chain: two agents in one ledger wrote the same trade slot", changed: "Trades keyed per trader" },
  2: { setting: "step 4", showed: "Labels right, learning slow", changed: "Larger step, from a replay of these trades" },
  3: { setting: "step 16", showed: "Noise traders paid more than arbitrage: the arb agent skips high quotes, so only misjudged arb trades executed", changed: "New input: the trader's edge against the oracle" },
  4: { setting: "step 16 + edge", showed: "Toxic trades paid more, but each settle swung every score by up to 1,024", changed: "Step 1, chosen on held-out seeds of a local market model" },
  5: { setting: "step 1 + edge", showed: "Toxic trades paid 80 bps against 37 for benign in the later half; the arb agent skipped 40 trades", changed: "Shorter rent on stored trades" },
  6: { setting: "61 → 64 → 1", showed: "Toxic 73 bps vs benign 32 in the later half, 29% of toxic losses won back. But the network starts from zero and needs ~100 settles to price anything", changed: "Two hidden layers trained on pools 5–6’s 388 labelled trades, compiled in; a run_model entry point" },
  7: { setting: "61 → 64 → 32 → 1", showed: "Toxic trades paid 107 bps against 44 for benign; extra fees won back 125% of toxic losses. Tested on 14 days of real mainnet flow, the trader’s record saturated: a bot toxic 75% of the time looked like one toxic 40%", changed: "The trader’s toxic rate replaces the count (64 inputs); retrained on 18,277 mainnet trades plus testnet" },
};

const pools = Object.keys(deployments)
  .map((k) => {
    const n = Number(k.match(/pool-(\d+)/)![1]);
    const r = results[k.replace("deployment.json", "results.json")]?.default ?? null;
    return { n, pool: deployments[k].default.pool, r };
  })
  .sort((a, b) => a.n - b.n);

const role = (r: Result | null, name: string) => r?.byRole.find((x) => x.role === name);
const fee = (x?: Role) => (x ? `${x.avgFeeFirstHalf.toFixed(0)} → ${x.avgFeeSecondHalf.toFixed(0)}` : "—");

export function Runs() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Testnet runs"
        description="Every pool we deployed ran the same five agents. Each run showed something the tests had not, and the next pool fixed it. The live pool is the next row."
      />
      <Widget className="min-w-0">
        <WidgetHeader title="Runs" />
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Pool</TableHead>
                <TableHead>Network</TableHead>
                <TableHead className="text-end">Trades</TableHead>
                <TableHead className="text-end">Arb toxic</TableHead>
                <TableHead className="text-end">Noise toxic</TableHead>
                <TableHead className="text-end">Arb fee, bps</TableHead>
                <TableHead className="text-end">Noise fee, bps</TableHead>
                <TableHead>What it showed</TableHead>
                <TableHead>What changed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pools.map(({ n, pool, r }) => {
                const a = role(r, "arb"), z = role(r, "noise"), l = LESSONS[n];
                return (
                  <TableRow key={pool}>
                    <TableCell><a className="num inline-flex items-center gap-1 hover:underline" href={contractUrl(pool)} target="_blank" rel="noreferrer">{n} · {short(pool)} <ExternalLinkIcon className="size-3.5" /></a></TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{l?.setting}</TableCell>
                    <TableCell className="num text-end">{r?.trades ?? "—"}</TableCell>
                    <TableCell className="num text-end">{a ? `${a.toxic}/${a.settled}` : "—"}</TableCell>
                    <TableCell className="num text-end">{z ? `${z.toxic}/${z.settled}` : "—"}</TableCell>
                    <TableCell className="num text-end whitespace-nowrap">{fee(a)}</TableCell>
                    <TableCell className="num text-end whitespace-nowrap">{fee(z)}</TableCell>
                    <TableCell className="min-w-72 whitespace-normal text-muted-foreground">{l?.showed}</TableCell>
                    <TableCell className="min-w-52 whitespace-normal text-muted-foreground">{l?.changed}</TableCell>
                  </TableRow>
                );
              })}
              <TableRow>
                <TableCell><a className="num inline-flex items-center gap-1 hover:underline" href={contractUrl(deployment.pool)} target="_blank" rel="noreferrer">{pools.length + 1} · {short(deployment.pool)} <ExternalLinkIcon className="size-3.5" /></a></TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">64 → 64 → 32 → 1</TableCell>
                <TableCell colSpan={7} className="text-muted-foreground">Live now. See the Overview.</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
        <p className="px-5 text-xs text-muted-foreground">Fees are each role's average over the first and second half of its trades. Pool 1 ran before the report existed; its trades are in its agent log.</p>
      </Widget>
    </div>
  );
}
