import { encode, hidden, HIDDEN, type Payment } from "@/lib/net";
import { cn } from "@/lib/utils";

/** The 64 hidden units. Lit: on for this payment. With weights: brightness is how much that unit has learned. */
export function HiddenLayer({ p, w, className }: { p: Payment | null; w?: number[]; className?: string }) {
  const h = p ? hidden(encode(p)) : null;
  const max = w ? Math.max(1, ...w.map(Math.abs)) : 1;
  return (
    <div
      role="img"
      aria-label={h ? `${h.filter(Boolean).length} of ${HIDDEN} hidden units on` : "no payment yet"}
      className={cn("grid grid-cols-16 gap-1", className)}
    >
      {Array.from({ length: HIDDEN }, (_, j) => {
        const on = h ? h[j] === 1 : false;
        const learned = w ? Math.abs(w[j]) / max : 0;
        return (
          <span
            key={j}
            title={w ? `Unit ${j + 1}, weight ${w[j]}` : `Unit ${j + 1}`}
            className={cn("cell aspect-square rounded-[3px]", on ? (w && w[j] < 0 ? "bg-warning" : "bg-primary") : "bg-muted")}
            style={w && on ? { opacity: 0.35 + 0.65 * learned } : undefined}
          />
        );
      })}
    </div>
  );
}
