import "server-only";
import type { Supabase } from "@/lib/actions/common";
import { allRows, row, rows } from "@/lib/data/load";
import { localDate } from "@/lib/time";
import { ENGINE_FACT_COLUMNS, ENGINE_RECORD_COLUMNS, type EngineRecord, evaluate, type RequirementRow, REVIEW_COLUMNS, RULE_COLUMNS } from "./check-service";
import { checkNeeds, findingsSignature } from "./findings";
import { beingWritten, type GuideSnapshot } from "./guide/steps";
import { buildJudgements, buildProfile, type JudgementRow } from "./profile";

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
 * shortcut: one set of reads per application that is written and not Eligible (a handful at a time); read them in chunks if a list ever holds many.
 */
export async function writingChecks(supabase: Supabase, client: { agency_id: number; timezone: string }, apps: readonly CheckedApp[], now: Date)
  : Promise<Map<number, NonNullable<GuideSnapshot["check"]>>> {
  const asked = apps.filter(asksCheck);
  if (asked.length === 0) return new Map();
  const waiting = new Set(rows(await supabase.rpc("grant_rechecks_waiting", { p_application_ids: asked.map((a) => a.snapshot.applicationId) }), "load the checks that wait"));
  return new Map(await Promise.all(asked.map(async ({ snapshot: s, latestCheckId }) => {
    const queued = waiting.has(s.applicationId);
    const latest = queued || s.decision === "eligible" || latestCheckId === null ? { outdated: false, needs: {} } : await latestCheck(supabase, client, s, latestCheckId, now);
    return [s.applicationId, { queued, ...latest }] as const;
  })));
}

async function latestCheck(supabase: Supabase, client: { agency_id: number; timezone: string }, s: GuideSnapshot, checkId: number, now: Date)
  : Promise<Pick<NonNullable<GuideSnapshot["check"]>, "outdated" | "needs">> {
  const [check, findings, record, rules, reviews, facts] = await Promise.all([
    supabase.from("grant_eligibility_checks").select("decision").eq("id", checkId).maybeSingle().then((r) => row(r, "load the latest check")),
    allRows((from, to) => supabase.from("grant_eligibility_findings").select("id, requirement_id, kind, outcome, severity, requirement_text, fact_id, missing, action, cause")
      .eq("check_id", checkId).eq("workspace_id", s.workspaceId).order("id").range(from, to), "load the findings"),
    supabase.from("grant_opportunities").select(ENGINE_RECORD_COLUMNS).eq("id", s.opportunityId).maybeSingle().then((r) => row(r, "load the grant")),
    allRows((from, to) => supabase.from("grant_requirements").select(RULE_COLUMNS).eq("opportunity_id", s.opportunityId).neq("review_state", "rejected")
      .or(`owner_agency_id.is.null,owner_agency_id.eq.${client.agency_id}`).order("id").range(from, to), "load the grant's rules"),
    allRows((from, to) => supabase.from("grant_requirement_reviews").select(REVIEW_COLUMNS).eq("opportunity_id", s.opportunityId).eq("owner_agency_id", client.agency_id)
      .order("reviewed_at", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).range(from, to), "load the requirement reviews"),
    allRows((from, to) => supabase.from("grant_facts").select(ENGINE_FACT_COLUMNS).eq("workspace_id", s.workspaceId).order("id").range(from, to), "load the grant facts"),
  ]);
  if (!check || !record) return { outdated: false, needs: {} };
  const today = localDate(now, client.timezone);
  const known = facts as JudgementRow[];
  // who confirmed a judgement is in a finding's explanation only, which is not compared (T23-e)
  const { result } = evaluate(record as unknown as EngineRecord, rules as RequirementRow[], reviews, buildProfile(known, today), today, now, buildJudgements(known, () => null, today));
  const superseded = new Set(known.map((f) => f.supersedes_id));
  const unconfirmed = known.filter((f) => f.state === "unconfirmed" && !superseded.has(f.id));
  const links = { workspace: `/clients/${s.clientId}/grants/customers/${s.workspaceId}`, requirements: `/clients/${s.clientId}/grants/${s.opportunityId}/requirements`, application: s.base };
  return {
    outdated: result.decision !== check.decision || findingsSignature(result.findings) !== findingsSignature(findings),
    needs: checkNeeds(findings, { unconfirmed: new Set(unconfirmed.map((f) => f.id)), judgementsWaiting: new Set(unconfirmed.flatMap((f) => f.requirement_id ?? [])),
      keys: new Map(known.map((f) => [f.id, f.field_key])) }, links),
  };
}
