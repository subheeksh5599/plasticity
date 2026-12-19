// Live state of the deployed pool: polled reads plus every swap and settle event since deploy.
import { create } from "zustand";
import { Keypair } from "@stellar/stellar-sdk";
import {
  addr, balances, poolEvents, read, type Balances, type Config, type NetState, type SettleEvent, type SwapEvent,
} from "./chain";
import { deployment } from "./deployment";
import * as pk from "./passkey";

export type Trade = SwapEvent & { settle: SettleEvent | null };

type State = {
  latest: number | null;
  chainError: string | null;
  loaded: boolean;
  reserves: [bigint, bigint] | null;
  price: [bigint, bigint] | null; // pool, oracle (B per A, 14 decimals)
  net: NetState | null;
  config: Config | null;
  trades: Trade[]; // newest first
  settles: SettleEvent[]; // oldest first
  cursor: string | null;
  wallet: Keypair | null;
  bal: Balances | null;
  /** The passkey smart wallet (C… address), when connected. */
  passkey: string | null;
  pkBal: { xlm: bigint; pusd: bigint } | null;
  setPasskey: (contractId: string | null) => void;
  refresh: () => Promise<void>;
  refreshWallet: () => Promise<void>;
  newWallet: () => void;
};

const KEY = "plasticity.testnet.wallet";
let refreshing = false;
const saved = (() => {
  try {
    const s = localStorage.getItem(KEY);
    return s ? Keypair.fromSecret(s) : null;
  } catch {
    return null;
  }
})();

export const useApp = create<State>()((set, get) => ({
  latest: null, chainError: null, loaded: false,
  reserves: null, price: null, net: null, config: null,
  trades: [], settles: [], cursor: null,
  wallet: saved, bal: null,
  passkey: null, pkBal: null,
  setPasskey: (contractId) => { set({ passkey: contractId, pkBal: null }); void get().refreshWallet(); },

  refresh: async () => {
    // one refresh at a time: two in flight read the same cursor and would add every new event twice
    if (refreshing) return;
    refreshing = true;
    try {
      const [reserves, price, net, config, ev] = await Promise.all([
        read<[bigint, bigint]>("reserves"),
        read<[bigint, bigint]>("price"),
        read<NetState>("net"),
        get().config ? Promise.resolve(get().config!) : read<Config>("config"),
        poolEvents(get().cursor),
      ]);
      const seenS = new Set(get().settles.map((x) => `${x.trader}:${x.n}`));
      const settles = [...get().settles, ...ev.settles.filter((x) => !seenS.has(`${x.trader}:${x.n}`))];
      const byKey = new Map(settles.map((s) => [`${s.trader}:${s.n}`, s]));
      const old = get().trades.map((t) => (t.settle ? t : { ...t, settle: byKey.get(`${t.trader}:${t.n}`) ?? null }));
      const seen = new Set(old.map((t) => t.id));
      const fresh = ev.swaps.filter((x) => !seen.has(x.id)).map((s) => ({ ...s, settle: byKey.get(`${s.trader}:${s.n}`) ?? null })).reverse();
      set({
        reserves, price, config, chainError: null, loaded: true, latest: ev.latest, cursor: ev.cursor,
        net: { w: net.w.map(Number), bias: Number(net.bias), steps: Number(net.steps) },
        trades: [...fresh, ...old], settles,
      });
    } catch (e) {
      set({ chainError: (e as Error).message, loaded: true });
    } finally {
      refreshing = false;
    }
  },

  refreshWallet: async () => {
    const w = get().wallet;
    if (w) set({ bal: await balances(w.publicKey()) });
    const p = get().passkey;
    if (p) {
      const [xlm, pusd] = await Promise.all([pk.tokenBalance(deployment.tokenA.contract, p), pk.tokenBalance(deployment.tokenB.contract, p)]);
      set({ pkBal: { xlm, pusd } });
    }
  },

  newWallet: () => {
    const kp = Keypair.random();
    localStorage.setItem(KEY, kp.secret());
    set({ wallet: kp, bal: null });
  },
}));

let started = false;
export function startPolling() {
  if (started) return;
  started = true;
  const tick = () => { void useApp.getState().refresh(); void useApp.getState().refreshWallet(); };
  tick();
  setInterval(tick, 10_000);
  void pk.restore().then((id) => { if (id) useApp.getState().setPasskey(id); });
}

/** The trader's record as the pool stores it. */
export const traderStats = (trader: string) => read<{ trades: number; toxic: number }>("trader", addr(trader));

// ---- derived ---------------------------------------------------------------------------------

export const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** The address the console acts as: the passkey wallet if connected, else the throwaway key. */
export const useMe = () => useApp((s) => s.passkey ?? s.wallet?.publicKey() ?? null);
