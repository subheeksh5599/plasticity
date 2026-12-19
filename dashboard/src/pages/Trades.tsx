import { useState } from "react";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { Segmented } from "@/kit/ui-patterns/segmented";
import { Widget } from "@/kit/widgets/widget";
import { TradesTable } from "@/components/trades-table";
import { roleOf } from "@/lib/deployment";
import { useApp } from "@/lib/store";

type Filter = "all" | "toxic" | "benign" | "waiting" | "arb" | "noise" | "ai";

export function Trades() {
  const { trades, wallet } = useApp();
  const me = wallet?.publicKey() ?? null;
  const [f, setF] = useState<Filter>("all");
  const [shown, setShown] = useState(100);
  const list = trades.filter((t) =>
    f === "all" ? true
      : f === "toxic" ? t.settle?.label === 1
      : f === "benign" ? t.settle?.label === -1
      : f === "waiting" ? !t.settle
      : roleOf(t.trader, me).kind === f,
  );
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Trades" description="Every swap on the pool since it was deployed, read from its on-chain events, with the fee the network charged and how the trade settled." />
      <Segmented
        aria-label="Filter trades"
        className="max-w-2xl"
        value={f}
        onChange={(v) => { setF(v); setShown(100); }}
        options={[
          { value: "all", label: `All ${trades.length}` },
          { value: "toxic", label: "Toxic" },
          { value: "benign", label: "Benign" },
          { value: "waiting", label: "Waiting" },
          { value: "arb", label: "Arbitrage" },
          { value: "noise", label: "Noise" },
          { value: "ai", label: "AI trader" },
        ]}
      />
      <Widget>
        {list.length === 0 ? <p className="px-5 text-sm text-muted-foreground">No trades match.</p> : <TradesTable trades={list.slice(0, shown)} me={me} />}
        {list.length > shown && (
          <button className="mx-5 text-start text-sm text-muted-foreground hover:text-foreground" onClick={() => setShown(shown + 200)}>Show {Math.min(200, list.length - shown)} more of {list.length - shown}</button>
        )}
      </Widget>
    </div>
  );
}
