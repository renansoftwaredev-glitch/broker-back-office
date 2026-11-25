import { AppLink } from "@/components/app-link";
import type { researchNote } from "@/lib/grants/writer/guide/steps";
import { TakeResearch } from "./sections/[sectionId]/editor";

// Phase 5 bridge B6 (fix round 1, I6): research that changed, on the Plan, Budget, Section and Review pages, in the Writing page's words and with its
// way: Take the new research only when Phase 3 holds nothing back, else the link to what comes first.
export function ResearchNote({ clientId, applicationId, note }: { clientId: number; applicationId: number; note: NonNullable<ReturnType<typeof researchNote>> }) {
  return (
    <div role="note" className="flex flex-col items-start gap-3 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
      <p className="max-w-[70ch]">{note.words}</p>
      {note.way.href.endsWith("#take-research") ? <TakeResearch clientId={clientId} applicationId={applicationId} /> : <AppLink href={note.way.href}>{note.way.label}</AppLink>}
    </div>
  );
}
