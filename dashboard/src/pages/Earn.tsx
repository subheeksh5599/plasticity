import { useEffect, useMemo, useState } from "react";
import { FingerprintIcon, LoaderIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { Widget, WidgetHeader, WidgetValue } from "@/kit/widgets/widget";
import { addr, i128, read, UNIT, PRICE_ONE } from "@/lib/chain";
import { txUrl } from "@/lib/deployment";
import * as pk from "@/lib/passkey";
import { useApp, type Trade } from "@/lib/store";

// Liquidity providers are who the network protects. This page lets a visitor become one with a
// passkey wallet, and shows what their share of the pool earned against the same pool at a flat
// 0.30% fee, on the trades since they joined, read from the chain.

const JOINED = "plasticity.lp.joined"; // { [wallet]: { ledger, at } } in this browser

type Joined = Record<string, { ledger: number; at: string }>;
const joined = (): Joined => { try { return JSON.parse(localStorage.getItem(JOINED) ?? "{}"); } catch { return {}; } };

const usd = (n: number) => `${n >= 0 ? "" : "−"}${Math.abs(n).toFixed(n !== 0 && Math.abs(n) < 0.1 ? 4 : 2)}`;

export function Earn() {
  const { passkey, pkBal, setPasskey, refreshWallet, trades, reserves, price, latest } = useApp();
  const [shares, setShares] = useState<bigint | null>(null);
  const [total, setTotal] = useState<bigint | null>(null);
  const [xlm, setXlm] = useState("100");
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    const load = async () => {
      const t = await read<bigint>("total_shares").catch(() => null);
      const s = passkey ? await read<bigint>("shares", addr(passkey)).catch(() => null) : null;
      if (live) { setTotal(t === null ? null : BigInt(t)); setShares(s === null ? null : BigInt(s)); }
    };
    void load();
    return () => { live = false; };
  }, [passkey, latest, tick]);

  const oracle = price?.[1] ?? null;
  const toPusd = (t: Trade) => (oracle ? Number(t.a_in ? (t.amount_in * oracle) / PRICE_ONE : t.amount_in) / 1e7 : 0);
  const extraFee = (t: Trade) => (Math.max(0, t.fee_bps - 30) / 1e4) * toPusd(t);

  // the pool as a whole, in PUSD at the oracle price
  const tvl = reserves && oracle ? Number((reserves[0] * oracle) / PRICE_ONE + reserves[1]) / 1e7 : null;
  const settled = trades.filter((t) => t.settle);
  const extraAll = settled.reduce((a, t) => a + extraFee(t), 0);
  const takenAll = settled.filter((t) => t.settle!.label > 0).reduce((a, t) => a - Number(t.settle!.pool_pnl) / 1e7, 0);
  const firstAt = trades.length ? new Date(trades[trades.length - 1].at).getTime() : null;
  const hours = firstAt ? Math.max(1, (Date.now() - firstAt) / 3.6e6) : null;
  const per1000 = tvl ? (1000 * extraAll) / tvl : null;
  const taken1000 = tvl ? (1000 * takenAll) / tvl : null;

  // the visitor's position
  const share = shares && total && total > 0n ? Number(shares) / Number(total) : 0;
  const mine = reserves && shares && total && total > 0n ? { a: (reserves[0] * shares) / total, b: (reserves[1] * shares) / total } : null;
  const mineValue = mine && oracle ? Number((mine.a * oracle) / PRICE_ONE + mine.b) / 1e7 : 0;
  const since = passkey ? joined()[passkey] : undefined;
  const sinceTrades = since ? trades.filter((t) => t.ledger >= since.ledger) : [];
  const sinceExtra = sinceTrades.filter((t) => t.settle).reduce((a, t) => a + extraFee(t) * share, 0);
  const sinceFees = sinceTrades.reduce((a, t) => a + (t.fee_bps / 1e4) * toPusd(t) * share, 0);
  const sinceTaken = sinceTrades.filter((t) => t.settle && t.settle.label > 0).reduce((a, t) => a - (Number(t.settle!.pool_pnl) / 1e7) * share, 0);

  const units = useMemo(() => { const n = Number(xlm); return Number.isFinite(n) && n > 0 ? BigInt(Math.round(n * 1e7)) : 0n; }, [xlm]);
  // PUSD to match at the pool's own ratio, rounded up so the share is set by the XLM side
  const pusdNeeded = reserves && units > 0n ? (units * reserves[1] + reserves[0] - 1n) / reserves[0] : 0n;
  const enough = pkBal ? units > 0n && units <= pkBal.xlm - 2n * UNIT && pusdNeeded <= pkBal.pusd : false;

  const step = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try { await fn(); } catch (e) { toast.add({ type: "error", title: `${label} failed`, description: (e as Error).message }); }
    finally { setBusy(null); void refreshWallet(); setTick((x) => x + 1); }
  };

  const createWallet = () => step("Passkey wallet", async () => {
    const id = await pk.create();
    setPasskey(id);
    await pk.faucet(id);
    toast.add({ type: "success", title: "Passkey wallet ready", description: "200 test XLM and 2,000 PUSD. Fees are paid for you." });
  });

  const deposit = () => step("Deposit", async () => {
    if (!passkey) return;
    const sent = await pk.poolCall<bigint>("deposit", [addr(passkey), i128(units), i128(pusdNeeded)]);
    const j = joined();
    if (!j[passkey]) { j[passkey] = { ledger: latest ?? 0, at: new Date().toISOString() }; localStorage.setItem(JOINED, JSON.stringify(j)); }
    toast.add({ type: "success", title: "You provide liquidity now", description: `${xlm} XLM and ${(Number(pusdNeeded) / 1e7).toFixed(2)} PUSD in the pool. Every trade from now pays you a share of its fee.`, actionProps: { children: "Explorer", onClick: () => window.open(txUrl(sent.hash), "_blank") } });
  });

  const withdraw = () => step("Withdraw", async () => {
    if (!passkey || !shares) return;
    const sent = await pk.poolCall<[bigint, bigint]>("withdraw", [addr(passkey), i128(shares)]);
    toast.add({ type: "success", title: "Withdrawn", description: "Your XLM and PUSD are back in your wallet.", actionProps: { children: "Explorer", onClick: () => window.open(txUrl(sent.hash), "_blank") } });
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Provide liquidity"
        description="The people who put money in a pool earn a fee from every trade, and lose money to the traders who know the price is about to move. Here you can become one: deposit with a passkey wallet and watch what the network's fee earns you compared with a flat 0.30% pool. Stellar testnet, test tokens."
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Widget>
          <WidgetHeader title="Per $1,000 deposited, so far" />
          <WidgetValue value={per1000 !== null ? `+$${usd(per1000)}` : "—"} caption={hours ? `more than a flat 0.30% pool would have paid, over this pool's ${Math.round(hours)} hours` : ""} />
        </Widget>
        <Widget>
          <WidgetHeader title="Taken by informed traders" />
          <WidgetValue value={taken1000 !== null ? `$${usd(taken1000)}` : "—"} caption="per $1,000 deposited, on trades that settled toxic" />
        </Widget>
        <Widget>
          <WidgetHeader title="Pool size" />
          <WidgetValue value={tvl !== null ? `${usd(tvl)} PUSD` : "—"} caption={reserves ? `${(Number(reserves[0]) / 1e7).toFixed(0)} XLM and ${(Number(reserves[1]) / 1e7).toFixed(0)} PUSD` : ""} />
        </Widget>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Widget>
          <WidgetHeader title="Your position" />
          <div className="flex flex-col gap-4 px-5 text-sm">
            {!passkey ? (
              <div className="flex flex-col items-start gap-3">
                <p className="text-muted-foreground">Make a passkey wallet first: your fingerprint or face, no seed phrase, fees paid for you, test tokens included.</p>
                <Button onClick={createWallet} disabled={!!busy}>{busy ? <LoaderIcon data-icon="inline-start" className="animate-spin" /> : <FingerprintIcon data-icon="inline-start" />}Create a passkey wallet</Button>
              </div>
            ) : (
              <>
                <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
                  <dt className="text-muted-foreground">Your share of the pool</dt><dd className="num">{shares === null ? "…" : `${(share * 100).toFixed(3)}%`}</dd>
                  <dt className="text-muted-foreground">Worth now</dt><dd className="num">{mine ? `${(Number(mine.a) / 1e7).toFixed(2)} XLM + ${(Number(mine.b) / 1e7).toFixed(2)} PUSD ≈ ${usd(mineValue)} PUSD` : "—"}</dd>
                  <dt className="text-muted-foreground">Trades since you joined</dt><dd className="num">{since ? sinceTrades.length : "—"}</dd>
                  <dt className="text-muted-foreground">Fees those trades paid you</dt><dd className="num">{since ? `${usd(sinceFees)} PUSD` : "—"}</dd>
                  <dt className="text-muted-foreground">Of that, above a flat 0.30%</dt><dd className="num font-medium text-primary">{since ? `+${usd(sinceExtra)} PUSD` : "—"}</dd>
                  <dt className="text-muted-foreground">Your part of what informed traders took</dt><dd className="num">{since ? `${usd(sinceTaken)} PUSD` : "—"}</dd>
                </dl>
                {shares !== null && shares > 0n && <p className="text-xs text-muted-foreground">Your share is fixed; what it holds moves with trading. Right after a deposit the XLM and PUSD amounts can differ from what you put in by a percent or two, because every trade shifts the pool's mix; the fees are added on top.</p>}
                {shares !== null && shares > 0n && !since && <p className="text-xs text-muted-foreground">This browser didn't see your deposit, so it can't tell which trades came after it.</p>}
                <div className="flex flex-wrap items-end gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">XLM to deposit</span>
                    <Input value={xlm} onChange={(e) => setXlm(e.target.value)} inputMode="decimal" className="w-32" aria-label="XLM to deposit" />
                  </label>
                  <span className="pb-2 text-xs text-muted-foreground">+ {(Number(pusdNeeded) / 1e7).toFixed(2)} PUSD at the pool's ratio</span>
                  <Button onClick={deposit} disabled={!!busy || !enough}>{busy === "Deposit" ? "Depositing…" : !pkBal ? "Loading balance…" : !enough ? "Not enough tokens" : "Deposit"}</Button>
                  {shares !== null && shares > 0n && <Button variant="outline" onClick={withdraw} disabled={!!busy}>{busy === "Withdraw" ? "Withdrawing…" : "Withdraw all"}</Button>}
                </div>
                {pkBal && <p className="text-xs text-muted-foreground">Wallet: {(Number(pkBal.xlm) / 1e7).toFixed(2)} XLM, {(Number(pkBal.pusd) / 1e7).toFixed(2)} PUSD.</p>}
              </>
            )}
          </div>
        </Widget>

        <Widget>
          <WidgetHeader title="How your money is protected" />
          <ol className="flex list-decimal flex-col gap-2 ps-10 pe-5 text-sm text-muted-foreground">
            <li>Every trade pays a fee into the pool, and your share of the pool grows with it.</li>
            <li>A trader who knows the price is about to move takes money from the pool. With a flat fee, they pay the same 0.30% as everyone else.</li>
            <li>Here, a neural network inside the contract reads each trade from the chain and charges more to the ones that look informed. Ordinary trades still pay 0.30%.</li>
            <li>Five minutes later the contract checks Reflector's price, labels the trade, and the network learns from it. Nobody can change the fee rule: there is no admin key.</li>
          </ol>
          <p className="px-5 text-xs text-muted-foreground">The "per $1,000" figures use the pool's settled trades and its size now, at Reflector's price. They assume the same trades would have happened at a flat fee; arbitrage that skipped a high quote would have traded, so the real difference is larger. On real mainnet trades the network doesn't beat a guess yet.</p>
        </Widget>
      </div>
    </div>
  );
}
