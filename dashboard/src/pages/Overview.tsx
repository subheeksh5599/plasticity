import { ArrowRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { Widget, WidgetHeader, WidgetValue } from "@/kit/widgets/widget";
import { FeeBars } from "@/components/fee-bars";
import { NetworkDiagram } from "@/components/network-diagram";
import { FirstTrade } from "@/components/first-trade";
import { TradesTable } from "@/components/trades-table";
import { fmt, price } from "@/lib/chain";
import { deployment, roleOf } from "@/lib/deployment";
import { href } from "@/lib/router";
import { avg, useApp, type Trade } from "@/lib/store";

const later = (xs: Trade[]) => xs.slice(0, Math.ceil(xs.length / 2)); // trades are newest first
const bps = (xs: Trade[]) => (xs.length ? `${avg(later(xs).map((t) => t.fee_bps)).toFixed(1)} bps` : "none yet");

export function Overview() {
  const { loaded, trades, settles, net, price: p, reserves, wallet, chainError } = useApp();
  const me = wallet?.publicKey() ?? null;

  if (!loaded) return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Overview" description="Reading every trade on the pool from Stellar testnet. The first load takes about 20 seconds; meanwhile you can make a trade." />
      <Widget>
        <WidgetHeader title="Make a real trade in one click" />
        <div className="px-5"><FirstTrade /></div>
      </Widget>
      <Loading />
    </div>
  );
  if (chainError && !net) return <p className="text-sm text-destructive">Could not read Stellar testnet: {chainError}</p>;

  const settled = trades.filter((t) => t.settle);
  const toxic = settled.filter((t) => t.settle!.label > 0);
  const benign = settled.filter((t) => t.settle!.label < 0);
  const learned = settles.filter((s) => s.learned).length;
  const byKind = (k: string) => trades.filter((t) => roleOf(t.trader, me).kind === k);
  const arb = byKind("arb");
  const noise = byKind("noise");
  // For the people whose money is in the pool: the same settled trades, priced at a flat 30 bps versus
  // the network's fee. Assumes the same trades would have happened at 30 bps (arbitrage that skipped a
  // high quote would have traded, so this understates the difference).
  const valuePusd = (t: Trade) => (p ? Number(t.a_in ? (t.amount_in * p[1]) / 10n ** 14n : t.amount_in) / 1e7 : 0);
  const extra = (xs: Trade[]) => xs.reduce((a, t) => a + (Math.max(0, t.fee_bps - 30) / 1e4) * valuePusd(t), 0);
  const taken = toxic.reduce((a, t) => a - Number(t.settle!.pool_pnl) / 1e7, 0);
  const extraAll = extra(settled), extraToxic = extra(toxic);
  const ours = new Set([...Object.values(deployment.agents), deployment.lp, ...(deployment.ourTestWallets ?? [])]);
  const visitors = trades.filter((t) => !ours.has(t.trader));
  const visitorWallets = new Set(visitors.map((t) => t.trader)).size;
  const dev = p && p[1] > 0n ? Number(((p[0] > p[1] ? p[0] - p[1] : p[1] - p[0]) * 10000n) / p[1]) : 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Overview"
        description="A liquidity pool whose fee is set, trade by trade, by a neural network inside the contract. Everything here is read live from Stellar testnet."
        actions={<Button nativeButton={false} render={<a href={href("trade")} />}>Make a trade <ArrowRightIcon data-icon="inline-end" /></Button>}
      />

      <Widget>
        <WidgetHeader title="Make a real trade in one click" />
        <div className="px-5"><FirstTrade /></div>
      </Widget>

      <Widget>
        <WidgetHeader title="For the people whose money is in the pool" action={<a className="text-sm text-primary hover:underline" href={href("earn")}>Become one →</a>} />
        <div className="grid grid-cols-1 gap-4 px-5 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <span className="text-sm text-muted-foreground">Informed traders took</span>
            <span className="num text-2xl font-semibold">{taken.toFixed(2)} PUSD</span>
            <span className="text-xs text-muted-foreground">from the pool, on {toxic.length} trades that settled toxic</span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-sm text-muted-foreground">The network charged them back</span>
            <span className="num text-2xl font-semibold text-primary">{taken > 0 ? Math.round((100 * extraToxic) / taken) : 0}%</span>
            <span className="text-xs text-muted-foreground">{extraToxic.toFixed(2)} PUSD in fees above the flat 30 bps, on those same trades</span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-sm text-muted-foreground">Extra earned vs a flat 30 bps pool</span>
            <span className="num text-2xl font-semibold">+{extraAll.toFixed(2)} PUSD</span>
            <span className="text-xs text-muted-foreground">on all {settled.length} settled trades, at today’s price; ordinary trades mostly still pay 30</span>
          </div>
        </div>
      </Widget>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Widget>
          <WidgetHeader title="Outside traders" />
          <WidgetValue value={visitorWallets} caption={`wallets that are not ours (agents and test wallets excluded), ${visitors.length} trades`} />
        </Widget>
        <Widget>
          <WidgetHeader title="Trades" />
          <WidgetValue value={trades.length} caption={`${settled.length} settled, ${trades.length - settled.length} waiting`} />
        </Widget>
        <Widget>
          <WidgetHeader title="Settled toxic" />
          <WidgetValue value={toxic.length} caption={settled.length ? `${Math.round((100 * toxic.length) / settled.length)}% of settled trades` : "none settled yet"} />
        </Widget>
        <Widget>
          <WidgetHeader title="Learning steps" />
          <WidgetValue value={learned} caption={net ? `bias ${net.bias}, from −300` : ""} />
        </Widget>
        <Widget>
          <WidgetHeader title="Pool vs Reflector" />
          <WidgetValue value={`${dev} bps`} caption={p ? `${price(p[0])} vs ${price(p[1])} ${deployment.tokenB.code} per XLM. A wide gap means the fee is keeping arbitrage out: the arbitrage bot skips trades whose fee would eat its profit` : ""} />
        </Widget>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Widget>
          <WidgetHeader title="Fee per trade" action={<span className="text-xs text-muted-foreground">red settled toxic, green benign, grey waiting</span>} />
          {trades.length === 0 ? (
            <p className="px-5 pb-2 text-sm text-muted-foreground">No trades yet on this pool.</p>
          ) : (
            <div className="px-5"><FeeBars trades={trades.slice(0, 120)} className="aspect-auto h-64 w-full" /></div>
          )}
        </Widget>
        <Widget>
          <WidgetHeader title="What it charges" />
          <div className="flex flex-col gap-3 px-5 text-sm">
            <Row label="Trades that settled toxic" value={bps(toxic)} hint="later half" />
            <Row label="Trades that settled benign" value={bps(benign)} hint="later half" />
            <Row label="Arbitrage agent" value={bps(arb)} hint={`${arb.length} trades`} />
            <Row label="Noise traders" value={bps(noise)} hint={`${noise.length} trades`} />
            <p className="text-muted-foreground">The base fee is 30 bps. A new pool charges everyone that until settled trades teach it otherwise.</p>
          </div>
        </Widget>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Widget>
          <WidgetHeader title="Last trade, inside the network" action={<a className="text-sm text-muted-foreground hover:text-foreground" href={href("network")}>Network</a>} />
          <div className="flex flex-col gap-3 px-5">
            <NetworkDiagram
              x={trades[0] ? trades[0].x : null}
              h1={trades[0] ? trades[0].hidden : null}
              h2={trades[0] ? trades[0].h2 : null}
              w={net?.w}
              bias={net?.bias}
              score={trades[0]?.score ?? null}
              fee={trades[0]?.fee_bps ?? null}
            />
            <p className="text-sm text-muted-foreground">
              {trades[0] ? `Trade #${trades[0].id} lit these units and scored ${trades[0].score}, so it paid ${trades[0].fee_bps} bps.` : "Lights up with the next trade."}
            </p>
            {reserves && <p className="num text-sm text-muted-foreground">Reserves {fmt(reserves[0], 0)} XLM and {fmt(reserves[1], 2)} {deployment.tokenB.code}</p>}
          </div>
        </Widget>
        <Widget>
          <WidgetHeader title="Latest trades" action={<a className="text-sm text-muted-foreground hover:text-foreground" href={href("trades")}>All {trades.length}</a>} />
          <TradesTable trades={trades.slice(0, 8)} me={me} />
        </Widget>
      </div>
    </div>
  );
}

function Row({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b pb-2 last:border-b-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex items-baseline gap-2"><span className="num font-medium">{value}</span>{hint && <span className="text-xs text-muted-foreground">{hint}</span>}</span>
    </div>
  );
}

function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <Skeleton className="h-10 w-64" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}</div>
      <Skeleton className="h-80 rounded-2xl" />
    </div>
  );
}
