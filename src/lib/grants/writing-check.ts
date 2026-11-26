import "server-only";
import { cache } from "react";
import type { Supabase } from "@/lib/actions/common";
import { allRows, row, rows } from "@/lib/data/load";
import { formatDateTime } from "@/lib/format";
import { localDate } from "@/lib/time";
import { ENGINE_FACT_COLUMNS, ENGINE_RECORD_COLUMNS, type EngineRecord, evaluate, loadCheckReviews, type RequirementRow, RULE_COLUMNS } from "./check-service";
import { checkNeeds, findingsSignature, type RecordRead } from "./findings";
import { beingWritten, type GuideSnapshot } from "./guide/steps";
import { buildJudgements, buildProfile, type JudgementRow } from "./profile";
import { DETAIL_MAX_AGE_HOURS, sourceName } from "./search";

// Phase 5 bridge B6 (fix round 1, I2): the eligibility check of an application being written, as the guide reads it (GuideSnapshot.check), through the
// caller's row-level security.

type CheckedApp = { snapshot: GuideSnapshot; latestCheckId: number | null };
/** Whether the guide asks about the application's check (bridge B6, fix round 1, I2): written on the platform, live, its grant not certainly closed, and
 *  its next step rests on the check: not Eligible, or a brief to build again (GR058). */
const asksCheck = ({ snapshot: s }: CheckedApp) => beingWritten(s) && !s.testData && !s.closed
  && (s.decision !== "eligible" || s.brief.state === "stale" || (s.brief.state === "approved" && s.brief.recommendation === "investigate"));

/**
 * The checks of applications being written, by application id, for the ones the guide asks about (asksCheck): which have one queued or running
 * (grant_rechecks_waiting, as GR058 reads it); and, for a decision that is not Eligible with none waiting, whether the engine would answer differently on
 * the data as it is now (evaluate, read as runCheck reads it, under the caller's row-level security) and what the latest check lists for a person.
 * One set of reads and one engine run per such application and check in a page render, whoever asks (sharedLatest).
 * shortcut: one set of reads per such application on a list (a handful at a time); read them in chunks if a list ever holds many.
 */
export async function writingChecks(supabase: Supabase, client: { agency_id: number; timezone: string }, apps: readonly CheckedApp[], now: Date)
  : Promise<Map<number, NonNullable<GuideSnapshot["check"]>>> {
  const asked = apps.filter(asksCheck);
  if (asked.length === 0) return new Map();
  const waiting = new Set(rows(await supabase.rpc("grant_rechecks_waiting", { p_application_ids: asked.map((a) => a.snapshot.applicationId) }), "load the checks that wait"));
  return new Map(await Promise.all(asked.map(async ({ snapshot: s, latestCheckId }) => {
    const queued = waiting.has(s.applicationId);
    const latest = queued || s.decision === "eligible" || latestCheckId === null ? { outdated: false, needs: {} } : await sharedLatest(supabase, client, s, latestCheckId, now);
    return [s.applicationId, { queued, ...latest }] as const;
  })));
}

// Fix round 2 (M-h): the page's guide, the research's currency (packetIsCurrent) and Phase 3's packet each read the guide, so the engine would run once for
// each. React's cache is the render's own: the runs of a render, by the caller's client, so a run is shared within one render and one session only; outside
// a render it is new each time, and each call runs.
const runs = cache(() => new Map<Supabase, Map<string, ReturnType<typeof latestCheck>>>());
function sharedLatest(supabase: Supabase, client: { agency_id: number; timezone: string }, s: GuideSnapshot, checkId: number, now: Date) {
  const byClient = runs();
  const memo = byClient.get(supabase) ?? byClient.set(supabase, new Map()).get(supabase)!;
  const key = `${s.applicationId}:${checkId}`;
  let run = memo.get(key);
  if (!run) memo.set(key, (run = latestCheck(supabase, client, s, checkId, now)));
  return run;
}

async function latestCheck(supabase: Supabase, client: { agency_id: number; timezone: string }, s: GuideSnapshot, checkId: number, now: Date)
  : Promise<Pick<NonNullable<GuideSnapshot["check"]>, "outdated" | "needs">> {
  const [check, findings, record, rules, reviews, facts, reads] = await Promise.all([
    supabase.from("grant_eligibility_checks").select("decision").eq("id", checkId).maybeSingle().then((r) => row(r, "load the latest check")),
    allRows((from, to) => supabase.from("grant_eligibility_findings").select("id, requirement_id, kind, outcome, severity, requirement_text, fact_id, missing, action, cause")
      .eq("check_id", checkId).eq("workspace_id", s.workspaceId).order("id").range(from, to), "load the findings"),
    supabase.from("grant_opportunities").select(ENGINE_RECORD_COLUMNS).eq("id", s.opportunityId).maybeSingle().then((r) => row(r, "load the grant")),
    allRows((from, to) => supabase.from("grant_requirements").select(RULE_COLUMNS).eq("opportunity_id", s.opportunityId).neq("review_state", "rejected")
      .or(`owner_agency_id.is.null,owner_agency_id.eq.${client.agency_id}`).order("id").range(from, to), "load the grant's rules"),
    loadCheckReviews(supabase, s.opportunityId, client.agency_id), // as runCheck reads them (M-i)
    allRows((from, to) => supabase.from("grant_facts").select(ENGINE_FACT_COLUMNS).eq("workspace_id", s.workspaceId).order("id").range(from, to), "load the grant facts"),
    supabase.rpc("grant_record_reads", { p_application_ids: [s.applicationId] }).then((r) => rows(r, "load what reads the grant's record")), // fix round 3 (I-A)
  ]);
  if (!check || !record) return { outdated: false, needs: {} };
  const today = localDate(now, client.timezone);
  const known = facts as JudgementRow[];
  // who confirmed a judgement is in a finding's explanation only, which is not compared (T23-e)
  const { result } = evaluate(record as unknown as EngineRecord, rules as RequirementRow[], reviews, buildProfile(known, today), today, now, buildJudgements(known, () => null, today));
  const superseded = new Set(known.map((f) => f.supersedes_id));
  const unconfirmed = known.filter((f) => f.state === "unconfirmed" && !superseded.has(f.id));
  const grant = `/clients/${s.clientId}/grants/${s.opportunityId}`;
  const links = { workspace: `/clients/${s.clientId}/grants/customers/${s.workspaceId}`, requirements: `${grant}/requirements`, grant, application: s.base,
    review: `/clients/${s.clientId}/grants/review`, check: `/clients/${s.clientId}/grants/programs/grant/${s.opportunityId}` };
  return {
    outdated: result.decision !== check.decision || findingsSignature(result.findings) !== findingsSignature(findings),
    needs: checkNeeds(findings, { unconfirmed: new Set(unconfirmed.map((f) => f.id)), judgementsWaiting: new Set(unconfirmed.flatMap((f) => f.requirement_id ?? [])),
      keys: new Map(known.map((f) => [f.id, f.field_key])), read: recordRead(record, reads[0] ?? null, now, client.timezone), reviewState: record.review_state }, links),
  };
}

/**
 * Fix round 3 (I-A): what reads the grant's record again (findings.ts RecordRead), from grant_record_reads: a detail read that waits or runs (with when it
 * is asked for again after a try the source did not answer); a source that no longer gives it; a Grants.gov record, read again when the grant's page opens
 * (queueDetailFetch: once in DETAIL_MAX_AGE_HOURS, so after then when one was asked for since); a record of another source, by its daily sync. None for a
 * staff record, which no source reads.
 */
function recordRead(r: { source_key: string }, read: { read_after: string | null; asked_at: string | null; gone: boolean } | null, now: Date, timeZone: string): RecordRead | null {
  if (!read || r.source_key === "staff") return null;
  const source = sourceName(r.source_key);
  if (read.read_after !== null) return { source, kind: "reading", at: Date.parse(read.read_after) > now.getTime() ? formatDateTime(read.read_after, timeZone) : null };
  if (read.gone) return { source, kind: "gone" };
  if (r.source_key !== "grants_gov") return { source, kind: "daily" };
  const again = read.asked_at === null ? Number.NaN : Date.parse(read.asked_at) + DETAIL_MAX_AGE_HOURS * 3_600_000;
  return { source, kind: "page", after: again > now.getTime() ? formatDateTime(new Date(again).toISOString(), timeZone) : null };
}
