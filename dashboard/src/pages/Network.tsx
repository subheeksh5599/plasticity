import { useApp } from "@/lib/store";
import { HiddenLayer } from "@/components/HiddenLayer";
import { AUTO_BAR, BIAS0, CLAMP, FIELDS, HIDDEN, HOUR_BLOCKS, MARGIN, N_IN, SEED, STEP } from "@/lib/net";

export function Network() {
  const weights = useApp((s) => s.weights);
  const last = useApp((s) => s.scored[0] ?? null);
  const steps = useApp((s) => s.steps);
  const learned = steps.filter((s) => s.changed);
  const asked = useApp((s) => s.scored.filter((x) => !x.pays).length);
  const total = useApp((s) => s.scored.length);

  return (
    <div className="grid h-full min-h-0 grid-cols-1 overflow-y-auto lg:grid-cols-2">
      <section className="border-b p-4 text-[13px] lg:border-r lg:border-b-0">
        <h1 className="mb-1">hidden layer</h1>
        <p className="mb-4 text-dim">64 units. Lit: on for the last payment. Brightness: how much its weight has learned. Amber: a weight pushing toward asking.</p>
        <HiddenLayer p={last?.p ?? null} w={weights.w} />
        <dl className="mt-6 grid max-w-[520px] grid-cols-[1fr_auto] gap-y-1.5 num">
          <dt className="text-dim">bias</dt><dd>{weights.bias}</dd>
          <dt className="text-dim">weights range</dt><dd>{Math.min(...weights.w)} to {Math.max(...weights.w)}</dd>
          <dt className="text-dim">answers learned</dt><dd>{learned.length}</dd>
          <dt className="text-dim">payments scored</dt><dd>{total}</dd>
          <dt className="text-dim">asked you</dt><dd>{asked}</dd>
        </dl>
      </section>

      <section className="p-4 text-[13px]">
        <h2 className="mb-1">shape</h2>
        <p className="mb-3 text-dim">The same constants the contract compiles in.</p>
        <table className="mb-6 w-full border-collapse">
          <tbody className="num">
            {[
              ["inputs", `${N_IN} bits`],
              ["hidden", `${HIDDEN} units, fixed ±1, seed 0x${SEED.toString(16)}`],
              ["output", `${HIDDEN} learned weights + bias`],
              ["auto bar", `${AUTO_BAR}`],
              ["learning step", `±${STEP} per weight, until ${MARGIN} past the bar`],
              ["weight clamp", `±${CLAMP}`],
              ["new wallet bias", `${BIAS0}`],
            ].map(([k, v]) => (
              <tr key={k} className="border-b">
                <td className="py-1.5 pr-4 text-dim">{k}</td>
                <td className="py-1.5">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h2 className="mb-1">inputs</h2>
        <p className="mb-3 text-dim">Read from contract state, the payment and the ledger clock. The agent passes none.</p>
        <table className="mb-6 w-full border-collapse">
          <tbody>
            {FIELDS.map((f) => (
              <tr key={f.key} className="border-b">
                <td className="py-1.5 pr-4 text-lime">{f.key}</td>
                <td className="py-1.5 pr-4 text-ink-2">{f.label}</td>
                <td className="num py-1.5 text-right text-dim">{f.bits} bits</td>
              </tr>
            ))}
            <tr className="border-b">
              <td className="py-1.5 pr-4 text-lime">hour</td>
              <td className="py-1.5 pr-4 text-ink-2">time of day, 4-hour blocks</td>
              <td className="num py-1.5 text-right text-dim">{HOUR_BLOCKS} bits</td>
            </tr>
          </tbody>
        </table>

        <h2 className="mb-2">learning log</h2>
        {learned.length === 0 ? (
          <p className="text-dim">No answers learned yet. Answer a question in the session or approvals pane.</p>
        ) : (
          <ol className="grid gap-1 num">
            {learned.slice(0, 12).map((s) => (
              <li key={s.t} className="grid grid-cols-[48px_72px_1fr] gap-2">
                <span className="text-dim">#{s.id}</span>
                <span className={s.label > 0 ? "text-ok" : "text-bad"}>{s.label > 0 ? "+4" : "-4"}</span>
                <span className="text-ink-2">score {s.scoreBefore} to {s.scoreAfter}, bias {s.biasBefore} to {s.biasAfter}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
