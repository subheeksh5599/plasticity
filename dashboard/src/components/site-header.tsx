import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { StatusBadge } from "@/kit/ui-patterns/status-badge";
import { deployment } from "@/lib/deployment";
import { ROUTES, type Route } from "@/lib/router";
import { useApp } from "@/lib/store";

export function SiteHeader({ route }: { route: Route }) {
  const health = useApp((s) => s.health);
  const err = useApp((s) => s.chainError);
  return (
    <header className="flex h-14 min-w-0 shrink-0 items-center gap-2 border-b px-4">
      <SidebarTrigger className="-ms-1" />
      <Separator orientation="vertical" className="mx-1 data-vertical:h-4" />
      <Breadcrumb className="min-w-0">
        <BreadcrumbList>
          <BreadcrumbItem>Plasticity</BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>{ROUTES[route]}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <div className="ms-auto flex items-center gap-2">
        {deployment ? (
          <StatusBadge tone="success">Policy live</StatusBadge>
        ) : (
          <StatusBadge tone="warning"><span className="sm:hidden">Local copy</span><span className="hidden sm:inline">Local copy, policy not deployed</span></StatusBadge>
        )}
        {err ? (
          <StatusBadge tone="danger">Testnet unreachable</StatusBadge>
        ) : (
          <span className="hidden text-sm text-muted-foreground sm:inline">
            Ledger <span className="num text-foreground">{health ? health.latestLedger.toLocaleString("en-US") : "reading"}</span>
          </span>
        )}
      </div>
    </header>
  );
}
