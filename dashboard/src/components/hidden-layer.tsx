import { HIDDEN } from "@/lib/net";
import { cn } from "@/lib/utils";

/**
 * The 64 hidden units. Lit: on for this trade. With weights, a lit unit's colour says which way
 * it pushes the fee (primary raises it, muted-warm lowers it) and its strength how much it has learned.
 */
export function HiddenLayer({ h, w, className }: { h: bigint | null; w?: number[]; className?: string }) {
  const max = w ? Math.max(1, ...w.map(Math.abs)) : 1;
  const lit = h === null ? 0 : Array.from({ length: HIDDEN }, (_, j) => (h >> BigInt(j)) & 1n).filter((b) => b === 1n).length;
  return (
    <div role="img" aria-label={h === null ? "no trade yet" : `${lit} of ${HIDDEN} hidden units on`} className={cn("grid grid-cols-16 gap-1", className)}>
      {Array.from({ length: HIDDEN }, (_, j) => {
        const on = h !== null && ((h >> BigInt(j)) & 1n) === 1n;
        const wj = w?.[j] ?? 0;
        // A lit unit adds its weight to the score, an unlit one subtracts it.
        const push = on ? wj : -wj;
        const strength = Math.abs(wj) / max;
        return (
          <span
            key={j}
            title={w ? `Unit ${j + 1}: ${on ? "on" : "off"}, weight ${wj}, adds ${push} to the score` : `Unit ${j + 1}: ${on ? "on" : "off"}`}
            className={cn("aspect-square rounded-[3px]", on ? (w && push < 0 ? "bg-warning" : "bg-primary") : "bg-muted")}
            style={w && on ? { opacity: 0.35 + 0.65 * strength } : undefined}
          />
        );
      })}
    </div>
  );
}
