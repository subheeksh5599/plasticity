import { StatusBadge, type Tone } from "@/kit/ui-patterns/status-badge";
import { roleOf } from "@/lib/deployment";
import type { Trade } from "@/lib/store";

export function OutcomeBadge({ t }: { t: Trade }) {
  if (!t.settle) return <StatusBadge tone="muted">Waiting to settle</StatusBadge>;
  return t.settle.label > 0 ? <StatusBadge tone="danger">Toxic</StatusBadge> : <StatusBadge tone="success">Benign</StatusBadge>;
}

const ROLE_TONE: Record<string, Tone> = { arb: "warning", noise: "neutral", you: "info", visitor: "info", keeper: "muted", ai: "success" };

export function RoleBadge({ trader, me }: { trader: string; me?: string | null }) {
  const r = roleOf(trader, me);
  return <StatusBadge tone={ROLE_TONE[r.kind]} dot={false}>{r.name}</StatusBadge>;
}

export function FeeBadge({ bps }: { bps: number }) {
  return <span className={bps > 30 ? "num font-medium text-foreground" : "num text-muted-foreground"}>{bps} bps</span>;
}
