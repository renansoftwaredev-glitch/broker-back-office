import "server-only";
// Grant intelligence Task 20 (spec §4.5, §7.1, §9.4, §9.6; R2, R3; rulings T13-l, T19): one eligibility check of an application. runCheck
// reads the application, its record, the rules the agency may use, the agency's requirement review and the workspace's facts as stored
// now; runs the pure engine (checkEligibility), the status (grantStatus) and readiness; and saves it all through grant_check_save (service
// role only, ruling P7), which moves the stage, opens the missing-information task and tells the staff what changed (the database decides
// those under the application's lock, so concurrent re-checks agree). The pure parts below build the engine's input and the words.
// Logs and errors hold codes and ids only.
import type { Supabase } from "@/lib/actions/common";
import { allRows, one } from "@/lib/data/load";
import type { Json } from "@/lib/database.types";
import { localDate } from "@/lib/time";
import { checkEligibility, ENGINE_VERSION, type EligibilityResult, type Finding, type Requirement, type ReviewSummary } from "./eligibility";
import type { FactRow } from "./facts";
import { type Admin, JobError } from "./jobs/queue";
import { buildProfile } from "./profile";
import { grantStatus, readiness, type StatusInput } from "./status";
import { dateWords } from "./time";

export const CHECK_TRIGGERS = ["manual", "fact_change", "opportunity_change", "fact_expired", "review_approved"] as const;
export type CheckTrigger = (typeof CHECK_TRIGGERS)[number];

type RequirementRow = Omit<Requirement, "approved" | "kind" | "severity"> & {
  kind: string; severity: string; origin: string; review_state: string; approved_hash: string | null;
};
type ReviewRow = {
  id: number; content_hash: string; sources_read: unknown; missing_sources: unknown; eligibility_text_resolved: boolean; outcome: string;
  approved_at: string | null;
};
type RecordSources = { content_hash: string; additional_info_url: string | null; attachments: unknown };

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

const TITLE_MAX = 200; // a task title, as createTask's
const DESCRIPTION_MAX = 4000; // tasks.description

/**
 * The missing-information task (spec §9.4): "Get missing grant information for <title>", and a description listing, once each, what every
 * hard finding that is not met needs (its missing item, or its action with the rule it is for), then the application's link.
 */
export function missingTask(title: string, findings: readonly Finding[], link: string): { title: string; description: string } {
  const head = "Missing information for this grant application:";
  const foot = `Open the application: ${link}`;
  const lines: string[] = [];
  let length = head.length + foot.length + 2;
  for (const f of findings) {
    if (f.severity !== "hard" || f.outcome === "met") continue;
    const text = f.missing ?? (f.action && f.requirement_id !== null ? `${f.action} (${f.requirement_text.slice(0, 120)})` : f.action);
    const line = text ? `- ${text}` : null;
    if (!line || lines.includes(line) || length + line.length + 1 > DESCRIPTION_MAX) continue;
    lines.push(line);
    length += line.length + 1;
  }
  const prefix = "Get missing grant information for ";
  return { title: `${prefix}${title.slice(0, TITLE_MAX - prefix.length)}`, description: [head, ...lines, foot].join("\n") };
}

const FIELD_WORDS: Record<string, string> = {
  close_at: "closing time", close_tz: "closing time", close_time_basis: "closing time", applicant_codes: "eligible applicant types",
  award_floor_cents: "award range", award_ceiling_cents: "award range", data_origin: "data source",
};
const and = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** The "What changed" words of a re-check's notice (spec §9.6); for a record change, the fields it touched, from its source, and the day. */
export function whatChanged(trigger: CheckTrigger, change: { fields: string[]; detected_at: string; source: string } | null): string {
  if (trigger === "opportunity_change" && change && change.fields.length > 0) {
    const fields = [...new Set(change.fields.map((f) => FIELD_WORDS[f] ?? f.replace(/_cents$/, "").replaceAll("_", " ")))];
    return `${change.source} changed the ${and(fields)} on ${dateWords(change.detected_at.slice(0, 10))}`;
  }
  return {
    manual: "the check was run again",
    fact_change: "the customer's facts changed",
    fact_expired: "a customer fact expired",
    review_approved: "the grant's eligibility requirements were reviewed and approved",
    opportunity_change: "the grant's record changed",
  }[trigger];
}

const RECORD_COLUMNS = "id, source_key, record_type, source_status, data_origin, title, official_url, additional_info_url, eligibility_text, applicant_codes, attachments, content_hash, close_date, close_at, close_tz, close_time_basis, rolling, archive_date, last_verified_at, review_state, recheck_due, grant_sources(name)";
const RULE_COLUMNS = "id, kind, rule, requirement_text, citation_url, citation_section, severity, origin, review_state, approved_hash";
const REVIEW_COLUMNS = "id, content_hash, sources_read, missing_sources, eligibility_text_resolved, outcome, approved_at, deadline_at, deadline_tz";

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

/**
 * Checks one application on the data as stored now and saves the check (see the top of this file). `actor` is the person who asked (null:
 * the worker's re-check). Saving needs the service role: callers authorize the person first, then pass the service-role client.
 */
export async function runCheck(db: Admin | Supabase, applicationId: number, trigger: CheckTrigger, actor: string | null): Promise<{ checkId: number; decision: EligibilityResult["decision"] }> {
  const now = new Date(); // when this check reads its data: a check that read earlier and saves later never replaces it
  const { data: app, error } = await db.from("grant_applications").select("id, client_id, workspace_id, opportunity_id, prep_days").eq("id", applicationId).maybeSingle();
  if (error) throw new Error(`Could not read the grant application (database error ${error.code ?? "unknown"})`);
  if (!app) throw new JobError("application_not_found", false);
  const [client, record] = await Promise.all([
    db.from("clients").select("agency_id, timezone").eq("id", app.client_id).single().then((r) => got(r, "read the client")),
    db.from("grant_opportunities").select(RECORD_COLUMNS).eq("id", app.opportunity_id).single().then((r) => got(r, "read the grant record")),
  ]);
  const [rules, reviews, facts, change] = await Promise.all([
    db.from("grant_requirements").select(RULE_COLUMNS).eq("opportunity_id", record.id).neq("review_state", "rejected")
      .or(`owner_agency_id.is.null,owner_agency_id.eq.${client.agency_id}`).order("id").then((r) => got(r, "read the grant's rules")),
    db.from("grant_requirement_reviews").select(REVIEW_COLUMNS).eq("opportunity_id", record.id).eq("owner_agency_id", client.agency_id)
      .order("reviewed_at", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).limit(20).then((r) => got(r, "read the requirement reviews")),
    allRows((from, to) => db.from("grant_facts").select("id, field_key, value, state, created_at, valid_until, supersedes_id").eq("workspace_id", app.workspace_id).order("id").range(from, to), "load the grant facts"),
    trigger === "opportunity_change"
      ? db.from("grant_opportunity_changes").select("fields, detected_at").eq("opportunity_id", record.id).order("id", { ascending: false }).limit(1).maybeSingle().then((r) => maybe(r, "read the record's change"))
      : null,
  ]);

  // the agency's review of this version, else its newest (which the engine reads as void)
  const review = reviews.find((r) => r.content_hash === record.content_hash) ?? reviews[0] ?? null;
  const current = review && review.content_hash === record.content_hash && review.approved_at !== null ? review : null;
  const reviewed = current?.deadline_at && current.deadline_tz ? { at: current.deadline_at, tz: current.deadline_tz } : null;
  const statusInput = { ...record, reviewed_deadline: reviewed } as unknown as StatusInput; // the table's checks hold these unions
  const today = localDate(now, client.timezone);
  const profile = buildProfile(facts as FactRow[], today);
  const status = grantStatus(statusInput, now);
  const result = checkEligibility({
    requirements: engineRequirements(rules as RequirementRow[], record.content_hash), profile, status,
    review: reviewSummary(review, record), today,
    record: { official_url: record.official_url, eligibility_text: record.eligibility_text, applicant_codes: record.applicant_codes },
  });
  const ready = readiness(statusInput, app.prep_days, now);
  const task = missingTask(record.title, result.findings, `/clients/${app.client_id}/grants/applications/${app.id}`);
  const source = one(record.grant_sources)?.name ?? "The source";

  const p = {
    decision: result.decision, reasons: result.reasons, opportunity_status: status.shown, readiness: ready.level, days_left: ready.daysLeft,
    // the review relied on: only one of this version (another version's is void)
    requirement_review_id: review?.content_hash === record.content_hash ? review.id : null,
    opportunity_hash: record.content_hash, engine_version: ENGINE_VERSION, trigger, checked_by: actor, checked_at: now.toISOString(),
    facts_used: [...profile.values()].map((f) => ({ fact_id: f.factId, key: f.key, state: f.confirmed ? "confirmed" : "unconfirmed", value: f.value })),
    findings: result.findings, task_title: task.title, task_description: task.description,
    what_changed: whatChanged(trigger, change ? { ...change, source } : null),
  };
  const checkId = got(await db.rpc("grant_check_save", { p_application_id: app.id, p: p as unknown as Json }), "save the eligibility check");
  return { checkId, decision: result.decision };
}
