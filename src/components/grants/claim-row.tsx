import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { dayIn, plural } from "@/lib/format";
import { formatDollars } from "@/lib/grants/awards/patterns";
import type { ClaimSource, ClaimView } from "@/lib/grants/data";
import { CFR_200_318, CFR_200_319, namesFederalBuyingRules } from "@/lib/grants/discovery/services";
import { datesIn } from "@/lib/grants/extract/quote-check";
import { FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import { TERM_TOOLTIPS } from "@/lib/grants/guide/words";
import { type ClaimType, claimLabel, dollarsWithCommas } from "@/lib/grants/research/claims";
import { agencyFixOf } from "@/lib/grants/strategy-state";
import { daysBetween } from "@/lib/time";
import { RemoveClaimForm } from "./claim-form";
import { SourceLink } from "./source-line";
import { Termed, TermTip } from "./term-tip";

// spec §6.4: each of the five labels in plain words, so a person with no grant expertise reads what kind of statement it is
export const CLAIM_TIPS: Readonly<Record<ClaimType, string>> = {
  verified_fact: "Rests on a confirmed fact of the customer or a finding of the eligibility check.", // an award record has its own label (claimLabel)
  official_requirement: "The funder's own rule, with the sentence that states it.",
  historical_pattern: "Computed by code from the award records retrieved. Award records show who was funded, not why.",
  reasonable_analysis: "Our own reading, built on the statements it cites. It is not a published rule.",
  missing_evidence: "Something the application still needs, with what creates the need.",
};
const NEEDS: Readonly<Record<string, string>> = { ask_client: "Ask the client", grant_professional: "For a grant professional", agency: "For your agency" };
const TIME_LEFT = "The earliest deadline in the funder's statement is ";
const page = (p: number | null) => (p === null ? "" : `Page ${p} · `);

// Task 35 carry (T35-c): the days left to the stated deadline are worked out when the page is viewed, never stored
function daysLeft(claim: ClaimView, today: string): string | null {
  if (claim.section !== "risks" || !claim.text.startsWith(TIME_LEFT)) return null;
  const due = [...datesIn(claim.text)][0];
  if (!due) return null;
  const left = daysBetween(today, due);
  return left < 0 ? "This date has passed" : left <= 30 ? `${plural(left, "day")} left` : null;
}

function Source({ s, day }: { s: ClaimSource; day: (iso: string) => string }) {
  switch (s.kind) {
    case "fact":
      return (
        <>
          <p><span className="font-medium">Customer fact:</span> {s.claim}</p>
          {s.quote && <blockquote className="max-w-[75ch] [overflow-wrap:anywhere]">“{s.quote}”</blockquote>}
          <p className="text-muted-foreground [overflow-wrap:anywhere]">
            {[s.quote ? [s.location, s.file].filter(Boolean).join(" · ") : "Entered by staff or stated by the client", s.confirmedAt && `confirmed ${day(s.confirmedAt)}`].filter(Boolean).join(", ")}
          </p>
        </>
      );
    case "finding":
      return (
        <>
          <p><span className="font-medium">Eligibility finding:</span> {s.text}</p>
          {s.explanation && <p className="text-muted-foreground [overflow-wrap:anywhere]">{s.explanation}</p>}
          {s.url && <p><SourceLink href={s.url}>Where the funder states it</SourceLink></p>}
        </>
      );
    case "requirement":
      return (
        <>
          <p><span className="font-medium">Rule:</span> {s.text}</p>
          {s.url && <p className="text-muted-foreground"><SourceLink href={s.url}>{s.section || "Where the funder states it"}</SourceLink></p>}
        </>
      );
    case "statement":
    case "section":
      return (
        <>
          {s.kind === "statement" && <p><span className="font-medium">{s.analysis ? "Our analysis:" : "The funder's statement:"}</span> {s.text}</p>}
          {s.quote && <blockquote className="max-w-[75ch] [overflow-wrap:anywhere]">“{s.quote}”</blockquote>}
          {s.url && s.title && (
            <p className="text-muted-foreground [overflow-wrap:anywhere]">
              {page(s.page)}<SourceLink href={s.url}>{s.title}</SourceLink>{s.retrievedAt && ` · Retrieved ${day(s.retrievedAt)}`}
            </p>
          )}
        </>
      );
    case "award": {
      const a = s.award;
      return (
        <>
          <p>
            <span className="font-medium">Award record:</span> {a.recipient ?? "Recipient not stated"}
            {a.amountCents !== null && `, ${formatDollars(a.amountCents)} obligated`}{a.fiscalYear && `, fiscal year ${a.fiscalYear}`}{a.state && `, ${a.state}`}
          </p>
          <p className="text-muted-foreground">
            Source: {a.dataOrigin === "live" ? "USAspending.gov" : "test data"} · Retrieved {day(a.retrievedAt)} · <SourceLink href={a.officialUrl}>Award record</SourceLink>
          </p>
        </>
      );
    }
    case "claim":
      return <p><span className="font-medium">Builds on ({claimLabel(s.claimType, s.sourceKinds, s.section).term}):</span> {s.text}</p>;
    case "program":
      return (
        <>
          <p><span className="font-medium">The program&apos;s own words on its funds:</span></p>
          {s.quote && <blockquote className="max-w-[75ch] [overflow-wrap:anywhere]">“{s.quote}”</blockquote>}
          {s.url && <p className="text-muted-foreground"><SourceLink href={s.url}>The program&apos;s official page</SourceLink></p>}
        </>
      );
  }
}

// One statement of the brief (spec §10.1): its label with what the label means, who must read it, its words (terms of art with their
// tooltips), and its sources opened in place. A pattern's sources are its award records, counted with the list one link away (carry 1). A
// statement staff removed keeps its words, with why. `removable`: the brief is ready, so staff may remove it with a note. Gate 3C I-1: the
// agency's own work (needs agency) links to where it is done (agencyFixOf): a fact staff look up on Evidence (ruling G3C-g), a risk resting on
// the program's details on the program's page (Task 43a), a rule's check on the application page, a risk of the research on Funder research;
// one that names a fact key says its name. Task 47 fix round 1 (M-1): the services risk's federal variant links the two CFR sections it quotes.
export function ClaimRow({ claim, today, timeZone, researchHref, applicationHref, evidenceHref, programHref, removable }: {
  claim: ClaimView; today: string; timeZone: string; researchHref: string; applicationHref: string; evidenceHref: string; programHref: string; removable: boolean;
}) {
  const day = (iso: string) => dayIn(iso, timeZone);
  const left = daysLeft(claim, today);
  const short = claim.text.slice(0, 80);
  const awardsHref = `${researchHref}#award-records`;
  const fix = agencyFixOf(claim, { applicationHref, researchHref, evidenceHref, programHref });
  const label = claimLabel(claim.claimType, claim.sources.map((s) => s.kind), claim.section);
  const missing = claim.neededOther ?? (fix && claim.neededFactKey && Object.hasOwn(FACT_CATALOGUE, claim.neededFactKey) ? FACT_CATALOGUE[claim.neededFactKey as FactKey].label : null);
  return (
    <li className={`flex min-w-0 flex-col gap-1.5 border-b py-3 first:pt-0 last:border-b-0 last:pb-0 ${claim.removed ? "text-muted-foreground" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <TermTip term={label.term} tip={label.tip ?? CLAIM_TIPS[claim.claimType]} tone={claim.claimType === "missing_evidence" ? "warning" : "neutral"} />
        {NEEDS[claim.needs] && <span className="text-xs font-medium text-muted-foreground">{NEEDS[claim.needs]}</span>}
        {claim.origin === "staff" && <span className="text-xs font-medium text-muted-foreground">Added by your agency</span>}
      </div>
      <p className={`max-w-[75ch] [overflow-wrap:anywhere] ${claim.removed ? "line-through" : ""}`}><Termed text={dollarsWithCommas(claim.text)} terms={TERM_TOOLTIPS} /></p>
      {left && <p className="text-sm font-medium text-warning">{left}</p>}
      {missing && (
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          Missing: {missing}{fix && !claim.removed && <> · <AppLink href={fix.href}>{fix.label}</AppLink></>}
        </p>
      )}
      {claim.removed && <p className="text-sm">Removed: {claim.removed.note}</p>}
      {/* side by side while closed; an open one takes the whole width */}
      <div className="flex flex-wrap items-start gap-x-6 gap-y-2 [&>details[open]]:basis-full">
        <Collapsible title="Sources" label={`Sources: ${short}`} flat>
          <div className="flex flex-col gap-3 text-sm">
            {claim.awardCount !== null && (
              <p>
                Computed over <AppLink href={awardsHref}>{plural(claim.awardCount, "award record")}</AppLink>. Award records show who was funded, not why.
              </p>
            )}
            {claim.sources.map((s, i) => <div key={i} className="flex min-w-0 flex-col gap-1 border-l pl-3"><Source s={s} day={day} /></div>)}
            {namesFederalBuyingRules(claim) && (
              <div className="flex min-w-0 flex-col gap-1 border-l pl-3">
                <p><span className="font-medium">Federal buying rules quoted:</span></p>
                <p className="text-muted-foreground">
                  <SourceLink href={CFR_200_318.url}>{CFR_200_318.cite}</SourceLink> · <SourceLink href={CFR_200_319.url}>{CFR_200_319.cite}</SourceLink>
                </p>
              </div>
            )}
            {claim.awardCount === null && claim.sources.length === 0 && <p className="text-muted-foreground">Its sources are no longer on file.</p>}
          </div>
        </Collapsible>
        {removable && !claim.removed && (
          <Collapsible title="Remove" label={`Remove: ${short}`} flat>
            <RemoveClaimForm claimId={claim.id} text={short} />
          </Collapsible>
        )}
      </div>
    </li>
  );
}
