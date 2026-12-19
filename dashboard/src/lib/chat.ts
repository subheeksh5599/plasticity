// The chatbot's tokenizer and a copy of its network, for the Ask page.
//
// The contract does the answering; this copy re-runs every step in the browser so the page can
// show that the token the chain returned is the one the published weights give. Same rules as
// training/chat/tokenizer.py and model.py, tested against vectors they wrote (test/chat.test.ts).
import vocab from "./chat-vocab.json" with { type: "json" };

export const EOS = 0, BOS = 1, SEP = 2, PAD = 3;
export const TOOLS = ["[price]", "[oracle]", "[trades]", "[steps]"] as const;
const TOOL0 = 4, BYTE0 = 8, MERGE0 = 103;
export const VOCAB: number = vocab.vocab;
export const MAX_Q = 24;
export const CTX = 80;
export const WEIGHTS_SHA256: string = vocab.weightsSha256;

const MERGES = vocab.merges as [number, number][];
const RANK = new Map(MERGES.map(([a, b], i) => [`${a},${b}`, i]));
const TEXT: string[] = [];
TOOLS.forEach((t, i) => (TEXT[TOOL0 + i] = t));
for (let i = 0; i < 95; i++) TEXT[BYTE0 + i] = String.fromCharCode(0x20 + i);
MERGES.forEach(([a, b], i) => (TEXT[MERGE0 + i] = TEXT[a] + TEXT[b]));

export function normalize(s: string): string {
  return Array.from(s.toLowerCase(), (c) => (c.charCodeAt(0) >= 0x20 && c.charCodeAt(0) <= 0x7e ? c : " "))
    .join("").replace(/\s+/g, " ").trim();
}

export function encode(question: string): number[] {
  let ids = Array.from(normalize(question), (c) => c.charCodeAt(0) - 0x20 + BYTE0);
  while (ids.length > 1) {
    let best = -1, at = -1;
    for (let i = 0; i < ids.length - 1; i++) {
      const r = RANK.get(`${ids[i]},${ids[i + 1]}`);
      if (r !== undefined && (best < 0 || r < best)) { best = r; at = i; }
    }
    if (best < 0) break;
    ids = [...ids.slice(0, at), MERGE0 + best, ...ids.slice(at + 2)];
  }
  return ids;
}

/** [BOS] question padded to 24 tokens [SEP]: every answer starts at the same position. */
export function history(question: string): number[] {
  const q = encode(question).slice(0, MAX_Q);
  return [BOS, ...q, ...Array(MAX_Q - q.length).fill(PAD), SEP];
}
export const tokenText = (id: number) => TEXT[id] ?? "";
export const decode = (ids: number[]) => ids.map(tokenText).join("");
export const isTool = (id: number) => id >= TOOL0 && id < TOOL0 + TOOLS.length;

// ---- the network ---------------------------------------------------------------------------
const D = 48, H = 2, HD = 24, FF = 96, L = 2, ASH = 12;
const LUT = [65536, 46340, 32768, 23170, 16384, 11585, 8192, 5792, 4096, 2896, 2048, 1448, 1024, 724, 512, 362,
  256, 181, 128, 90, 64, 45, 32, 22, 16, 11, 8, 5, 4, 2, 2, 1];

function shift127(v: number[]) {
  let amax = 0;
  for (const x of v) amax = Math.max(amax, Math.abs(x));
  let s = 0;
  while (Math.floor(amax / 2 ** s) > 127) s++;
  for (let i = 0; i < v.length; i++) v[i] = Math.max(-127, Math.min(127, Math.floor(v[i] / 2 ** s)));
  return v;
}

export class ChatModel {
  private w: Int8Array;
  private b: DataView;
  private off: Record<string, number> = {};
  private boff: Record<string, number> = {};

  constructor(blob: Uint8Array) {
    let o = 0;
    const m = (name: string, n: number) => { this.off[name] = o; o += n; };
    m("E", VOCAB * D); m("P", CTX * D);
    for (let l = 0; l < L; l++) { for (const n of ["wq", "wk", "wv", "wo"]) m(`l${l}.${n}`, D * D); m(`l${l}.wup`, D * FF); m(`l${l}.wdown`, FF * D); }
    m("head", D * VOCAB);
    this.w = new Int8Array(blob.buffer, blob.byteOffset, o);
    let bo = 0;
    const b = (name: string, n: number) => { this.boff[name] = o + bo; bo += 4 * n; };
    for (let l = 0; l < L; l++) { for (const n of ["bq", "bk", "bv", "bo"]) b(`l${l}.${n}`, D); b(`l${l}.bup`, FF); b(`l${l}.bdown`, D); }
    b("bhead", VOCAB);
    if (blob.length !== o + bo) throw new Error(`weights are ${blob.length} bytes, expected ${o + bo}`);
    this.b = new DataView(blob.buffer, blob.byteOffset, blob.length);
  }

  // projections are stored one output row at a time: [out][in]
  private mv(x: number[], w: string, b: string, n: number) {
    const W = this.off[w], B = this.boff[b], k = x.length, out = new Array<number>(n);
    for (let j = 0; j < n; j++) {
      let acc = this.b.getInt32(B + 4 * j, true);
      const row = W + j * k;
      for (let i = 0; i < k; i++) acc += x[i] * this.w[row + i];
      out[j] = acc;
    }
    return out;
  }

  /** The next token after `ids`, and its logit. Ties go to the lowest id. */
  next(ids: number[]): { token: number; logit: number } {
    const n = ids.length;
    let x = ids.map((t, i) => Array.from({ length: D }, (_, c) =>
      Math.max(-127, Math.min(127, this.w[this.off.E + t * D + c] + this.w[this.off.P + i * D + c]))));
    for (let l = 0; l < L; l++) {
      const p = `l${l}.`;
      const k = x.map((r) => shift127(this.mv(r, p + "wk", p + "bk", D)));
      const v = x.map((r) => shift127(this.mv(r, p + "wv", p + "bv", D)));
      const rows = l < L - 1 ? [...Array(n).keys()] : [n - 1];
      const out = x.map((r) => [...r]);
      for (const i of rows) {
        const q = shift127(this.mv(x[i], p + "wq", p + "bq", D));
        const z = new Array<number>(D).fill(0);
        for (let h = 0; h < H; h++) {
          const o = h * HD;
          const s: number[] = [];
          for (let j = 0; j <= i; j++) { let d = 0; for (let c = o; c < o + HD; c++) d += q[c] * k[j][c]; s.push(d); }
          const mx = Math.max(...s);
          let den = 0; const num = new Array<number>(HD).fill(0);
          for (let j = 0; j <= i; j++) {
            const d = Math.floor((mx - s[j]) / 2 ** ASH);
            if (d >= 32) continue;
            den += LUT[d];
            for (let c = 0; c < HD; c++) num[c] += LUT[d] * v[j][o + c];
          }
          for (let c = 0; c < HD; c++) z[o + c] = Math.floor(num[c] / den);
        }
        const a = shift127(this.mv(z, p + "wo", p + "bo", D));
        const r = x[i].map((xc, c) => Math.max(-127, Math.min(127, xc + a[c])));
        const hd = shift127(this.mv(r, p + "wup", p + "bup", FF).map((t) => Math.max(0, t)));
        const dn = shift127(this.mv(hd, p + "wdown", p + "bdown", D));
        out[i] = r.map((rc, c) => Math.max(-127, Math.min(127, rc + dn[c])));
      }
      x = out;
    }
    const logits = this.mv(x[n - 1], "head", "bhead", VOCAB);
    let token = 0;
    for (let t = 1; t < VOCAB; t++) if (logits[t] > logits[token]) token = t;
    return { token, logit: logits[token] };
  }
}

/** Write a live value the way the answer should read: prices to 5 decimals, counts with commas. */
export function fillTool(id: number, live: { pool_price: bigint; oracle_price: bigint; trades: bigint; steps: number } | null): string {
  if (!live) return tokenText(id);
  const price = (p: bigint) => (Number(p) / 1e14).toFixed(5);
  switch (id - TOOL0) {
    case 0: return price(live.pool_price);
    case 1: return price(live.oracle_price);
    case 2: return Number(live.trades).toLocaleString("en-US");
    case 3: return live.steps.toLocaleString("en-US");
    default: return tokenText(id);
  }
}
