// Xork without a language model: when the agent's model is busy or unreachable, the console
// answers from the chain itself, so a visitor never gets an error instead of an answer. The same
// idea as the server's directAnswer (agents/src/xork.ts), done in the browser.
import type { xdr } from "@stellar/stellar-sdk";
import { addr, i128, read, PRICE_ONE } from "./chain.ts";
import { deployment } from "./deployment.ts";

type ToolUse = { name: string; args: Record<string, unknown>; result: unknown };
type Quote = { amount_out: bigint; fee_bps: number; score: number };

const n = (v: bigint, d = 4) => (Number(v) / 1e7).toFixed(d);
const px = (v: bigint) => (Number(v) / Number(PRICE_ONE)).toFixed(5);
// what went wrong, in a line, whatever was thrown
const why = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 120);

/** A read-only contract call on the pool; tests pass a stand-in. */
export type Reader = <T>(method: string, ...args: xdr.ScVal[]) => Promise<T>;

/** Which reads a question needs, by keyword, as the server's toolsFor does. */
export function readsFor(question: string): { quote: number | null; market: boolean; network: boolean; recent: boolean } {
  const q = question.toLowerCase();
  const size = q.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:xlm|lumens?)/);
  const wantsQuote = /fee|quote|cost|charge|pay|price.*(swap|trade)|trade|swap/.test(q);
  return {
    quote: size ? Number(size[1].replace(/,/g, "")) : wantsQuote ? 100 : null,
    market: /price|reflector|oracle|gap|market|pool/.test(q) || !wantsQuote,
    network: /network|learn|step|weight|bias|model|neural/.test(q),
    recent: /recent|latest|\btrades\b|toxic|benign/.test(q),
  };
}

export async function chainAnswer(question: string, me: string | null, recent: { id: number; fee_bps: number; settled: string }[] = [], reader: Reader = read) {
  const want = readsFor(question);
  const tools: ToolUse[] = [];
  const lines: string[] = [];
  const trader = me ?? deployment.lp;
  if (want.quote !== null) {
    try {
      const units = BigInt(Math.round(want.quote * 1e7)); // throws for a size too large to be a number
      const q = await reader<Quote>("quote", addr(trader), addr(deployment.tokenA.contract), i128(units));
      tools.push({ name: "quote", args: { sell_xlm: want.quote, trader }, result: q });
      lines.push(`Right now the network would charge ${q.fee_bps} bps (score ${q.score}) to sell ${want.quote} XLM${me ? " from your wallet" : ""}; you would receive ${n(q.amount_out)} PUSD.`);
    } catch (e) {
      lines.push(`I could not read a quote: ${why(e)}.`);
    }
  }
  if (want.market) {
    try {
      const [[pool, oracle], trades] = await Promise.all([reader<[bigint, bigint]>("price"), reader<bigint>("trades")]);
      const gap = Math.round((Math.abs(Number(pool - oracle)) / Number(oracle)) * 10_000);
      tools.push({ name: "market", args: {}, result: { pool, oracle, trades } });
      lines.push(`The pool prices XLM at ${px(pool)} PUSD and Reflector at ${px(oracle)}, a gap of ${gap} bps; ${trades} trades so far.`);
    } catch (e) {
      lines.push(`I could not read the pool's prices: ${why(e)}.`);
    }
  }
  if (want.network) {
    try {
      const net = await reader<{ bias: number; steps: number }>("net");
      tools.push({ name: "network", args: {}, result: net });
      lines.push(`The network is 64 → 64 → 32 → 1; its output layer has taken ${net.steps} learning steps on chain (bias ${net.bias}).`);
    } catch (e) {
      lines.push(`I could not read the network: ${why(e)}.`);
    }
  }
  if (want.recent && recent.length) {
    tools.push({ name: "recent_trades", args: {}, result: recent.slice(0, 5) });
    lines.push(`Latest trades: ${recent.slice(0, 5).map((t) => `#${t.id}, ${t.fee_bps} bps, ${t.settled}`).join("; ")}.`);
  }
  return { reply: `My language model is busy, so here is a direct read from the chain. ${lines.join(" ")}`, tools, model: "no model (direct chain read)" };
}
