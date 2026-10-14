import { CircleCheckBig, CircleMinus, Clock, type LucideIcon, PenLine } from "lucide-react";
import type { DocumentState } from "@/lib/partners/documents-portal";

// A document's state as the partner sees it (Task 94c; spec §10.3): an icon and the words, never color alone.
const LOOK: Record<DocumentState["state"], [LucideIcon, string, string]> = {
  not_sent: [Clock, "Not sent yet", "bg-secondary text-muted-foreground"],
  to_sign: [PenLine, "Ready to sign", "bg-brand-soft text-brand-strong"],
  signed: [CircleCheckBig, "Signed", "bg-success-soft text-success"],
  closed: [CircleMinus, "Closed", "bg-secondary text-muted-foreground"],
};

export function DocumentWord({ state }: { state: DocumentState["state"] }) {
  const [Icon, word, look] = LOOK[state] ?? LOOK.not_sent;
  return (
    <span className={`inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-medium whitespace-nowrap ${look}`}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {word}
    </span>
  );
}
