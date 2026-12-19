import { ArrowLeftIcon, BotIcon, PiggyBankIcon, ArrowLeftRightIcon, CpuIcon, BrainCircuitIcon, FlaskConicalIcon, LayoutDashboardIcon, ListIcon, MessageSquareTextIcon, ShieldCheckIcon } from "lucide-react";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarHeader,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarRail, useSidebar,
} from "@/components/ui/sidebar";
import { href, ROUTES, type Route } from "@/lib/router";

const ICONS: Record<Route, React.ComponentType> = {
  overview: LayoutDashboardIcon,
  model: CpuIcon,
  ask: MessageSquareTextIcon,
  agent: BotIcon,
  trade: ArrowLeftRightIcon,
  earn: PiggyBankIcon,
  trades: ListIcon,
  network: BrainCircuitIcon,
  runs: FlaskConicalIcon,
  pool: ShieldCheckIcon,
};

export function AppSidebar({ route }: { route: Route }) {
  const { setOpenMobile } = useSidebar();
  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<a href="/" aria-label="Plasticity home page" />}>
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary font-heading text-base font-semibold text-primary-foreground">P</span>
              <span className="grid flex-1 text-start leading-tight group-data-[collapsible=icon]:hidden">
                <span className="font-heading font-semibold">Plasticity</span>
                <span className="text-xs text-muted-foreground">Stellar testnet</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col">
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {(Object.keys(ROUTES) as Route[]).map((r) => {
                  const Icon = ICONS[r];
                  return (
                    <SidebarMenuItem key={r}>
                      <SidebarMenuButton tooltip={ROUTES[r]} isActive={route === r} render={<a href={href(r)} onClick={() => setOpenMobile(false)} />}>
                        <Icon />
                        <span>{ROUTES[r]}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="sm" tooltip="Back to site" render={<a href="/" />}>
              <ArrowLeftIcon />
              <span>Back to site</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
