import { useEffect, useMemo, useState } from "react";
import { CheckIcon, ExternalLinkIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toast";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { StatusBadge } from "@/kit/ui-patterns/status-badge";
import { Widget, WidgetHeader } from "@/kit/widgets/widget";
import { NetworkDiagram } from "@/components/network-diagram";
import { addr, invoke, read, readAt, type Inference, type ModelInfo } from "@/lib/chain";
import { contractUrl, deployment, short, txUrl } from "@/lib/deployment";
import { encode, fee, forward, score } from "@/lib/net";
import * as pk from "@/lib/passkey";
import { useApp } from "@/lib/store";
import weights from "../../../experiments/weights.json";
import { nativeToScVal } from "@stellar/stellar-sdk";

type Inputs = { size_bps: number; dev_bps: number; vol_bps: number; edge_bps: number; trader_trades: number; trader_toxic: number; away: boolean };

const PRESETS: { name: string; what: string; t: Inputs }[] = [
  { name: "Ordinary trade", what: "Small, pool near the oracle price, no edge, a trader with a clean record.", t: { size_bps: 40, dev_bps: 10, vol_bps: 10, edge_bps: 0, trader_trades: 5, trader_toxic: 0, away: true } },
  { name: "Arbitrage", what: "The pool is 2.5% off Reflector's price and this trade takes the gap: a 1.1% edge, from a trader whose past trades mostly settled toxic.", t: { size_bps: 120, dev_bps: 250, vol_bps: 150, edge_bps: 110, trader_trades: 20, trader_toxic: 15, away: false } },
  { name: "Fresh wallet, big edge", what: "The same edge from a brand-new address with no record: can it still be caught?", t: { size_bps: 150, dev_bps: 300, vol_bps: 200, edge_bps: 140, trader_trades: 0, trader_toxic: 0, away: false } },
  { name: "Big push away", what: "A large trade that drags the pool away from the oracle price, with no edge for the trader.", t: { size_bps: 900, dev_bps: 40, vol_bps: 60, edge_bps: 0, trader_trades: 2, trader_toxic: 0, away: true } },
];

const SLIDERS: { key: keyof Inputs; label: string; max: number; unit: string }[] = [
  { key: "size_bps", label: "Trade size against the reserve", max: 2000, unit: "bps" },
  { key: "dev_bps", label: "Pool price vs Reflector", max: 1000, unit: "bps" },
  { key: "vol_bps", label: "Recent movement", max: 1000, unit: "bps" },
  { key: "edge_bps", label: "Trader's edge vs the oracle", max: 500, unit: "bps" },
  { key: "trader_trades", label: "Trader's settled trades", max: 31, unit: "" },
  { key: "trader_toxic", label: "Of those, toxic", max: 31, unit: "" },
];

const args = (who: string, t: Inputs) => [
  addr(who),
  ...(["size_bps", "dev_bps", "vol_bps", "edge_bps", "trader_trades", "trader_toxic"] as const).map((k) => nativeToScVal(t[k], { type: "u32" })),
  nativeToScVal(t.away),
];

export function Model() {
  const { net, wallet, trades, passkey } = useApp();
  const [t, setT] = useState<Inputs>(PRESETS[1].t);
  const [res, setRes] = useState<{ inf: Inference; ledger: number; raw: string; cpu: number | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [model, setModel] = useState<ModelInfo | null>(null);
  const [recorded, setRecorded] = useState<string | null>(null);
  const who = passkey ?? wallet?.publicKey() ?? deployment.lp;

  useEffect(() => { read<ModelInfo>("model").then(setModel).catch(() => setModel(null)); }, []);

  // run the contract by simulation whenever the inputs change
  useEffect(() => {
    let live = true;
    setRecorded(null);
    const h = setTimeout(() => {
      readAt<Inference>("run_model", ...args(who, t))
        .then((r) => { if (live) { setRes({ inf: r.result, ledger: r.ledger, raw: r.rawXdr, cpu: r.cpu }); setErr(null); } })
        .catch((e) => { if (live) setErr((e as Error).message); });
    }, 250);
    return () => { live = false; clearTimeout(h); };
  }, [t, who]);

  // the browser's own copy of the network, with the weights the contract holds right now
  const local = useMemo(() => {
    if (!net) return null;
    const x = encode(t);
    const { h1, h2 } = forward(x);
    const s = score(net.w, net.bias, h2);
    return { x, h1, h2, score: s, fee: fee(s) };
  }, [t, net]);

  const inf = res?.inf ?? null;
  const agrees = !!(inf && local && BigInt(inf.x) === local.x && BigInt(inf.h1) === local.h1 && Number(inf.h2) === local.h2 && Number(inf.score) === local.score);

  const record = async () => {
    if (!passkey && !wallet) { toast.add({ type: "error", title: "Set up a wallet first", description: "On the Trade page: one tap for a passkey wallet." }); return; }
    setBusy(true);
    try {
      const sent = passkey ? await pk.poolCall<Inference>("run_model", args(passkey, t)) : await invoke<Inference>(wallet!, "run_model", ...args(wallet!.publicKey(), t));
      setRecorded(sent.hash);
      toast.add({ type: "success", title: `Recorded on-chain: score ${sent.result.score}, fee ${sent.result.fee_bps} bps`, actionProps: { children: "Explorer", onClick: () => window.open(txUrl(sent.hash), "_blank") } });
    } catch (e) {
      toast.add({ type: "error", title: "Could not record it", description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const rep = weights.report;
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const mainTrades = rep.data.mainnet_trades;
  const testnetTrades = rep.data.testnet_trades;
  const last = trades[0];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Model"
        description="Run the neural network that lives in the pool contract. Pick a trade or move the inputs: the contract on Stellar testnet computes every layer and returns the score that would set the fee."
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Widget>
          <WidgetHeader title="Inputs" />
          <div className="flex flex-col gap-4 px-5">
            <div className="grid grid-cols-2 gap-2">
              {PRESETS.map((p) => (
                <Button key={p.name} variant={JSON.stringify(p.t) === JSON.stringify(t) ? "default" : "outline"} size="sm" onClick={() => setT(p.t)}>{p.name}</Button>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">{PRESETS.find((p) => JSON.stringify(p.t) === JSON.stringify(t))?.what ?? "Your own inputs."}</p>
            {SLIDERS.map((s) => (
              <div key={s.key} className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <Label htmlFor={s.key}>{s.label}</Label>
                  <span className="num text-sm">{t[s.key] as number}{s.unit && ` ${s.unit}`}</span>
                </div>
                <input
                  id={s.key}
                  type="range"
                  min={0}
                  max={s.max}
                  value={t[s.key] as number}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    const next = { ...t, [s.key]: v };
                    if (next.trader_toxic > next.trader_trades) next.trader_toxic = next.trader_trades; // a rate can't pass 100%
                    setT(next);
                  }}
                  className="h-2 w-full cursor-pointer accent-[var(--primary)]"
                />
              </div>
            ))}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={t.away} onChange={(e) => setT({ ...t, away: e.target.checked })} className="size-4 accent-[var(--primary)]" />
              The trade pushes the price away from Reflector’s
            </label>
            {last && (
              <Button variant="ghost" size="sm" className="self-start" onClick={() => window.open(txUrl(last.tx), "_blank")}>
                Latest real trade on the pool: #{last.id}, scored {last.score}, paid {last.fee_bps} bps <ExternalLinkIcon data-icon="inline-end" />
              </Button>
            )}
          </div>
        </Widget>

        <Widget>
          <WidgetHeader
            title="What the contract computed"
            action={inf ? <StatusBadge tone={inf.fee_bps > 30 ? "warning" : "success"}>{inf.fee_bps > 30 ? `Charges ${inf.fee_bps} bps` : "Base fee"}</StatusBadge> : undefined}
          />
          <div className="flex flex-col gap-4 px-5">
            {err && <p className="text-sm text-destructive">{err}</p>}
            <NetworkDiagram
              x={inf ? BigInt(inf.x) : null}
              h1={inf ? BigInt(inf.h1) : null}
              h2={inf ? Number(inf.h2) : null}
              w={net?.w}
              bias={net?.bias}
              score={inf ? Number(inf.score) : null}
              fee={inf ? Number(inf.fee_bps) : null}
            />
            <div className="flex flex-col gap-1.5 rounded-xl border p-3 text-sm">
              <span>
                Computed by contract <a className="num underline-offset-2 hover:underline" href={contractUrl(deployment.pool)} target="_blank" rel="noreferrer">{short(deployment.pool)}</a>
                {res && <> against ledger <span className="num">{res.ledger.toLocaleString("en-US")}</span></>}
                {res?.cpu ? <>, <span className="num">{res.cpu.toLocaleString("en-US")}</span> instructions</> : null}.
              </span>
              <span className="text-muted-foreground">This run is a simulation: a Stellar RPC node executed the deployed contract and returned its answer, with nothing written. To put it on the ledger, record it.</span>
              <span className="flex items-center gap-1.5">
                {agrees ? <CheckIcon className="size-4 text-primary" /> : <XIcon className="size-4 text-muted-foreground" />}
                {agrees ? "This page’s own copy of the network, run in your browser, got the identical layers and score." : "Waiting for both answers to compare."}
              </span>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button size="sm" onClick={record} disabled={busy || !inf}>{busy ? "Recording…" : "Record this run on-chain"}</Button>
                {recorded && <a className="num inline-flex items-center gap-1 text-sm hover:underline" href={txUrl(recorded)} target="_blank" rel="noreferrer">tx {short(recorded, 6)} <ExternalLinkIcon className="size-3.5" /></a>}
                {!wallet && !passkey && <span className="text-xs text-muted-foreground">Needs a wallet from the Trade page.</span>}
              </div>
            </div>
            {res && (
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground">Raw call and result</summary>
                <pre className="num mt-2 overflow-x-auto rounded-lg bg-muted p-3 whitespace-pre-wrap break-all">{`run_model(${who.slice(0, 6)}…, ${t.size_bps}, ${t.dev_bps}, ${t.vol_bps}, ${t.edge_bps}, ${t.trader_trades}, ${t.trader_toxic}, ${t.away})
→ ${JSON.stringify(inf, (_, v) => (typeof v === "bigint" ? v.toString() : v))}
result XDR ${res.raw}`}</pre>
              </details>
            )}
          </div>
        </Widget>
      </div>

      <Widget>
        <WidgetHeader title="Where the model came from, and what it can’t do yet" />
        <div className="grid grid-cols-1 gap-6 px-5 text-sm lg:grid-cols-2">
          <ul className="flex flex-col gap-2 text-muted-foreground">
            <li><span className="font-medium text-foreground">Trained on real Stellar trades.</span> {mainTrades.toLocaleString("en-US")} trades of $1 or more from Stellar mainnet’s XLM/USDC constant-product pool over 14 days, plus {testnetTrades.toLocaleString("en-US")} trades on our testnet pools. Every label follows the contract’s own rule: the pool’s result at the oracle price five minutes later.</li>
            <li><span className="font-medium text-foreground">Layers 1 and 2 are frozen in the contract.</span> Every weight is −1, 0 or +1 ({rep.weights_nonzero.layer1 + rep.weights_nonzero.layer2} of them non-zero), compiled into the Wasm. The contract reports their hash: <span className="num text-foreground">{model ? `${model.frozen_sha256.slice(0, 16)}…` : "reading"}</span>.</li>
            <li><span className="font-medium text-foreground">The output layer keeps learning.</span> It started from training and moves on every settle that misses its margin: {model?.steps ?? 0} learning steps on this pool so far.</li>
            <li><span className="font-medium text-foreground">The problem is real on mainnet.</span> Before fees, traders took 24 bps of every dollar traded from that pool’s liquidity providers, measured against the price five minutes later ($1,997 on $833k over two weeks). Its flat 30 bps fee happened to cover it.</li>
          </ul>
          <div className="flex flex-col gap-2">
            <p className="text-muted-foreground">Held-out tests, scored once, never seen in training.</p>
            <table className="w-full text-sm">
              <thead className="text-muted-foreground"><tr><th className="py-1 text-start font-normal"></th><th className="text-end font-normal">Network</th><th className="text-end font-normal">Majority guess</th><th className="text-end font-normal">Fee toxic / benign</th></tr></thead>
              <tbody className="num">
                <tr className="border-t"><td className="py-1.5">Mainnet, last 4 days ({rep.test_mainnet.n.toLocaleString("en-US")} trades)</td><td className="text-end">{pct(rep.test_mainnet.network.accuracy)}</td><td className="text-end">{pct(rep.test_mainnet.majority_accuracy)}</td><td className="text-end">{Math.round(rep.test_mainnet.network.avg_fee_toxic_bps)} / {Math.round(rep.test_mainnet.network.avg_fee_benign_bps)} bps</td></tr>
                <tr className="border-t"><td className="py-1.5">Testnet, newest {rep.test_testnet.n} trades</td><td className="text-end">{pct(rep.test_testnet.network.accuracy)}</td><td className="text-end">{pct(rep.test_testnet.majority_accuracy)}</td><td className="text-end">{Math.round(rep.test_testnet.network.avg_fee_toxic_bps)} / {Math.round(rep.test_testnet.network.avg_fee_benign_bps)} bps</td></tr>
              </tbody>
            </table>
            <p className="text-xs text-muted-foreground">On real mainnet flow the network does not beat a guess yet. The losses there are spread thinly over most traders rather than coming from a few it can recognise, and the contract sees a price up to five minutes old while real arbitrage trades against the live one. On testnet our arbitrage agent is recognisable, and the network prices it.</p>
          </div>
        </div>
      </Widget>
    </div>
  );
}
