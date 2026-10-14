import { CircleCheck, CircleX, Clock, type LucideIcon, Undo2 } from "lucide-react";
import { lineWord } from "@/lib/partners/commissions";

// A commission line's status (Task 94d; mockups mock-partner-earnings, mock-staff-commissions): an icon and the word, never color alone.
// Partners read In review, Approved, Paid, Cancelled or Reversed; staff read To approve where partners read In review.
export function LineWord({ line, who }: { line: { kind: string; status: string }; who: "partner" | "staff" }) {
  const reversal = line.kind === "reversal" && line.status !== "void";
  const [Icon, look]: [LucideIcon, string] = reversal
    ? [Undo2, "bg-destructive-soft text-destructive"]
    : line.status === "paid"
      ? [CircleCheck, "bg-success-soft text-success"]
      : line.status === "approved"
        ? [CircleCheck, "bg-info-soft text-info"]
        : line.status === "void"
          ? [CircleX, "bg-secondary text-muted-foreground"]
          : [Clock, "bg-secondary text-secondary-foreground"];
  return (
    <span className={`inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-medium whitespace-nowrap ${look}`}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {lineWord(line, who)}
    </span>
  );
}
