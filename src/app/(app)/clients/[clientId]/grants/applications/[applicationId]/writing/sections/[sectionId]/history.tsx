import Form from "next/form";
import { Section } from "@/components/contact-sections";
import { SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { formatCount, formatDateTime } from "@/lib/format";
import type { DiffOp } from "@/lib/grants/writer/draft/diff";
import { RestoreButton } from "./editor";

// A section's history (grant writer Phase 4 Task 13, spec §11): every version, newest first, with what made it, who, when and its counts;
// "Restore this version" on each earlier one (a revert version: nothing is overwritten or deleted); and a sentence-level comparison of any
// two (diffBodies, worked out on the server from the page's address, so the editor's unsaved text stays as it is).

export type HistoryVersion = {
  id: number;
  version_no: number;
  parent_version_id: number | null;
  action: string;
  author_kind: string;
  created_by: string | null;
  created_at: string;
  word_count: number;
  char_count: number;
  dropped: number;
  ai_derived: boolean;
};
type Props = {
  clientId: number;
  versions: HistoryVersion[];
  currentId: number | null;
  emails: ReadonlyMap<string, string>;
  timeZone: string;
  restore: "any" | "hand_written" | "none"; // what may be restored now: all, only hand-written text (a strict funder rule), nothing
  kept: string; // why AI-drafted text cannot be restored: "for this funder", or "until the funder's AI rule is recorded" (aiTextKept)
  compared: { from: number; to: number; ops: DiffOp[] } | null; // version numbers
};

const ACTION: Readonly<Record<string, string>> = {
  draft: "Drafted with AI help",
  regenerate: "Drafted again with AI help",
  improve_clarity: "Clarity improved with AI help",
  strengthen_evidence: "Evidence strengthened with AI help",
  align_criteria: "Aligned with the criteria with AI help",
  manual_edit: "Saved by hand",
  rebase: "Moved onto the new research",
  review_suggestion: "Reviewer's wording used, written with AI help", // Task 17: "Use this wording"
};
const OP: Readonly<Record<DiffOp["op"], string>> = { same: "Same", added: "Added", removed: "Removed", changed: "Changed" };

export function History({ clientId, versions, currentId, emails, timeZone, restore, kept, compared }: Props) {
  const byId = new Map(versions.map((v) => [v.id, v]));
  const what = (v: HistoryVersion) =>
    v.action === "revert" ? `Restored from version ${byId.get(v.parent_version_id ?? 0)?.version_no ?? "an earlier one"}`
    : v.action === "manual_edit" && v.parent_version_id === null && v.version_no > 1 && v.word_count === 0 ? "Started over by hand"
    : (ACTION[v.action] ?? "Saved");
  const who = (v: HistoryVersion) => (v.created_by ? (emails.get(v.created_by) ?? "a former team member") : "the platform");
  const options = versions.map((v) => <option key={v.id} value={v.version_no}>Version {v.version_no}</option>);
  return (
    <Section id="history" title="History">
      {versions.length === 0 ? (
        <p className="meta">No versions yet. Each save is kept here.</p>
      ) : (
        <>
          <p className="max-w-[70ch] text-sm text-muted-foreground">Every save is kept. Restoring a version saves it again as the newest one.</p>
          <ol aria-label="Versions" className="flex flex-col">
            {versions.map((v) => (
              <li key={v.id} className="flex min-w-0 flex-wrap items-start justify-between gap-2 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="font-medium">Version {v.version_no}{v.id === currentId ? " (current)" : ""}: {what(v)}</p>
                  <p className="meta [overflow-wrap:anywhere]">
                    {[who(v), formatDateTime(v.created_at, timeZone), `${formatCount(v.word_count)} words, ${formatCount(v.char_count)} characters`,
                      v.dropped > 0 ? `${formatCount(v.dropped)} removed as untraceable` : null].filter(Boolean).join(" · ")}
                  </p>
                </div>
                {v.id !== currentId && restore !== "none" && (
                  restore === "any" || !v.ai_derived
                    ? <RestoreButton clientId={clientId} versionId={v.id} versionNo={v.version_no} />
                    : <p className="meta">AI-drafted text cannot be restored {kept}.</p>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
      {versions.length >= 2 && (
        <Form action="" scroll={false} aria-label="Compare two versions" className="flex flex-wrap items-end gap-3 border-t pt-3">
          <SelectField label="Compare version" id="from" defaultValue={String(compared?.from ?? versions[1]!.version_no)}>{options}</SelectField>
          <SelectField label="with version" id="to" defaultValue={String(compared?.to ?? versions[0]!.version_no)}>{options}</SelectField>
          <Button type="submit" variant="outline">Compare</Button>
        </Form>
      )}
      {compared && (
        <ul aria-label={`Version ${compared.from} compared with version ${compared.to}`} className="flex flex-col gap-2">
          {compared.ops.length === 0 && <li className="meta">Neither version has text.</li>}
          {compared.ops.map((op, i) => (
            <li key={i} className={`flex min-w-0 flex-col gap-0.5 rounded-md px-3 py-2 text-sm ${op.op === "same" ? "text-muted-foreground" : "bg-secondary"}`}>
              <span className="text-xs font-medium text-foreground">{OP[op.op]}</span>
              {op.op === "changed" ? (
                <>
                  <del className="[overflow-wrap:anywhere]"><span className="sr-only">Before: </span>{op.before}</del>
                  <ins className="no-underline [overflow-wrap:anywhere]"><span className="sr-only">After: </span>{op.after}</ins>
                </>
              ) : op.op === "removed" ? <del className="[overflow-wrap:anywhere]">{op.before}</del>
                : <span className="[overflow-wrap:anywhere]">{op.after}</span>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
