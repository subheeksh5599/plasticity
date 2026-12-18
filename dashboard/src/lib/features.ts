// The network's inputs, derived from this wallet's own payment history the way the
// policy derives them from its storage: nothing here is typed in by the caller.
import type { Payment } from "./net";
import type { Scored } from "./store";

const HOUR = 3_600_000;
const went = (x: Scored) => x.pays || x.answered === 1;

export type PayeeStat = { name: string; paid: number; usualCents: number; lastT: number };

export function payees(history: Scored[]): PayeeStat[] {
  const by = new Map<string, Scored[]>();
  for (const x of history) if (went(x)) by.set(x.payee, [...(by.get(x.payee) ?? []), x]);
  return [...by.entries()]
    .map(([name, xs]) => {
      const amounts = xs.map((x) => x.p.cents).sort((a, b) => a - b);
      return { name, paid: xs.length, usualCents: amounts[Math.floor(amounts.length / 2)], lastT: Math.max(...xs.map((x) => x.t)) };
    })
    .sort((a, b) => b.lastT - a.lastT);
}

export function featuresFor(history: Scored[], payee: string, cents: number, now = Date.now()): Payment {
  const stat = payees(history).find((p) => p.name === payee);
  const lastHour = history.filter((x) => now - x.t < HOUR && went(x)).length;
  const today = new Date(now).toDateString();
  const firstSeen = new Map<string, number>();
  for (const x of [...history].reverse()) if (went(x) && !firstSeen.has(x.payee)) firstSeen.set(x.payee, x.t);
  const newToday = [...firstSeen.values()].filter((t) => new Date(t).toDateString() === today).length + (stat ? 0 : 1);
  return {
    seen: stat?.paid ?? 0,
    cents,
    ratio_x4: stat ? Math.round((4 * cents) / Math.max(1, stat.usualCents)) : 0,
    calls_hour: lastHour + 1,
    new_today: newToday,
    hour: new Date(now).getHours(),
  };
}

export const usd = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
