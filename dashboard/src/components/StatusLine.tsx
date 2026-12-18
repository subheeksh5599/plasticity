import { ROUTES, type Route } from "@/lib/commands";
import { deployment } from "@/lib/deployment";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";

/** The tmux-style status line: numbered panes on the left, chain state on the right. */
export function StatusLine({ route, go }: { route: Route; go: (r: Route) => void }) {
  const health = useApp((s) => s.health);
  const err = useApp((s) => s.chainError);
  const waiting = useApp((s) => s.scored.filter((x) => !x.pays && !x.answered).length);

  return (
    <nav aria-label="Panes" className="flex h-9 shrink-0 items-stretch justify-between border-t bg-paper-2 text-[13px]">
      <ul className="flex items-stretch">
        {ROUTES.map((r, i) => (
          <li key={r} className="flex">
            <button
              onClick={() => go(r)}
              aria-current={route === r ? "page" : undefined}
              className={cn(
                "flex min-w-11 items-center gap-1.5 px-3 transition-[color,background-color] duration-(--dur-micro)",
                route === r ? "bg-lime text-[oklch(18%_0_0)]" : "text-ink-2 hover:bg-paper-3 hover:text-ink",
              )}
            >
              <span className="num">{i + 1}</span>
              <span>{r}</span>
              {r === "approvals" && waiting > 0 && <span className="num">({waiting})</span>}
            </button>
          </li>
        ))}
      </ul>
      <div className="hidden items-center gap-4 px-4 text-ink-2 sm:flex">
        <span>{deployment ? "policy live" : "policy not deployed"}</span>
        {err ? (
          <span className="text-bad">rpc down</span>
        ) : health ? (
          <span className="num">ledger {health.latestLedger.toLocaleString("en-US")}</span>
        ) : (
          <span className="text-dim">reading testnet</span>
        )}
      </div>
    </nav>
  );
}
