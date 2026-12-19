import { useEffect } from "react";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppSidebar } from "@/components/app-sidebar";
import { SiteHeader } from "@/components/site-header";
import { useRoute } from "@/lib/router";
import { startPolling } from "@/lib/store";
import { Overview } from "@/pages/Overview";
import { Model } from "@/pages/Model";
import { Ask } from "@/pages/Ask";
import { Agent } from "@/pages/Agent";
import { Trade } from "@/pages/Trade";
import { Earn } from "@/pages/Earn";
import { Trades } from "@/pages/Trades";
import { Network } from "@/pages/Network";
import { Runs } from "@/pages/Runs";
import { Pool } from "@/pages/Pool";

const PAGES = { overview: Overview, model: Model, ask: Ask, agent: Agent, trade: Trade, earn: Earn, trades: Trades, network: Network, runs: Runs, pool: Pool };

export default function App() {
  const route = useRoute();
  useEffect(() => { startPolling(); }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [route]);
  const Page = PAGES[route];

  return (
    <TooltipProvider>
      <Toaster>
        <SidebarProvider>
          <AppSidebar route={route} />
          <SidebarInset className="min-w-0">
            <SiteHeader route={route} />
            <div className="mx-auto w-full min-w-0 max-w-7xl p-4 md:p-6">
              <Page />
            </div>
          </SidebarInset>
        </SidebarProvider>
      </Toaster>
    </TooltipProvider>
  );
}
