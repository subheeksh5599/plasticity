import { toast } from "@/components/ui/toast";
import { useApp } from "@/lib/store";

/** Approve or reject a waiting payment and say what the network learned. */
export function useAnswer() {
  const answer = useApp((s) => s.answer);
  return (id: number, label: 1 | -1) => {
    const step = answer(id, label);
    if (!step) return;
    toast.add({
      type: "success",
      title: `#${id} ${label > 0 ? "approved" : "rejected"}`,
      description: step.changed
        ? `Learned ${label > 0 ? "+4" : "-4"} per weight. This payment now scores ${step.scoreAfter}.`
        : "The network already agreed by the margin, so nothing changed.",
    });
  };
}
