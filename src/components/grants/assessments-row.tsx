import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Section } from "@/components/contact-sections";
import { Chip } from "@/components/ui/chip";
import { matchWords, packageWords } from "@/lib/grants/assess";
import type { AssessmentShown } from "@/lib/grants/data";
import { HowCalculated } from "./how-calculated";
import { TermTip } from "./term-tip";

// Fixed words (spec §11; global constraints): Application Readiness is the `package` identifier's name, never "readiness" (P3-7)
export const PACKAGE_TIP = "How much of what this application needs is in hand. Time left is shown separately as Preparation time.";
export const MATCH_TIP = "Points for how well this grant fits the customer, counted only on what could be checked. It never says what the funder will decide.";
export const CONFIDENCE_TIP = "How complete and current the research behind this application is: a level with reasons, not a number.";
export const CONFIDENCE_LEVELS: Readonly<Record<string, string>> = { high: "High", medium: "Medium", low: "Low", insufficient: "Insufficient", test_data: "Test data" };
const BAND: Readonly<Record<string, string>> = { strong: "Strong fit", moderate: "Moderate fit", weak: "Weak fit" };

// The three assessments (spec §11), in their own row under the three results: Grant Match (points out of the points assessed, never a
// percentage; none for an INELIGIBLE customer), Application Readiness (a count of what is in hand) and Research Confidence (a level with its
// reasons), each with How this is calculated. None changes another or the eligibility decision. Shown only when computed under the latest
// check; until the re-check runs, "Being recalculated" (assessmentShown).
export function AssessmentsRow({ data }: { data: AssessmentShown }) {
  const a = data.assessment;
  return (
    <Section id="assessments" title="Assessments">
      <p className="max-w-[70ch] text-sm text-muted-foreground">Three separate measures, computed by code from what is stored. None changes the eligibility decision.</p>
      {data.shown === "none" && <p className="text-sm">Not assessed yet. The assessments are computed after each eligibility check.</p>}
      {data.shown === "recalculating" && (
        <p className="flex items-center gap-2 text-sm font-medium">
          <RefreshCw aria-hidden="true" className="size-4 shrink-0" />
          Being recalculated: the eligibility check changed after these were computed. They show again once the re-check has run.
        </p>
      )}
      {a && (
        <dl className="grid min-w-0 divide-y md:grid-cols-3 md:divide-x md:divide-y-0">
          <Measure term={<TermTip term="Grant Match" tip={MATCH_TIP} />}>
            <p className="text-sm font-medium">{matchWords(a)}</p>
            {a.match_band && <Chip tone="info" className="w-fit">{BAND[a.match_band]}</Chip>}
            {a.match_hidden_reason === null && <HowCalculated kind="match" assessment={a} />}
          </Measure>
          <Measure term={<TermTip term="Application Readiness" tip={PACKAGE_TIP} />}>
            <p className="text-sm font-medium">{packageWords(a)}</p>
            {data.packageMissing.length > 0 && <p className="text-sm text-muted-foreground">{data.packageMissing.length} still missing, listed in How this is calculated.</p>}
            <HowCalculated kind="package" assessment={a} missing={data.packageMissing} byHand={data.byHand} />
          </Measure>
          <Measure term={<TermTip term="Research Confidence" tip={CONFIDENCE_TIP} />}>
            <p className="text-sm font-medium">{CONFIDENCE_LEVELS[a.research_confidence] ?? a.research_confidence}</p>
            {data.reasons.length > 0 && (
              <ul aria-label="Why" className="flex flex-col gap-1 text-sm">
                {data.reasons.map((r) => <li key={r.text}>{r.text} <span className="text-muted-foreground">{r.fix}</span></li>)}
              </ul>
            )}
            <HowCalculated kind="confidence" reasons={data.reasons} />
          </Measure>
        </dl>
      )}
    </Section>
  );
}

function Measure({ term, children }: { term: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 py-4 first:pt-0 last:pb-0 md:px-5 md:py-0 md:first:pl-0 md:last:pr-0">
      <dt className="text-sm font-medium">{term}</dt>
      <dd className="flex min-w-0 flex-col gap-1.5">{children}</dd>
    </div>
  );
}
