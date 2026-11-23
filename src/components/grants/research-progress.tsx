import { CircleCheck, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import type { ResearchSource } from "@/lib/grants/data";
import type { DocumentProgress } from "@/lib/grants/progress";
import { fetchReason } from "@/lib/grants/knowledge/words";
import { AiLimitNotice, type AiLimitWords } from "./ai-limit-notice";
import { SourceLink } from "./source-line";

type Role = "owner" | "admin" | "staff";
export type ResearchState = { primary: "research" | "save" | "approve" | null; status: string | null; next: string };

/**
 * Where the research stands and its one primary action (Task 26; spec §8.3, §15.1, §15.2): none yet, Research this funder; a draft whose
 * review is not saved, or changed since it was saved, Save review (any member); a saved review, Approve research for owners and admins, while
 * staff wait; approved, nothing here, and the next step is the strategy brief. Each state says one next step in plain words. Task 28c: while
 * the research is paused at the monthly limit, its next step is the pause's (task-26-review.md M-5); approval counts as the licence review,
 * so a review saved without the licence tick is saved again with it first (M-2, spec §8.3 step 3).
 */
export function researchState(s: { profile: boolean; approved: boolean; saved: boolean; changed: boolean; licence: boolean; paused: boolean }, role: Role): ResearchState {
  const status = s.profile && !s.approved ? "Draft research: not reviewed" : null;
  if (s.paused) {
    return role === "staff"
      ? { primary: null, status, next: "Next: ask an owner or admin to raise the limit." }
      : { primary: "research", status, next: "Next: raise the limit, then start the research again." };
  }
  if (!s.profile) return { primary: "research", status, next: "Next: choose Research this funder to read this grant's official documents." };
  if (s.approved) return { primary: null, status, next: "Next: build the strategy brief on each application of this grant." };
  if (!s.saved || s.changed) {
    return {
      primary: "save", status,
      next: "Next: review the research. Check each statement against its quote, remove any that is wrong, add any that is missing, then save the review.",
    };
  }
  if (!s.licence) {
    return { primary: "save", status, next: "Next: tick that each source listed is the funder's own official document, then save the review again." };
  }
  return role === "staff"
    ? { primary: null, status, next: "Next: an owner or admin approves the research." }
    : { primary: "approve", status, next: "Next: approve the research. Approving drafts this grant's eligibility rules for the requirement review." };
}

/**
 * Fix round 1 (I-2, ruling T26-b): whether the page has nothing to say but "No research yet.": no research version, no award record, and no
 * stop at the limit, document that could not be read, or document being read. Otherwise the research status shows instead.
 */
export const nothingToReport = (s: { versions: number; awards: number; paused: boolean; unreadable: number; documents: number }): boolean =>
  s.versions === 0 && s.awards === 0 && !s.paused && s.unreadable === 0 && s.documents === 0;

/** Spec §16.2's line, in words that fit the number; none for none. */
export const removedWords = (n: number): string | null =>
  n === 0 ? null : n === 1 ? "1 statement was removed because it could not be traced to a source." : `${n} statements were removed because they could not be traced to a source.`;

const Warning = ({ children }: { children: ReactNode }) => (
  <p className="flex items-start gap-2 text-sm text-warning">
    <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
    <span>{children}</span>
  </p>
);

// The research's status on the Funder research page (spec §15.1, §16.2): reviewed and by whom, or a draft; how many sections are read; the
// statements the checker removed; a stop at the monthly AI limit with the next step for those who can take it; each document that could not
// be read, and each section whose reading gave no answer; then the one next step.
export function ResearchProgress({ state, approval, saved, sections, removed, documents, unreadable, paused }: {
  state: ResearchState;
  approval: { day: string; by: string } | null; // "Research reviewed on <date> by …"
  saved: { day: string; by: string } | null; // a review saved and waiting for approval
  sections: { read: number; total: number } | null;
  removed: number;
  documents: readonly DocumentProgress[];
  unreadable: readonly ResearchSource[];
  paused: AiLimitWords | null;
}) {
  const removedLine = removedWords(removed);
  const partial = documents.filter((d) => d.read < d.total || d.failed.length > 0);
  return (
    <>
      {approval ? (
        <p className="flex items-center gap-2 font-medium text-success">
          <CircleCheck aria-hidden="true" className="size-4 shrink-0" />
          Research reviewed on {approval.day} by {approval.by}
        </p>
      ) : (
        state.status && <p className="font-medium">{state.status}</p>
      )}
      {saved && !approval && <p className="text-sm text-muted-foreground">Review saved on {saved.day} by {saved.by}. It waits for an owner&apos;s or admin&apos;s approval.</p>}
      {sections && sections.read < sections.total && (
        <p className="text-sm">
          <span className="font-medium tabular-nums">{`${sections.read} of ${sections.total} sections read`}</span>
          <span className="text-muted-foreground">. Missing items are listed only after every section is read.</span>
        </p>
      )}
      {removedLine && <p className="text-sm text-muted-foreground">{removedLine}</p>}
      {paused && <AiLimitNotice words={paused} />}
      {unreadable.map((d) => (
        <Warning key={d.id}>
          {`Could not read ${d.title} (${fetchReason(d.lastCheckCode ?? "")}). Open the official page and add what it says by hand.`}{" "}
          {d.sourceUrl && <SourceLink href={d.sourceUrl}>Official page</SourceLink>}
        </Warning>
      ))}
      {partial.length > 0 && (
        <ul aria-label="Documents being read" className="flex flex-col gap-2">
          {partial.map((d) => (
            <li key={d.id} className="flex min-w-0 flex-col gap-1">
              <p className="text-sm [overflow-wrap:anywhere]">
                <span className="font-medium">{d.title}</span>
                <span className="tabular-nums text-muted-foreground">{` · ${d.read} of ${d.total} sections read`}</span>
              </p>
              {d.failed.map((heading, i) => (
                <Warning key={i}>
                  {/* FR-3 (L10): a heading stored before the title-only labels may end on a full stop; never ".:" */}
                  <span className="font-medium">{heading.replace(/[\s.,:;]+$/, "")}:</span> Could not read this section. Try again, or add the items by hand.
                </Warning>
              ))}
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm font-medium">
        {state.next}
        {(state.primary === "save" || state.primary === "approve") && <> <AppLink href="#review">Go to the review</AppLink></>}
      </p>
    </>
  );
}
