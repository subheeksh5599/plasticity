import { ExternalLinkIcon } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FeeBadge, OutcomeBadge, RoleBadge } from "@/components/badges";
import { fmt } from "@/lib/chain";
import { deployment, txUrl } from "@/lib/deployment";
import type { Trade } from "@/lib/store";

const A = deployment.tokenA.code;
const B = deployment.tokenB.code;

export function side(t: Trade) {
  return t.a_in ? `${fmt(t.amount_in)} ${A} → ${fmt(t.amount_out)} ${B}` : `${fmt(t.amount_in)} ${B} → ${fmt(t.amount_out)} ${A}`;
}

/** Trades, newest first, each with its on-chain fee decision and how it settled. */
export function TradesTable({ trades, me }: { trades: Trade[]; me?: string | null }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-16">#</TableHead>
            <TableHead>Trader</TableHead>
            <TableHead>Swap</TableHead>
            <TableHead className="text-end">Score</TableHead>
            <TableHead className="text-end">Fee</TableHead>
            <TableHead>Outcome</TableHead>
            <TableHead className="text-end">Pool result</TableHead>
            <TableHead className="w-10"><span className="sr-only">Explorer</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {trades.map((t) => (
            <TableRow key={t.tx + t.id}>
              <TableCell className="num text-muted-foreground">{t.id}</TableCell>
              <TableCell><RoleBadge trader={t.trader} me={me} /></TableCell>
              <TableCell className="num whitespace-nowrap">{side(t)}</TableCell>
              <TableCell className="num text-end">{t.score}</TableCell>
              <TableCell className="text-end"><FeeBadge bps={t.fee_bps} /></TableCell>
              <TableCell><OutcomeBadge t={t} /></TableCell>
              <TableCell className="num text-end">
                {t.settle ? <span className={t.settle.pool_pnl < 0n ? "text-destructive" : "text-foreground"}>{t.settle.pool_pnl >= 0n ? "+" : ""}{fmt(t.settle.pool_pnl, 4)} {B}</span> : <span className="text-muted-foreground">pending</span>}
              </TableCell>
              <TableCell>
                <a href={txUrl(t.tx)} target="_blank" rel="noreferrer" aria-label={`Trade ${t.id} on the explorer`} className="text-muted-foreground hover:text-foreground">
                  <ExternalLinkIcon className="size-4" />
                </a>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
