import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getHealth, getLimits, getNetwork, type Health, type Limits, type Network } from "./rpc";
import { AUTO_BAR, encode, fresh, hidden, learn, reasons, score, type Payment, type Weights } from "./net";

export type Scored = { id: number; t: number; payee: string; p: Payment; score: number; pays: boolean; why: string[]; answered?: 1 | -1 };
export type Step = {
  t: number; id: number; label: 1 | -1; changed: boolean;
  biasBefore: number; biasAfter: number; scoreBefore: number; scoreAfter: number;
};

type State = {
  health: Health | null; network: Network | null; limits: Limits | null; chainError: string | null;
  weights: Weights; scored: Scored[]; steps: Step[]; nextId: number;
  refresh: () => Promise<void>;
  scorePayment: (payee: string, p: Payment) => Scored;
  answer: (id: number, label: 1 | -1) => Step | null;
  reset: () => void;
};

export const useApp = create<State>()(
  persist(
    (set, get) => ({
      health: null, network: null, limits: null, chainError: null,
      weights: fresh(), scored: [], steps: [], nextId: 1,

      refresh: async () => {
        try {
          set({ health: await getHealth(), chainError: null });
        } catch (e) {
          set({ chainError: e instanceof Error ? e.message : String(e) });
        }
      },

      scorePayment: (payee, p) => {
        const { weights, nextId } = get();
        const s = score(weights, hidden(encode(p)));
        const item: Scored = { id: nextId, t: Date.now(), payee, p, score: s, pays: s >= AUTO_BAR, why: reasons(p) };
        set((st) => ({ scored: [item, ...st.scored].slice(0, 200), nextId: nextId + 1 }));
        return item;
      },

      answer: (id, label) => {
        const item = get().scored.find((x) => x.id === id);
        if (!item || item.pays || item.answered) return null;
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
    { name: "plasticity-console-v2", partialize: (s) => ({ weights: s.weights, scored: s.scored, steps: s.steps, nextId: s.nextId }) },
  ),
);

let started = false;
/** Network and limits once, then the ledger every 5 s; failed reads retry on the next tick. */
export function startPolling() {
  if (started) return;
  started = true;
  const once = async () => {
    const st = useApp.getState();
    if (!st.network) getNetwork().then((network) => useApp.setState({ network })).catch(() => {});
    if (!st.limits) getLimits().then((limits) => useApp.setState({ limits })).catch(() => {});
  };
  once();
  useApp.getState().refresh();
  setInterval(() => { useApp.getState().refresh(); once(); }, 5000);
}
