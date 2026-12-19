import { useSyncExternalStore } from "react";

export const ROUTES = {
  overview: "Overview",
  model: "Run the model",
  ask: "Talk to Xork",
  agent: "AI trader",
  trade: "Trade",
  earn: "Provide liquidity",
  trades: "Trades",
  network: "Network",
  runs: "Testnet runs",
  pool: "Pool",
} as const;
export type Route = keyof typeof ROUTES;

const read = (): Route => {
  const r = location.hash.replace(/^#\/?/, "").split("?")[0] as Route;
  return r in ROUTES ? r : "overview";
};

const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};

export const useRoute = () => useSyncExternalStore(subscribe, read, () => "overview" as Route);
export const href = (r: Route) => `#/${r}`;
export const go = (r: Route) => { location.hash = `/${r}`; };
