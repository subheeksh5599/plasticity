// Abuse protection for the fee-sponsor relay. Both routes spend the sponsor account's testnet
// XLM on fees, and the faucet also sends test tokens, so each is limited per wallet, per visitor
// IP and per day overall, can be paused without a redeploy, and sends one transaction at a time.
//
// The pattern follows an earlier project's guarded-swap routes (web/lib/rate-limit.js, gate-guard.js,
// api-guards.js and tx-lock.js). No Stellar imports and no secrets, so `node --test` can load it.

export const MINUTE = 60;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export type Store = { hit(id: string, expiresAtMs: number, now?: number): Promise<number> };
export type Rule = { key: string; limit: number; windowSec: number; scope: "address" | "ip" | "global" };
export type Verdict = { limited: false } | { limited: true; rule: Rule; retryAfterSec: number };

/** Fixed-window counters kept in this process. Expired windows are dropped once the map is full. */
export function createMemoryStore({ maxEntries = 10_000 } = {}): Store {
  const counters = new Map<string, { n: number; expiresAtMs: number }>();
  return {
    async hit(id, expiresAtMs, now = Date.now()) {
      if (counters.size >= maxEntries) {
        for (const [k, v] of counters) if (v.expiresAtMs <= now) counters.delete(k);
      }
      const cur = counters.get(id);
      const n = cur && cur.expiresAtMs > now ? cur.n + 1 : 1;
      counters.set(id, { n, expiresAtMs });
      return n;
    },
  };
}

/** Checks rules in order and stops at the first one over its limit. Every rule checked counts
 *  the request, so refused attempts use up the allowance too. */
export async function checkLimits(store: Store, rules: Rule[], now = Date.now()): Promise<Verdict> {
  for (const rule of rules) {
    const windowMs = rule.windowSec * 1000;
    const windowStart = Math.floor(now / windowMs);
    const expiresAtMs = (windowStart + 1) * windowMs;
    const n = await store.hit(`${rule.key}:${rule.windowSec}:${windowStart}`, expiresAtMs, now);
    if (n > rule.limit) return { limited: true, rule, retryAfterSec: Math.max(1, Math.ceil((expiresAtMs - now) / 1000)) };
  }
  return { limited: false };
}

function envInt(env: Record<string, string | undefined>, name: string, fallback: number) {
  const n = Number.parseInt(env[name] ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export type Route = "faucet" | "relay";

/** Per route: [limit, windowSec]. A faucet drip covers a whole visit; a visit is a wallet
 *  creation, a few swaps and a few model runs. Daily caps are tunable from the environment. */
export function relayLimits(route: Route, env: Record<string, string | undefined> = process.env) {
  if (route === "faucet") {
    return { perAddress: [1, DAY], perIp: [4, DAY], global: [envInt(env, "RELAY_FAUCET_DAILY_CAP", 200), DAY] } as const;
  }
  return { perAddress: [0, 0], perIp: [20, MINUTE], global: [envInt(env, "RELAY_DAILY_CAP", 2000), DAY] } as const;
}

/** The rules for one request. `address` is the wallet a faucet request names; relay calls have none. */
export function rulesFor(route: Route, ip: string, address?: string, env: Record<string, string | undefined> = process.env): Rule[] {
  const l = relayLimits(route, env);
  const rules: Rule[] = [];
  if (address && l.perAddress[1] > 0) rules.push({ key: `${route}:addr:${address}`, limit: l.perAddress[0], windowSec: l.perAddress[1], scope: "address" });
  rules.push({ key: `${route}:ip:${ip}`, limit: l.perIp[0], windowSec: l.perIp[1], scope: "ip" });
  rules.push({ key: `${route}:all`, limit: l.global[0], windowSec: l.global[1], scope: "global" });
  return rules;
}

/** RELAY_PAUSED=1 turns both POST routes off without shipping new code; /health keeps answering. */
export function paused(env: Record<string, string | undefined> = process.env) {
  const v = (env.RELAY_PAUSED ?? "").toLowerCase();
  return v === "1" || v === "true";
}

/** A browser request must come from an allowed origin. Requests without an Origin header
 *  (scripts, curl) pass this check and are still rate limited. */
export function originAllowed(origin: string | undefined, allowed: string[]) {
  return origin === undefined || allowed.includes(origin);
}

/** Runs `fn` after every earlier call has finished. The relay signs every transaction from one
 *  sponsor account; two requests building at once read the same sequence number and one fails. */
export function createTxLock() {
  let last: Promise<unknown> = Promise.resolve();
  return function withTxLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = last.then(fn, fn);
    last = run.catch(() => undefined);
    return run;
  };
}
