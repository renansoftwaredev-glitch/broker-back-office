import { CircleCheck, CircleHelp, CircleX, Clock, type LucideIcon, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/grants/status-badge";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { REASON_WORDS } from "@/lib/grants/bulk";
import type { NvReason } from "@/lib/grants/eligibility";
import type { GrantStatus } from "@/lib/grants/search";
import { type checkedWords, preparationWords, type readiness } from "@/lib/grants/status";

type Decision = "eligible" | "ineligible" | "needs_verification";
const DECISION: Readonly<Record<Decision | "none", { words: string; tone: ChipTone; Icon: LucideIcon }>> = {
  eligible: { words: "Eligible", tone: "success", Icon: CircleCheck },
  ineligible: { words: "Ineligible", tone: "danger", Icon: CircleX },
  needs_verification: { words: "Needs verification", tone: "warning", Icon: TriangleAlert },
  none: { words: "Not checked yet", tone: "neutral", Icon: CircleHelp },
};
// a warning only (R3): never the danger tone, which reads as a refusal
const READY: Readonly<Record<"on_track" | "tight" | "not_enough_time", { words: string; tone: ChipTone }>> = {
  on_track: { words: "On track", tone: "success" },
  tight: { words: "Tight", tone: "warning" },
  not_enough_time: { words: "Not enough time", tone: "warning" },
};

// The three separate results of an application (spec §7.1, R3), side by side and each with its own words: the grant's status now (with
// "Closed on <date>: the deadline has passed" once it closed), the eligibility decision of the latest check with why, and preparation
// readiness, a warning only ("12 days left; this application usually needs 21"). None of them changes another: a closed grant keeps its
// decision, and too little time is never a reason for Ineligible. The decision says when it was checked, or that it may be out of date once
// the check is over 36 hours old (fix wave A, F-A4: the daily re-check runs once it is a day old). FR-3: a NEEDS VERIFICATION check with no
// reason recorded names what is unsettled from its own findings (`unsettled`, unsettledWords; L11), and the days left say which deadline they
// count to (`reviewed`: the rules review's deadline; L13).
export function ThreeResults({ status, lastVerifiedAt, timeZone, closed, closedOn, decision, reasons, unsettled = [], checked, ready, prepDays, reviewed = false }: {
  status: GrantStatus; lastVerifiedAt: string | null; timeZone: string;
  closed: boolean; closedOn: string | null; // closedOn: the day its deadline passed, when it closed that way
  decision: Decision | null; reasons: readonly NvReason[]; unsettled?: readonly string[];
  checked: ReturnType<typeof checkedWords>;
  ready: ReturnType<typeof readiness>; prepDays: number; reviewed?: boolean;
}) {
  const d = DECISION[decision ?? "none"];
  // no time is counted for a grant that is closed, historical or a program (review 1, Minor 3), whatever its close date says
  const counted = !closed && !["closed", "historical", "program_only"].includes(status.underlying);
  const level = counted && ready.level ? READY[ready.level] : null;
  return (
    // one row of three on a wide screen, stacked on a phone, divided by rules rather than boxed (the section is the card)
    <dl className="grid min-w-0 divide-y md:grid-cols-3 md:divide-x md:divide-y-0">
      <Result term="Grant status">
        <StatusBadge status={status} lastVerifiedAt={lastVerifiedAt} timeZone={timeZone} />
        {closed && <p className="text-sm font-medium">{closedOn ? `Closed on ${closedOn}: the deadline has passed` : "Closed at its source"}</p>}
      </Result>
      <Result term="Eligibility decision">
        <Chip tone={d.tone} className="w-fit"><d.Icon aria-hidden="true" />{d.words}</Chip>
        {decision !== null && <p className={checked.stale ? "text-sm font-medium text-warning" : "meta"}>{checked.words}</p>}
        {decision === "needs_verification" && reasons.length > 0 ? (
          <ul aria-label="Why it needs verification" className="flex list-disc flex-col gap-0.5 pl-5 text-sm text-muted-foreground">
            {reasons.map((r) => <li key={r}>{REASON_WORDS[r]}</li>)}
          </ul>
        ) : decision === "needs_verification" && unsettled.length > 0 ? (
          <ul aria-label="What is still to settle" className="flex list-disc flex-col gap-0.5 pl-5 text-sm text-muted-foreground">
            {unsettled.map((u) => <li key={u} className="[overflow-wrap:anywhere]">{u}</li>)}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {decision === "eligible"
              ? "Every reviewed rule is met on confirmed facts. Ready for strategy research."
              : decision === "ineligible"
                ? "A rule the funder sets is not met on a confirmed fact. The findings below show which."
                : decision === "needs_verification"
                  ? "The findings below show what to settle."
                  : "Choose Check eligibility to run the first check."}
          </p>
        )}
      </Result>
      <Result term="Preparation time">
        <Chip tone={level?.tone ?? "neutral"} className="w-fit"><Clock aria-hidden="true" />{level?.words ?? (!counted ? "Not counted" : ready.daysLeft === null ? "No deadline to count from" : "Closes today")}</Chip>
        <p className="text-sm text-muted-foreground">
          {level && ready.daysLeft !== null
            ? preparationWords(ready.daysLeft, prepDays, reviewed)
            : !counted
              ? status.underlying === "program_only" ? "A program has no deadline of its own." : "The grant is closed, so no preparation time is counted."
              : ready.daysLeft === null ? "The grant states no close date." : "The closing time is not stated, so no full day is left."}
        </p>
        <p className="text-xs text-muted-foreground">A warning only: it never changes the eligibility decision.</p>
      </Result>
    </dl>
  );
}

function Result({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 py-4 first:pt-0 last:pb-0 md:px-5 md:py-0 md:first:pl-0 md:last:pr-0">
      <dt className="text-sm font-medium">{term}</dt>
      <dd className="flex min-w-0 flex-col gap-1.5">{children}</dd>
    </div>
  );
}
