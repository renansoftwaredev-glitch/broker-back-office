import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import type { Assessment, Component, ConfidenceReason } from "@/lib/grants/assess";
import { TERM_TOOLTIPS } from "@/lib/grants/guide/words";
import { Termed } from "./term-tip";

const PART: Readonly<Record<Component["key"], string>> = {
  purpose: "Purpose fit", recipient_pattern: "Recipient pattern", award_size_stated: "Award size, against the stated floor and ceiling",
  award_size_pattern: "Award size, against the award records retrieved", place: "Place", cost_share: "Cost share",
};
const LEVELS: readonly [string, string][] = [
  ["Test data", "the grant or a document behind the research is not live."],
  ["Insufficient", "no official document of the grant has been read, or the grant is unverified."],
  ["Low", "the grant's rules are not reviewed for this version, the funder research is not approved, or a document is past its check date."],
  ["Medium", "the scoring criteria or the award records are missing, not every section was read, or the brief removed more than one statement in ten."],
  ["High", "all of the above are in place."],
];

// "How this is calculated" (spec §11): each assessment's rule in plain words, then this application's own inputs, from the stored
// components. All three are computed by code, never by a model, and only confirmed facts count.
export function HowCalculated(props:
  | { kind: "match"; assessment: Assessment }
  | { kind: "package"; assessment: Assessment; missing: readonly { label: string; href: string }[]; byHand: readonly string[] }
  | { kind: "confidence"; reasons: readonly ConfidenceReason[] }) {
  const name = props.kind === "match" ? "Grant Match" : props.kind === "package" ? "Application Readiness" : "Research Confidence";
  return (
    <Collapsible title="How this is calculated" label={`How this is calculated: ${name}`} flat>
      <div className="flex flex-col gap-2 text-sm">
        {props.kind === "match" && (
          <>
            <p className="text-muted-foreground">
              {/* Task 38 (carry 4): "cost share" with its meaning */}
              <Termed terms={TERM_TOOLTIPS} text="Points count only for what could be assessed: purpose fit 45, recipient pattern 15, award size 15 (10 and 5), place 10 and cost share 15. A part with missing inputs leaves out both its points and the points possible. A band shows only once 60 points are assessed." />
            </p>
            <p className="text-muted-foreground">Support is judged in the strategy brief and checked by a person at approval.</p>
            <ul aria-label="Grant Match parts" className="flex flex-col">
              {props.assessment.components.map((c) => (
                <li key={c.key} className="flex min-w-0 flex-col border-b py-1.5 last:border-b-0">
                  <span className="flex flex-wrap justify-between gap-x-3">
                    <span className="font-medium">{PART[c.key]}</span>
                    <span className="tabular-nums">{c.assessed ? `${c.points} of ${c.possible}` : "Not assessed"}</span>
                  </span>
                  <span className="text-muted-foreground [overflow-wrap:anywhere]">{c.reason}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {props.kind === "package" && (
          <>
            <p className="text-muted-foreground">
              Each thing this application needs counts once: the customer facts the grant&apos;s approved rules use, required registrations, required
              attachments, scored criteria, the evidence the brief says is missing, and the client&apos;s confirmations. Time left is shown separately as
              Preparation time.
            </p>
            {props.missing.length > 0 ? (
              <>
                <p className="font-medium">Still missing</p>
                <ul aria-label="Still missing" className="flex list-disc flex-col gap-0.5 pl-5">
                  {props.missing.map((m) => <li key={`${m.label}${m.href}`}><AppLink href={m.href}>{m.label}</AppLink></li>)}
                </ul>
              </>
            ) : (
              <p>Nothing counted is missing.</p>
            )}
            {props.byHand.length > 0 && (
              <>
                <p className="font-medium">Check by hand (not counted: the funder names no document kind)</p>
                <ul aria-label="Check by hand" className="flex list-disc flex-col gap-0.5 pl-5">
                  {props.byHand.map((b) => <li key={b} className="[overflow-wrap:anywhere]">{b}</li>)}
                </ul>
              </>
            )}
          </>
        )}
        {props.kind === "confidence" && (
          <>
            <p className="text-muted-foreground">A level with reasons, not a number. The first rule that applies sets it:</p>
            <ul aria-label="Research Confidence levels" className="flex list-disc flex-col gap-0.5 pl-5 text-muted-foreground">
              {LEVELS.map(([level, rule]) => <li key={level}><span className="font-medium text-foreground">{level}</span> when {rule}</li>)}
            </ul>
            <p className="text-muted-foreground">
              {props.reasons.length > 0 ? "The reasons listed with the level are this application's, each with what fixes it." : "Nothing lowers this application's level."}
            </p>
          </>
        )}
      </div>
    </Collapsible>
  );
}
