// The deployed pool, read from the deploy script's record at build time.
import record from "../../../deployments.testnet.json" with { type: "json" };

export type Deployment = {
  network: string;
  pool: string;
  tokenA: { code: string; contract: string };
  tokenB: { code: string; issuer: string; contract: string };
  oracle: { contract: string; asset: string; decimals: number; name: string };
  lp: string;
  agents: Record<string, string>;
  deployedLedger: number;
  seed: { xlm: number; pusd: number; price: string };
  wasmSha256: string;
  wasmBytes: number;
  /** The chatbot contract, once scripts/deploy-chat.sh has run. */
  /** Wallets we traded from ourselves while testing; never counted as outside traders. */
  ourTestWallets?: string[];
  chat?: { contract: string; wasmSha256: string; weightsSha256: string; deployedLedger: number };
};

export const deployment = record as Deployment;

export const EXPLORER = "https://stellar.expert/explorer/testnet";
export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const contractUrl = (id: string) => `${EXPLORER}/contract/${id}`;
export const accountUrl = (id: string) => `${EXPLORER}/account/${id}`;

const roles = new Map(Object.entries(deployment.agents).map(([name, a]) => [a, name]));

export type RoleKind = "arb" | "noise" | "keeper" | "ai" | "you" | "visitor";

/** Who a trader is: one of our agents by name, you, or another visitor. */
export function roleOf(trader: string, me?: string | null): { name: string; kind: RoleKind } {
  if (me && trader === me) return { name: "You", kind: "you" };
  const n = roles.get(trader);
  if (!n && deployment.ourTestWallets?.includes(trader)) return { name: "Our test wallet", kind: "keeper" };
  if (!n) return { name: `Visitor ${trader.slice(0, 4)}…${trader.slice(-4)}`, kind: "visitor" };
  if (n === "ai") return { name: "AI trader", kind: "ai" };
  return { name: n === "arb" ? "Arbitrage agent" : n === "keeper" ? "Keeper" : `Noise trader ${n.slice(-1)}`, kind: n === "arb" ? "arb" : n === "keeper" ? "keeper" : "noise" };
}

export const short = (s: string, n = 4) => `${s.slice(0, n)}…${s.slice(-n)}`;
