import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getHealth, getLimits, getNetwork, type Health, type Limits, type Network } from "./rpc";
import { AUTO_BAR, encode, fresh, hidden, learn, reasons, score, type Payment, type Weights } from "./net";

export type Kind = "sys" | "ledger" | "net" | "you" | "err" | "ok" | "ask";
export type Line = { t: number; kind: Kind; text: string };

export type Scored = { id: number; t: number; p: Payment; score: number; pays: boolean; why: string[]; answered?: 1 | -1 };
export type Step = { t: number; id: number; label: 1 | -1; changed: boolean; biasBefore: number; biasAfter: number; scoreBefore: number; scoreAfter: number };

type Chain = {
  health: Health | null; network: Network | null; limits: Limits | null;
  chainError: string | null; lastTick: number | null;
};

type State = Chain & {
  lines: Line[];
  weights: Weights;
  scored: Scored[];
  steps: Step[];
  nextId: number;
  log: (kind: Kind, text: string) => void;
  clear: () => void;
  refresh: () => Promise<void>;
  scorePayment: (p: Payment) => Scored;
  answer: (id: number, label: 1 | -1) => Step | null;
  reset: () => void;
};

const MAX_LINES = 400;

export const useApp = create<State>()(
  persist(
    (set, get) => ({
      health: null, network: null, limits: null, chainError: null, lastTick: null,
      lines: [], weights: fresh(), scored: [], steps: [], nextId: 1,

      log: (kind, text) => set((s) => ({ lines: [...s.lines, { t: Date.now(), kind, text }].slice(-MAX_LINES) })),
      clear: () => set({ lines: [] }),

      refresh: async () => {
        const prev = get().health?.latestLedger;
        try {
          const health = await getHealth();
          set({ health, chainError: null, lastTick: Date.now() });
          if (prev && health.latestLedger > prev) get().log("ledger", `ledger ${health.latestLedger.toLocaleString("en-US")} closed`);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (get().chainError !== msg) get().log("err", `testnet rpc did not answer: ${msg}`);
          set({ chainError: msg });
        }
      },

      scorePayment: (p) => {
        const { weights, nextId } = get();
        const s = score(weights, hidden(encode(p)));
        const item: Scored = { id: nextId, t: Date.now(), p, score: s, pays: s >= AUTO_BAR, why: reasons(p) };
        set((st) => ({ scored: [item, ...st.scored].slice(0, 200), nextId: nextId + 1 }));
        return item;
      },

      answer: (id, label) => {
        const item = get().scored.find((x) => x.id === id);
        if (!item || item.answered) return null;
        const h = hidden(encode(item.p));
        const before = get().weights;
        const { next, changed } = learn(before, h, label);
        const step: Step = {
          t: Date.now(), id, label, changed, biasBefore: before.bias, biasAfter: next.bias,
          scoreBefore: score(before, h), scoreAfter: score(next, h),
        };
        set((st) => ({
          weights: next,
          steps: [step, ...st.steps].slice(0, 500),
          scored: st.scored.map((x) => (x.id === id ? { ...x, answered: label } : x)),
        }));
        return step;
      },

      reset: () => set({ weights: fresh(), scored: [], steps: [], nextId: 1 }),
    }),
    {
      name: "plasticity-console",
      partialize: (s) => ({ weights: s.weights, scored: s.scored, steps: s.steps, nextId: s.nextId }),
    },
  ),
);

let started = false;
/** One-time reads on load, then the ledger ticker every 5 s. */
export function startPolling() {
  if (started) return;
  started = true;
  const { log, refresh } = useApp.getState();
  log("sys", "plasticity console, stellar testnet");
  getNetwork()
    .then((n) => { useApp.setState({ network: n }); log("ok", `connected to soroban-testnet.stellar.org, protocol ${n.protocolVersion}`); })
    .catch((e) => log("err", `network read failed: ${e.message}`));
  getLimits()
    .then((l) => {
      useApp.setState({ limits: l });
      log("ok", `network config: ${l.txInstructions.toLocaleString("en-US")} instructions and ${(l.txMemory / 1048576).toFixed(0)} MiB per transaction`);
    })
    .catch((e) => log("err", `config read failed: ${e.message}`));
  refresh();
  setInterval(refresh, 5000);
}
