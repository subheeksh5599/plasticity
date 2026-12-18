import { encode, hidden, HIDDEN, type Payment } from "@/lib/net";
import { cn } from "@/lib/utils";

/** The signature: the 64 hidden units, lit by one payment's input bits. */
export function HiddenLayer({ p, w, size = "md" }: { p: Payment | null; w?: number[]; size?: "sm" | "md" }) {
  const h = p ? hidden(encode(p)) : new Array(HIDDEN).fill(-1);
  const max = w ? Math.max(1, ...w.map(Math.abs)) : 1;
  return (
    <div
      role="img"
      aria-label={p ? `${h.filter((x) => x === 1).length} of ${HIDDEN} hidden units on` : "no payment scored yet"}
      className={cn("grid grid-cols-16 gap-[3px]", size === "sm" ? "w-[260px]" : "w-full max-w-[520px]")}
    >
      {h.map((on, j) => {
        const strength = w ? Math.abs(w[j]) / max : 0;
        const positive = w ? w[j] >= 0 : true;
        return (
          <span
            key={j}
            title={w ? `unit ${j}: weight ${w[j]}` : `unit ${j}`}
            className={cn(
              "cell aspect-square rounded-[2px] border",
              on === -1 && "border-rule bg-transparent",
              on === 1 && "border-transparent bg-lime",
              on === 0 && "border-rule bg-paper-3",
            )}
            style={w && on === 1 ? { opacity: 0.35 + 0.65 * strength, background: positive ? undefined : "var(--color-ask)" } : undefined}
          />
        );
      })}
    </div>
  );
}
