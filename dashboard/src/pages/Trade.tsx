import { useEffect, useMemo, useState } from "react";
import { ExternalLinkIcon, RefreshCwIcon, WalletIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toast";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { Segmented } from "@/kit/ui-patterns/segmented";
import { StatusBadge } from "@/kit/ui-patterns/status-badge";
import { Widget, WidgetHeader } from "@/kit/widgets/widget";
import { NetworkDiagram } from "@/components/network-diagram";
import { TradesTable } from "@/components/trades-table";
import {
  addTrustline, addr, fmt, friendbot, i128, invoke, read, u32, PRICE_ONE, UNIT,
  type Quote, type Settlement, type TradeRef,
} from "@/lib/chain";
import { accountUrl, deployment, short, txUrl } from "@/lib/deployment";
import { useApp } from "@/lib/store";

const A = deployment.tokenA;
const B = deployment.tokenB;

export function Trade() {
  const { wallet, bal, newWallet, refreshWallet, trades, latest, config, price } = useApp();
  const [dir, setDir] = useState<"sell" | "buy">("sell");
  const [amount, setAmount] = useState("25");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const me = wallet?.publicKey() ?? null;

  const aIn = dir === "sell";
  const units = useMemo(() => {
    const n = Number(amount);
    return Number.isFinite(n) && n > 0 ? BigInt(Math.round(n * 1e7)) : 0n;
  }, [amount]);

  // live quote: the same evaluation swap runs, by simulation
  useEffect(() => {
    if (!units) { setQuote(null); return; }
    let live = true;
    const who = me ?? deployment.lp;
    const t = setTimeout(() => {
      read<Quote>("quote", addr(who), addr(aIn ? A.contract : B.contract), i128(units))
        .then((q) => { if (live) { setQuote(q); setQuoteErr(null); } })
        .catch((e) => { if (live) { setQuote(null); setQuoteErr((e as Error).message); } });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [units, aIn, me, latest]);

  const mine = trades.filter((t) => t.trader === me);
  const due = mine.filter((t) => !t.settle && config && latest !== null && latest >= t.ledger + config.settle_ledgers);

  const step = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      toast.add({ type: "error", title: `${label} failed`, description: (e as Error).message });
    } finally {
      setBusy(null);
      void refreshWallet();
    }
  };

  const setup = () => step("Wallet setup", async () => {
    let kp = wallet;
    if (!kp) { newWallet(); kp = useApp.getState().wallet; }
    if (!kp) return;
    if (!bal?.exists) await friendbot(kp.publicKey());
    await refreshWallet();
    if (useApp.getState().bal?.pusd === null) await addTrustline(kp);
    toast.add({ type: "success", title: "Wallet ready", description: "10,000 test XLM from friendbot and a trustline for PUSD. Sell some XLM to get PUSD." });
  });

  const swap = () => step("Swap", async () => {
    if (!wallet || !quote) return;
    const sent = await invoke<TradeRef>(wallet, "swap", addr(wallet.publicKey()), addr(aIn ? A.contract : B.contract), i128(units), i128((quote.amount_out * 99n) / 100n));
    toast.add({
      type: "success",
      title: `Trade #${sent.result.id} done at ${quote.fee_bps} bps`,
      description: `It settles in about ${Math.round(((config?.settle_ledgers ?? 60) * 5) / 60)} minutes. The keeper, or you, can settle it then.`,
      actionProps: { children: "Explorer", onClick: () => window.open(txUrl(sent.hash), "_blank") },
    });
    void useApp.getState().refresh();
  });

  const settle = (trader: string, n: number, id: number) => step("Settle", async () => {
    if (!wallet) return;
    const s = await invoke<Settlement>(wallet, "settle", addr(trader), u32(n));
    toast.add({
      type: "success",
      title: `Trade #${id} settled ${s.result.label > 0 ? "toxic" : "benign"}`,
      description: s.result.learned ? "The network learned from it in the same transaction." : "The network already agreed by its margin, so the weights stayed.",
      actionProps: { children: "Explorer", onClick: () => window.open(txUrl(s.hash), "_blank") },
    });
    void useApp.getState().refresh();
  });

  const ready = !!wallet && !!bal?.exists && bal.pusd !== null;
  const have = bal ? (aIn ? bal.xlm - 2n * UNIT : bal.pusd ?? 0n) : 0n;
  const enough = units > 0n && units <= have;
  const worth = quote && price ? (aIn ? (units * price[1]) / PRICE_ONE : quote.amount_out) : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Trade"
        description="Swap against the live pool from a throwaway testnet wallet. The network prices your trade on-chain, and learns from it when it settles."
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Widget>
          <WidgetHeader title="Your testnet wallet" icon={WalletIcon} action={wallet && <Button variant="ghost" size="icon-sm" aria-label="Refresh balances" onClick={() => void refreshWallet()}><RefreshCwIcon /></Button>} />
          <div className="flex flex-col gap-4 px-5">
            {wallet ? (
              <div className="flex flex-col gap-1 text-sm">
                <a className="num inline-flex items-center gap-1 hover:underline" href={accountUrl(wallet.publicKey())} target="_blank" rel="noreferrer">{short(wallet.publicKey(), 6)} <ExternalLinkIcon className="size-3.5" /></a>
                <span className="num text-muted-foreground">
                  {bal?.exists ? `${fmt(bal.xlm)} XLM · ${bal.pusd === null ? "no PUSD trustline" : `${fmt(bal.pusd)} PUSD`}` : "not funded yet"}
                </span>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No wallet yet. One click makes a new testnet key in this browser and funds it from friendbot.</p>
            )}
            {!ready && <Button onClick={setup} disabled={!!busy}>{busy === "Wallet setup" ? "Setting up…" : "Create and fund a testnet wallet"}</Button>}
            <p className="text-xs text-muted-foreground">Testnet only. The key lives in this browser’s storage and holds test tokens with no value.</p>
          </div>
        </Widget>

        <Widget>
          <WidgetHeader title="Swap" />
          <div className="flex flex-col gap-4 px-5">
            <Segmented
              aria-label="Direction"
              value={dir}
              onChange={setDir}
              options={[{ value: "sell", label: "Sell XLM for PUSD" }, { value: "buy", label: "Buy XLM with PUSD" }]}
            />
            <div className="flex flex-col gap-2">
              <Label htmlFor="amt">Amount in {aIn ? "XLM" : "PUSD"}</Label>
              <Input id="amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="num" />
            </div>
            <div className="flex flex-col gap-1 text-sm">
              {quote ? (
                <>
                  <span>You get <span className="num font-medium">{fmt(quote.amount_out, 4)} {aIn ? "PUSD" : "XLM"}</span> at a fee of <span className="num font-medium">{quote.fee_bps} bps</span>.</span>
                  {worth !== null && <span className="text-muted-foreground">Score {quote.score}. Your edge against Reflector’s price before the fee: {quote.edge_bps} bps.</span>}
                </>
              ) : (
                <span className="text-muted-foreground">{quoteErr ?? "Enter an amount to see the network's quote."}</span>
              )}
            </div>
            <Button onClick={swap} disabled={!ready || !quote || !enough || !!busy}>
              {busy === "Swap" ? "Swapping…" : !ready ? "Set up the wallet first" : !enough ? `Not enough ${aIn ? "XLM" : "PUSD"}` : `Swap at ${quote?.fee_bps ?? "…"} bps`}
            </Button>
          </div>
        </Widget>
      </div>

      <Widget>
        <WidgetHeader title="What the network sees for this trade" action={quote && <StatusBadge tone={quote.fee_bps > 30 ? "warning" : "success"}>{quote.fee_bps > 30 ? "Above base fee" : "Base fee"}</StatusBadge>} />
        <div className="grid grid-cols-1 gap-6 px-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <Input_ label="Size against the reserve" value={quote ? `${quote.size_bps} bps` : "—"} />
            <Input_ label="Pool vs Reflector" value={quote ? `${quote.dev_bps} bps` : "—"} />
            <Input_ label="Recent movement" value={quote ? `${quote.vol_bps} bps` : "—"} />
            <Input_ label="Your edge vs the oracle" value={quote ? `${quote.edge_bps} bps` : "—"} />
            <Input_ label="Your settled trades" value={quote ? String(quote.trader_trades) : "—"} />
            <Input_ label="Of those, toxic" value={quote ? String(quote.trader_toxic) : "—"} />
            <Input_ label="Direction" value={quote ? (quote.away ? "away from Reflector's price" : "toward Reflector's price") : "—"} />
            <Input_ label="Score → fee" value={quote ? `${quote.score} → ${quote.fee_bps} bps` : "—"} />
          </dl>
          <div className="flex flex-col gap-2">
            <NetworkDiagram
              x={quote ? BigInt(quote.x) : null}
              h1={quote ? BigInt(quote.hidden) : null}
              h2={quote ? Number(quote.h2) : null}
              w={useApp.getState().net?.w}
              bias={useApp.getState().net?.bias}
              score={quote ? Number(quote.score) : null}
              fee={quote ? Number(quote.fee_bps) : null}
            />
            <p className="text-xs text-muted-foreground">Computed by the pool contract for this exact trade, by simulation, before you sign. The swap runs the same network again on-chain and charges this fee.</p>
          </div>
        </div>
      </Widget>

      <Widget>
        <WidgetHeader title="Your trades" action={due.length > 0 && <span className="text-sm text-muted-foreground">{due.length} ready to settle</span>} />
        {mine.length === 0 ? (
          <p className="px-5 pb-2 text-sm text-muted-foreground">Your trades appear here. Each one settles about five minutes after it lands; you can settle it yourself, it needs no permission.</p>
        ) : (
          <>
            {due.length > 0 && (
              <div className="flex flex-wrap gap-2 px-5">
                {due.map((t) => (
                  <Button key={t.id} size="sm" variant="outline" disabled={!!busy} onClick={() => settle(t.trader, t.n, t.id)}>Settle #{t.id}</Button>
                ))}
              </div>
            )}
            <TradesTable trades={mine} me={me} />
          </>
        )}
      </Widget>
    </div>
  );
}

function Input_({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="num text-end">{value}</dd>
    </>
  );
}
