import { SourceChips } from "@/components/grants/writer/source-chip";
import { humanize } from "@/lib/format";
import { DOC_KIND_LABELS } from "@/lib/grants/documents";
import { FACT_CATALOGUE } from "@/lib/grants/facts";
import type { PlanGap, PlanNotes } from "@/lib/grants/writer/plan/notes";
import type { SourceView } from "@/lib/grants/writer/sources";

// A section's plan notes as saved (grant writer Phase 4 Task 7, spec §9.2): what it must show, the criteria, evidence and brief points it
// rests on, what is missing, and the questions. The Plan page shows them under each section; the section editor (Task 13) beside the text.

export const gapWords = (g: PlanGap) =>
  g.factKey !== undefined ? `${(FACT_CATALOGUE as Readonly<Record<string, { label: string }>>)[g.factKey]?.label ?? humanize(g.factKey)} (a fact to confirm)`
  : g.docKind !== undefined ? `${(DOC_KIND_LABELS as Readonly<Record<string, string>>)[g.docKind] ?? humanize(g.docKind)} (a document)`
  : (g.other ?? "");

export function NotesView({ notes, refs, title }: { notes: PlanNotes; refs: Readonly<Record<string, SourceView>>; title: string }) {
  const list = (heading: string, keys: string[]) => keys.length > 0 && (
    <div className="flex flex-col gap-1.5">
      <p className="meta">{heading}</p>
      <SourceChips keys={keys} refs={refs} label={`${heading}: ${title}`} />
    </div>
  );
  return (
    <div className="flex flex-col gap-3">
      {notes.purpose && <p className="max-w-[70ch] text-sm">{notes.purpose}</p>}
      {list("Answers", notes.answers)}
      {list("Evidence it uses", notes.evidence)}
      {list("Points from the strategy brief", notes.carry)}
      {notes.gaps.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="meta">Still missing</p>
          <ul className="list-disc pl-5 text-sm">{notes.gaps.map((g, i) => <li key={i}>{gapWords(g)}</li>)}</ul>
        </div>
      )}
      {notes.questions.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="meta">Questions for the customer</p>
          <ul className="list-disc pl-5 text-sm">{notes.questions.map((q, i) => <li key={i} className="[overflow-wrap:anywhere]">{q}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
