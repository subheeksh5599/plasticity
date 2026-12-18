// Soroban RPC reads for Stellar testnet. Small methods only: getHealth for the ledger
// ticker (getLatestLedger returns the whole ledger header and metadata), getNetwork,
// and getLedgerEntries on the network's own config settings, decoded by hand.

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const EXPLORER = "https://stellar.expert/explorer/testnet";

async function call<T>(method: string, params?: unknown): Promise<T> {
  let last: unknown;
  for (const wait of [0, 600, 1500, 3500]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      const res = await fetch(RPC_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (res.status === 429) { last = new Error("rate limited"); continue; }
      const j = await res.json();
      if (j.error) throw new Error(j.error.message ?? String(j.error));
      return j.result as T;
    } catch (e) { last = e; }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

export type Health = { status: string; latestLedger: number; oldestLedger: number; ledgerRetentionWindow: number };
export const getHealth = () => call<Health>("getHealth");

export type Network = { passphrase: string; protocolVersion: number; friendbotUrl?: string };
export const getNetwork = () => call<Network>("getNetwork");

// LedgerKey::ConfigSetting(id) as base64 XDR: type 8, then the setting id.
const configKey = (id: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setUint32(0, 8);
  new DataView(b.buffer).setUint32(4, id);
  return btoa(String.fromCharCode(...b));
};

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export type Limits = { txInstructions: number; ledgerInstructions: number; txMemory: number; wasmBytes: number; readAt: number };

/** Per-transaction limits straight from the network's config entries. */
export async function getLimits(): Promise<Limits> {
  const r = await call<{ entries: { key: string; xdr: string }[]; latestLedger: number }>("getLedgerEntries", {
    keys: [configKey(0), configKey(1)],
  });
  const out: Partial<Limits> = { readAt: r.latestLedger };
  for (const e of r.entries) {
    const v = new DataView(bytes(e.xdr).buffer);
    // LedgerEntryData: type (8), ConfigSettingEntry: id, then the body
    const id = v.getUint32(4);
    if (id === 0) out.wasmBytes = v.getUint32(8);
    if (id === 1) {
      out.ledgerInstructions = Number(v.getBigInt64(8));
      out.txInstructions = Number(v.getBigInt64(16));
      out.txMemory = v.getUint32(32); // after the int64 fee rate
    }
  }
  if (out.txInstructions == null || out.wasmBytes == null) throw new Error("config entries missing from the answer");
  return out as Limits;
}

export type RpcEvent = { ledger: number; ledgerClosedAt: string; txHash: string; topic: string[]; value: string; id: string };

/** Contract events since a ledger (used once the policy is deployed). */
export const getEvents = (contractId: string, startLedger: number) =>
  call<{ events: RpcEvent[]; latestLedger: number }>("getEvents", {
    startLedger,
    filters: [{ type: "contract", contractIds: [contractId] }],
    pagination: { limit: 100 },
  });
