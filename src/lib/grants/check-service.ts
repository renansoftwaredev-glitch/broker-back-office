import "server-only";
// Grant intelligence Task 20 (spec §4.5, §7.1, §9.4, §9.6; R2, R3; rulings T13-l, T19): one eligibility check of an application. runCheck
// reads the application, its record, the rules the agency may use, the agency's requirement review and the workspace's facts as stored
// now; runs the pure engine (checkEligibility), the status (grantStatus) and readiness; and saves it all through grant_check_save (service
// role only, ruling P7), which moves the stage, opens the missing-information task (its words are the database's: ruling T20-b) and tells
// the staff what changed (the database decides those under the application's lock, so concurrent re-checks agree). The pure parts below
// build the engine's input and the "What changed" words. Task 42d (ruling T42b-a): each finding is saved with the engine's cause of its unknown
// outcome (findingCauses), so the brief can tell the agency's own gaps from the client's.
// Logs and errors hold codes and ids only.
import type { Supabase } from "@/lib/actions/common";
import { allRows, one } from "@/lib/data/load";
import type { Json } from "@/lib/database.types";
import { localDate } from "@/lib/time";
import { emailsById } from "@/lib/team/users";
import {
  checkEligibility, compare, type CompareContext, type Comparison, eligibilityTooLong, type EligibilityInput, type EligibilityResult, ENGINE_VERSION, type Finding,
  type Judgement, type NvReason, type Requirement, type ReviewSummary,
} from "./eligibility";
import type { FactKey } from "./facts";
import { type Admin, JobError } from "./jobs/queue";
import { buildJudgements, buildProfile, type JudgementRow, type ProfileEntry } from "./profile";
import { grantStatus, readiness, type StatusInput } from "./status";
import { dateWords } from "./time";

export const CHECK_TRIGGERS = ["manual", "fact_change", "opportunity_change", "fact_expired", "review_approved", "scheduled"] as const; // scheduled: the daily re-check (F-A4)
export type CheckTrigger = (typeof CHECK_TRIGGERS)[number];

export type RequirementRow = Omit<Requirement, "approved" | "kind" | "severity"> & {
  kind: string; severity: string; origin: string; review_state: string; approved_hash: string | null;
};
export type ReviewRow = {
  id: number; content_hash: string; sources_read: unknown; missing_sources: unknown; eligibility_text_resolved: boolean; outcome: string;
  approved_at: string | null; deadline_at?: string | null; deadline_tz?: string | null;
};
type RecordSources = { content_hash: string; additional_info_url: string | null; attachments: unknown };
// The record as the engine reads it: its status fields (StatusInput's), its sources and its eligibility text and codes.
export type EngineRecord = RecordSources & { official_url: string; eligibility_text: string | null; applicant_codes: string[] };

/**
 * The rules the engine is given. Rejected ones are left out; `approved` holds only for a rule approved for this version of the record: a
 * source-field rule is rebuilt for each version, a staff rule approved for an older one counts as pending (T13-l).
 */
export function engineRequirements(rows: readonly RequirementRow[], contentHash: string): Requirement[] {
  return rows
    .filter((r) => r.review_state !== "rejected")
    .map(({ origin, review_state, approved_hash, ...r }) => ({
      ...r,
      kind: r.kind as Requirement["kind"],
      severity: r.severity === "adjustable" ? "adjustable" : "hard",
      approved: review_state === "approved" && (origin === "source_field" || approved_hash === contentHash),
    }));
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const field = (value: unknown, key: string): string | null => {
  const v = value !== null && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
};

/**
 * The review as the engine reads it. missingSources: the documents the review lists as missing, plus every attachment and linked page of
 * the record it neither read nor listed (by its URL, or a missing one by its name). One with no URL is never read, so it counts (T19).
 */
export function reviewSummary(review: ReviewRow | null, record: RecordSources): ReviewSummary | null {
  if (!review) return null;
  const read = new Set(list(review.sources_read).map((s) => field(s, "url")));
  const missing = list(review.missing_sources);
  const listed = new Set(missing.flatMap((s) => [field(s, "url"), field(s, "name")]).filter(Boolean));
  const sources = [...list(record.attachments).map((a) => ({ url: field(a, "url"), name: field(a, "name") })), ...(record.additional_info_url ? [{ url: record.additional_info_url, name: null }] : [])];
  const unread = sources.filter((s) => s.url === null || !(read.has(s.url) || listed.has(s.url) || (s.name !== null && listed.has(s.name)))).length;
  return {
    approved: review.approved_at !== null,
    complete: review.outcome === "complete",
    missingSources: missing.length + unread,
    textResolved: review.eligibility_text_resolved,
    hashMatches: review.content_hash === record.content_hash,
  };
}

const FIELD_WORDS: Record<string, string> = {
  close_at: "closing time", close_tz: "closing time", close_time_basis: "closing time", applicant_codes: "eligible applicant types",
  award_floor_cents: "award range", award_ceiling_cents: "award range", data_origin: "data source",
};
const and = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/**
 * The "What changed" words of a re-check's notice (spec §9.6). For a record change, `change` is what the sync recorded since the previous
 * check (the caller reads only those; none: the record changed in some other way, such as its review): the fields, the source and the day.
 */
export function whatChanged(trigger: CheckTrigger, change: { fields: string[]; detected_at: string; source: string } | null): string {
  if (trigger === "opportunity_change" && change && change.fields.length > 0) {
    const fields = [...new Set(change.fields.map((f) => FIELD_WORDS[f] ?? f.replace(/_cents$/, "").replaceAll("_", " ")))];
    return `${change.source} changed the ${and(fields)} on ${dateWords(change.detected_at.slice(0, 10))}`;
  }
  return {
    manual: "the check was run again",
    fact_change: "the customer's facts changed",
    fact_expired: "a customer fact expired",
    review_approved: "the grant's eligibility rules were reviewed", // a review approved, or a staff rule approved or rejected (M-3)
    opportunity_change: "the grant's record changed",
    scheduled: "the daily re-check ran on the data as it stands now", // time alone: a record gone stale, a close day reached (F-A4)
  }[trigger];
}

/**
 * One record checked for one customer, built the same way for a stored check (runCheck) and for Find grants (bulk.ts, ruling T23-a): the
 * agency's review of this version, else its newest (which the engine reads as void); the status with the funder's deadline from that
 * review when it is approved for this version; and the engine's decision. `reviews` are the agency's, newest first; `judgements` the
 * workspace's staff judgements of `other` rules, by requirement id (ruling T23-e).
 */
export function evaluate(record: EngineRecord, rules: readonly RequirementRow[], reviews: readonly ReviewRow[], profile: Map<FactKey, ProfileEntry>, today: string, now: Date,
  judgements: ReadonlyMap<number, Judgement>) {
  const review = reviews.find((r) => r.content_hash === record.content_hash) ?? reviews[0] ?? null;
  const current = review && review.content_hash === record.content_hash && review.approved_at !== null ? review : null;
  const reviewed = current?.deadline_at && current.deadline_tz ? { at: current.deadline_at, tz: current.deadline_tz } : null;
  const statusInput = { ...record, reviewed_deadline: reviewed } as unknown as StatusInput; // the table's checks hold these unions
  const status = grantStatus(statusInput, now);
  const input: EligibilityInput = {
    requirements: engineRequirements(rules, record.content_hash), profile, status, review: reviewSummary(review, record), today, judgements,
    record: { official_url: record.official_url, eligibility_text: record.eligibility_text, applicant_codes: record.applicant_codes },
  };
  return { review, statusInput, status, input, result: checkEligibility(input) };
}

// TWIN of the engine (ruling G3C-f): ruleComparisons and findingCauses copy checkEligibility's compare context (decide.ts:21-25, :81) and the
// reason each of its notes adds (decide.ts:31-78), because the engine is never changed in Phase 3. The guard is the benchmark sweep in
// tests/unit/grants/benchmark.test.ts ("gives each finding the engine's own cause..."): it fails when a rule finding's words differ from
// ruleComparisons' or when the causes stop adding up to exactly the engine's reasons, on every benchmark case. When a later phase may change
// the engine, export these rules from decide.ts and delete this copy (carried to the final review and the merge notes).

/** Each rule's comparison as checkEligibility makes it (the engine's own compare on its context), by requirement id. */
export function ruleComparisons(input: EligibilityInput): Map<number, Comparison> {
  const requirements = [...input.requirements].sort((a, b) => a.id - b.id);
  const ctx: CompareContext = {
    profile: input.profile, today: input.today.slice(0, 10), requirements, recordCodes: input.record.applicant_codes, judgements: input.judgements,
    // as checkEligibility reads it: a review of this version that resolved the text, never a cut copy
    textResolved: input.review !== null && input.review.hashMatches && input.review.textResolved && !eligibilityTooLong(input.record.eligibility_text),
  };
  return new Map(requirements.map((r) => [r.id, compare(r, ctx)]));
}

/**
 * Task 42d (ruling T42b-a): the engine's cause of each finding's unknown outcome (its NvReason), null for a decided one, in the findings'
 * order. A rule's is the one its comparison gives (ruleComparisons); each of the check's notes on the grant carries one reason (decide.ts): the
 * rules not reviewed (a review note with no missing words) or documents not read (one with them), the text not turned into rules, the record
 * not verified, and who may apply not recorded (words) or built from no codes (none). A twin of the engine: see above.
 */
export function findingCauses(input: EligibilityInput, findings: readonly Finding[]): (NvReason | null)[] {
  const rules = ruleComparisons(input);
  return findings.map((f) => {
    if (f.outcome !== "unknown") return null;
    if (f.requirement_id !== null) {
      const c = rules.get(f.requirement_id);
      return c?.outcome === "unknown" ? c.cause : null;
    }
    if (f.kind === "review") return f.missing === null ? "not_reviewed" : "missing_documents";
    if (f.kind === "eligibility_text") return "text_unresolved";
    if (f.kind === "source") return "source_stale";
    if (f.kind === "applicant_type") return f.missing === null ? "source_stale" : "text_unresolved";
    return null;
  });
}

// the record's columns the engine reads (staff cannot read grant_sources: T13-j, so runCheck alone, on the service role, adds its name)
export const ENGINE_RECORD_COLUMNS = "id, source_key, record_type, source_status, data_origin, title, official_url, additional_info_url, eligibility_text, applicant_codes, attachments, content_hash, close_date, close_at, close_tz, close_time_basis, rolling, archive_date, last_verified_at, review_state, recheck_due";
const RECORD_COLUMNS = `${ENGINE_RECORD_COLUMNS}, grant_sources(name)` as const;
export const RULE_COLUMNS = "id, kind, rule, requirement_text, citation_url, citation_section, severity, origin, review_state, approved_hash";
export const REVIEW_COLUMNS = "id, content_hash, sources_read, missing_sources, eligibility_text_resolved, outcome, approved_at, deadline_at, deadline_tz";
// a workspace's facts as the engine reads them: the profile's columns, a staff judgement's requirement, note and confirmation (T23-e), and
// when each was confirmed or rejected, which dates a judgement against the facts (fix wave A, F-A6)
export const ENGINE_FACT_COLUMNS = "id, field_key, value, state, created_at, valid_until, supersedes_id, requirement_id, claim, confirmed_by, confirm_note, confirmed_at, rejected_at";

type Result<T> = { data: T | null; error: { code?: string } | null };
function maybe<T>(result: Result<T>, what: string): T | null {
  if (result.error) throw new Error(`Could not ${what} (database error ${result.error.code ?? "unknown"})`);
  return result.data;
}
function got<T>(result: Result<T>, what: string): T {
  const data = maybe(result, what);
  if (data === null) throw new Error(`Could not ${what} (database error none)`);
  return data;
}

/** The agency's requirement reviews of a grant as a check reads them: the newest 20 (fix round 2, M-i: the pages' "could answer differently" reads these
 *  too, so it compares like with like). */
export function loadCheckReviews(db: Admin | Supabase, opportunityId: number, agencyId: number) {
  return db.from("grant_requirement_reviews").select(REVIEW_COLUMNS).eq("opportunity_id", opportunityId).eq("owner_agency_id", agencyId)
    .order("reviewed_at", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).limit(20).then((r) => got(r, "read the requirement reviews"));
}

// What the sync recorded on the record since the application's previous check read its data, newest first (the first check: everything).
async function changesSince(db: Admin | Supabase, opportunityId: number, previousCheckId: number | null): Promise<{ fields: string[]; detected_at: string }[]> {
  let query = db.from("grant_opportunity_changes").select("fields, detected_at").eq("opportunity_id", opportunityId);
  if (previousCheckId !== null) {
    const { data: previous, error } = await db.from("grant_eligibility_checks").select("checked_at").eq("id", previousCheckId).maybeSingle();
    if (error) throw new Error(`Could not read the previous check (database error ${error.code ?? "unknown"})`);
    if (previous) query = query.gt("detected_at", previous.checked_at);
  }
  return got(await query.order("detected_at", { ascending: false }).order("id", { ascending: false }).limit(50), "read the record's changes");
}

/**
 * Checks one application on the data as stored now and saves the check (see the top of this file). `actor` is the person who asked (null:
 * the worker's re-check). Saving needs the service role: callers authorize the person first, then pass the service-role client.
 * Ruling T23-c (R3): an application whose grant is certainly closed is never checked again; grant_check_save refuses it (GR006, its own
 * rule), and the result is { checkId: null, decision: null }, with nothing saved.
 */
export async function runCheck(db: Admin, applicationId: number, trigger: CheckTrigger, actor: string | null): Promise<{ checkId: number | null; decision: EligibilityResult["decision"] | null }> {
  const now = new Date(); // when this check reads its data: a check that read earlier and saves later never replaces it
  const { data: app, error } = await db.from("grant_applications").select("id, client_id, workspace_id, opportunity_id, prep_days, latest_check_id").eq("id", applicationId).maybeSingle();
  if (error) throw new Error(`Could not read the grant application (database error ${error.code ?? "unknown"})`);
  if (!app) throw new JobError("application_not_found", false);
  const [client, record] = await Promise.all([
    db.from("clients").select("agency_id, timezone").eq("id", app.client_id).single().then((r) => got(r, "read the client")),
    db.from("grant_opportunities").select(RECORD_COLUMNS).eq("id", app.opportunity_id).single().then((r) => got(r, "read the grant record")),
  ]);
  const [rules, reviews, facts, changes] = await Promise.all([
    db.from("grant_requirements").select(RULE_COLUMNS).eq("opportunity_id", record.id).neq("review_state", "rejected")
      .or(`owner_agency_id.is.null,owner_agency_id.eq.${client.agency_id}`).order("id").then((r) => got(r, "read the grant's rules")),
    loadCheckReviews(db, record.id, client.agency_id),
    allRows((from, to) => db.from("grant_facts").select(ENGINE_FACT_COLUMNS).eq("workspace_id", app.workspace_id).order("id").range(from, to), "load the grant facts"),
    trigger === "opportunity_change" ? changesSince(db, record.id, app.latest_check_id) : [],
  ]);

  const today = localDate(now, client.timezone);
  const profile = buildProfile(facts as JudgementRow[], today);
  // who confirmed each judgement, as its explanation says (T23-e); the service role reads the emails
  const emails = await emailsById(db, (facts as JudgementRow[]).flatMap((f) => (f.requirement_id !== null && f.confirmed_by ? [f.confirmed_by] : [])));
  const judgements = buildJudgements(facts as JudgementRow[], (id) => emails.get(id) ?? null, today);
  const { review, statusInput, status, input, result } = evaluate(record, rules as RequirementRow[], reviews, profile, today, now, judgements);
  const causes = findingCauses(input, result.findings);
  const ready = readiness(statusInput, app.prep_days, now);
  const source = one(record.grant_sources)?.name ?? "The source";

  const p = {
    decision: result.decision, reasons: result.reasons, opportunity_status: status.shown, readiness: ready.level, days_left: ready.daysLeft,
    // the review relied on: only one of this version (another version's is void)
    requirement_review_id: review?.content_hash === record.content_hash ? review.id : null,
    opportunity_hash: record.content_hash, engine_version: ENGINE_VERSION, trigger, checked_by: actor, checked_at: now.toISOString(),
    facts_used: [
      ...[...profile.values()].map((f) => ({ fact_id: f.factId, key: f.key, state: f.confirmed ? "confirmed" : "unconfirmed", value: f.value })),
      ...[...judgements].map(([requirementId, j]) => ({ fact_id: j.factId, key: null, requirement_id: requirementId, state: j.stale ? "stale" : j.confirmed ? "confirmed" : "unconfirmed", value: { outcome: j.outcome } })),
    ],
    findings: result.findings.map((f, n) => ({ ...f, cause: causes[n] })),
    what_changed: whatChanged(trigger, changes.length > 0 ? { fields: changes.flatMap((c) => c.fields), detected_at: changes[0]!.detected_at, source } : null),
  };
  const saved = await db.rpc("grant_check_save", { p_application_id: app.id, p: p as unknown as Json });
  if (saved.error?.code === "GR006") return { checkId: null, decision: null };
  return { checkId: got(saved, "save the eligibility check"), decision: result.decision };
}
