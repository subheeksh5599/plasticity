import { useApp } from "@/lib/store";
import { deployment } from "@/lib/deployment";
import { EXPLORER, RPC_URL } from "@/lib/rpc";

const fmt = (n: number) => n.toLocaleString("en-US");

export function Policy() {
  const limits = useApp((s) => s.limits);
  const network = useApp((s) => s.network);
  const health = useApp((s) => s.health);
  const err = useApp((s) => s.chainError);

  return (
    <div className="grid h-full min-h-0 grid-cols-1 overflow-y-auto lg:grid-cols-2">
      <section className="border-b p-4 text-[13px] lg:border-r lg:border-b-0">
        <h1 className="mb-1">policy contract</h1>
        {deployment ? (
          <dl className="mt-3 grid grid-cols-[120px_1fr] gap-y-1.5 break-all">
            <dt className="text-dim">policy</dt>
            <dd><a className="text-lime" href={`${EXPLORER}/contract/${deployment.policy}`} target="_blank" rel="noreferrer">{deployment.policy}</a></dd>
            {deployment.account && (<><dt className="text-dim">smart account</dt><dd>{deployment.account}</dd></>)}
            {deployment.deployedLedger && (<><dt className="text-dim">deployed at</dt><dd className="num">ledger {fmt(deployment.deployedLedger)}</dd></>)}
          </dl>
        ) : (
          <div className="mt-3 rounded-md border border-dashed p-4 text-ink-2">
            <p>Not deployed yet.</p>
            <p className="mt-2 text-dim">
              The policy contract is the next build step. Once <code className="text-ink">deployments.testnet.json</code> exists, this pane shows its id, and the session pane streams its real
              scores, questions and learning steps from the chain.
            </p>
          </div>
        )}
      </section>

      <section className="p-4 text-[13px]">
        <h2 className="mb-1">network limits</h2>
        <p className="mb-3 text-dim">Read live from Stellar testnet's config entries, not typed in.</p>
        {err && !limits ? (
          <p className="text-bad">The testnet RPC did not answer ({err}). Retrying every 5 seconds.</p>
        ) : !limits ? (
          <div className="grid gap-2" aria-busy="true">
            {[0, 1, 2, 3].map((i) => <div key={i} className="h-5 animate-pulse rounded-sm bg-paper-3" />)}
          </div>
        ) : (
          <table className="w-full border-collapse">
            <tbody className="num">
              {[
                ["cpu per transaction", `${fmt(limits.txInstructions)} instructions`],
                ["cpu per ledger", `${fmt(limits.ledgerInstructions)} instructions`],
                ["memory per transaction", `${fmt(limits.txMemory)} bytes`],
                ["contract size", `${fmt(limits.wasmBytes)} bytes`],
                ["read at", `ledger ${fmt(limits.readAt)}`],
              ].map(([k, v]) => (
                <tr key={k} className="border-b">
                  <td className="py-1.5 pr-4 text-dim">{k}</td>
                  <td className="py-1.5">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <h2 className="mt-6 mb-2">connection</h2>
        <dl className="grid grid-cols-[120px_1fr] gap-y-1.5 break-all">
          <dt className="text-dim">rpc</dt><dd>{RPC_URL}</dd>
          <dt className="text-dim">protocol</dt><dd className="num">{network ? network.protocolVersion : "reading"}</dd>
          <dt className="text-dim">ledger</dt><dd className="num">{health ? fmt(health.latestLedger) : "reading"}</dd>
          <dt className="text-dim">passphrase</dt><dd>{network?.passphrase ?? "reading"}</dd>
        </dl>
      </section>
    </div>
  );
}
