import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { StatusBadge } from "@/kit/ui-patterns/status-badge";
import { Widget, WidgetHeader } from "@/kit/widgets/widget";
import { deployment } from "@/lib/deployment";
import { EXPLORER, RPC_URL } from "@/lib/rpc";
import { useApp } from "@/lib/store";

const fmt = (n: number) => n.toLocaleString("en-US");

function Rows({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="flex flex-col px-5">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 border-b py-2.5 text-sm last:border-b-0">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="num min-w-0 text-end break-all">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Policy() {
  const limits = useApp((s) => s.limits);
  const network = useApp((s) => s.network);
  const health = useApp((s) => s.health);
  const err = useApp((s) => s.chainError);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Policy" description="The contract that runs the network inside the wallet, and the limits it runs under." />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Widget>
          <WidgetHeader title="Policy contract" action={deployment ? <StatusBadge tone="success">Deployed</StatusBadge> : <StatusBadge tone="warning">Not deployed</StatusBadge>} />
          {deployment ? (
            <Rows
              rows={[
                ["Contract", <a className="text-primary hover:underline" href={`${EXPLORER}/contract/${deployment.policy}`} target="_blank" rel="noreferrer">{deployment.policy}</a>],
                ...(deployment.account ? [["Smart account", deployment.account] as [string, string]] : []),
                ...(deployment.deployedLedger ? [["Deployed at ledger", fmt(deployment.deployedLedger)] as [string, string]] : []),
              ]}
            />
          ) : (
            <p className="px-5 text-sm text-muted-foreground">
              The policy contract is the next build step. Until it is on testnet, every score and answer on these pages runs on a copy of the network in this browser, checked bit for bit against the reference.
            </p>
          )}
        </Widget>

        <Widget>
          <WidgetHeader title="Network limits" action={<span className="text-xs text-muted-foreground">read live</span>} />
          {err && !limits ? (
            <p className="px-5 text-sm text-destructive">Stellar testnet did not answer ({err}). Retrying every 5 seconds.</p>
          ) : !limits ? (
            <div className="flex flex-col gap-3 px-5" aria-busy="true">
              {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-5" />)}
            </div>
          ) : (
            <Rows
              rows={[
                ["CPU per transaction", `${fmt(limits.txInstructions)} instructions`],
                ["CPU per ledger", `${fmt(limits.ledgerInstructions)} instructions`],
                ["Memory per transaction", `${fmt(limits.txMemory)} bytes`],
                ["Contract size", `${fmt(limits.wasmBytes)} bytes`],
                ["Read at ledger", fmt(limits.readAt)],
              ]}
            />
          )}
        </Widget>
      </div>

      <Widget>
        <WidgetHeader title="Connection" />
        <Rows
          rows={[
            ["RPC", RPC_URL],
            ["Protocol", network ? String(network.protocolVersion) : "Reading"],
            ["Latest ledger", health ? fmt(health.latestLedger) : "Reading"],
            ["Passphrase", network?.passphrase ?? "Reading"],
          ]}
        />
      </Widget>
    </div>
  );
}
