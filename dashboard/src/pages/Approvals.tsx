import { useApp } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { AUTO_BAR } from "@/lib/net";

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

export function Approvals() {
  const scored = useApp((s) => s.scored);
  const answer = useApp((s) => s.answer);
  const log = useApp((s) => s.log);
  const waiting = scored.filter((x) => !x.pays && !x.answered);
  const done = scored.filter((x) => x.pays || x.answered).slice(0, 30);

  const act = (id: number, label: 1 | -1) => {
    const st = answer(id, label);
    if (st) log(st.changed ? "ok" : "sys", `#${id} ${label > 0 ? "approved" : "rejected"} from the approvals pane, bias ${st.biasBefore} to ${st.biasAfter}`);
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-4 text-[13px]">
      <h1 className="mb-1 text-ink">waiting for you</h1>
      <p className="mb-4 text-dim">Payments that scored below the bar of {AUTO_BAR}. Your answer is the label the network learns from.</p>

      {waiting.length === 0 ? (
        <div className="rounded-md border border-dashed p-6 text-ink-2">
          Nothing is waiting. Score a payment in the session pane with <code className="text-lime">pay 40 new</code>.
        </div>
      ) : (
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b text-left text-dim">
              <th className="py-2 pr-4 font-normal">id</th>
              <th className="py-2 pr-4 font-normal">amount</th>
              <th className="py-2 pr-4 font-normal">score</th>
              <th className="py-2 pr-4 font-normal">why it asked</th>
              <th className="py-2 font-normal"><span className="sr-only">answer</span></th>
            </tr>
          </thead>
          <tbody>
            {waiting.map((x) => (
              <tr key={x.id} className="border-b align-top">
                <td className="num py-3 pr-4">#{x.id}</td>
                <td className="num py-3 pr-4">{usd(x.p.cents)}</td>
                <td className="num py-3 pr-4 text-ask">{x.score}</td>
                <td className="py-3 pr-4 text-ink-2">{x.why.length ? x.why.join("; ") : "score below the bar"}</td>
                <td className="py-2">
                  <div className="flex justify-end gap-2">
                    <Button size="lg" onClick={() => act(x.id, 1)}>approve</Button>
                    <Button size="lg" variant="outline" onClick={() => act(x.id, -1)}>reject</Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2 className="mt-8 mb-2 text-ink">history</h2>
      {done.length === 0 ? (
        <p className="text-dim">No decisions yet.</p>
      ) : (
        <table className="w-full border-collapse">
          <tbody>
            {done.map((x) => (
              <tr key={x.id} className="border-b">
                <td className="num py-2 pr-4 text-dim">#{x.id}</td>
                <td className="num py-2 pr-4">{usd(x.p.cents)}</td>
                <td className="num py-2 pr-4">{x.score}</td>
                <td className={x.pays ? "py-2 text-ok" : x.answered === 1 ? "py-2 text-ok" : "py-2 text-bad"}>
                  {x.pays ? "paid on its own" : x.answered === 1 ? "approved by you" : "rejected by you"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
