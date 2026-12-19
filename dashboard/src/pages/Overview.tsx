import { ArrowRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { Widget, WidgetHeader, WidgetValue } from "@/kit/widgets/widget";
import { FeeBars } from "@/components/fee-bars";
import { NetworkDiagram } from "@/components/network-diagram";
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

  if (!loaded) return <Loading />;
  if (chainError && !net) return <p className="text-sm text-destructive">Could not read Stellar testnet: {chainError}</p>;

  const settled = trades.filter((t) => t.settle);
  const toxic = settled.filter((t) => t.settle!.label > 0);
  const benign = settled.filter((t) => t.settle!.label < 0);
  const learned = settles.filter((s) => s.learned).length;
  const byKind = (k: string) => trades.filter((t) => roleOf(t.trader, me).kind === k);
  const arb = byKind("arb");
  const noise = byKind("noise");
  const dev = p && p[1] > 0n ? Number(((p[0] > p[1] ? p[0] - p[1] : p[1] - p[0]) * 10000n) / p[1]) : 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Overview"
        description="A liquidity pool whose fee is set, trade by trade, by a neural network inside the contract. Everything here is read live from Stellar testnet."
        actions={<Button nativeButton={false} render={<a href={href("trade")} />}>Make a trade <ArrowRightIcon data-icon="inline-end" /></Button>}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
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
          <WidgetValue value={`${dev} bps`} caption={p ? `${price(p[0])} vs ${price(p[1])} ${deployment.tokenB.code} per XLM` : ""} />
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
