import { Section } from "@/components/contact-sections";
import { Collapsible } from "@/components/collapsible";
import { formatCount } from "@/lib/format";
import type { ClaimView } from "@/lib/grants/data";
import { RECOMMENDATION_WORDS as OUTCOMES, TERM_TOOLTIPS } from "@/lib/grants/guide/words";
import { BRIEF_SECTIONS, type BriefSectionKey, type RefKind } from "@/lib/grants/research/claims";
import { AWARD_RECORDS_LINE } from "./award-records";
import type { Recommendation } from "./brief-approve-form";
import { ClaimForm } from "./claim-form";
import { ClaimRow } from "./claim-row";
import { Termed } from "./term-tip";

/** The twelve sections (spec §10.1), each headed by the question it answers. */
export const BRIEF_SECTION_TITLES: Readonly<Record<BriefSectionKey, string>> = {
  eligibility: "Why the client is eligible",
  mission_fit: "How closely the project fits the funder's mission",
  criteria: "What the evaluation criteria actually require",
  comparable_awards: "What comparable award records show",
  strengths: "Which verified client strengths to emphasize",
  weaknesses: "Which weaknesses need to be addressed",
  missing_evidence: "What documentation and evidence are missing",
  objectives: "Which measurable objectives are realistic",
  positioning: "How the project should be positioned truthfully",
  budget: "Whether the project budget appears feasible",
  risks: "Which application risks to resolve",
  recommendation: "Proceed, investigate further, or decline",
};
const EMPTY: Readonly<Record<string, string>> = {
  no_supported_claims: "Nothing in the research or the customer's confirmed facts supports a statement here.",
  all_claims_dropped: "Every statement written here was removed because it could not be traced to a source.",
  inputs_missing: "What this section is built from is not on file yet.",
};
// spec §9.3: the order the comparables are chosen in; no rule filters, a lower one fills in when the higher ones run out
const RULES = [
  "Awards under this funding notice before those under the same program (Assistance Listing).",
  "The customer's own recipient type.",
  "An amount from half to double the customer's request.",
  "The customer's state.",
  "Shared project words, then the newest.",
];
export const NOT_PREDICTION = "This is not a prediction of the funder's decision.";
export const removedLine = (n: number) =>
  n === 1 ? "1 statement was removed because it could not be traced to a source." : `${formatCount(n)} statements were removed because they could not be traced to a source.`;

// "Award records" in section 4 (spec §9.1, §9.3; re-review 2): the fixed heading line, then what the list is. Three or more comparables are
// examples chosen by rules from every record retrieved; fewer are counted as rows and never read as a pattern.
function Comparables({ n, m, children }: { n: number; m: number; children: React.ReactNode }) {
  return (
    <section aria-labelledby="comparables-heading" className="flex min-w-0 flex-col gap-2">
      <h4 id="comparables-heading" className="text-sm font-semibold">Award records</h4>
      <p className="max-w-[75ch] text-sm text-muted-foreground">{AWARD_RECORDS_LINE}</p>
      {n >= 3 && (
        <>
          <p className="max-w-[75ch] text-sm">{formatCount(n)} of the {formatCount(m)} award records retrieved for this program, chosen by these rules, including amounts near the customer&apos;s request.</p>
          <ol aria-label="The rules, in order" className="flex list-decimal flex-col gap-0.5 pl-5 text-sm text-muted-foreground">
            {RULES.map((r) => <li key={r}><Termed text={r} terms={TERM_TOOLTIPS} /></li>)}
          </ol>
        </>
      )}
      {n === 0 && <p className="max-w-[75ch] text-sm">Too few comparable award records (0 found).</p>}
      {n > 0 && n < 3 && (
        <p className="max-w-[75ch] text-sm">
          {n === 1 ? "1 comparable award record is listed." : `${n} comparable award records are listed.`} This counts the rows shown here; it is not a pattern.
        </p>
      )}
      {children}
    </section>
  );
}

// The brief itself (spec §10.1, §16.1): the twelve sections in order, each with its statements, or why it has none ("No supported content
// for this section." and the reason); how many statements the checks removed; the comparables under Award records; the recommendation the
// brief proposes and the most it allows, with the line that it predicts nothing. `editable`: the brief is ready, so staff add a statement or
// remove one with a note. `accepted`: what the client accepted since the brief was built (acceptedSinceBuilt; FR-3 L48), said under the
// recommendation it qualifies (fix round 1).
export function BriefSections({ claims, sectionNotes, dropped, comparables, retrieved, proposed, cap, today, timeZone, researchHref, applicationHref, evidenceHref, programHref, editable, briefId, options, accepted = null }: {
  claims: readonly ClaimView[];
  sectionNotes: Readonly<Record<string, string>>;
  dropped: number;
  comparables: number;
  retrieved: number;
  proposed: Recommendation | null;
  cap: Recommendation | null;
  today: string;
  timeZone: string;
  /** the grant's Funder research page, and the application's page: where the agency's own work is done (Gate 3C I-1) */
  researchHref: string;
  applicationHref: string;
  /** the customer's Evidence page, where staff enter and confirm the facts they look up (ruling G3C-g) */
  evidenceHref: string;
  /** the grant's own page, where a program's funds are checked again (Task 43a) */
  programHref: string;
  editable: boolean;
  briefId: number;
  options: { items: readonly { id: number; text: string }[]; facts: readonly { id: number; text: string }[] };
  accepted?: string | null;
}) {
  const statements = (key: BriefSectionKey) => claims.filter((c) => c.section === key);
  const rows = (list: readonly ClaimView[]) => (
    <ul className="flex flex-col">
      {list.map((c) => <ClaimRow key={c.id} claim={c} today={today} timeZone={timeZone} researchHref={researchHref} applicationHref={applicationHref} evidenceHref={evidenceHref} programHref={programHref} removable={editable} />)}
    </ul>
  );
  const opt = (kind: RefKind, list: readonly { id: number; text: string }[]) => list.map((x) => ({ kind, id: x.id, text: x.text }));
  return (
    <Section id="brief" title="The strategy brief">
      <p className="max-w-[70ch] text-sm text-muted-foreground">
        Each statement carries its label and opens its sources in place. Only what can be traced to a source is kept.
      </p>
      {dropped > 0 && <p className="text-sm font-medium">{removedLine(dropped)}</p>}
      {BRIEF_SECTIONS.map((key) => {
        const list = statements(key);
        const note = sectionNotes[key];
        const body = (
          <>
            {list.length > 0 ? rows(list) : (
              <p className="text-sm text-muted-foreground">No supported content for this section. {EMPTY[note ?? "no_supported_claims"]}</p>
            )}
            {key === "recommendation" && (
              <div className="flex flex-col gap-1 text-sm">
                {accepted && <p role="note" className="max-w-[75ch] font-medium text-warning [overflow-wrap:anywhere]">{accepted}</p>}
                {proposed && <p>Proposed in the brief: <span className="font-medium">{OUTCOMES[proposed].label}</span>.</p>}
                {cap && <p>The most this brief allows: <span className="font-medium">{OUTCOMES[cap].label}</span>. A person chooses at approval, never above it.</p>}
                <p className="font-medium">{NOT_PREDICTION}</p>
              </div>
            )}
          </>
        );
        return (
          <div key={key} className="flex min-w-0 flex-col gap-2 border-t pt-4">
            <h3 className="text-base font-semibold">{BRIEF_SECTION_TITLES[key]}</h3>
            {key === "comparable_awards" ? <Comparables n={comparables} m={retrieved}>{body}</Comparables> : body}
          </div>
        );
      })}
      {editable && (
        <div className="border-t pt-4">
          <Collapsible title="Add a statement" flat>
            <ClaimForm briefId={briefId} sections={BRIEF_SECTIONS.map((key) => ({ key, title: BRIEF_SECTION_TITLES[key] }))}
              groups={[
                { title: "The funder's statements", options: opt("profile_item", options.items) },
                { title: "The customer's confirmed facts", options: opt("fact", options.facts) },
                { title: "Statements in this brief", options: claims.filter((c) => !c.removed).map((c) => ({ kind: "claim" as const, id: c.id, text: c.text.slice(0, 160) })) },
              ]} />
          </Collapsible>
        </div>
      )}
    </Section>
  );
}
