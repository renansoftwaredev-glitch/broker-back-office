// A check's findings (spec §9.4, §10): where each one's next step is done, as the findings table links it, and (Phase 5 bridge B6, fix round 1, I2) what
// the latest check of an application being written lists for a person, under the guide step it belongs to. Pure.
import { formatDateTime, plural } from "@/lib/format";
import { REVIEW_REQUIREMENTS, SOURCE_ACTION, WHO_ADJUSTABLE, WHO_MAY_APPLY } from "./eligibility/decide";
import { FACT_CATALOGUE, type FactKey } from "./facts";
import type { CheckNeed, GuideSnapshot } from "./guide/steps";
import { RECORD_GONE, RECORD_READING, RECORD_STOPPED, RECORD_THEN, RECORD_UNREAD, SEE_FINDINGS, SOURCES_LABEL, WITHDRAW_LABEL } from "./guide/words";
import { DETAIL_MAX_AGE_HOURS, plainText, sourceName } from "./search";
import { wizardSteps } from "./wizard";

type Next = { kind: string; requirement_id: number | null; missing: string | null; action: string | null; cause?: string | null };
export type CheckedFinding = Next & { outcome: string; severity: string; requirement_text: string; fact_id: number | null };

const STEPS = wizardSteps();
export const keyOfLabel = (label: string | null) => (Object.keys(FACT_CATALOGUE) as FactKey[]).find((k) => FACT_CATALOGUE[k].label === label) ?? null;
// a rule waiting for approval: checkEligibility's words, first of two, or (fix round 2, M-a) a rule's own cause, as the size standard's
const rulePending = (f: Next) => f.cause === "rule_pending" || (f.action?.startsWith("Approve or reject this rule") ?? false);
const AGAIN = "Confirm the judgement again"; // the engine's words for a judgement the facts changed under (comparators.ts)
const JUDGEMENT_WAITS = "a new judgement waits. Next: An owner or admin confirms or rejects it.";
const REVIEW_RECORD = SOURCE_ACTION.unreviewed; // a staff record's, which owners and admins review (grant_opportunity_review, GR004)
const CHECK_PAGE = "Check its official page"; // where staff record a staff record's check (the grant page's link to its verification screen)
const ADMIN_REVIEWS = "An owner or admin reviews it"; // review-fix3.md m-4: a staff record's review, for anyone who cannot open the Review page
// fix round 3 (m1): a deadline the record does not give is the agency's requirement review's, which an owner or admin approves (status.ts effectiveDeadline)
const DEADLINE: readonly (string | null)[] = [SOURCE_ACTION.no_close_date, SOURCE_ACTION.closes_today_time_unknown];
type Links = { workspace: string; requirements: string; grant: string; review: string; check: string; sources: string };

/**
 * Fix round 3 (I-A): what reads the grant's record again when it is not current (writing-check.ts, from grant_record_reads): a detail read that waits or
 * runs (`at`: when it is asked for again, null: now); the source no longer lists it; Grants.gov's record is read again when the grant's page opens
 * (`after`: only from then, as a read was asked for within the day). Fix round 4 (ruling 1): or nothing, as the source (`key`) is off, failing, or has
 * not run whole within about a day (`since`: its last success, null: none). Fix round 5 (review-fix4.md I-A): a SAM.gov or portal record its last run
 * listed but did not save, or that a run with listings without an id did not list, is `unread` (only our reader, once fixed, ends it); else its next
 * run says whether it is listed (`next`: that run's start was not recorded, so what it listed is not known). Fix round 6 (brief ruling 6): `nameless`, how many
 * listings without an id the run that did not list it had (null: it listed it).
 */
export type RecordRead = { source: string } & ({ kind: "reading"; at: string | null } | { kind: "gone"; key: string } | { kind: "page"; after: string | null }
  | { kind: "next" } | { kind: "stopped"; key: string; since: string | null } | { kind: "unread"; nameless: number | null });

/**
 * What reads the grant's record again (RecordRead), from grant_record_reads: a detail read that waits or runs (with when it is asked for again after a try
 * the source did not answer); a source that no longer gives it; a Grants.gov record, read again when the grant's page opens (queueDetailFetch: once in
 * DETAIL_MAX_AGE_HOURS, so after then when one was asked for since); a record of another source, gone, unread or by its next run, each only while the
 * source is read (fix round 5). What comes by itself does so only while the source is read (fix round 4, ruling 1); Grants.gov's own answer that it has
 * no such record counts whatever its sync does. None for a staff record, which no source reads.
 */
export function recordRead(r: { source_key: string },
  read: { read_after: string | null; asked_at: string | null; gone: boolean; unread: boolean; nameless: number | null; source_reading: boolean | null; source_read_at: string | null } | null,
  now: Date, timeZone: string): RecordRead | null {
  if (!read || r.source_key === "staff") return null;
  const source = sourceName(r.source_key);
  const lastRun = read.source_read_at === null ? null : formatDateTime(read.source_read_at, timeZone);
  const stopped: RecordRead = { source, kind: "stopped", key: r.source_key, since: lastRun };
  if (read.read_after !== null) {
    return read.source_reading === false ? stopped : { source, kind: "reading", at: Date.parse(read.read_after) > now.getTime() ? formatDateTime(read.read_after, timeZone) : null };
  }
  const gone: RecordRead = { source, kind: "gone", key: r.source_key };
  if (r.source_key !== "grants_gov") { // fix round 5: what its last run listed counts only while the source is read
    // fix round 7 (review-fix6.md m-4): `?? null`, as a database before 20261125005000 sends no `nameless`
    return read.source_reading === false ? stopped : read.gone ? gone : read.unread ? { source, kind: "unread", nameless: read.nameless ?? null } : { source, kind: "next" };
  }
  if (read.gone) return gone;
  const again = read.asked_at === null ? Number.NaN : Date.parse(read.asked_at) + DETAIL_MAX_AGE_HOURS * 3_600_000;
  return { source, kind: "page", after: again > now.getTime() ? formatDateTime(new Date(again).toISOString(), timeZone) : null };
}

/**
 * The page a finding's next step is done on: an unreviewed rule set or a rule waiting for approval on the requirement review, an `other` rule under
 * "Judged by hand" on its application's page (T23-e), a missing fact on its onboarding step, a fact that does not say enough (`factKey`, the one it used)
 * on its own step, a fact to confirm in Evidence, and (fix round 2, I-A) the grant's record on the grant's page, which reads a stale Grants.gov record
 * again when it opens; null when the finding only says it. `whole`: the label is the next step itself; else a link beside it. A judgement the facts
 * changed under is recorded again there (M-j: the panel's Record a new judgement). Fix round 3: a staff record (`reviewState`, its review now) in the
 * Review page's queue, under Re-checks due or, checked again, Programs, and a rejected one on its verification screen (I2); a deadline in the requirement
 * review (m1); who may apply as a rule on the requirements page (m2), also when the rule there only can be adjusted (fix round 4, ruling 3). The Review page
 * is owners' and admins' only, so for anyone else (`byAdmin` false) a staff record's review is no link (review-fix3.md m-4: `href` null).
 */
export function findingWay(f: Next, links: Links, factKey: string | null = null, reviewState: string | null = null, byAdmin = true)
  : { label: string; href: string | null; whole: boolean } | null {
  if (!f.action) return null;
  if (f.kind === "review" || f.kind === "eligibility_text" || rulePending(f)) return { label: f.action, href: links.requirements, whole: true };
  if (f.kind === "other" && f.requirement_id !== null) return { label: f.action === AGAIN ? "Record a new judgement" : f.action, href: `#judge-${f.requirement_id}`, whole: true };
  if (f.kind === "source" && f.action === REVIEW_RECORD) {
    return reviewState === "rejected" ? { label: CHECK_PAGE, href: links.check, whole: true }
      : byAdmin ? { label: f.action, href: `${links.review}#${reviewState === "pending" ? "programs" : "rechecks"}`, whole: true } : { label: ADMIN_REVIEWS, href: null, whole: true };
  }
  if (f.kind === "source") return { label: f.action, href: DEADLINE.includes(f.action) ? `${links.requirements}#deadline-heading` : links.grant, whole: true };
  if (f.kind === "applicant_type" && (f.action === WHO_MAY_APPLY || f.action === WHO_ADJUSTABLE)) return { label: f.action, href: links.requirements, whole: true };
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

/**
 * Who settles a finding, in the guide and the findings table alike: an owner or admin where only they can do what ends it (a rule waiting for approval,
 * a judgement that waits (`waits`), a staff record's review, a deadline in the requirement review, and, fix round 4, the review's approval
 * (grant_requirement_review_approve, GR004)); else you (fix round 5, Known 2: also the rule that must be met on who may apply, which any member adds).
 */
export function findingWho(f: Next, reviewState: string | null = null, waits = false): "owner_or_admin" | "you" {
  return rulePending(f) || (f.kind === "other" && waits) || (f.kind === "review" && f.action === REVIEW_REQUIREMENTS)
    || (f.kind === "source" && ((f.action === REVIEW_RECORD && reviewState !== "rejected") || DEADLINE.includes(f.action))) ? "owner_or_admin" : "you";
}

/** Fix round 5 (review-fix4.md m-C): a judgement the facts changed under with a new one recorded over it (a confirmed one still stands until it is decided):
 *  an owner or admin confirms or rejects the new one, at `href`, in the guide (need) and the findings table alike; null when it is not one. */
export const judgementWaits = (f: Next, waits: boolean, href: string): CheckNeed | null => (waits && f.action === AGAIN
  ? { words: `${JUDGEMENT_WAITS.charAt(0).toUpperCase()}${JUDGEMENT_WAITS.slice(1)}`, who: "owner_or_admin", action: { label: "Confirm or reject the new judgement", href } } : null);

/**
 * Fix round 3 (I-A): a stale record's step by what reads it again; null when it is not one, or the grant's page reads it when it opens (fix round 2's
 * step, the finding's own way). Fix round 4: the guide and the findings table both say this one (ruling 4); a source that is not read names an owner or
 * admin and its card on the Sources page, where its state, key and terms are (ruling 1), linked only for them (`byAdmin`, m-4); each says what happens to
 * the record in its own words (m-7), and then, as a record read again unchanged queues no check, to check eligibility again (m-1); SAM.gov's sync asks for
 * active listings only (I-1). Fix round 5 (review-fix4.md I-A): a listing our reader could not read names an owner or admin, who asks the platform team
 * (no page here fixes it); the next run, which says whether the grant is listed, names no one.
 */
export function recordStep(f: Next, read: RecordRead | null, links: { grant: string; application: string; sources: string }, byAdmin = true): CheckNeed | null {
  if (f.kind !== "source" || f.action !== SOURCE_ACTION.stale || !read) return null;
  const sources = (key: string) => (byAdmin ? { label: SOURCES_LABEL, href: `${links.sources}#source-${key}-heading` } : null);
  const seeTo = `Next: ${byAdmin ? "See" : "An owner or admin sees"} to the source on the Sources page, where its state, key and terms are.`;
  switch (read.kind) {
    case "stopped":
      return { title: RECORD_STOPPED, who: "owner_or_admin", action: sources(read.key), then: RECORD_THEN,
        words: `${read.source} has not been read ${read.since === null ? "yet" : `since ${read.since}`}, so the grant's record is not read again by itself. ${seeTo}` };
    case "unread": // fix round 6 (brief ruling 6): a run that did not list it says how many listings it had without an id, so the platform team sees the gap
      return { title: RECORD_UNREAD, who: "owner_or_admin", action: null, then: RECORD_THEN,
        words: `${read.nameless === null ? `We could not read this grant's listing on ${read.source}`
          : `The last ${read.source} sync did not list this grant but had ${plural(read.nameless, "listing")} without an id, so whether it still lists the grant is not known`}. Next: ${byAdmin ? "Ask" : "An owner or admin asks"} the platform team to fix the ${read.source} reader.` };
    case "reading":
      return { title: RECORD_READING, who: null, action: null, then: RECORD_THEN,
        words: `The grant's record is being read again from ${read.source} by itself. ${read.at ? `It is asked for again at ${read.at}` : "It takes about a minute"}: open this page again then.` };
    case "next":
      return { title: RECORD_READING, who: null, action: null, then: RECORD_THEN, words: `Whether ${read.source} still lists this grant is known after its next daily sync, within a day.` };
    case "gone":
      return { title: RECORD_GONE, only: true, who: "owner_or_admin", action: { label: WITHDRAW_LABEL, href: links.application },
        words: `${read.source} no longer lists this grant${read.key === "sam_listings" ? " as active" : ""}, so its record cannot be verified. Withdraw the application and tell the client.` };
    case "page":
      return read.after === null ? null : { who: "you", action: { label: f.action, href: links.grant }, then: RECORD_THEN,
        words: `${read.source} could not give the grant's record when it was last asked. Next: Open the grant's page after ${read.after}: it is read again then.` };
  }
}

function need(f: CheckedFinding, waits: boolean, factKey: string | null, links: Links & { application: string }, read: RecordRead | null, reviewState: string | null,
  byAdmin: boolean): CheckNeed {
  const way = findingWay(f, links, factKey, reviewState, byAdmin);
  const href = way?.href && (way.href.startsWith("#") ? `${links.application}${way.href}` : way.href);
  const text = clip(plainText(f.requirement_text));
  const waiting = judgementWaits(f, waits, href!);
  if (waiting) return { ...waiting, words: `${text}: ${JUDGEMENT_WAITS}` };
  const stale = recordStep(f, read, links, byAdmin);
  if (stale) return stale;
  const what = f.missing ? `${f.missing} is missing` : f.outcome === "met" ? "the rule is not approved yet" : "not settled yet";
  return {
    words: `${text}: ${what}.${f.action ? ` Next: ${(way?.whole ? way.label : f.action).replace(/\.$/, "")}.` : ""}`, // as unsettledWords (status.ts)
    who: findingWho(f, reviewState, waits),
    action: !way ? { label: SEE_FINDINGS, href: `${links.application}#findings-heading` } : href ? { label: way.label, href } : null,
    ...(f.kind === "source" && f.action === SOURCE_ACTION.stale ? { then: RECORD_THEN } : {}), // review-fix3.md m-1: as recordStep's
  };
}

/**
 * The first thing each guide step has to settle of the latest check's findings, in their order: a missing fact (profile), a finding that rests on a fact
 * or judgement not confirmed (documents), anything else that holds the decision (eligibility). The first two are the guide's own counts
 * (missingFactKeys, unconfirmedRuleFacts). `unconfirmed`: the facts not confirmed now; `judgementsWaiting`: the rules with a judgement that waits for an
 * owner or admin; `keys`: each fact's question; `read`, what reads the grant's record again, and `reviewState`, a staff record's review (fix round 3);
 * `byAdmin`, the viewer is an owner or admin, who alone open the Review and Sources pages (review-fix3.md m-4; writing-check.ts reads it from the database).
 * A grant its source no longer lists leaves only Withdraw.
 */
export function checkNeeds(findings: readonly CheckedFinding[],
  o: { unconfirmed: ReadonlySet<number>; judgementsWaiting: ReadonlySet<number>; keys: ReadonlyMap<number, string | null>; read?: RecordRead | null; reviewState?: string | null;
    byAdmin?: boolean },
  links: Links & { application: string }): NonNullable<GuideSnapshot["check"]>["needs"] {
  const needs: NonNullable<GuideSnapshot["check"]>["needs"] = {};
  for (const f of findings) {
    const step = f.outcome === "unknown" && f.fact_id === null && keyOfLabel(f.missing) !== null ? "profile"
      : f.fact_id !== null && o.unconfirmed.has(f.fact_id) ? "documents"
      : holds(f) ? "eligibility" : null;
    if (step) {
      const n = need(f, f.requirement_id !== null && o.judgementsWaiting.has(f.requirement_id), f.fact_id === null ? null : (o.keys.get(f.fact_id) ?? null), links,
        o.read ?? null, o.reviewState ?? null, o.byAdmin ?? true);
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
