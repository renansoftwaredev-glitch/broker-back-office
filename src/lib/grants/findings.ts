// A check's findings (spec §9.4, §10): where each one's next step is done, as the findings table links it, and (Phase 5 bridge B6, fix round 1, I2) what
// the latest check of an application being written lists for a person, under the guide step it belongs to. Pure.
import { SOURCE_ACTION, WHO_MAY_APPLY } from "./eligibility/decide";
import { FACT_CATALOGUE, type FactKey } from "./facts";
import type { CheckNeed, GuideSnapshot } from "./guide/steps";
import { RECORD_GONE, RECORD_READING, SEE_FINDINGS, WITHDRAW_LABEL } from "./guide/words";
import { plainText } from "./search";
import { wizardSteps } from "./wizard";

type Next = { kind: string; requirement_id: number | null; missing: string | null; action: string | null; cause?: string | null };
export type CheckedFinding = Next & { outcome: string; severity: string; requirement_text: string; fact_id: number | null };

const STEPS = wizardSteps();
export const keyOfLabel = (label: string | null) => (Object.keys(FACT_CATALOGUE) as FactKey[]).find((k) => FACT_CATALOGUE[k].label === label) ?? null;
// a rule waiting for approval: checkEligibility's words, first of two, or (fix round 2, M-a) a rule's own cause, as the size standard's
const rulePending = (f: Next) => f.cause === "rule_pending" || (f.action?.startsWith("Approve or reject this rule") ?? false);
const AGAIN = "Confirm the judgement again"; // the engine's words for a judgement the facts changed under (comparators.ts)
const REVIEW_RECORD = SOURCE_ACTION.unreviewed; // a staff record's, which owners and admins review (grant_opportunity_review, GR004)
const CHECK_PAGE = "Check its official page"; // where staff record a staff record's check (the grant page's link to its verification screen)
// fix round 3 (m1): a deadline the record does not give is the agency's requirement review's, which an owner or admin approves (status.ts effectiveDeadline)
const DEADLINE: readonly (string | null)[] = [SOURCE_ACTION.no_close_date, SOURCE_ACTION.closes_today_time_unknown];
type Links = { workspace: string; requirements: string; grant: string; review: string; check: string };

/**
 * Fix round 3 (I-A): what reads the grant's record again when it is not current (writing-check.ts, from grant_record_reads): a detail read that waits or
 * runs (`at`: when it is asked for again, null: now); the source no longer lists it; Grants.gov's record is read again when the grant's page opens
 * (`after`: only from then, as a read was asked for within the day); or the source's daily sync reads every listing again.
 */
export type RecordRead = { source: string } & ({ kind: "reading"; at: string | null } | { kind: "gone" } | { kind: "page"; after: string | null } | { kind: "daily" });

/**
 * The page a finding's next step is done on: an unreviewed rule set or a rule waiting for approval on the requirement review, an `other` rule under
 * "Judged by hand" on its application's page (T23-e), a missing fact on its onboarding step, a fact that does not say enough (`factKey`, the one it used)
 * on its own step, a fact to confirm in Evidence, and (fix round 2, I-A) the grant's record on the grant's page, which reads a stale Grants.gov record
 * again when it opens; null when the finding only says it. `whole`: the label is the next step itself; else a link beside it. A judgement the facts
 * changed under is recorded again there (M-j: the panel's Record a new judgement). Fix round 3: a staff record (`reviewState`, its review now) in the
 * Review page's queue, under Re-checks due or, checked again, Programs, and a rejected one on its verification screen (I2); a deadline in the requirement
 * review (m1); who may apply as a rule on the requirements page (m2).
 */
export function findingWay(f: Next, links: Links, factKey: string | null = null, reviewState: string | null = null): { label: string; href: string; whole: boolean } | null {
  if (!f.action) return null;
  if (f.kind === "review" || f.kind === "eligibility_text" || rulePending(f)) return { label: f.action, href: links.requirements, whole: true };
  if (f.kind === "other" && f.requirement_id !== null) return { label: f.action === AGAIN ? "Record a new judgement" : f.action, href: `#judge-${f.requirement_id}`, whole: true };
  if (f.kind === "source" && f.action === REVIEW_RECORD) {
    return reviewState === "rejected" ? { label: CHECK_PAGE, href: links.check, whole: true }
      : { label: f.action, href: `${links.review}#${reviewState === "pending" ? "programs" : "rechecks"}`, whole: true };
  }
  if (f.kind === "source") return { label: f.action, href: DEADLINE.includes(f.action) ? `${links.requirements}#deadline-heading` : links.grant, whole: true };
  if (f.kind === "applicant_type" && f.action === WHO_MAY_APPLY) return { label: f.action, href: links.requirements, whole: true };
  const at = (verb: string, key: string | null) => {
    const step = key !== null && Object.hasOwn(FACT_CATALOGUE, key) ? STEPS.find((s) => s.key === FACT_CATALOGUE[key as FactKey].step) : undefined;
    return step ? { label: `${verb} in ${step.words}`, href: `${links.workspace}/onboarding/${step.key}`, whole: false } : null;
  };
  return at("Add", keyOfLabel(f.missing))
    ?? (f.action.includes("Confirm this fact") ? { label: "Confirm in Evidence", href: `${links.workspace}/evidence`, whole: false } : null)
    ?? (f.cause === "missing_facts" ? at("Update", factKey) : null);
}

const TEXT_MAX = 160;
const clip = (s: string) => (s.length > TEXT_MAX ? `${s.slice(0, TEXT_MAX).trimEnd()}…` : s).replace(/[.\s]+$/, "");

/** What of a check's findings holds a NEEDS VERIFICATION decision (checkEligibility): an unknown hard rule, one that fails on a fact not confirmed, and
 *  any rule not approved. */
const holds = (f: CheckedFinding) => rulePending(f) || (f.severity === "hard" && (f.outcome === "unknown" || (f.outcome === "not_met" && (f.action ?? "").includes("Confirm this fact"))));

// Fix round 3 (I-A): a stale record's step by what reads it again; null: the grant's page reads it when it opens (fix round 2's step)
function fromSource(text: string, read: RecordRead, label: string, links: { grant: string; application: string }): CheckNeed | null {
  switch (read.kind) {
    case "reading":
      return { title: RECORD_READING, who: null, action: null,
        words: `${text}: it is being read again from ${read.source} by itself. ${read.at ? `It is asked for again at ${read.at}` : "It takes about a minute"}: open this page again then.` };
    case "daily":
      return { title: RECORD_READING, who: null, action: null, words: `${text}: it is read again from ${read.source} by its daily sync, within a day.` };
    case "gone":
      return { title: RECORD_GONE, only: true, who: "owner_or_admin", action: { label: WITHDRAW_LABEL, href: links.application },
        words: `${read.source} no longer lists this grant, so its record cannot be verified. Withdraw the application and tell the client.` };
    case "page":
      return read.after === null ? null : { who: "you", action: { label, href: links.grant },
        words: `${text}: ${read.source} could not give it when it was last asked. Next: Open the grant's page after ${read.after}: it is read again then.` };
  }
}

function need(f: CheckedFinding, waits: boolean, factKey: string | null, links: Links & { application: string }, read: RecordRead | null, reviewState: string | null): CheckNeed {
  const way = findingWay(f, links, factKey, reviewState);
  const href = way && (way.href.startsWith("#") ? `${links.application}${way.href}` : way.href);
  const text = clip(plainText(f.requirement_text));
  if (waits && f.action === AGAIN) { // a new one was recorded over it (a confirmed one still stands until it is decided)
    return { words: `${text}: a new judgement waits. Next: An owner or admin confirms or rejects it.`, who: "owner_or_admin", action: { label: "Confirm or reject the new judgement", href: href! } };
  }
  const stale = f.kind === "source" && f.action === SOURCE_ACTION.stale && read ? fromSource(text, read, f.action, links) : null;
  if (stale) return stale;
  const what = f.missing ? `${f.missing} is missing` : f.outcome === "met" ? "the rule is not approved yet" : "not settled yet";
  const byAdmin = rulePending(f) || (f.kind === "other" && waits) || (f.kind === "source" && ((f.action === REVIEW_RECORD && reviewState !== "rejected") || DEADLINE.includes(f.action)));
  return {
    words: `${text}: ${what}.${f.action ? ` Next: ${(way?.whole ? way.label : f.action).replace(/\.$/, "")}.` : ""}`, // as unsettledWords (status.ts)
    who: byAdmin ? "owner_or_admin" : "you",
    action: way ? { label: way.label, href: href! } : { label: SEE_FINDINGS, href: `${links.application}#findings-heading` },
  };
}

/**
 * The first thing each guide step has to settle of the latest check's findings, in their order: a missing fact (profile), a finding that rests on a fact
 * or judgement not confirmed (documents), anything else that holds the decision (eligibility). The first two are the guide's own counts
 * (missingFactKeys, unconfirmedRuleFacts). `unconfirmed`: the facts not confirmed now; `judgementsWaiting`: the rules with a judgement that waits for an
 * owner or admin; `keys`: each fact's question; `read`, what reads the grant's record again, and `reviewState`, a staff record's review (fix round 3).
 * A grant its source no longer lists leaves only Withdraw.
 */
export function checkNeeds(findings: readonly CheckedFinding[],
  o: { unconfirmed: ReadonlySet<number>; judgementsWaiting: ReadonlySet<number>; keys: ReadonlyMap<number, string | null>; read?: RecordRead | null; reviewState?: string | null },
  links: Links & { application: string }): NonNullable<GuideSnapshot["check"]>["needs"] {
  const needs: NonNullable<GuideSnapshot["check"]>["needs"] = {};
  for (const f of findings) {
    const step = f.outcome === "unknown" && f.fact_id === null && keyOfLabel(f.missing) !== null ? "profile"
      : f.fact_id !== null && o.unconfirmed.has(f.fact_id) ? "documents"
      : holds(f) ? "eligibility" : null;
    if (step) {
      const n = need(f, f.requirement_id !== null && o.judgementsWaiting.has(f.requirement_id), f.fact_id === null ? null : (o.keys.get(f.fact_id) ?? null), links,
        o.read ?? null, o.reviewState ?? null);
      if (n.only) return { eligibility: n };
      needs[step] ??= n;
    }
  }
  return needs;
}

/** What a check answered, so two checks' findings can be compared: each rule's outcome, the fact it used, what is missing and its next step (which the
 *  database keeps at 500 characters), whatever the order they were read in. */
export const findingsSignature = (findings: readonly Omit<CheckedFinding, "severity" | "requirement_text" | "cause">[]): string =>
  findings.map((f) => JSON.stringify([f.requirement_id, f.kind, f.outcome, f.fact_id, f.missing?.slice(0, 500) ?? null, f.action?.slice(0, 500) ?? null])).sort().join();
