// Xork's agent: the part of the "Talk to Xork" chat that can hold a conversation.
//
// The console asks the on-chain transformer first (contracts/chat). When that model has no answer
// (it knows 37 topics), or the visitor asks it to go deeper, the console posts the conversation here.
// A language model answers, and it can only learn about the pool by calling the tools below, each a
// live read from Stellar testnet. The reply lists every tool call and its result, so the page can
// show where each number came from. Read-only: nothing here signs or sends a transaction.
import { Keypair } from "@stellar/stellar-sdk";
import { pool, PRICE_ONE, profitAtOracle, UNIT, fmt } from "./pool.ts";
import { deployment, latestLedger, read } from "./chain.ts";
import { poolEvents } from "./events.ts";

type Msg = { role: "user" | "assistant"; content: string };
export type ToolUse = { name: string; args: Record<string, unknown>; result: unknown };

const SYSTEM = `You are Xork, the voice of Plasticity, a liquidity pool on Stellar testnet (XLM/PUSD; PUSD is a test dollar).
Facts you can rely on:
- A small neural network runs inside the pool contract on every swap and sets that swap's fee: 30 bps + max(0, score)/2, capped at 1000 bps.
- Five minutes after a trade anyone can settle it: the pool prices it against Reflector's oracle; if the trader won it is labelled toxic, and the network's output layer learns one step from it, on chain.
- How the label works, exactly: compare what the trader gave and got at Reflector's price at settle time. If the trader came out ahead (the pool lost), the trade is TOXIC; if the trader came out behind (the pool gained), it is BENIGN.
  Examples (repeat them exactly, do not rephrase the reasoning): sell XLM, then XLM's price rises -> the trader sold too cheap -> pool gained -> BENIGN. Sell XLM, then the price falls -> the trader sold before the drop -> trader won -> TOXIC.
  Buy XLM, then the price rises -> trader won -> TOXIC. Buy XLM, then the price falls -> BENIGN.
- The two hidden layers were trained off-chain on 18,277 real mainnet trades plus testnet trades and compiled in; they are frozen. No admin key, no upgrade path.
- On real mainnet flow the network has no real edge yet (58.2% vs 57.9% for always guessing the majority). Say so if asked.
- An AI trader (a language model on our server) trades against the pool about every half hour and commits each decision's hash on chain before acting.
- Anyone can provide liquidity: the console's Provide liquidity page deposits XLM and PUSD from a passkey wallet, shows their share of the pool, the fees trades since they joined paid them and how much of that came from charging informed trades above the flat 0.30%, and withdraws any time. Liquidity providers are exactly who the network protects. Trade page: swap any size; Overview: a one-click first trade.
- You also have an on-chain half: a small transformer inside a Soroban contract that answers 37 topics word by word. You are the half that runs on a server.
Scope: you only talk about Plasticity, this pool, its network, Stellar and trading on it. If a question is about anything else (recipes, general knowledge, coding help, other projects), answer in one short sentence that you only talk about Plasticity, and suggest one question about the pool. Do not answer the off-topic part.
Rules: questions about "trades on the pool" or "recent trades" need recent_trades; questions about the AI trader need ai_trader; fees for a trade need quote. Use the tools for any live number; never invent numbers. Units: 1 bps = 0.01%, so 30 bps = 0.30% and 102 bps = 1.02%. Plain text only, no markdown (no asterisks, no headings). Plain words, short answers (at most 5 sentences) unless asked for detail. If something is unknown, say so. Testnet only; this is not financial advice.`;

const TOOLS = [
  { type: "function", function: { name: "market", description: "Pool price, Reflector oracle price, the gap between them, reserves, total trades.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "quote", description: "Ask the pool's network what fee it would charge for a trade right now, and the trader's edge after that fee at the oracle price.", parameters: { type: "object", properties: { side: { type: "string", enum: ["sell_xlm", "buy_xlm"] }, size_xlm: { type: "number", description: "1 to 1000" }, trader: { type: "string", description: "Stellar address (G... or C...); defaults to the visitor's wallet if given, else a fresh address" } }, required: ["side", "size_xlm"] } } },
  { type: "function", function: { name: "recent_trades", description: "The latest swaps and settlements on the pool (last ~hour): fee, network score, toxic or benign.", parameters: { type: "object", properties: { limit: { type: "number", description: "1 to 20" } } } } },
  { type: "function", function: { name: "network", description: "The network's shape, its learning steps so far, the output bias and the hash of its frozen layers.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "ai_trader", description: "The AI trader's record: decisions, trades, how many were labelled toxic, result vs the oracle, its last reasons.", parameters: { type: "object", properties: {} } } },
];

const FRESH = Keypair.random().publicKey(); // an address with no history on the pool

const cache = new Map<string, { t: number; v: unknown }>();
async function cached<T>(k: string, ms: number, f: () => Promise<T>): Promise<T> {
  const c = cache.get(k);
  if (c && Date.now() - c.t < ms) return c.v as T;
  const v = await f();
  cache.set(k, { t: Date.now(), v });
  return v;
}

async function runTool(name: string, args: Record<string, unknown>, ctx: { visitor?: string; aiStatus: () => unknown }): Promise<unknown> {
  if (name === "market") {
    return cached("market", 10_000, async () => {
      const [[p, o], [ra, rb], n] = await Promise.all([pool.price(), pool.reserves(), pool.trades()]);
      return { pool_price_pusd_per_xlm: Number(p) / 1e14, reflector_price: Number(o) / 1e14, gap_bps: Number(((p - o) * 10_000n) / o), reserves: { xlm: Number(fmt(ra)), pusd: Number(fmt(rb)) }, total_trades: Number(n) };
    });
  }
  if (name === "quote") {
    const aIn = args.side !== "buy_xlm";
    const size = Math.max(1, Math.min(1000, Number(args.size_xlm) || 10));
    let trader = String(args.trader || ctx.visitor || FRESH);
    if (!/^[GC][A-Z2-7]{55}$/.test(trader)) trader = FRESH;
    const [, oracle] = await pool.price();
    const amountIn = aIn ? BigInt(Math.round(size)) * UNIT : (BigInt(Math.round(size)) * UNIT * oracle) / PRICE_ONE;
    const q = await pool.quote(trader, aIn, amountIn);
    const edge = profitAtOracle(aIn, amountIn, q.amount_out, oracle);
    return { trader: trader === FRESH ? "a fresh address" : trader, side: aIn ? "sell XLM" : "buy XLM", size_xlm: size, fee_bps: q.fee_bps, network_score: q.score, you_receive: Number(fmt(q.amount_out)), receive_token: aIn ? "PUSD" : "XLM", edge_after_fee_pusd: Number(fmt(edge)), pool_seen_trader: { trades: q.trader_trades, toxic: q.trader_toxic } };
  }
  if (name === "recent_trades") {
    const limit = Math.max(1, Math.min(20, Number(args.limit) || 8));
    const ev = await cached("events", 30_000, async () => {
      return poolEvents(Math.max(deployment.deployedLedger, (await latestLedger()) - 720));
    });
    const settled = new Map(ev.settles.map((s) => [`${s.trader}:${s.n}`, s]));
    const names = new Map(Object.entries(deployment.agents).map(([k, v]) => [v, k]));
    return ev.swaps.slice(-limit).reverse().map((s) => {
      const st = settled.get(`${s.trader}:${s.n}`);
      return { id: s.id, trader: names.get(s.trader) ?? "visitor", side: s.a_in ? "sold XLM" : "bought XLM", fee_bps: s.fee_bps, score: s.score, outcome: st ? (st.label > 0 ? "toxic" : "benign") : "waiting to settle" };
    });
  }
  if (name === "network") {
    return cached("network", 30_000, async () => {
      const [m, n] = await Promise.all([read<Record<string, unknown>>(deployment.pool, "model"), pool.net()]);
      return { shape: `${m.n_in} inputs -> ${m.h1} -> ${m.h2} -> 1 score`, learning_steps: Number(m.steps), output_bias: n.bias, frozen_layers_sha256: m.frozen_sha256 };
    });
  }
  if (name === "ai_trader") return ctx.aiStatus();
  return { error: `unknown tool ${name}` };
}

/** One call to the model API, no retry: the provider's free tier allows a fixed number of requests a
 * day per model, so waiting rarely helps; on a 429 the caller moves to the next model at once.
 * gpt-oss models reason before answering; "low" keeps a chat reply to a few seconds. */
async function callModel(llm: { url: string; key: string; model: string }, convo: Record<string, unknown>[], toolChoice: "auto" | "none"): Promise<Response> {
  const extra = llm.model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {};
  return fetch(llm.url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${llm.key}` },
    body: JSON.stringify({ model: llm.model, temperature: 0.3, max_tokens: 700, messages: convo, tools: TOOLS, tool_choice: toolChoice, ...extra }),
    signal: AbortSignal.timeout(20_000),
  });
}

/** Pick the live reads a question needs, by plain keywords. Used when no language model can answer. */
export function toolsFor(question: string): { name: string; args: Record<string, unknown> }[] {
  const q = question.toLowerCase();
  const picks: { name: string; args: Record<string, unknown> }[] = [];
  const size = q.match(/(\d+(?:\.\d+)?)\s*(?:xlm|lumens?)\b/);
  if (size || /\b(fee|cost|charge|quote|pay)\b/.test(q)) {
    picks.push({ name: "quote", args: { side: /\bbuy/.test(q) ? "buy_xlm" : "sell_xlm", size_xlm: size ? Number(size[1]) : 10 } });
  }
  if (/price|oracle|reflector|gap|reserve|liquidity/.test(q)) picks.push({ name: "market", args: {} });
  if (/recent|latest|\btrades\b|toxic|benign/.test(q) && !/ai trader|agent/.test(q)) picks.push({ name: "recent_trades", args: { limit: 5 } });
  if (/learn|network|step|weight|bias|model|layer/.test(q)) picks.push({ name: "network", args: {} });
  if (/ai trader|agent|llm|language model/.test(q)) picks.push({ name: "ai_trader", args: {} });
  return picks.length ? picks : [{ name: "market", args: {} }, { name: "network", args: {} }];
}

function describe(name: string, r: Record<string, any>): string {
  if (r?.error) return `I could not read ${name}: ${r.error}.`;
  if (name === "quote") return `Right now the network would charge ${r.fee_bps} bps (score ${r.network_score}) to ${r.side.toLowerCase()} ${r.size_xlm} XLM from ${r.trader}; you would receive ${r.you_receive} ${r.receive_token}.`;
  if (name === "market") return `The pool prices XLM at ${r.pool_price_pusd_per_xlm.toFixed(5)} PUSD and Reflector at ${r.reflector_price.toFixed(5)}, a gap of ${r.gap_bps} bps; ${r.total_trades} trades so far.`;
  if (name === "network") return `The network is ${r.shape}; its output layer has taken ${r.learning_steps} learning steps on chain (bias ${r.output_bias}).`;
  if (name === "recent_trades" && Array.isArray(r)) return `Latest trades: ${(r as any[]).map((t) => `#${t.id} ${t.trader} ${t.side}, ${t.fee_bps} bps, ${t.outcome}`).join("; ")}.`;
  if (name === "ai_trader") return "The AI trader's record is in the tool result below.";
  return "";
}

/** An answer with no language model: the live reads the question needs, said plainly. */
export async function directAnswer(question: string, visitor: string | undefined, aiStatus: () => unknown): Promise<{ reply: string; tools: ToolUse[]; model: string }> {
  const tools: ToolUse[] = [];
  for (const { name, args } of toolsFor(question)) {
    let result: unknown;
    try { result = await runTool(name, args, { visitor, aiStatus }); } catch (e) { result = { error: (e as Error).message }; }
    tools.push({ name, args, result });
  }
  const lines = tools.map((t) => describe(t.name, t.result as Record<string, any>)).filter(Boolean);
  return { reply: `Straight from the chain: ${lines.join(" ")}`, tools, model: "direct chain read" };
}

/** The reads toolsFor() picks, run in parallel. */
export async function prefetch(question: string, visitor: string | undefined, aiStatus: () => unknown): Promise<ToolUse[]> {
  return Promise.all(toolsFor(question).map(async ({ name, args }) => {
    let result: unknown;
    try { result = await runTool(name, args, { visitor, aiStatus }); } catch (e) { result = { error: (e as Error).message }; }
    return { name, args, result };
  }));
}

export async function xorkReply(
  messages: Msg[], visitor: string | undefined, llm: { url: string; key: string; model: string }, aiStatus: () => unknown,
): Promise<{ reply: string; tools: ToolUse[]; model: string }> {
  // Read what the question most likely needs before asking the model, and hand it over, so most
  // answers take one model call instead of a tool round trip.
  const used: ToolUse[] = await prefetch(messages[messages.length - 1].content, visitor, aiStatus);
  const reads = used.length ? `\nLive reads taken just now for this question (use them; call a tool only if you need something else):\n${JSON.stringify(used.map((u) => ({ tool: u.name, args: u.args, result: u.result })), (_, v) => (typeof v === "bigint" ? v.toString() : v))}` : "";
  const convo: Record<string, unknown>[] = [{ role: "system", content: SYSTEM + (visitor ? `\nThe visitor's wallet is ${visitor}.` : "") + reads }, ...messages];
  for (let round = 0; round < 3; round++) {
    const r = await callModel(llm, convo, round === 2 ? "none" : "auto");
    if (r.status === 429) throw Object.assign(new Error("Xork is getting a lot of questions right now; try again in a minute."), { status: 429 });
    if (!r.ok) throw new Error(`model API ${r.status}`);
    const body = await r.json() as { choices: { message: { content: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[] };
    const m = body.choices[0].message;
    if (!m.tool_calls?.length) return { reply: (m.content ?? "").trim(), tools: used, model: llm.model };
    convo.push({ role: "assistant", content: m.content ?? "", tool_calls: m.tool_calls });
    for (const call of m.tool_calls) {
      let args: Record<string, unknown> = {};
      try { args = JSON.parse(call.function.arguments || "{}"); } catch { /* empty args */ }
      let result: unknown;
      try { result = await runTool(call.function.name, args, { visitor, aiStatus }); } catch (e) { result = { error: (e as Error).message }; }
      used.push({ name: call.function.name, args, result });
      convo.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result, (_, v) => (typeof v === "bigint" ? v.toString() : v)) });
    }
  }
  return { reply: "I could not finish that answer; please ask again.", tools: used, model: llm.model };
}
