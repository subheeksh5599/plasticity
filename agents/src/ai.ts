// The AI trader: a language model that trades against the pool's on-chain network.
//
// About every half hour it reads the market from the chain, asks the pool to quote six candidate
// trades (the on-chain network prices each one), and gives all of that to a language model,
// which decides whether to trade one of them or wait, and why. Every decision, trade or wait, is
// committed on chain before anything else happens: a small transaction from the agent's account
// whose memo is the SHA-256 of the full decision record (what the model saw and what it said).
// Each record also carries the SHA-256 of the record before it (src/ledger.ts), so the feed is one chain.
// Soroban calls cannot carry a memo, so the commit is its own transaction, sent first. Anyone can
// hash the record shown on the site and compare it with that memo.
//
// It can only pick among the trades the pool quoted, at the size quoted, with 1% slippage, so a
// bad answer from the model costs at most one small testnet trade.
//
//   node --env-file=.env --experimental-strip-types src/ai.ts
//
// Env: SECRET_AI (testnet key), LLM_API_KEY, LLM_BASE_URL (OpenAI-compatible), LLM_MODEL,
//      AI_PORT (default 8784; read-only HTTP feed for the site).
import { Keypair, Memo, Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { createHash } from "node:crypto";
import { nextPrev } from "./ledger.ts";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { addr, deployment, EXPLORER, i128, invoke, PASSPHRASE, read, server, sleep, withRetry } from "./chain.ts";
import { poolEvents } from "./events.ts";
import { directAnswer, xorkReply } from "./xork.ts";
import { fmt, pool, PRICE_ONE, profitAtOracle, UNIT, type Quote, type TradeRef } from "./pool.ts";

const RUNS = fileURLToPath(new URL("../runs/", import.meta.url));
mkdirSync(RUNS, { recursive: true });
const LOG = `${RUNS}ai.jsonl`;
const STATE = `${RUNS}ai-state.json`;

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} missing from agents/.env`);
  return v;
};
const kp = Keypair.fromSecret(env("SECRET_AI"));
const ME = kp.publicKey();
const LLM_URL = env("LLM_BASE_URL").replace(/\/$/, "") + "/chat/completions";
const LLM_KEY = env("LLM_API_KEY");
const MODEL = env("LLM_MODEL");
const PORT = Number(process.env.AI_PORT ?? 8784);
const SIZES_XLM = [10, 50, 150];
const XLM = deployment.tokenA.contract;
const PUSD = deployment.tokenB.contract;

type MyTrade = {
  id: number; n: number; ledger: number; tx: string; hash: string; aIn: boolean; sizeXlm: number;
  feeBps: number; expected: string; settled?: { label: number; poolPnl: string; tx: string };
};
type State = { trades: MyTrade[] };
const state: State = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : { trades: [] };
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 1));

type Entry = { raw: string; hash: string; commit?: string; tx?: string; id?: number; n?: number; error?: string };
const entries: Entry[] = existsSync(LOG)
  ? readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
  : [];
const log = (e: Entry) => {
  entries.push(e);
  appendFileSync(LOG, JSON.stringify(e) + "\n");
};

const SYSTEM = `You are a trader on a Stellar testnet exchange pool (XLM/PUSD, PUSD is a test dollar).
Your goal: end with more value than you started with, measured at the Reflector oracle price.

How this pool works:
- The pool runs a small neural network on-chain. It looks at each trade (size, how far the pool
  price is from the oracle, recent volatility, the trader's own history) and sets the fee:
  30 bps for trades it thinks are harmless, more for trades it thinks are informed. Max 1000 bps.
- Five minutes after a trade, anyone can settle it: the pool checks the oracle again. If the
  trade made money against the pool, it is labelled toxic and the network learns from it, so
  the more you win, the more the pool will charge you next time.
- You cannot see the network's weights. You only see its quotes.

Each turn you get the market and six quotes. "edge" is what you would gain or lose right now at
the oracle price after the quoted fee (positive = you gain). You may trade one option or wait.
Waiting is free, but you learn nothing about the pool by waiting; a small trade with a positive
edge is a cheap way to find out how the network reacts to you. Think about whether a positive edge is worth the higher fees you will pay
later once the network marks you as toxic, and whether the pool is overcharging you.

Reply with JSON only: {"action":"trade"|"wait","option":<option number or null>,"reason":"<one or two plain sentences, cite the numbers you used, max 240 characters>"}`;

/** Commit the hash of a decision record on chain: a manage-data op on our own account, memo = the hash. */
async function commit(hash: string): Promise<string> {
  const source = await withRetry(() => server.getAccount(ME));
  const tx = new TransactionBuilder(source, { fee: "1000", networkPassphrase: PASSPHRASE })
    .addOperation(Operation.manageData({ name: "plasticity-ai-decision", value: Buffer.from(hash, "hex") }))
    .addMemo(Memo.hash(hash))
    .setTimeout(60)
    .build();
  tx.sign(kp);
  const sent = await withRetry(() => server.sendTransaction(tx));
  if (sent.status === "ERROR") throw new Error("commit refused");
  for (let i = 0; i < 30; i++) {
    await sleep(1500);
    const got = await withRetry(() => server.getTransaction(sent.hash));
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) return sent.hash;
    if (got.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`commit ${sent.hash} failed`);
  }
  throw new Error(`commit ${sent.hash} not confirmed in 45 s`);
}

async function balances() {
  const [x, p] = await Promise.all([read<bigint>(XLM, "balance", addr(ME)), read<bigint>(PUSD, "balance", addr(ME))]);
  return { xlm: BigInt(x), pusd: BigInt(p) };
}

// The configured model first; on a rate limit, the smaller fallback. Each record names the model that decided.
// the trader uses the large model only, so visitors chatting with Xork keep the other models' daily requests
const TRADER_MODELS = (process.env.AI_MODELS ?? `${MODEL}`).split(",");

async function askModel(user: string): Promise<{ action: string; option: number | null; reason: string; model: string }> {
  for (let attempt = 0; attempt < 2 * TRADER_MODELS.length; attempt++) {
    const model = TRADER_MODELS[attempt % TRADER_MODELS.length];
    const r = await fetch(LLM_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${LLM_KEY}` },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: SYSTEM }, { role: "user", content: user }],
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (r.status === 429 || r.status >= 500) { if (attempt % TRADER_MODELS.length === TRADER_MODELS.length - 1) await sleep(20_000); continue; }
    if (!r.ok) throw new Error(`model API ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const body = await r.json() as { choices: { message: { content: string } }[] };
    const out = JSON.parse(body.choices[0].message.content);
    return { action: String(out.action), option: out.option == null ? null : Number(out.option), reason: String(out.reason ?? "").slice(0, 400), model };
  }
  throw new Error("model API busy (rate limited), skipping this turn");
}

/** Pick up settlements of our own trades from the pool's events. */
async function refreshSettlements() {
  const open = state.trades.filter((t) => !t.settled);
  if (!open.length) return;
  const { settles } = await poolEvents(Math.min(...open.map((t) => t.ledger)));
  for (const s of settles) {
    if (s.trader !== ME) continue;
    const t = open.find((o) => o.n === s.n);
    if (t) t.settled = { label: s.label, poolPnl: s.pool_pnl.toString(), tx: s.tx };
  }
  save();
}

function record(mine: MyTrade[]) {
  const settled = mine.filter((t) => t.settled);
  const won = settled.reduce((a, t) => a - BigInt(t.settled!.poolPnl), 0n); // the pool's loss is our gain
  return {
    trades: mine.length,
    settled: settled.length,
    labelled_toxic: settled.filter((t) => t.settled!.label > 0).length,
    pnl_vs_oracle_pusd: Number(fmt(won)),
    last: mine.slice(-6).map((t) => ({
      id: t.id, side: t.aIn ? "sell XLM" : "buy XLM", size_xlm: t.sizeXlm, fee_bps: t.feeBps,
      outcome: t.settled ? `${t.settled.label > 0 ? "toxic" : "benign"}, you ${BigInt(t.settled.poolPnl) <= 0n ? "+" : "-"}${fmt(BigInt(t.settled.poolPnl) < 0n ? -BigInt(t.settled.poolPnl) : BigInt(t.settled.poolPnl))} PUSD` : "waiting to settle",
    })),
  };
}

async function turn(cycle: number) {
  await refreshSettlements();
  const [[poolPrice, oracle], bal] = await Promise.all([pool.price(), balances()]);
  const gapBps = Number(((poolPrice - oracle) * 10_000n) / oracle);
  const options: { n: number; side: string; aIn: boolean; size_xlm: number; amountIn: bigint; q: Quote; edge: bigint }[] = [];
  let k = 1;
  for (const aIn of [true, false]) {
    for (const xlm of SIZES_XLM) {
      const amountIn = aIn ? BigInt(xlm) * UNIT : (BigInt(xlm) * UNIT * oracle) / PRICE_ONE;
      if (aIn ? amountIn > bal.xlm - 5n * UNIT : amountIn > bal.pusd) { k++; continue; }
      const q = await pool.quote(ME, aIn, amountIn);
      options.push({ n: k++, side: aIn ? "sell XLM for PUSD" : "buy XLM with PUSD", aIn, size_xlm: xlm, amountIn, q, edge: profitAtOracle(aIn, amountIn, q.amount_out, oracle) });
    }
  }
  const q0 = options[0]?.q;
  const market = {
    pool_price: Number(poolPrice) / 1e14,
    reflector_price: Number(oracle) / 1e14,
    pool_vs_oracle_bps: gapBps,
    volatility_bps: q0?.vol_bps ?? 0,
    your_balance: { xlm: Number(fmt(bal.xlm)), pusd: Number(fmt(bal.pusd)) },
    pool_view_of_you: { trades: q0?.trader_trades ?? 0, toxic: q0?.trader_toxic ?? 0 },
  };
  const opts = options.map((o) => ({
    option: o.n, side: o.side, size_xlm: o.size_xlm, fee_bps: o.q.fee_bps, network_score: o.q.score,
    edge_pusd: Number(fmt(o.edge)), edge_bps: Number((o.edge * 10_000n) / ((BigInt(o.size_xlm) * UNIT * oracle) / PRICE_ONE)),
  }));
  const mine = record(state.trades);
  const user = JSON.stringify({ market, options: opts, your_record: mine });
  const answer = await askModel(user);
  const pick = answer.action === "trade" ? options.find((o) => o.n === answer.option) : undefined;
  const decision = answer.action === "trade" && pick ? `trade ${pick.n}` : "wait";
  // the record the memo commits to: everything the model saw and what it said, chained to the
  // record before it (prev), so a record dropped or rewritten in the feed breaks the chain
  const raw = JSON.stringify({
    v: 2, prev: nextPrev(entries), t: new Date().toISOString(), cycle, agent: ME, model: answer.model, pool: deployment.pool,
    market, options: opts, record: { trades: mine.trades, settled: mine.settled, labelled_toxic: mine.labelled_toxic, pnl_vs_oracle_pusd: mine.pnl_vs_oracle_pusd },
    decision, reason: answer.reason,
  });
  const hash = createHash("sha256").update(raw).digest("hex");
  const stamp = new Date().toISOString().slice(11, 19);
  let committed: string;
  try {
    committed = await commit(hash);
  } catch (e) {
    console.log(`${stamp} ai  skip   could not commit the decision, not acting on it: ${(e as Error).message}`);
    return;
  }
  if (!pick) {
    log({ raw, hash, commit: committed });
    console.log(`${stamp} ai  wait   ${answer.reason}`);
    return;
  }
  try {
    const sent = await invoke<TradeRef>(
      kp, deployment.pool, "swap", addr(ME), addr(pick.aIn ? XLM : PUSD), i128(pick.amountIn), i128((pick.q.amount_out * 99n) / 100n),
    );
    const t: MyTrade = {
      id: Number(sent.result.id), n: Number(sent.result.n), ledger: sent.ledger, tx: sent.hash, hash, aIn: pick.aIn,
      sizeXlm: pick.size_xlm, feeBps: pick.q.fee_bps, expected: pick.edge.toString(),
    };
    state.trades.push(t);
    save();
    log({ raw, hash, commit: committed, tx: sent.hash, id: t.id, n: t.n });
    console.log(`${stamp} ai  trade  #${t.id} ${pick.side} ${pick.size_xlm} XLM at ${pick.q.fee_bps} bps: ${answer.reason}  ${EXPLORER}/tx/${sent.hash}`);
  } catch (e) {
    log({ raw, hash, commit: committed, error: (e as Error).message });
    console.log(`${stamp} ai  failed ${(e as Error).message}`);
  }
}

// Read-only feed for the site: the decision records (verbatim, so the browser can hash them) and
// the outcome of each trade.
// Xork's agent: POST /chat { messages, visitor? }. Rate limited per IP and per day; read-only.
const chatHits = new Map<string, number[]>();
let chatDay = { day: "", n: 0 };
const CHAT_DAILY = Number(process.env.XORK_DAILY_CAP ?? 600);
// the fastest model first: a visitor waiting on a chat reply needs speed; the others are fallbacks
const XORK_MODELS = (process.env.XORK_MODELS ?? `qwen/qwen3.8-27b,openai/gpt-oss-20b,${MODEL}`).split(",");

// Xork only talks about the pool. A question with none of these words gets a polite redirect without
// spending a model call (the model sometimes answered recipes anyway).
const ON_TOPIC = /\b(fee|fees|pool|trad\w*|swap\w*|xlm|lumens?|pusd|usdc|stellar|soroban|price|oracle|reflector|network|model|toxic|benign|ai|agent|xork|plasticity|liquidity|deposit|withdraw|lp|provider|settle\w*|contract|wallet|passkey|admin|buy|sell|arbitrage|bot|earn|money|bps|learn\w*|chain|testnet|mainnet|weights?|score|risk|safe|hi|hello|hey|help|what are you)\b/i;
const OFF_TOPIC_REPLY = "I only talk about Plasticity: its fees, trades, the network that sets them, and providing liquidity. Try: what fee would I pay to sell 50 XLM right now?";
function chatLimited(ip: string) {
  const now = Date.now();
  const h = (chatHits.get(ip) ?? []).filter((t) => now - t < 60_000);
  h.push(now); chatHits.set(ip, h);
  const day = new Date().toISOString().slice(0, 10);
  if (chatDay.day !== day) chatDay = { day, n: 0 };
  chatDay.n++;
  return h.length > 6 ? "slow down: six messages a minute" : chatDay.n > CHAT_DAILY ? "Xork has answered its daily limit; back tomorrow" : null;
}
async function chat(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) {
  let body = "";
  for await (const c of req) { body += c; if (body.length > 20_000) { res.statusCode = 413; return res.end('{"error":"too long"}'); } }
  const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",")[0].trim();
  const why = chatLimited(ip);
  if (why) { res.statusCode = 429; return res.end(JSON.stringify({ error: why })); }
  try {
    const parsed = JSON.parse(body || "{}") as { messages?: { role: string; content: string }[]; visitor?: string };
    const messages = (parsed.messages ?? [])
      .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
      .slice(-12).map((m) => ({ role: m.role as "user" | "assistant", content: m.content.slice(0, 1500) }));
    if (!messages.length || messages[messages.length - 1].role !== "user") { res.statusCode = 400; return res.end('{"error":"no question"}'); }
    const visitor = parsed.visitor && /^[GC][A-Z2-7]{55}$/.test(parsed.visitor) ? parsed.visitor : undefined;
    const last = messages[messages.length - 1].content;
    if (!ON_TOPIC.test(last) && messages.length < 3) return res.end(JSON.stringify({ reply: OFF_TOPIC_REPLY, tools: [], model: "topic check" }));
    let lastErr: unknown;
    const t0 = Date.now();
    for (const model of XORK_MODELS) {
      if (Date.now() - t0 > 25_000) { lastErr = Object.assign(new Error("slow"), { status: 429 }); break; }
      try {
        const out = await xorkReply(messages, visitor, { url: LLM_URL, key: LLM_KEY, model }, () => ({ agent: ME, turns: entries.length, record: record(state.trades) }));
        return res.end(JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
      } catch (e) {
        lastErr = e;
        const st = (e as { status?: number }).status;
        // rate limited, timed out or the provider failing: try the next model, then the chain
        if (st === 429 || (e as Error).name === "TimeoutError" || /model API 5\d\d/.test((e as Error).message)) { lastErr = Object.assign(e as object, { status: 429 }); continue; }
        break;
      }
    }
    // every model is rate limited by the provider: answer from the chain directly rather than fail
    if ((lastErr as { status?: number })?.status === 429) {
      const out = await directAnswer(messages[messages.length - 1].content, visitor, () => ({ agent: ME, turns: entries.length, record: record(state.trades) }));
      return res.end(JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
    }
    throw lastErr;
  } catch (e) {
    res.statusCode = (e as { status?: number }).status ?? 500;
    res.end(JSON.stringify({ error: (e as Error).message }));
  }
}

createServer((req, res) => {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "content-type");
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  res.setHeader("content-type", "application/json");
  const url = new URL(req.url ?? "/", "http://x");
  if (req.method === "OPTIONS") { res.statusCode = 204; return res.end(); }
  if (req.method === "POST" && url.pathname === "/chat") { void chat(req, res); return; }
  if (req.method !== "GET") { res.statusCode = 405; return res.end("{}"); }
  if (url.pathname === "/decisions") {
    const limit = Math.min(200, Number(url.searchParams.get("limit") ?? 60));
    const byTx = new Map(state.trades.map((t) => [t.tx, t]));
    const list = entries.slice(-limit).reverse().map((e) => ({ ...e, settled: e.tx ? byTx.get(e.tx)?.settled ?? null : null }));
    return res.end(JSON.stringify({ agent: ME, model: MODEL, pool: deployment.pool, decisions: list }));
  }
  if (url.pathname === "/status") {
    return res.end(JSON.stringify({ agent: ME, model: MODEL, pool: deployment.pool, turns: entries.length, record: record(state.trades) }));
  }
  res.statusCode = 404;
  res.end("{}");
}).listen(PORT, "127.0.0.1", () => console.log(`ai feed on 127.0.0.1:${PORT}`));

console.log(`ai trader ${ME} using ${MODEL} on pool ${deployment.pool}`);
let cycle = entries.length;
let stopping = process.env.AI_TRADE === "0"; // AI_TRADE=0 serves the feed and chat only
process.on("SIGINT", () => { stopping = true; });
process.on("SIGTERM", () => { stopping = true; });
while (!stopping) {
  try {
    await turn(++cycle);
  } catch (e) {
    console.log(`${new Date().toISOString().slice(11, 19)} ai  skip   ${(e as Error).message}`);
  }
  // two to three minutes between turns keeps the model inside its free-tier daily limit
  const base = Number(process.env.AI_INTERVAL_S ?? 1800) * 1000;
  const until = Date.now() + base + Math.random() * base / 2;
  while (!stopping && Date.now() < until) await sleep(1000);
}
if (process.env.AI_TRADE !== "0") process.exit(0);
