import { useEffect } from "react";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppSidebar } from "@/components/app-sidebar";
import { SiteHeader } from "@/components/site-header";
import { useRoute } from "@/lib/router";
import { startPolling } from "@/lib/store";
import { Overview } from "@/pages/Overview";
import { TryPayment } from "@/pages/TryPayment";
import { Approvals } from "@/pages/Approvals";
import { Network } from "@/pages/Network";
import { Policy } from "@/pages/Policy";

const PAGES = { overview: Overview, try: TryPayment, approvals: Approvals, network: Network, policy: Policy };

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
          <SidebarInset>
            <SiteHeader route={route} />
            <div className="mx-auto w-full max-w-7xl p-4 md:p-6">
              <Page />
            </div>
          </SidebarInset>
        </SidebarProvider>
      </Toaster>
    </TooltipProvider>
  );
}
