// Grant intelligence Task 23a (spec §7.1, §9.5; R1, R2, R3, F2, F4; rulings T21-a, T23-a, T23-b; review 1, Important 1, Minors 1, 2, 4): Find
// grants for one customer. In SQL, through row-level security: the open and upcoming grants (public records and the agency's own, never a
// rejected staff record), funding that is a grant or states no type yet (T21-a), and a close date not yet past, or a later deadline in the
// agency's approved review (F2); the BULK_MAX closing soonest. The SQL narrows further only where the engine itself would say INELIGIBLE
// (codesFilter): applicant codes that exclude the customer's confirmed type, on a record that is certainly verified. Then each runs through
// the engine with the same input as a stored check (check-service evaluate), and the exact status keeps only the open and upcoming ones.
// INELIGIBLE ones are counted and kept apart, with the rules they fail, for Show ineligible (T23-b). Nothing is stored: "Save" starts the
// application (startApplication), which checks it again and saves that check. Fix wave B: the records the codes pre-filter drops are counted
// as ineligible too (`skipped`, Minor 5), and the records with a later reviewed deadline are asked for 200 ids at a time (carry, Task 23a).
import type { Supabase } from "@/lib/actions/common";
import { allRows, one } from "@/lib/data/load";
import { addDays, localDate } from "@/lib/time";
import { ENGINE_FACT_COLUMNS, ENGINE_RECORD_COLUMNS, type EngineRecord, evaluate, REVIEW_COLUMNS, type ReviewRow, RULE_COLUMNS, type RequirementRow } from "./check-service";
import { applicantCodesFor } from "./codes";
import type { Finding, Judgement, NvReason } from "./eligibility";
import type { FactKey } from "./facts";
import { buildJudgements, buildProfile, type JudgementRow, type ProfileEntry } from "./profile";
import { awardWords, deadlineSourceWords, type GrantStatus, plainText } from "./search";

export const BULK_MAX = 500;
const STALE_MS = 72 * 3_600_000; // grantStatus's: API data older than this is never verified

// The NEEDS VERIFICATION reasons as the groups say them: spec §7.1's four words, and the same plain words for the other three.
export const REASON_WORDS: Readonly<Record<NvReason, string>> = {
  not_reviewed: "No known disqualifier; rules not reviewed yet",
  missing_documents: "Official documents the review has not read",
  text_unresolved: "Eligibility text not yet turned into rules",
  missing_facts: "Missing customer facts",
  facts_to_confirm: "Facts to confirm",
  source_stale: "Source out of date",
  rule_pending: "Rules waiting for approval",
};

// A row is listed once, under its first reason in this order (ruling T23-a): a record that is out of date or test data first, so test
// data never sits in a group that reads like a lead (F4); then the customer's own work; "rules not reviewed yet" only once nothing else is
// known, with the review's follow-on reasons (a saved review's missing documents, its text, a pending rule) under it.
export const GROUP_ORDER = ["source_stale", "missing_facts", "facts_to_confirm", "not_reviewed", "missing_documents", "text_unresolved", "rule_pending"] as const satisfies readonly NvReason[];
export type BulkGroup = "eligible" | NvReason;

const BULK_COLUMNS = `${ENGINE_RECORD_COLUMNS}, funder_name, award_floor_cents, award_ceiling_cents, retrieved_at` as const;
export type BulkRecord = EngineRecord & {
  id: number; source_key: string; data_origin: string; title: string; funder_name: string | null; award_floor_cents: number | null;
  award_ceiling_cents: number | null; retrieved_at: string; last_verified_at: string | null; close_date: string | null;
};
export type BulkRow = {
  id: number; title: string; funder: string | null; status: GrantStatus; deadline: string; award: string; reasons: NvReason[];
  sourceKey: string; dataOrigin: string; lastVerifiedAt: string | null; applicationId: number | null;
  failed: Finding[]; // INELIGIBLE: the hard rules not met
};
type BulkData = {
  rules: ReadonlyMap<number, RequirementRow[]>; reviews: ReadonlyMap<number, ReviewRow[]>; profile: Map<FactKey, ProfileEntry>;
  applications: ReadonlyMap<number, { id: number; stage: string }>; judgements: ReadonlyMap<number, Judgement>; today: string; now: Date;
};
type Checked = { groups: Record<BulkGroup, BulkRow[]>; ineligible: number; ineligibleRows: BulkRow[] };
const ID_CHUNK = 200; // record ids per request, so an address stays short (data.ts chunks with it too)
export const chunked = <T>(list: T[]) => Array.from({ length: Math.ceil(list.length / ID_CHUNK) }, (_, i) => list.slice(i * ID_CHUNK, (i + 1) * ID_CHUNK));

/** The pure half of the bulk check: each record decided, then listed in its group, or set apart (and counted) when INELIGIBLE. */
export function groupChecked(records: readonly BulkRecord[], d: BulkData): Checked {
  const groups = Object.fromEntries(["eligible", ...GROUP_ORDER].map((g) => [g, [] as BulkRow[]])) as Record<BulkGroup, BulkRow[]>;
  const ineligibleRows: BulkRow[] = [];
  for (const r of records) {
    const { status, statusInput, result } = evaluate(r, d.rules.get(r.id) ?? [], d.reviews.get(r.id) ?? [], d.profile, d.today, d.now, d.judgements);
    if (status.underlying !== "open" && status.underlying !== "upcoming") continue;
    const row: BulkRow = {
      id: r.id, title: plainText(r.title), funder: r.funder_name ? plainText(r.funder_name) || null : null, status, deadline: deadlineSourceWords(statusInput, r),
      award: awardWords(r.award_floor_cents, r.award_ceiling_cents), reasons: result.reasons, sourceKey: r.source_key, dataOrigin: r.data_origin,
      lastVerifiedAt: r.last_verified_at, applicationId: d.applications.get(r.id)?.id ?? null,
      failed: result.decision === "ineligible" ? result.findings.filter((f) => f.severity === "hard" && f.outcome === "not_met") : [],
    };
    if (result.decision === "ineligible") ineligibleRows.push(row);
    else groups[result.decision === "eligible" ? "eligible" : GROUP_ORDER.find((g) => result.reasons.includes(g)) ?? "not_reviewed"].push(row);
  }
  return { groups, ineligible: ineligibleRows.length, ineligibleRows };
}

/**
 * The one narrowing the SQL may make beyond the status and the date (Minors 1 and 2): a record whose applicant codes leave out the customer's
 * confirmed type, which the engine calls INELIGIBLE only on a record that is verified. So a record is kept when its codes admit the type
 * (with 25 and 99, which send the check to the eligibility text), state none, or when it may not be verified: staff-entered (its codes come
 * with staff rules, pending until approved), test data, never or not lately verified, or with no close date or one around today (the
 * unknown-time window). Null: no narrowing, for an unconfirmed or missing type and for `other`, which the engine never decides by codes
 * (Important 1). Locations are never narrowed on: no rule is built from them.
 */
export function codesFilter(type: ReturnType<typeof applicantCodesFor>, now: Date): string | null {
  const n = narrowing(type, now);
  if (!n) return null;
  return [
    `applicant_codes.ov.{${n.codes}}`, "applicant_codes.eq.{}", "source_key.eq.staff", "data_origin.neq.live", "last_verified_at.is.null",
    `last_verified_at.lt."${n.verifiedSince}"`, "close_date.is.null", `close_date.lte.${n.closesAfter}`,
  ].join(",");
}

// codesFilter's values: the codes that admit the type, and the verified and closing bounds of a record it may drop
function narrowing(type: ReturnType<typeof applicantCodesFor>, now: Date) {
  if (!type?.confirmed || type.codes.some((c) => c === "25" || c === "99")) return null;
  return {
    codes: [...type.codes, "25", "99"].join(","), verifiedSince: new Date(now.getTime() - STALE_MS).toISOString(),
    closesAfter: addDays(localDate(now, "America/New_York"), 2),
  };
}

const byRecord = <T extends { opportunity_id: number }>(found: T[]) => {
  const map = new Map<number, T[]>();
  for (const f of found) map.set(f.opportunity_id, [...(map.get(f.opportunity_id) ?? []), f]);
  return map;
};

// The workspace (through row-level security: one the caller does not reach throws), its client, its profile and its applications.
async function customer(supabase: Supabase, workspaceId: number, now: Date) {
  const { data: workspace, error } = await supabase.from("grant_workspaces").select("id, clients(agency_id, timezone)").eq("id", workspaceId).maybeSingle();
  const client = one(workspace?.clients);
  if (error || !client) throw new Error(`Could not read the grant workspace (database error ${error?.code ?? "none"})`);
  const [facts, applications] = await Promise.all([
    allRows((from, to) => supabase.from("grant_facts").select(ENGINE_FACT_COLUMNS).eq("workspace_id", workspaceId).order("id").range(from, to), "load the grant facts"),
    allRows((from, to) => supabase.from("grant_applications").select("id, opportunity_id, stage").eq("workspace_id", workspaceId).order("id").range(from, to), "load the applications"),
  ]);
  const today = localDate(now, client.timezone);
  return {
    agencyId: client.agency_id, today, profile: buildProfile(facts as JudgementRow[], today), applications: new Map(applications.map((a) => [a.opportunity_id, a])),
    // T23-e: the rows here show a failed rule's words, never an explanation, so who confirmed a judgement is not looked up
    judgements: buildJudgements(facts as JudgementRow[], () => null, today),
  };
}

// The records' rules and the agency's reviews (as runCheck reads them), then the engine on each.
async function checkAll(supabase: Supabase, c: Awaited<ReturnType<typeof customer>>, records: BulkRecord[], now: Date): Promise<Checked> {
  const ids = records.map((r) => r.id);
  const chunks = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, i * 100 + 100)); // short addresses
  const [rules, reviews] = await Promise.all([
    Promise.all(chunks.map((part) => allRows((from, to) => supabase.from("grant_requirements").select(`${RULE_COLUMNS}, opportunity_id`).in("opportunity_id", part).neq("review_state", "rejected")
      .or(`owner_agency_id.is.null,owner_agency_id.eq.${c.agencyId}`).order("id").range(from, to), "load the grants' rules"))),
    Promise.all(chunks.map((part) => allRows((from, to) => supabase.from("grant_requirement_reviews").select(`${REVIEW_COLUMNS}, opportunity_id`).in("opportunity_id", part).eq("owner_agency_id", c.agencyId)
      .order("reviewed_at", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).range(from, to), "load the requirement reviews"))),
  ]);
  return groupChecked(records, {
    rules: byRecord(rules.flat()) as unknown as Map<number, RequirementRow[]>, reviews: byRecord(reviews.flat()), profile: c.profile,
    applications: c.applications, judgements: c.judgements, today: c.today, now,
  });
}

/** Find grants for the workspace (see the top of this file). */
export async function bulkCheck(supabase: Supabase, workspaceId: number, now = new Date()): Promise<Checked & { truncated: boolean; skipped: number }> {
  const c = await customer(supabase, workspaceId, now);
  const day = localDate(now, "America/New_York"); // grantStatus's day for archive dates
  // F2 (Minor 4): a record whose close date passed may still be open by the funder's stated deadline in the agency's approved review
  const reviewed = await allRows((from, to) => supabase.from("grant_requirement_reviews").select("id, opportunity_id").eq("owner_agency_id", c.agencyId)
    .not("approved_at", "is", null).gte("deadline_at", now.toISOString()).order("id").range(from, to), "load the reviewed deadlines");
  const later = [...new Set(reviewed.map((r) => r.opportunity_id))];
  const type = applicantCodesFor(c.profile);
  const codes = codesFilter(type, now);
  const open = <Q extends { or(f: string): Q; eq(c: string, v: string): Q; in(c: string, v: string[]): Q }>(query: Q) =>
    query.or(`owner_agency_id.is.null,owner_agency_id.eq.${c.agencyId}`)
      .eq("record_type", "opportunity")
      .in("source_status", ["posted", "open", "forecasted", "upcoming", "active"]) // active: the California Grants Portal's posted (record_type leaves SAM.gov's out)
      .or(`archive_date.is.null,archive_date.gt.${day}`)
      .or("is_grant.eq.true,instruments.eq.{}")
      .or("review_state.is.null,review_state.neq.rejected");
  const listed = () => {
    const query = open(supabase.from("grant_opportunities").select(BULK_COLUMNS));
    return codes ? query.or(codes) : query;
  };
  const n = narrowing(type, now);
  const [found, dropped] = await Promise.all([
    Promise.all([
      // a deadline passes no later than the day after its close date anywhere in the US
      listed().or(`source_status.in.(forecasted,upcoming),close_date.is.null,close_date.gte.${addDays(day, -1)}`),
      ...chunked(later).map((part) => listed().in("id", part)),
    ].map((query) => query.order("close_date", { ascending: true, nullsFirst: false }).order("id").limit(BULK_MAX + 1))),
    // what codesFilter leaves out: certainly verified, closing after its window, with codes that leave the type out (it passes the date rule)
    n ? open(supabase.from("grant_opportunities").select("id", { count: "exact", head: true })).not("applicant_codes", "ov", `{${n.codes}}`)
      .not("applicant_codes", "eq", "{}").neq("source_key", "staff").eq("data_origin", "live").gte("last_verified_at", n.verifiedSince).gt("close_date", n.closesAfter) : null,
  ]);
  const failed = [...found, ...(dropped ? [dropped] : [])].find((r) => r.error);
  if (failed?.error) throw new Error(`Could not search the grants (database error ${failed.error.code ?? "unknown"})`);
  const byId = new Map(found.flatMap((r) => (r.data ?? []) as unknown as BulkRecord[]).map((r) => [r.id, r]));
  const sorted = [...byId.values()].sort((a, b) => order(a.close_date, b.close_date) || a.id - b.id);
  const skipped = dropped?.count ?? 0;
  const checked = await checkAll(supabase, c, sorted.slice(0, BULK_MAX), now);
  return { ...checked, ineligible: checked.ineligible + skipped, skipped, truncated: sorted.length > BULK_MAX };
}

// close date ascending, none last (as the query orders them)
const order = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1);

/** The same check of the records named, with no narrowing at all: the ground truth the pre-filter is tested against (tests/integration). */
export async function checkRecords(supabase: Supabase, workspaceId: number, ids: number[], now = new Date()): Promise<Checked> {
  const c = await customer(supabase, workspaceId, now);
  const records = await allRows((from, to) => supabase.from("grant_opportunities").select(BULK_COLUMNS).in("id", ids).order("id").range(from, to), "load the grants");
  return checkAll(supabase, c, records as unknown as BulkRecord[], now);
}
