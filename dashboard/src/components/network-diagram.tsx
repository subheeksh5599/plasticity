import { FIELDS, H1, H2, N_IN, RATE_THRESHOLDS } from "@/lib/net";
import { cn } from "@/lib/utils";

type Props = {
  x: bigint | null;
  h1: bigint | null;
  h2: number | null;
  /** The output layer's learned weights, one per layer-2 unit. */
  w?: number[];
  bias?: number;
  score?: number | null;
  fee?: number | null;
  className?: string;
};

const bit = (v: bigint | number | null, i: number) =>
  v === null ? false : typeof v === "bigint" ? ((v >> BigInt(i)) & 1n) === 1n : ((v >>> i) & 1) === 1;

const INPUT_NAMES: Record<string, string> = {
  size_bps: "size", dev_bps: "pool vs oracle", vol_bps: "movement", edge_bps: "trader’s edge",
  trader_trades: "trader’s trades",
};

/** Every layer of the network for one input: what fired, and how each layer-2 unit moves the score. */
export function NetworkDiagram({ x, h1, h2, w, bias, score, fee, className }: Props) {
  const on1 = h1 === null ? 0 : Array.from({ length: H1 }, (_, j) => bit(h1, j)).filter(Boolean).length;
  const on2 = h2 === null ? 0 : Array.from({ length: H2 }, (_, k) => bit(h2, k)).filter(Boolean).length;
  const max = w ? Math.max(1, ...w.map(Math.abs)) : 1;
  let at = 0;
  return (
    <div className={cn("flex flex-col gap-5", className)}>
      <Layer title={`Input: ${N_IN} bits read on-chain`} note={x === null ? "—" : `${Array.from({ length: N_IN }, (_, i) => bit(x, i)).filter(Boolean).length} on`}>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {FIELDS.map(([name, n]) => {
            const start = at;
            at += n;
            return (
              <div key={name} className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">{INPUT_NAMES[name]}</span>
                <div className="flex gap-0.5">
                  {Array.from({ length: n }, (_, k) => (
                    <span key={k} title={`${INPUT_NAMES[name]} ≥ ${2 ** k}`} className={cn("size-2.5 rounded-[2px]", bit(x, start + k) ? "bg-foreground" : "bg-muted")} />
                  ))}
                </div>
              </div>
            );
          })}
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">trader’s toxic rate</span>
            <div className="flex gap-0.5">
              {RATE_THRESHOLDS.map((th, k) => (
                <span key={th} title={`toxic rate ≥ ${th}%`} className={cn("size-2.5 rounded-[2px]", bit(x, at + k) ? "bg-foreground" : "bg-muted")} />
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">direction</span>
            <div className="flex gap-0.5">
              <span title="toward the oracle" className={cn("size-2.5 rounded-[2px]", bit(x, N_IN - 2) ? "bg-foreground" : "bg-muted")} />
              <span title="away from the oracle" className={cn("size-2.5 rounded-[2px]", bit(x, N_IN - 1) ? "bg-foreground" : "bg-muted")} />
            </div>
          </div>
        </div>
      </Layer>

      <Layer title={`Hidden layer 1: ${H1} trained units`} note={h1 === null ? "—" : `${on1} fired`}>
        <div className="grid grid-cols-32 gap-0.5 sm:gap-1">
          {Array.from({ length: H1 }, (_, j) => (
            <span key={j} title={`Layer 1, unit ${j + 1}: ${bit(h1, j) ? "fired" : "off"}`} className={cn("aspect-square rounded-[2px]", bit(h1, j) ? "bg-foreground/80" : "bg-muted")} />
          ))}
        </div>
      </Layer>

      <Layer title={`Hidden layer 2: ${H2} trained units`} note={h2 === null ? "—" : `${on2} fired`}>
        <div className="grid grid-cols-16 gap-1">
          {Array.from({ length: H2 }, (_, k) => {
            const on = bit(h2, k);
            const wk = w?.[k] ?? 0;
            const push = on ? wk : -wk;
            return (
              <span
                key={k}
                title={`Layer 2, unit ${k + 1}: ${on ? "fired" : "off"}${w ? `; output weight ${wk}, adds ${push} to the score` : ""}`}
                className={cn("aspect-square rounded-[3px] ring-1 ring-inset", push > 0 ? "bg-primary ring-primary" : push < 0 ? "bg-muted ring-warning" : "bg-muted ring-transparent")}
                style={w ? { opacity: 0.35 + 0.65 * (Math.abs(wk) / max) } : undefined}
              />
            );
          })}
        </div>
        {w && <p className="text-xs text-muted-foreground">Filled lime: this unit pushes the score up. Amber outline: it pushes it down. Brighter means a larger learned weight.</p>}
      </Layer>

      <Layer title="Output: one learned unit" note="">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
          <span className="text-sm text-muted-foreground">bias <span className="num text-foreground">{bias ?? "—"}</span></span>
          <span className="text-sm text-muted-foreground">score <span className="num text-2xl font-medium text-foreground">{score ?? "—"}</span></span>
          <span className="text-sm text-muted-foreground">fee <span className="num text-2xl font-medium text-foreground">{fee === null || fee === undefined ? "—" : `${fee} bps`}</span></span>
        </div>
      </Layer>
    </div>
  );
}

function Layer({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-medium">{title}</h3>
        <span className="num text-xs text-muted-foreground">{note}</span>
      </div>
      {children}
    </section>
  );
}
