import { TriangleAlert } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { dayIn, formatCount } from "@/lib/format";
import { type ComputedPattern, formatDollars, PATTERN_MIN_AWARDS, patternScope } from "@/lib/grants/awards/patterns";
import type { AwardGroup, AwardRow } from "@/lib/grants/data";
import { TERM_TIPS } from "@/lib/grants/knowledge/words";
import { SourceLink } from "./source-line";
import { TermTip } from "./term-tip";
import { TestDataTag } from "./test-data-note";

// Fixed words (spec §9.1, §9.2, §9.4, §16.2, §16.3; global constraints): an award record is never called a winner, an example or a successful
// application, and no rate or share is worked out here beyond the code-written patterns.
export const AWARD_RECORDS_LINE =
  "These are public records of money awarded. They are not applications, and they do not show why an applicant was chosen or how many applied.";
export const PATTERN_LINE = (m: number) => `Computed from the ${formatCount(m)} award records retrieved. Award records show who was funded, not why.`;
export const NO_LINKS = "No award records are linked to this grant. This grant has no Assistance Listing, or its sources hold no awards under it.";
const CANNOT_TELL =
  "They hold no application text, no reviewer scores or comments, no count of applicants, no reason an applicant was chosen, and nothing about applications that were not funded. They cover federal awards only. An amount obligated is money committed, not money spent, and sub-award data is incomplete. So no rate of funded applications is worked out from them.";
const PERCENTILE_TIP =
  "The 10th percentile is the amount that one record in ten fell below, the median is the middle record, and the 90th percentile is the amount that nine records in ten fell below.";
const CLASS_LABELS: Readonly<Record<string, string>> = {
  small_business: "Small business", for_profit: "For-profit organization", nonprofit: "Nonprofit", higher_education: "Higher education", government: "Government body",
  tribal: "Tribal organization", individual: "Individual",
};
const ENRICHED: Readonly<Record<string, string>> = { nih_reporter: "NIH RePORTER", nsf_awards: "NSF Award Search" };

const listingWords = (listings: readonly string[]) =>
  listings.length < 2 ? `Assistance Listing ${listings[0] ?? ""}`.trim() : `Assistance Listings ${listings.slice(0, -1).join(", ")} and ${listings.at(-1)}`;
// F4: a test record never names a real source
const sourceWords = (a: AwardRow) =>
  a.dataOrigin === "fixture" ? "test data" : a.dataOrigin === "simulated" ? "a test server" : ["USAspending.gov", ...a.enrichedFrom.map((s) => ENRICHED[s] ?? s)].join(" and ");

function Award({ a, day }: { a: AwardRow; day: (iso: string) => string }) {
  const facts = [a.fiscalYear && `Fiscal year ${a.fiscalYear}`, a.state, ...a.classes.map((c) => CLASS_LABELS[c] ?? c)].filter(Boolean);
  return (
    <li className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <p className="min-w-0 font-medium [overflow-wrap:anywhere]">{a.recipient ?? "Recipient not stated"}</p>
        <p className="text-sm tabular-nums">{a.amountCents === null ? "No amount stated" : `${formatDollars(a.amountCents)} obligated`}</p>
      </div>
      {a.title && <p className="text-sm [overflow-wrap:anywhere]">{a.title}</p>}
      {facts.length > 0 && <p className="text-sm text-muted-foreground">{facts.join(" · ")}</p>}
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
        Source: {sourceWords(a)} · Retrieved {day(a.retrievedAt)} · <SourceLink href={a.officialUrl}>Award record</SourceLink>
      </p>
    </li>
  );
}

function Group({ group, heading, note, day }: { group: AwardGroup; heading: string; note?: string; day: (iso: string) => string }) {
  const id = `awards-${group.level}`;
  return (
    <section aria-labelledby={`${id}-heading`} className="flex min-w-0 flex-col gap-2 border-t pt-4">
      <h3 id={`${id}-heading`} className="text-sm font-semibold">
        {heading}
        {note && <> <span className="block font-normal text-muted-foreground">{note}</span></>}
      </h3>
      <ul className="flex flex-col">
        {group.rows.map((a) => <Award key={a.id} a={a} day={day} />)}
      </ul>
      {group.total > group.rows.length && (
        <p className="meta">Showing the {formatCount(group.rows.length)} most recent of {formatCount(group.total)} award records in this group.</p>
      )}
    </section>
  );
}

export type AwardRecordsData = {
  exact: AwardGroup;
  program: AwardGroup;
  m: number;
  patterns: ComputedPattern[];
  asOf: string | null;
  failing: { since: string | null } | null;
};

/**
 * FR-3 (L32): a list of patterns, the set of records they were computed over said once above it (patternScope) and the line on what they
 * show once under it, when every pattern shares them; otherwise each keeps its own.
 */
export function Patterns({ texts, counts, label }: { texts: readonly string[]; counts: readonly number[]; label: string }) {
  const { scope, items } = patternScope(texts);
  const one = counts.every((m) => m === counts[0]);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {scope && <p className="max-w-[75ch] text-sm">{scope}</p>}
      <ul aria-label={label} className="flex flex-col">
        {items.map((t, i) => (
          <li key={i} className="flex max-w-[75ch] flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
            <p className="text-sm">{t}</p>
            {!one && <p className="text-xs text-muted-foreground">{PATTERN_LINE(counts[i]!)}</p>}
          </li>
        ))}
      </ul>
      {one && counts.length > 0 && <p className="text-xs text-muted-foreground">{PATTERN_LINE(counts[0]!)}</p>}
    </div>
  );
}

// The Award records section of the Funder research page (spec §9.1 to §9.5, §16.2, §16.3; F4). Under the fixed heading line: USAspending's
// failure with the date its records were last refreshed (the stored rows stay below); the patterns, each with the line on what it was computed
// over, or why there are none; the records by match level, each with its source, link and retrieval date; what award data cannot tell; and
// SAM.gov's typical award size, unavailable without its key, with where its setup is (the Sources page is for owners and admins).
export function AwardRecords({ data, listings, timeZone, samKey, setup, profiled = false }: {
  data: AwardRecordsData;
  listings: readonly string[];
  timeZone: string;
  samKey: boolean;
  setup: string | null; // the setup link, or null for staff
  profiled?: boolean; // Task 26: the research's own patterns show under What the award records show, so these are not shown twice
}) {
  const day = (iso: string) => dayIn(iso, timeZone);
  const since = data.failing?.since ?? data.asOf;
  const test = [...data.exact.rows, ...data.program.rows].some((a) => a.dataOrigin !== "live");
  return (
    <>
      <p className="text-sm">{AWARD_RECORDS_LINE}</p>
      {data.failing && (
        <p role="note" className="flex items-start gap-2 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{`Award records from USAspending could not be refreshed${since ? ` since ${day(since)}` : ""}.`}</span>
        </p>
      )}
      {data.m === 0 ? (
        <p className="text-sm text-muted-foreground">{NO_LINKS}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Records are linked to this grant by its own funding notice number, or by its <TermTip term="Assistance Listing" tip={TERM_TIPS.assistanceListing} /> and
            funder.
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {data.asOf && <p className="meta">Award numbers as of {day(data.asOf)}</p>}
            {test && <TestDataTag words="Test data: not real award records" />}
          </div>
          {profiled ? (
            <p className="text-sm text-muted-foreground">The patterns the research uses are under What the award records show.</p>
          ) : (
            <div className="flex min-w-0 flex-col gap-2">
              <h3 className="text-sm font-semibold">Patterns in these records</h3>
              {data.m < PATTERN_MIN_AWARDS || data.patterns.length === 0 ? (
                <p className="text-sm text-muted-foreground">Too few award records to describe a pattern ({formatCount(data.m)} found).</p>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">
                    Amounts are described by <TermTip term="percentiles" tip={PERCENTILE_TIP} />.
                  </p>
                  <Patterns texts={data.patterns.map((p) => p.text)} counts={data.patterns.map((p) => p.value.m)} label="Patterns in these records" />
                </>
              )}
            </div>
          )}
          {data.exact.total > 0 && <Group group={data.exact} heading="Awards under this funding notice" day={day} />}
          {data.program.total > 0 && (
            <Group group={data.program} heading={`Awards under the same program (${listingWords(listings)}).`} note="They may come from other rounds or other notices." day={day} />
          )}
        </>
      )}
      <div className="flex max-w-[75ch] flex-col gap-1 border-t pt-4">
        <h3 className="text-sm font-semibold">What award records cannot tell us</h3>
        <p className="text-sm text-muted-foreground">{CANNOT_TELL}</p>
      </div>
      {!samKey && (
        // shortcut: with the key set nothing reads SAM.gov's award size yet, so the line shows only while the key is missing (spec §5.4: no fallback number)
        <p className="text-sm">
          Typical award size is not available yet: SAM.gov is not connected.{" "}
          {setup ? <AppLink href={setup} className="font-medium">Setup on the Sources page</AppLink> : <span className="text-muted-foreground">The platform team sets up the key.</span>}
        </p>
      )}
    </>
  );
}
