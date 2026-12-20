import { CheckIcon, FingerprintIcon, LoaderIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { addr, i128, read, u32, UNIT, type Quote, type TradeRef } from "@/lib/chain";
import { deployment, txUrl } from "@/lib/deployment";
import * as pk from "@/lib/passkey";
import { href } from "@/lib/router";
import { useApp } from "@/lib/store";

type Step = { label: string; state: "todo" | "busy" | "done" | "failed"; note?: string };

const STEPS = ["Create your passkey wallet", "Get test tokens", "Ask the network for a fee", "Swap 10 XLM"];

/**
 * The whole first trade behind one button: a passkey smart wallet (fees paid by the relay),
 * test tokens from the relay's faucet, a live quote from the pool's network, and a 10 XLM swap.
 * Every step is a real testnet transaction or read.
 */
export function FirstTrade() {
  const { passkey, setPasskey, refreshWallet } = useApp();
  const [steps, setSteps] = useState<Step[]>(STEPS.map((label) => ({ label, state: "todo" })));
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState<{ id: number; fee: number; hash: string } | null>(null);
  const mark = (i: number, state: Step["state"], note?: string) =>
    setSteps((s) => s.map((x, j) => (j === i ? { ...x, state, note } : x)));

  const go = async () => {
    setRunning(true); setDone(null);
    setSteps(STEPS.map((label) => ({ label, state: "todo" })));
    let i = 0;
    try {
      mark(0, "busy");
      let id = passkey;
      if (!id) { id = await pk.create(); setPasskey(id); }
      mark(0, "done", `${id.slice(0, 4)}…${id.slice(-4)}`);
      i = 1; mark(1, "busy");
      await refreshWallet();
      const have = useApp.getState().pkBal;
      if (have && have.xlm >= 12n * UNIT) mark(1, "done", "already funded");
      else {
        try { await pk.faucet(id); mark(1, "done", "200 XLM and 2,000 PUSD"); }
        catch (e) {
          // "already funded" is only true if the wallet now holds tokens; a rate limit on a new
          // wallet must stop here, not swap from an empty wallet and fail with a confusing error
          await refreshWallet();
          const now = useApp.getState().pkBal;
          if (now && now.xlm >= 12n * UNIT) mark(1, "done", "already funded");
          else throw e;
        }
      }
      await refreshWallet();
      i = 2; mark(2, "busy");
      const amount = 10n * UNIT;
      const q = await read<Quote>("quote", addr(id), addr(deployment.tokenA.contract), i128(amount));
      mark(2, "done", `${q.fee_bps} bps (score ${q.score})`);
      i = 3; mark(3, "busy");
      const sent = await pk.poolCall<TradeRef>("swap", [addr(id), addr(deployment.tokenA.contract), i128(amount), i128((q.amount_out * 97n) / 100n)]);
      mark(3, "done", `trade #${sent.result.id} landed; reading the fee charged…`);
      setDone({ id: Number(sent.result.id), fee: q.fee_bps, hash: sent.hash });
      const landed = await read<{ fee_bps: number } | null>("trade", addr(id), u32(Number(sent.result.n))).catch(() => null);
      const fee = landed ? Number(landed.fee_bps) : q.fee_bps;
      // the fee is fixed when the swap lands, against the pool as it is then; other traders move it
      // every few seconds, so say so when the charged fee differs from the quote
      mark(3, "done", fee === q.fee_bps ? `trade #${sent.result.id} at ${fee} bps, as quoted` : `trade #${sent.result.id}: charged ${fee} bps (quoted ${q.fee_bps}; the pool moved before it landed)`);
      setDone({ id: Number(sent.result.id), fee, hash: sent.hash });
      void useApp.getState().refresh();
      void refreshWallet();
    } catch (e) {
      mark(i, "failed", (e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.label} className={`flex flex-col gap-0.5 rounded-xl border p-3 text-sm ${s.state === "done" ? "border-primary/40" : s.state === "failed" ? "border-destructive/50" : ""}`}>
            <span className="flex items-center gap-1.5 font-medium">
              {s.state === "busy" ? <LoaderIcon className="size-3.5 animate-spin" /> : s.state === "done" ? <CheckIcon className="size-3.5 text-primary" /> : <span className="num text-xs text-muted-foreground">{i + 1}</span>}
              {s.label}
            </span>
            {s.note && <span className={`text-xs ${s.state === "failed" ? "text-destructive" : "text-muted-foreground"} break-words`}>{s.note}</span>}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={go} disabled={running}>
          <FingerprintIcon data-icon="inline-start" />
          {running ? "Working…" : done ? "Trade again" : passkey ? "Make a 10 XLM trade" : "Try it: one passkey, one trade"}
        </Button>
        {done && (
          <span className="text-sm text-muted-foreground">
            Trade #{done.id} landed at {done.fee} bps (<a className="text-primary hover:underline" href={txUrl(done.hash)} target="_blank" rel="noreferrer">transaction</a>).
            In about five minutes the contract settles it and the network learns from it: watch it on <a className="text-primary hover:underline" href={href("trades")}>Trades</a>.
          </span>
        )}
        {!done && !running && <span className="text-xs text-muted-foreground">Stellar testnet, test tokens only. Your fingerprint or face makes the wallet; fees are paid for you.</span>}
      </div>
    </div>
  );
}
