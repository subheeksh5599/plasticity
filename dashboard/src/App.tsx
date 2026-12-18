import { useEffect, useState } from "react";
import { ROUTES, type Route } from "@/lib/commands";
import { startPolling } from "@/lib/store";
import { StatusLine } from "@/components/StatusLine";
import { Session } from "@/pages/Session";
import { Approvals } from "@/pages/Approvals";
import { Network } from "@/pages/Network";
import { Policy } from "@/pages/Policy";

const fromHash = (): Route => {
  const r = location.hash.replace(/^#\/?/, "") as Route;
  return ROUTES.includes(r) ? r : "session";
};

export default function App() {
  const [route, setRoute] = useState<Route>(fromHash);

  useEffect(() => {
    startPolling();
    const onHash = () => setRoute(fromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // ctrl+1..4 switches panes, like tmux windows
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey) return;
      const i = Number(e.key) - 1;
      if (i >= 0 && i < ROUTES.length) { e.preventDefault(); go(ROUTES[i]); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (r: Route) => { location.hash = `/${r}`; };

  return (
    <div className="flex h-dvh flex-col bg-paper text-ink">
      <header className="flex h-10 shrink-0 items-center justify-between border-b px-4 text-[13px]">
        <a href="/" className="flex items-center gap-2 no-underline">
          <span className="grid size-5 place-items-center rounded-sm bg-lime font-sans text-[12px] font-medium text-[oklch(18%_0_0)]">P</span>
          <span>plasticity</span>
        </a>
        <span className="text-dim">stellar testnet</span>
      </header>
      <main className="min-h-0 flex-1">
        {route === "session" && <Session go={go} />}
        {route === "approvals" && <Approvals />}
        {route === "network" && <Network />}
        {route === "policy" && <Policy />}
      </main>
      <StatusLine route={route} go={go} />
    </div>
  );
}
