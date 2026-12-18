import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/kit/ui-patterns/page-header";
import { Segmented } from "@/kit/ui-patterns/segmented";
import { StatusBadge } from "@/kit/ui-patterns/status-badge";
import { Widget } from "@/kit/widgets/widget";
import { useAnswer } from "@/components/use-answer";
import { usd } from "@/lib/features";
import { go } from "@/lib/router";
import { useApp, type Scored } from "@/lib/store";

type View = "waiting" | "history";
const time = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function outcome(x: Scored) {
  if (x.pays) return <StatusBadge tone="success">Paid on its own</StatusBadge>;
  if (x.answered === 1) return <StatusBadge tone="info">Approved by you</StatusBadge>;
  if (x.answered === -1) return <StatusBadge tone="danger">Rejected by you</StatusBadge>;
  return <StatusBadge tone="warning">Waiting</StatusBadge>;
}

export function Approvals() {
  const scored = useApp((s) => s.scored);
  const answer = useAnswer();
  const [view, setView] = useState<View>("waiting");
  const waiting = scored.filter((x) => !x.pays && !x.answered);
  const rows = view === "waiting" ? waiting : scored;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Approvals"
        description="Payments the network was unsure about. Your answer trains it."
        actions={
          <Segmented
            aria-label="Show"
            value={view}
            onChange={setView}
            options={[{ value: "waiting", label: `Waiting (${waiting.length})` }, { value: "history", label: "History" }]}
          />
        }
      />
      <Widget className="py-0">
        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-sm text-muted-foreground">{view === "waiting" ? "Nothing is waiting for you." : "No payments scored yet."}</p>
            <Button variant="outline" onClick={() => go("try")}>Try a payment</Button>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="ps-5">Payment</TableHead>
                <TableHead>Pay to</TableHead>
                <TableHead className="text-end">Amount</TableHead>
                <TableHead className="text-end">Score</TableHead>
                <TableHead>Why</TableHead>
                <TableHead className="pe-5 text-end">{view === "waiting" ? "Answer" : "Outcome"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((x) => (
                <TableRow key={x.id}>
                  <TableCell className="ps-5"><span className="num">#{x.id}</span> <span className="text-muted-foreground">{time(x.t)}</span></TableCell>
                  <TableCell className="font-medium">{x.payee}</TableCell>
                  <TableCell className="num text-end">{usd(x.p.cents)}</TableCell>
                  <TableCell className="num text-end">{x.score}</TableCell>
                  <TableCell className="max-w-72 truncate text-muted-foreground">{x.why.join("; ") || "score below the bar"}</TableCell>
                  <TableCell className="pe-5 text-end">
                    {view === "waiting" ? (
                      <div className="flex justify-end gap-2">
                        <Button size="sm" onClick={() => answer(x.id, 1)}>Approve</Button>
                        <Button size="sm" variant="outline" onClick={() => answer(x.id, -1)}>Reject</Button>
                      </div>
                    ) : outcome(x)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Widget>
    </div>
  );
}
