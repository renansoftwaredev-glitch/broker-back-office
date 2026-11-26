import type { ReactNode } from "react";
import { APP_LINK, AppLink } from "@/components/app-link";
import { WHO } from "@/components/grants/guide-steps";
import { SourceLink } from "@/components/grants/source-line";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { DataList } from "@/components/ui/data-list";
import { FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import { findingWay, findingWho, judgementWaits, type RecordRead, recordStep } from "@/lib/grants/findings";
import { APPLICATION_ANCHORS } from "@/lib/grants/ops/guide";
import { httpsUrl, plainText } from "@/lib/grants/search";

export type FindingRow = {
  id: number; requirement_id: number | null; kind: string; outcome: string; severity: string; requirement_text: string; citation_url: string; citation_section: string | null;
  fact_id: number | null; explanation: string; missing: string | null; action: string | null; cause?: string | null;
};
export type CitedFact = { id: number; field_key: string | null; claim: string; state: string };

const OUTCOME: Readonly<Record<string, { words: string; tone: ChipTone }>> = {
  met: { words: "Met", tone: "success" },
  not_met: { words: "Not met", tone: "danger" },
  unknown: { words: "Not known yet", tone: "warning" },
};
const TEXT_MAX = 400; // the funder's whole eligibility text is a finding too: its start here, all of it on the grant's page
const clip = (s: string) => (s.length > TEXT_MAX ? `${s.slice(0, TEXT_MAX).trimEnd()}…` : s);

// The latest check's findings (spec §10): each requirement as the funder words it with its citation, whether it is met, the fact it used,
// the engine's explanation, what is missing and the next step. A next step that a page does is a link to it (spec §9.4; findingWay, which the guide of
// an application being written reads too). A fact cited is the workspace's
// own (the database's foreign key, R1). Its state is the one the check read (the check's facts_used, `checkedStates`), and says so when it
// changed since, as a confirm does in place until the re-check lands (review 1, Minor 5). An `other` rule's fact is its staff judgement,
// whose next step is the page's own "Judged by hand" (ruling T23-e).
// stale: a confirmed judgement the facts changed after (fix wave A, F-A6)
const STATE_WORDS: Readonly<Record<string, string>> = { confirmed: "confirmed", unconfirmed: "not confirmed", rejected: "rejected", expired: "expired", stale: "out of date: record a new judgement" };
const stateWords = (s: string) => STATE_WORDS[s] ?? "not confirmed";
// fix round 4 (rulings 2 to 4): who settles it, as the guide names them; only an owner or admin is named
const Who = ({ who }: { who: string | null }) => (who === "owner_or_admin" ? <span className="text-sm text-muted-foreground">{WHO.owner_or_admin}</span> : null);
const Go = ({ href, children }: { href: string; children: ReactNode }) => (href.startsWith("#") ? <a href={href} className={APP_LINK}>{children}</a> : <AppLink href={href}>{children}</AppLink>);
const GONE_NONE = "None: the grant is no longer listed."; // fix round 5 (review-fix4.md m-D): the guide leaves Withdraw alone
export function FindingsTable({ findings, facts, checkedStates, links, reviewState, read = null, admin, waiting }: {
  findings: FindingRow[];
  facts: ReadonlyMap<number, CitedFact>;
  checkedStates: ReadonlyMap<number, string>;
  links: { workspace: string; requirements: string; grant: string; review: string; check: string; sources: string };
  /** a staff record's review now, which says where its review is done (findingWay, fix round 3, I2) */
  reviewState: string | null;
  /** what reads the grant's record again while the guide reads it (fix round 4, ruling 4): the record's row then says the guide's step (recordStep) */
  read?: RecordRead | null;
  /** the viewer is an owner or admin, who alone open the Review and Sources pages (review-fix3.md m-4) */
  admin: boolean;
  /** the rules with a judgement that waits for an owner or admin, as the guide reads them (fix round 5, review-fix4.md m-C) */
  waiting: ReadonlySet<number>;
}) {
  return (
    <DataList
      caption="Findings"
      rows={findings}
      rowKey={(f) => f.id}
      columns={[
        {
          header: "Requirement",
          phone: "title",
          className: "md:min-w-64 md:max-w-md",
          cell: (f) => {
            const cite = httpsUrl(f.citation_url);
            return (
              <span className="flex min-w-0 flex-col gap-1">
                <span className="font-medium [overflow-wrap:anywhere]">{clip(plainText(f.requirement_text))}</span>
                <span className="text-sm font-normal text-muted-foreground [overflow-wrap:anywhere]">
                  {f.severity === "adjustable" ? "Can be adjusted" : "Must be met"} · {cite ? <SourceLink href={cite}>{f.citation_section || "Citation"}</SourceLink> : f.citation_section || "No citation"}
                </span>
              </span>
            );
          },
        },
        { header: "Result", phone: "aside", cell: (f) => <Chip tone={f.severity === "adjustable" && f.outcome === "not_met" ? "neutral" : (OUTCOME[f.outcome]?.tone ?? "neutral")}>{OUTCOME[f.outcome]?.words ?? "Not known yet"}</Chip> },
        {
          header: "Fact used",
          phone: "below",
          cell: (f) => {
            const fact = f.fact_id === null ? null : facts.get(f.fact_id);
            if (!fact) return <span className="text-muted-foreground">{f.fact_id === null ? "None" : "No longer on file"}</span>;
            const label = fact.field_key && Object.hasOwn(FACT_CATALOGUE, fact.field_key) ? FACT_CATALOGUE[fact.field_key as FactKey].label : "Fact";
            const then = checkedStates.get(fact.id) ?? fact.state;
            const state = then === fact.state ? stateWords(then) : `${stateWords(then)} when checked; ${stateWords(fact.state)} now`;
            // T23-e: a judgement's note is already the explanation's
            if (f.kind === "other") return <span>Staff judgement <span className="text-muted-foreground">({state})</span></span>;
            // a staff entry's claim already starts with its question (claimFor); a document's is a sentence that needs it
            const words = fact.claim.startsWith(`${label}: `) ? fact.claim : `${label}: ${fact.claim}`;
            return <span className="[overflow-wrap:anywhere]">{words} <span className="text-muted-foreground">({state})</span></span>;
          },
        },
        { header: "Explanation", phone: "below", className: "md:min-w-56", cell: (f) => <span className="[overflow-wrap:anywhere]">{f.explanation}</span> },
        // FR-3 (L42): on a phone the cells stack without their headings, so these two say what they are
        { header: "Missing", phone: "below", cell: (f) => <><span className="font-medium md:hidden">Missing: </span>{f.missing ?? <span className="text-muted-foreground">Nothing</span>}</> },
        {
          header: "Next step",
          phone: "below",
          className: "md:min-w-44",
          cell: (f) => {
            if (!f.action) return <><span className="font-medium md:hidden">Next step: </span><span className="text-muted-foreground">None</span></>;
            const record = recordStep(f, read, { grant: links.grant, application: APPLICATION_ANCHORS["*"]!, sources: links.sources }, admin);
            if (!record && read?.kind === "gone") return <><span className="font-medium md:hidden">Next step: </span><span className="text-muted-foreground">{GONE_NONE}</span></>;
            const waits = f.requirement_id !== null && waiting.has(f.requirement_id);
            const step = record ?? judgementWaits(f, waits, `#judge-${f.requirement_id}`);
            if (step) {
              return (
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="[overflow-wrap:anywhere]"><span className="font-medium md:hidden">Next step: </span>{step.words}</span>
                  {step.action && <Go href={step.action.href}>{step.action.label}</Go>}
                  <Who who={step.who} />
                </span>
              );
            }
            const way = findingWay(f, links, f.fact_id === null ? null : (facts.get(f.fact_id)?.field_key ?? null), reviewState, admin);
            const who = findingWho(f, reviewState, waits);
            // T23-e: an `other` rule is judged under "Judged by hand" on this page; m-4: a step with no page the viewer may open is its words alone
            const whole = way?.whole && (way.href === null ? <span className="[overflow-wrap:anywhere]">{way.label}</span> : <Go href={way.href}>{way.label}</Go>);
            if (whole && who === "you") return whole;
            if (whole) return <span className="flex min-w-0 flex-col gap-0.5">{whole}<Who who={who} /></span>;
            return (
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="[overflow-wrap:anywhere]"><span className="font-medium md:hidden">Next step: </span>{f.action}</span>
                {way?.href && <AppLink href={way.href} className="w-fit">{way.label}</AppLink>}
                <Who who={who} />
              </span>
            );
          },
        },
      ]}
    />
  );
}
