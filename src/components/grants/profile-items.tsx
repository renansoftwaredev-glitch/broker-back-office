import type { ReactNode } from "react";
import { Section } from "@/components/contact-sections";
import { Collapsible } from "@/components/collapsible";
import { dayIn, formatCount } from "@/lib/format";
import { PATTERN_MIN_AWARDS } from "@/lib/grants/awards/patterns";
import { dateWords } from "@/lib/grants/time";
import type { ProfileItemView, UnclearItemView } from "@/lib/grants/data";
import { replacedLine } from "@/lib/grants/knowledge/words";
import { CLAIM_LABELS, PART_LABELS, PROFILE_PARTS } from "@/lib/grants/research/claims";
import { NOT_CONFIRMED } from "@/lib/grants/research/profile";
import { NO_LINKS, PATTERN_LINE } from "./award-records";
import { RemoveStatement } from "./profile-review-form";
import { SourceLink } from "./source-line";
import { TermTip } from "./term-tip";

// Fixed words (spec §8.2, §16.3; global constraints)
export const ANALYSIS_HEADING = "Our analysis, not the funder's words";
export const NO_CRITERIA = "This funder publishes no scoring criteria in the documents we read. We do not guess them.";
const STALE_TIP = "Its document's stored text no longer reads as this quote, so the quote is not shown. Check the official page and add the sentence again if it still says it.";
const ADDED_TIP = "Added by a member of your agency from the document's own words. Other agencies do not see it.";
const CONFIDENCE_TIP = "How firmly the published statements it builds on support this reading: low, medium or high. It says nothing about the funder's decision.";
const UNCLEAR_TIP = "The support check could not confirm that the sentence says this. Read it in the document: if it does, add it with Add a missed statement.";
const CONFIDENCE: Readonly<Record<string, string>> = { low: "Low confidence", medium: "Medium confidence", high: "High confidence" };

function Remove({ clientId, item }: { clientId: number; item: ProfileItemView }) {
  return (
    <Collapsible title="Remove" label={`Remove: ${item.text.slice(0, 80)}`} flat>
      <RemoveStatement clientId={clientId} itemId={item.id} text={item.text} />
    </Collapsible>
  );
}

// One published statement: the funder's words as a quote, with page, document, link and retrieval date; or, once its document's stored text
// no longer holds the quote, no citation and a Stale mark; and a line when its document is past its freshness window.
function Published({ item, clientId, day }: { item: ProfileItemView; clientId: number; day: (iso: string) => string }) {
  const c = item.citation;
  return (
    <li aria-label={item.text.slice(0, 120)} className="flex min-w-0 flex-col gap-1.5 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 max-w-[75ch] font-medium [overflow-wrap:anywhere]">{item.text}</p>
        <span className="flex flex-wrap items-center gap-2">
          {item.origin === "staff" && <TermTip term="Added by your agency" tip={ADDED_TIP} tone="neutral" />}
          {item.stale && <TermTip term="Stale" tip={STALE_TIP} tone="warning" />}
        </span>
      </div>
      {c ? (
        <>
          <blockquote className="max-w-[75ch] text-sm [overflow-wrap:anywhere]">“{c.quote}”</blockquote>
          <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {c.page !== null && `Page ${c.page} · `}<SourceLink href={c.url}>{c.title}</SourceLink>{c.retrievedAt && ` · Retrieved ${day(c.retrievedAt)}`}
          </p>
          {/* Task 28b: a statement from a replaced document is never shown as the current guide's */}
          {c.replacedBy && <p className="text-sm font-medium text-warning [overflow-wrap:anywhere]">{`${replacedLine(c.replacedBy)}. Check the newer document before relying on this.`}</p>}
        </>
      ) : (
        <p className="text-sm text-warning">No citation: its document no longer holds this quote. Check the official page again.</p>
      )}
      {item.checkAgain && <p className="text-sm font-medium text-warning">Check the official page again.</p>}
      <Remove clientId={clientId} item={item} />
    </li>
  );
}

// A decision-gating statement the support check answered no or unclear on (fix round 1, I-5, spec §6.1 S5): kept for staff, with its quote
// and where it is, never counted as published.
function Unclear({ item }: { item: UnclearItemView }) {
  return (
    <li aria-label={item.text.slice(0, 120)} className="flex min-w-0 flex-col gap-1.5 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 max-w-[75ch] font-medium [overflow-wrap:anywhere]">{item.text}</p>
        <TermTip term="Not confirmed by the support check" tip={UNCLEAR_TIP} tone="warning" />
      </div>
      <blockquote className="max-w-[75ch] text-sm [overflow-wrap:anywhere]">“{item.quote}”</blockquote>
      {item.url && item.title && (
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {item.page !== null && `Page ${item.page} · `}<SourceLink href={item.url}>{item.title}</SourceLink>
        </p>
      )}
    </li>
  );
}

// "What the funder published" (spec §8.1, §8.2): the statements by part, in the profile's order of parts, each part with the gating statements
// the support check did not confirm (fix round 1, I-5), then what our checks could not confirm (Task 28b) and what the documents read do not
// say (code's own sentences, each naming its part, so no part label heads them: Task 28c, task-26-review.md M-10; scoring criteria in the
// fixed words of §16.3). `add`: the form for a missed statement. `complete`: every section is read.
export function PublishedSection({ items, unclear, clientId, timeZone, add, complete }: {
  items: readonly ProfileItemView[];
  unclear: readonly UnclearItemView[];
  clientId: number;
  timeZone: string;
  add: ReactNode;
  complete: boolean;
}) {
  const day = (iso: string) => dayIn(iso, timeZone);
  const said = items.filter((i) => i.claimType === "official_requirement");
  // Task 28b: a part whose every extracted statement the checks dropped is something the documents may say, so it is listed apart
  const notConfirmed = items.filter((i) => i.claimType === "missing_evidence" && i.text.startsWith(NOT_CONFIRMED));
  const missing = items.filter((i) => i.claimType === "missing_evidence" && !i.text.startsWith(NOT_CONFIRMED));
  return (
    <Section id="published" title="What the funder published">
      <p className="text-sm text-muted-foreground">Each statement is in our words, with the funder&apos;s own sentence under it. Check each one against its sentence, and remove any that is wrong.</p>
      {unclear.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Statements marked Not confirmed by the support check may not say what the sentence says. Read each in its document; if the document does
          state it, add it with Add a missed statement.
        </p>
      )}
      {said.length === 0 && unclear.length === 0 && (
        <p className="text-sm text-muted-foreground">{complete ? "No statement was found in the documents read." : "No statement was found in the sections read so far."}</p>
      )}
      {PROFILE_PARTS.map((part) => {
        const list = said.filter((i) => i.part === part);
        const open = unclear.filter((u) => u.part === part);
        if (list.length === 0 && open.length === 0) return null;
        return (
          <div key={part} className="flex min-w-0 flex-col gap-2 border-t pt-4">
            <h3 className="text-sm font-semibold">{PART_LABELS[part]}</h3>
            <ul aria-label={PART_LABELS[part]} className="flex flex-col">
              {list.map((i) => <Published key={i.id} item={i} clientId={clientId} day={day} />)}
              {open.map((u, i) => <Unclear key={`unclear-${i}`} item={u} />)}
            </ul>
          </div>
        );
      })}
      {[{ title: "What our checks could not confirm", list: notConfirmed }, { title: "What these documents do not say", list: missing }].map(({ title, list }) => list.length > 0 && (
        <div key={title} className="flex min-w-0 flex-col gap-2 border-t pt-4">
          <h3 className="text-sm font-semibold">{title}</h3>
          <ul aria-label={title} className="flex max-w-[75ch] flex-col gap-1.5 text-sm text-muted-foreground">
            {list.map((i) => (
              <li key={i.id} className="[overflow-wrap:anywhere]">
                {i.part === "criterion" && i.text.startsWith("This funder publishes no") ? NO_CRITERIA : i.text}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div className="border-t pt-4">
        <Collapsible title="Add a missed statement" flat>{add}</Collapsible>
      </div>
    </Section>
  );
}

// "What the award records show" (spec §8.2, §8.3.5, §9.5): the patterns code computed for this version, each with what it was computed over,
// and the date of its award numbers; `refresh` (Refresh analysis) when the linked award records changed since (fix round 1, I-4). With no
// pattern, why, in a count that is true now (Task 28c, task-26-review.md M-3): too few linked; enough linked now, but none computed when this
// version was built (refresh is offered); or computed over these very records (refreshOffered), too few of which share a detail.
export function PatternSection({ items, asOf, linked, refresh }: {
  items: readonly ProfileItemView[];
  asOf: string | null; // a date: the day of the oldest award listing read
  linked: number; // award records linked to the grant now
  refresh: ReactNode | null;
}) {
  return (
    <Section id="award-patterns" title="What the award records show">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {asOf && <p className="meta">Award numbers as of {dateWords(asOf)}</p>}
        {refresh}
      </div>
      {refresh && <p className="text-sm text-muted-foreground">The award records linked to this grant changed since these numbers were computed. Refresh analysis computes them again; the new version needs a review and approval.</p>}
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {linked === 0 ? NO_LINKS
            : linked < PATTERN_MIN_AWARDS ? `Too few award records to describe a pattern (${formatCount(linked)} found).`
            : refresh ? `No pattern was computed when this version was built. ${formatCount(linked)} award records are linked now.`
            : `No pattern can be described from the ${formatCount(linked)} award records linked: too few of them record the same details.`}
        </p>
      ) : (
        <ul aria-label="What the award records show" className="flex flex-col">
          {items.map((i) => (
            <li key={i.id} className="flex max-w-[75ch] flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
              <p className="text-sm">{i.text}</p>
              <p className="text-xs text-muted-foreground">{PATTERN_LINE(i.m ?? 0)}</p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// "Our analysis, not the funder's words" (spec §8.2, §6.4): what the analysis infers, each with the statements it builds on and how firmly
// they support it; never a chance of an award. Until the analysis has run it says when it will.
export function AnalysisSection({ items, analysed, clientId }: { items: readonly ProfileItemView[]; analysed: boolean; clientId: number }) {
  return (
    <Section id="analysis" title={ANALYSIS_HEADING}>
      <p className="text-sm text-muted-foreground">What we read into the published statements and the award records. The funder did not say these.</p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{analysed ? "No analysis stands on these statements." : "No analysis yet. It is written once every section is read."}</p>
      ) : (
        <ul aria-label={ANALYSIS_HEADING} className="flex flex-col">
          {items.map((i) => (
            <li key={i.id} aria-label={i.text.slice(0, 120)} className="flex min-w-0 flex-col gap-1.5 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="min-w-0 max-w-[75ch] [overflow-wrap:anywhere]">{i.text}</p>
                <span className="flex flex-wrap items-center gap-2">
                  <TermTip term={CLAIM_LABELS[i.claimType]} tip="Our own reading, built on the statements listed under it." tone="neutral" />
                  {i.confidence && <TermTip term={CONFIDENCE[i.confidence] ?? i.confidence} tip={CONFIDENCE_TIP} tone="neutral" />}
                </span>
              </div>
              {i.buildsOn.length > 0 && (
                <p className="max-w-[75ch] text-sm text-muted-foreground [overflow-wrap:anywhere]">Builds on: {i.buildsOn.map((t) => `“${t}”`).join("; ")}</p>
              )}
              <Remove clientId={clientId} item={i} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// The statements the agency removed, each with why (spec §8.3 step 2), so the next reviewer sees what was taken out.
export function RemovedList({ removed }: { removed: readonly { id: number; text: string; note: string }[] }) {
  if (removed.length === 0) return null;
  return (
    <Collapsible title={`Removed by your agency (${removed.length})`} flat>
      <ul aria-label="Removed by your agency" className="flex max-w-[75ch] flex-col gap-2 text-sm">
        {removed.map((r) => (
          <li key={r.id} className="flex flex-col gap-0.5 [overflow-wrap:anywhere]">
            <span className="line-through decoration-muted-foreground">{r.text}</span>
            <span className="text-muted-foreground">Why: {r.note}</span>
          </li>
        ))}
      </ul>
    </Collapsible>
  );
}
