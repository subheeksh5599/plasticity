import { CheckIcon, ExternalLinkIcon, LoaderIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { StatusBadge } from "@/kit/ui-patterns/status-badge";
import { Widget, WidgetHeader, WidgetValue } from "@/kit/widgets/widget";
import { HORIZON_URL } from "@/lib/chain";
import { accountUrl, short, txUrl } from "@/lib/deployment";

// The AI trader runs on our server (agents/src/ai.ts). This page reads its decision feed, and checks
// each decision against the chain: the record's SHA-256 must equal the memo of the commit transaction
// the agent sent before acting on it, and (from v2) the record's `prev` must be the hash of the decision
// before it, so a record dropped or rewritten in the feed shows up (agents/src/ledger.ts).
export const AI_FEED = "https://plasticity-ai.187.127.137.136.sslip.io";

type Option = { option: number; side: string; size_xlm: number; fee_bps: number; network_score: number; edge_pusd: number; edge_bps: number };
type Record_ = {
  v?: number; prev?: string | null; t: string; cycle: number; agent: string; model: string;
  market: { pool_price: number; reflector_price: number; pool_vs_oracle_bps: number; volatility_bps: number; your_balance: { xlm: number; pusd: number }; pool_view_of_you: { trades: number; toxic: number } };
  options: Option[]; record: { trades: number; settled: number; labelled_toxic: number; pnl_vs_oracle_pusd: number };
  decision: string; reason: string;
};
type Entry = { raw: string; hash: string; commit?: string; tx?: string; id?: number; error?: string; settled: { label: number; poolPnl: string; tx: string } | null };
type Feed = { agent: string; model: string; decisions: Entry[] };
type Status = { agent: string; model: string; turns: number; record: { trades: number; settled: number; labelled_toxic: number; pnl_vs_oracle_pusd: number } };

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Hash the record here, check it links to the decision before it, read the commit transaction's
 *  memo from the chain, compare. `before` is the previous decision in the feed, if it is loaded. */
async function verify(e: Entry, before?: Entry): Promise<{ ok: boolean; note: string }> {
  if (!e.commit) return { ok: false, note: "no commit transaction" };
  const mine = await sha256(e.raw);
  if (mine !== e.hash) return { ok: false, note: "record does not hash to the stated value" };
  const own = JSON.parse(e.raw) as Record_;
  if ((own.v ?? 1) >= 2 && before && own.prev !== before.hash) return { ok: false, note: "does not link to the decision before it" };
  const r = await fetch(`${HORIZON_URL}/transactions/${e.commit}`);
  if (!r.ok) return { ok: false, note: `commit transaction not found (${r.status})` };
  const tx = await r.json() as { memo_type: string; memo?: string; source_account: string; created_at: string };
  if (tx.memo_type !== "hash" || !tx.memo) return { ok: false, note: "commit has no hash memo" };
  const memo = [...atob(tx.memo)].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
  const rec = JSON.parse(e.raw) as Record_;
  if (tx.source_account !== rec.agent) return { ok: false, note: "commit sent by a different account" };
  const linked = (own.v ?? 1) >= 2 && before ? ", links to the decision before it" : "";
  return memo === mine
    ? { ok: true, note: `matches the memo committed on chain at ${tx.created_at.slice(11, 19)} UTC${linked}` }
    : { ok: false, note: "memo on chain differs from this record" };
}

function Verify({ e, before }: { e: Entry; before?: Entry }) {
  const [s, setS] = useState<"idle" | "busy" | { ok: boolean; note: string }>("idle");
  if (s === "idle") return <Button size="sm" variant="outline" onClick={async () => { setS("busy"); try { setS(await verify(e, before)); } catch (x) { setS({ ok: false, note: (x as Error).message }); } }}>Check on chain</Button>;
  if (s === "busy") return <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><LoaderIcon className="size-3 animate-spin" />checking</span>;
  return (
    <span className={`inline-flex items-center gap-1 text-xs ${s.ok ? "text-success" : "text-destructive"}`}>
      {s.ok ? <CheckIcon className="size-3" /> : <XIcon className="size-3" />}{s.note}
    </span>
  );
}

const Tx = ({ hash, label }: { hash: string; label: string }) => (
  <a className="inline-flex items-center gap-1 text-xs text-primary hover:underline" href={txUrl(hash)} target="_blank" rel="noreferrer">
    {label} <ExternalLinkIcon className="size-3" />
  </a>
);

function Outcome({ e }: { e: Entry }) {
  // The pool refuses a swap whose output fell more than 1% below the quote (contract error #4).
  // The AI takes a minute or two to decide, so the price often moves first: that is the guard
  // working, not a fault, and the decision itself is still committed on chain.
  if (e.error && /slippage/i.test(e.error)) return <span title={e.error}><StatusBadge tone="warning">Skipped: price moved</StatusBadge></span>;
  if (e.error) return <span title={e.error}><StatusBadge tone="danger">Failed</StatusBadge></span>;
  if (!e.tx) return <StatusBadge tone="muted" dot={false}>Waited</StatusBadge>;
  if (!e.settled) return <StatusBadge tone="neutral">Traded, settling</StatusBadge>;
  const won = -Number(e.settled.poolPnl) / 1e7;
  return <StatusBadge tone={e.settled.label > 0 ? "warning" : "success"}>{e.settled.label > 0 ? "Toxic" : "Benign"}, {won >= 0 ? "+" : ""}{won.toFixed(4)} PUSD</StatusBadge>;
}

function Latest({ e, before }: { e: Entry; before?: Entry }) {
  const r = JSON.parse(e.raw) as Record_;
  const chosen = r.decision.startsWith("trade") ? Number(r.decision.split(" ")[1]) : null;
  return (
    <Widget className="min-w-0">
      <WidgetHeader title="Latest decision" action={<span className="text-xs text-muted-foreground">{new Date(r.t).toLocaleTimeString()}</span>} />
      <div className="flex flex-col gap-4 px-5">
        <blockquote className="border-s-2 border-primary ps-4 text-base text-pretty">{r.reason}</blockquote>
        <div className="flex flex-wrap items-center gap-3">
          <Outcome e={e} />
          {e.commit && <Tx hash={e.commit} label="Decision committed" />}
          {e.tx && <Tx hash={e.tx} label={`Trade #${e.id}`} />}
          <Verify e={e} before={before} />
        </div>
        <p className="text-sm text-muted-foreground">
          What it saw: pool {r.market.pool_price.toFixed(5)} vs Reflector {r.market.reflector_price.toFixed(5)} ({r.market.pool_vs_oracle_bps >= 0 ? "+" : ""}{r.market.pool_vs_oracle_bps} bps),
          volatility {r.market.volatility_bps} bps. The pool has seen {r.market.pool_view_of_you.trades} trades from it, {r.market.pool_view_of_you.toxic} toxic.
        </p>
      </div>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Option</TableHead>
              <TableHead>Trade</TableHead>
              <TableHead className="text-end">Network score</TableHead>
              <TableHead className="text-end">Fee quoted</TableHead>
              <TableHead className="text-end">Edge after fee</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {r.options.map((o) => (
              <TableRow key={o.option} className={o.option === chosen ? "bg-primary/10" : ""}>
                <TableCell className="num">{o.option}{o.option === chosen && <span className="ms-2 text-xs font-medium text-primary">chosen</span>}</TableCell>
                <TableCell>{o.side.replace(" for PUSD", "").replace(" with PUSD", "")}, {o.size_xlm} XLM</TableCell>
                <TableCell className="num text-end">{o.network_score}</TableCell>
                <TableCell className="num text-end">{o.fee_bps} bps</TableCell>
                <TableCell className={`num text-end ${o.edge_pusd > 0 ? "text-success" : "text-muted-foreground"}`}>{o.edge_pusd > 0 ? "+" : ""}{o.edge_pusd.toFixed(4)} PUSD ({o.edge_bps} bps)</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Widget>
  );
}

/** The fee the network quotes the agent for its smallest trade, turn by turn. */
function FeeTrend({ list }: { list: Entry[] }) {
  const pts = list.slice().reverse().map((e) => {
    const r = JSON.parse(e.raw) as Record_;
    return Math.min(...r.options.map((o) => o.fee_bps));
  }).filter(Number.isFinite);
  if (pts.length < 2) return <p className="px-5 text-sm text-muted-foreground">Needs a few more turns.</p>;
  const max = Math.max(...pts, 60), W = 600, H = 120;
  const path = pts.map((p, i) => `${i ? "L" : "M"}${(i / (pts.length - 1)) * W},${H - (p / max) * (H - 8)}`).join(" ");
  return (
    <div className="px-5">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-32 w-full" preserveAspectRatio="none" role="img" aria-label={`Lowest fee quoted per turn, from ${pts[0]} to ${pts[pts.length - 1]} bps`}>
        <line x1="0" x2={W} y1={H - (30 / max) * (H - 8)} y2={H - (30 / max) * (H - 8)} stroke="currentColor" className="text-border" strokeDasharray="4 4" />
        <path d={path} fill="none" stroke="currentColor" strokeWidth="2" className="text-primary" vectorEffect="non-scaling-stroke" />
      </svg>
      <p className="text-xs text-muted-foreground">Lowest fee the pool quoted it each turn, oldest on the left. The dashed line is the 30 bps base fee. If the network learns the agent is informed, this line rises.</p>
    </div>
  );
}

export function Agent() {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const [f, s] = await Promise.all([
          fetch(`${AI_FEED}/decisions?limit=120`).then((r) => r.json() as Promise<Feed>),
          fetch(`${AI_FEED}/status`).then((r) => r.json() as Promise<Status>),
        ]);
        if (live) { setFeed(f); setStatus(s); setErr(null); }
      } catch (e) {
        if (live) setErr(`Could not reach the agent's feed: ${(e as Error).message}`);
      }
    };
    load();
    const id = setInterval(load, 20_000);
    return () => { live = false; clearInterval(id); };
  }, []);

  const list = feed?.decisions ?? [];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="AI trader"
        description="A language model trading against the pool's on-chain network. Every two to three minutes it reads the market, asks the pool to quote six trades, and decides to take one or wait. It cannot see the network's weights, only its quotes, and the network learns from its trades like anyone else's. Each decision is committed on chain before the agent acts."
      />
      {err && <p className="text-sm text-destructive">{err}</p>}
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Widget>
          <WidgetHeader title="Model" />
          <WidgetValue size="md" value={status ? status.model.split("/").pop() : <Skeleton className="h-7 w-24" />} caption={status ? <a className="hover:underline" href={accountUrl(status.agent)} target="_blank" rel="noreferrer">wallet {short(status.agent)}</a> : ""} />
        </Widget>
        <Widget>
          <WidgetHeader title="Decisions" />
          <WidgetValue value={status?.turns ?? "—"} caption={status ? `${status.record.trades} trades, ${status.turns - status.record.trades} waits` : ""} />
        </Widget>
        <Widget>
          <WidgetHeader title="Labelled toxic" />
          <WidgetValue value={status ? `${status.record.labelled_toxic} / ${status.record.settled}` : "—"} caption="of its settled trades" />
        </Widget>
        <Widget>
          <WidgetHeader title="Result vs Reflector" />
          <WidgetValue value={status ? `${status.record.pnl_vs_oracle_pusd >= 0 ? "+" : ""}${status.record.pnl_vs_oracle_pusd.toFixed(4)}` : "—"} caption="PUSD, settled trades, at the oracle price" />
        </Widget>
      </div>
      {list[0] ? <Latest e={list[0]} before={list[1]} /> : !err && <Skeleton className="h-80 w-full rounded-2xl" />}
      <Widget className="min-w-0">
        <WidgetHeader title="What the network charges it" />
        <FeeTrend list={list} />
      </Widget>
      <Widget className="min-w-0">
        <WidgetHeader title="Every decision" />
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Outcome</TableHead>
                <TableHead>Its reasoning</TableHead>
                <TableHead>On chain</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((e, i) => {
                const r = JSON.parse(e.raw) as Record_;
                return (
                  <TableRow key={e.hash}>
                    <TableCell className="num whitespace-nowrap text-muted-foreground">{new Date(r.t).toLocaleTimeString()}</TableCell>
                    <TableCell><Outcome e={e} /></TableCell>
                    <TableCell className="min-w-72 whitespace-normal text-pretty">{r.reason}</TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        {e.commit && <Tx hash={e.commit} label="commit" />}
                        {e.tx && <Tx hash={e.tx} label={`trade #${e.id}`} />}
                        <Verify e={e} before={list[i + 1]} />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </Widget>
    </div>
  );
}
