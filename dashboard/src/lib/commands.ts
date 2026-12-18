// The session prompt. Every command acts on real state: the testnet reads, the deployed
// policy once it exists, or the network copy in this browser (named as such in its output).
import { AUTO_BAR, encode, hidden, HIDDEN, type Payment } from "./net";
import { deployment } from "./deployment";
import { useApp } from "./store";

export const ROUTES = ["session", "approvals", "network", "policy"] as const;
export type Route = (typeof ROUTES)[number];

export const HELP: [string, string][] = [
  ["pay 40 new", "score a $40 payment to a payee never paid before"],
  ["pay 0.25 known x3", "score $0.25 to a known payee at 3x its usual"],
  ["  options", "calls=N  newtoday=N  seen=N  hour=H"],
  ["approve, reject", "answer the latest question; the network learns"],
  ["weights", "the network's current bias and weights"],
  ["queue", "payments waiting for your answer"],
  ["status", "testnet, ledger, policy"],
  ["limits", "per-transaction limits read from the network"],
  ["open network", "switch pane: session, approvals, network, policy"],
  ["reset", "start the local copy over from a fresh wallet"],
  ["clear", "clear this pane"],
];

const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function parsePay(args: string[]): Payment | string {
  const amount = Number(args[0]?.replace(/^\$/, ""));
  if (!Number.isFinite(amount) || amount <= 0) return "pay needs an amount, e.g. pay 40 new";
  const p: Payment = { seen: 0, cents: Math.round(amount * 100), ratio_x4: 0, calls_hour: 1, new_today: 0, hour: new Date().getHours() };
  for (const a of args.slice(1)) {
    const [k, v] = a.split("=");
    const n = Number(v);
    if (a === "new") { p.seen = 0; p.ratio_x4 = 0; }
    else if (a === "known") { p.seen = Math.max(p.seen, 12); p.ratio_x4 = p.ratio_x4 || 4; }
    else if (/^x\d+(\.\d+)?$/.test(a)) { p.ratio_x4 = Math.round(Number(a.slice(1)) * 4); p.seen = Math.max(p.seen, 12); }
    else if (k === "calls" && n >= 0) p.calls_hour = n;
    else if (k === "newtoday" && n >= 0) p.new_today = n;
    else if (k === "seen" && n >= 0) p.seen = n;
    else if (k === "hour" && n >= 0 && n < 24) p.hour = n;
    else return `unknown option "${a}". type help`;
  }
  if (p.seen === 0) p.new_today = Math.max(p.new_today, 1);
  return p;
}

export function run(input: string, go: (r: Route) => void) {
  const app = useApp.getState();
  const { log } = app;
  const [cmd, ...args] = input.trim().split(/\s+/);
  if (!cmd) return;
  log("you", input.trim());

  switch (cmd.toLowerCase()) {
    case "help":
      HELP.forEach(([c, d]) => log("sys", `${c.padEnd(20)} ${d}`));
      return;
    case "clear":
      app.clear();
      return;
    case "status": {
      const h = app.health;
      log("sys", `network     stellar testnet${app.network ? `, protocol ${app.network.protocolVersion}` : ""}`);
      log(h ? "sys" : "err", `ledger      ${h ? h.latestLedger.toLocaleString("en-US") : "not read yet"}`);
      log(deployment ? "ok" : "ask", `policy      ${deployment ? deployment.policy : "not deployed yet"}`);
      log("sys", `local copy  ${app.steps.length} answers learned, bias ${app.weights.bias}`);
      return;
    }
    case "limits": {
      const l = app.limits;
      if (!l) { log("err", "limits not read yet"); return; }
      log("sys", `cpu per tx      ${l.txInstructions.toLocaleString("en-US")} instructions`);
      log("sys", `cpu per ledger  ${l.ledgerInstructions.toLocaleString("en-US")} instructions`);
      log("sys", `memory per tx   ${l.txMemory.toLocaleString("en-US")} bytes`);
      log("sys", `contract size   ${l.wasmBytes.toLocaleString("en-US")} bytes`);
      log("sys", `read at ledger  ${l.readAt.toLocaleString("en-US")}`);
      return;
    }
    case "pay":
    case "score": {
      const p = parsePay(args);
      if (typeof p === "string") { log("err", p); return; }
      const s = app.scorePayment(p);
      const h = hidden(encode(p));
      log("net", `hidden ${h.join("")}  ${h.filter(Boolean).length}/${HIDDEN} on`);
      if (s.pays) log("ok", `#${s.id} ${usd(p.cents)} scores ${s.score}, at or above the bar of ${AUTO_BAR}: pays`);
      else {
        log("ask", `#${s.id} ${usd(p.cents)} scores ${s.score}, below the bar of ${AUTO_BAR}: refused, NeedsOwner`);
        s.why.forEach((w) => log("ask", `   ${w}`));
        log("sys", `   answer with approve or reject`);
      }
      return;
    }
    case "approve":
    case "reject": {
      const label = cmd === "approve" ? 1 : -1;
      const id = args[0] ? Number(args[0].replace("#", "")) : app.scored.find((x) => !x.pays && !x.answered)?.id;
      if (!id) { log("err", "no question is waiting. score one with pay 40 new"); return; }
      const step = app.answer(id, label);
      if (!step) { log("err", `#${id} is not waiting for an answer`); return; }
      if (step.changed) log("ok", `#${id} ${cmd}d. learned ${label > 0 ? "+" : "-"}4 per weight: bias ${step.biasBefore} to ${step.biasAfter}, this payment now scores ${step.scoreAfter}`);
      else log("sys", `#${id} ${cmd}d. the network already agreed by the margin, nothing to learn`);
      log("sys", "   local copy in this browser. the deployed policy learns only from your passkey");
      return;
    }
    case "weights": {
      const { w, bias } = app.weights;
      const pos = w.filter((x) => x > 0).length, neg = w.filter((x) => x < 0).length;
      log("net", `bias ${bias}   weights ${pos} positive, ${neg} negative, ${HIDDEN - pos - neg} zero`);
      log("net", `range ${Math.min(...w)} to ${Math.max(...w)}   answers learned ${app.steps.filter((s) => s.changed).length}`);
      return;
    }
    case "queue": {
      const q = app.scored.filter((x) => !x.pays && !x.answered);
      if (!q.length) { log("sys", "nothing is waiting"); return; }
      q.slice(0, 10).forEach((x) => log("ask", `#${x.id} ${usd(x.p.cents)} scored ${x.score}`));
      return;
    }
    case "reset":
      app.reset();
      log("ok", "local copy reset to a fresh wallet: all weights 0, bias -200. it will ask about everything");
      return;
    case "open": {
      const r = args[0] as Route;
      if (!ROUTES.includes(r)) { log("err", `open one of: ${ROUTES.join(", ")}`); return; }
      go(r);
      return;
    }
    default:
      log("err", `unknown command "${cmd}". type help`);
  }
}
