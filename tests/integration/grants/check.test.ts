// Grant intelligence Task 20 (spec §4.5, §7.1, §9.4, §9.6; R2, R3) against the local Supabase: staff start an application through its
// action, the check runs the engine on the data as stored and saves it (grant_check_save), a NEEDS VERIFICATION result opens one CRM task on
// the primary contact, and fact changes and review approvals queue re-checks that the worker runs with the production handlers. The record is
// a synthetic live Grants.gov row written through the worker's own upsert (no request leaves the machine) and removed at the end.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
// fix round 1 (M-6): one check can be made to fail, as a database timeout would
const flaky = vi.hoisted(() => ({ fail: false, queue: false }));
vi.mock("@/lib/grants/check-service", async (original) => {
  const real = await original<typeof import("@/lib/grants/check-service")>();
  return {
    ...real,
    runCheck: (...args: Parameters<typeof real.runCheck>) => {
      if (!flaky.fail) return real.runCheck(...args);
      flaky.fail = false;
      return Promise.reject(new Error("Could not save the eligibility check (database error 57014)"));
    },
  };
});

// Task 23a (Task 20 re-review Minor): the re-check of a failed first check can be made to fail to queue too
vi.mock("@/lib/grants/jobs/queue", async (original) => {
  const real = await original<typeof import("@/lib/grants/jobs/queue")>();
  return {
    ...real,
    enqueueGrantJob: (...args: Parameters<typeof real.enqueueGrantJob>) => {
      if (!flaky.queue) return real.enqueueGrantJob(...args);
      flaky.queue = false;
      return Promise.reject(new Error("Could not queue the grant job (database error 57014)"));
    },
  };
});

import type { Json } from "@/lib/database.types";
import { startApplication, withdrawApplication } from "@/lib/actions/grant-applications";
import { assessmentShown, runAssessment } from "@/lib/grants/assess/run";
import { bulkCheck } from "@/lib/grants/bulk";
import { runCheck } from "@/lib/grants/check-service";
import { loadApplication, loadApplications, loadWorkspaces } from "@/lib/grants/data";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { reviewSentences } from "@/lib/grants/sentences";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";

const admin = localAdmin();
const STAMP = `t20-${Date.now()}`;
const TITLE = "Harbor rural business grant";
let fx: Fixture;
let clientId = 0;
let contactId = 0;
let workspaceId = 0;
let owner: Member;
let staff: Member;
let openId = 0;
let closedId = 0;
let retryId = 0;
let nonprofitId = 0;
let unqueuedId = 0;
let factId = 0;
let applicationId = 0;

const as = (member: Member) => (session.client = member.client);
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const application = async () =>
  ok(await admin.from("grant_applications").select("stage, eligibility_decision, latest_check_id, missing_task_id").eq("id", applicationId).single(), "read the application");
const checks = async () =>
  ok(await admin.from("grant_eligibility_checks").select("id, decision, reasons, trigger, checked_at").eq("application_id", applicationId).order("id"), "read the checks");
const openTasks = async () =>
  ok(await admin.from("tasks").select("id, title, contact_id, assignee_user_id, description").eq("client_id", clientId).is("done_at", null).order("id"), "read the tasks");
// our client's re-checks waiting for the worker
const queued = async () =>
  ok(await admin.from("grant_jobs").select("payload, client_id").eq("kind", "recheck").eq("client_id", clientId).eq("status", "queued").order("id"), "read the jobs");
// the worker, with the production handlers, until nothing of ours is due
async function drain() {
  for (let i = 0; i < 10; i++) if ((await runGrantWorker({ admin, handlers: grantJobHandlers })).processed === 0) return;
  throw new Error("the queue never emptied");
}
const record = (sourceId: string, extra: Record<string, unknown>) =>
  admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: sourceId, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity",
      title: TITLE, official_url: `https://grants.gov/search-results-detail/${sourceId}`, instruments: ["grant"], source_status: "posted",
      close_date: inDays(90), close_time_basis: "unknown", applicant_codes: ["22", "23"], eligibility_text: "For-profit businesses may apply.",
      detail: true, // read in full just now: no detail fetch is queued
      ...extra,
    } as Json,
  });

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant check ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: "Harbor Seeds Co" }).select("id").single(), "make the company").id;
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ines", company_id: company }).select("id").single(), "make the contact").id;
  owner = await fx.owner();
  staff = await fx.member("staff", [clientId]);
  workspaceId = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: company, p_primary_contact_id: contactId, p_staff: [staff.id] }), "make the workspace");
  openId = ok(await record(`${STAMP}-open`, {}), "write the open record")[0]!.id;
  closedId = ok(await record(`${STAMP}-closed`, { source_status: "closed" }), "write the closed record")[0]!.id;
  retryId = ok(await record(`${STAMP}-retry`, {}), "write the record whose first check fails")[0]!.id;
  nonprofitId = ok(await record(`${STAMP}-nonprofit`, { applicant_codes: ["12"] }), "write a record for nonprofits only")[0]!.id;
  unqueuedId = ok(await record(`${STAMP}-unqueued`, {}), "write the record whose first check fails and cannot be queued")[0]!.id;
  // the customer said it is an LLC; nobody has confirmed it yet
  factId = ok(await staff.client.rpc("grant_fact_add", { p_workspace_id: workspaceId, p_field_key: "entity_type", p_claim: "An LLC", p_value: "llc", p_source: "staff_entry", p_confirm: false, p_note: null as unknown as string }), "add the fact");
});
afterAll(async () => {
  // Task 31's filing: a stored grant document holds up its client's delete (GR003) when a test stopped before disposing of it
  if (clientId) {
    superuserExec(`do $$ begin perform set_config('app.grant_disposing', 'on', true);
      update public.vault_documents set status = 'disposed', disposed_at = now() where client_id = ${clientId} and status <> 'disposed'; end $$`);
  }
  await fx?.cleanup();
  superuserExec(`delete from public.grant_opportunities where source_key = 'grants_gov' and source_id like '${STAMP}-%'`);
  superuserExec(`delete from public.grant_awards where source_id like '${STAMP}-%'`); // Task 31's award records (their links went with the record)
});
beforeEach(async () => {
  // jobs another file left due would take the claims: set them aside (local database only; the files run one at a time)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
});

it("staff start an application on a record with no review: needs verification, the stage asks the customer, one task on the primary contact", async () => {
  as(staff);
  const started = await startApplication({ workspace_id: workspaceId, opportunity_id: openId });
  expect(started).toMatchObject({ ok: true, data: { decision: "needs_verification" } });
  applicationId = (started as { data: { application_id: number } }).data.application_id;
  const [check] = await checks();
  expect(check).toMatchObject({ decision: "needs_verification", trigger: "manual" });
  expect(check!.reasons).toContain("not_reviewed");
  expect(await application()).toMatchObject({ stage: "client_information_needed", eligibility_decision: "needs_verification", latest_check_id: check!.id });
  const tasks = await openTasks();
  expect(tasks).toHaveLength(1);
  // T20-b: every member of the client reads tasks, so the task names no grant and lists nothing: the count and the link only
  expect(tasks[0]).toMatchObject({ title: "Get missing grant information", contact_id: contactId, assignee_user_id: staff.id });
  expect(tasks[0]!.description).toMatch(new RegExp(`^[0-9]+ items? (is|are) missing\\. Open the application to see (it|them): /clients/${clientId}/grants/applications/${applicationId}$`));
  expect((await application()).missing_task_id).toBe(tasks[0]!.id);
  // the Grant customers list's count of open applications (its column is Task 23's)
  expect((await loadWorkspaces(staff.client, clientId)).map((w) => w.openApplications)).toEqual([1]);
  // the findings cite what the engine used: the review, the eligibility text and the applicant rule built from the record's codes
  const findings = ok(await admin.from("grant_eligibility_findings").select("kind, outcome, requirement_id, fact_id").eq("check_id", check!.id).order("id"), "read the findings");
  expect(findings.map((f) => f.kind)).toEqual(expect.arrayContaining(["review", "eligibility_text", "applicant_type"]));
  expect(findings.find((f) => f.kind === "applicant_type")).toMatchObject({ outcome: "unknown", fact_id: factId });
  expect(findings.find((f) => f.kind === "applicant_type")!.requirement_id).not.toBeNull();
});

it("starting an application, and pressing Check eligibility again, each leave the assessment of their own check, shown at once (ruling T31-a)", async () => {
  as(staff);
  const shown = async () => {
    const app = ok(await admin.from("grant_applications").select("latest_check_id, latest_assessment_id").eq("id", applicationId).single(), "read the application");
    const newest = ok(await admin.from("grant_assessments").select("eligibility_check_id").eq("application_id", applicationId).order("id", { ascending: false }).limit(1)
      .maybeSingle(), "read the newest assessment");
    return { app, newest, state: assessmentShown(app, newest) };
  };
  // the start above: its first check is assessed at once
  const first = await shown();
  expect(first.newest?.eligibility_check_id).toBe(first.app.latest_check_id);
  expect(first.state).toBe("show");
  // Check eligibility on the application page starts the same application again: a new check, and its own assessment
  expect(await startApplication({ workspace_id: workspaceId, opportunity_id: openId })).toMatchObject({ ok: true, data: { application_id: applicationId } });
  const again = await shown();
  expect(again.app.latest_check_id).not.toBe(first.app.latest_check_id);
  expect(again.newest?.eligibility_check_id).toBe(again.app.latest_check_id);
  expect(again.state).toBe("show");
});

it("a closed record cannot start an application (GR006)", async () => {
  as(staff);
  expect(await startApplication({ workspace_id: workspaceId, opportunity_id: closedId })).toEqual({ ok: false, error: "This grant is closed." });
});

it("confirming the missing fact queues a re-check; the worker runs it as a fact_change check, and the one task stays", async () => {
  expect((await staff.client.rpc("grant_fact_confirm", { p_fact_id: factId, p_note: "Checked the state filing" })).error).toBeNull();
  expect(await queued()).toEqual([{ payload: { application_id: applicationId, trigger: "fact_change" }, client_id: clientId }]);
  await drain();
  expect(await queued()).toEqual([]);
  const latest = (await checks()).at(-1)!;
  expect(latest).toMatchObject({ trigger: "fact_change", decision: "needs_verification" });
  expect(latest.reasons).not.toContain("facts_to_confirm");
  expect(await openTasks()).toHaveLength(1);
});

it("the worker's re-check leaves an assessment of its new check; while a newer check waits for its own, the row reads Being recalculated (Task 31)", async () => {
  const assessments = async () =>
    ok(await admin.from("grant_assessments").select("id, eligibility_check_id").eq("application_id", applicationId).order("id"), "read the assessments");
  const shownOf = async () => ok(await admin.from("grant_applications").select("latest_check_id, latest_assessment_id").eq("id", applicationId).single(), "read the application");
  // the fact_change re-check the worker ran above
  const first = await shownOf();
  const made = (await assessments()).at(-1)!;
  expect(made.eligibility_check_id).toBe(first.latest_check_id);
  expect(first.latest_assessment_id).toBe(made.id);
  expect(assessmentShown(first, made)).toBe("show");
  // a newer check is saved and its assessment is not yet: the old one is not shown beside the new decision
  const { checkId } = await runCheck(admin, applicationId, "manual", null);
  const between = await shownOf();
  expect(between).toEqual({ latest_check_id: checkId, latest_assessment_id: null });
  expect(assessmentShown(between, (await assessments()).at(-1)!)).toBe("recalculating");
  // the re-check job checks again and assesses that new check
  await grantJobHandlers.recheck!({ id: 0, kind: "recheck", payload: { application_id: applicationId, trigger: "manual" }, client_id: clientId, attempts: 1 },
    { admin, deadline: Date.now() + 30_000 });
  const after = await shownOf();
  const last = (await assessments()).at(-1)!;
  expect(after.latest_check_id).not.toBe(checkId);
  expect(last.eligibility_check_id).toBe(after.latest_check_id);
  expect(after.latest_assessment_id).toBe(last.id);
  expect(assessmentShown(after, last)).toBe("show");
  expect(assessmentShown(after, null)).toBe("none");
});

it("approving a complete review queues a re-check: eligible, the stage returns to eligibility_review, the task stays and the staff are told", async () => {
  const opportunity = ok(await admin.from("grant_opportunities").select("official_url, content_hash, eligibility_text").eq("id", openId).single(), "read the record");
  // fix wave A, F-A5: the version read and every sentence, each a "no requirement" here; the database derives that it is complete
  const sentences = reviewSentences(opportunity.eligibility_text);
  const reviewId = ok(await owner.client.rpc("grant_requirement_review_save", {
    p: { agency_id: fx.agencyId, opportunity_id: openId, content_hash: opportunity.content_hash, sources_read: [{ url: opportunity.official_url, retrieved_on: inDays(0) }],
         missing_sources: [], sentences, no_requirement: sentences.map((quote) => ({ quote })) } as Json,
  }), "save the review");
  expect(await queued()).toEqual([]); // a saved review is not approved yet
  expect((await owner.client.rpc("grant_requirement_review_approve", { p_id: reviewId })).error).toBeNull();
  expect((await queued()).map((j) => j.payload)).toEqual([{ application_id: applicationId, trigger: "review_approved" }]);
  await drain();
  const latest = (await checks()).at(-1)!;
  expect(latest).toMatchObject({ trigger: "review_approved", decision: "eligible", reasons: [] });
  expect(await application()).toMatchObject({ stage: "eligibility_review", eligibility_decision: "eligible", latest_check_id: latest.id });
  expect(await openTasks()).toHaveLength(1); // staff close it
  const told = ok(await admin.from("notifications").select("user_id, text, link").eq("client_id", clientId).like("engine_key", "grant_application_decision:%"), "read the notices");
  expect(told).toEqual([{
    user_id: staff.id,
    text: `Harbor Seeds Co: ${TITLE} is now Eligible (was Needs verification). What changed: the grant's eligibility rules were reviewed.`,
    link: `/clients/${clientId}/grants/applications/${applicationId}`,
  }]);
});

it("Find grants checks the open grants that admit the customer's confirmed type, stores nothing, and lists the eligible one with its application (Task 23a)", async () => {
  as(staff);
  const stored = async () => (await admin.from("grant_eligibility_checks").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId)).count;
  const before = await stored();
  const { groups, truncated } = await bulkCheck(staff.client, workspaceId);
  expect(truncated).toBe(false); // otherwise this database holds too many open records for these records to be read (review 1, Minor 8)
  const listed = Object.values(groups).flat();
  expect(groups.eligible.find((r) => r.id === openId)).toMatchObject({ applicationId, status: { shown: "open" } });
  expect(listed.find((r) => r.id === retryId)).toMatchObject({ applicationId: null });
  // the SQL pre-filter: a closed record, and one for nonprofits only (the LLC is confirmed), are never read
  expect(listed.map((r) => r.id)).not.toContain(closedId);
  expect(listed.map((r) => r.id)).not.toContain(nonprofitId);
  expect(listed.filter((r) => r.id === openId)).toHaveLength(1);
  expect(await stored()).toBe(before);
});

it("the application page and the Applications list read what they show through the staff member's session (Task 23a)", async () => {
  const list = await loadApplications(staff.client, workspaceId);
  const mine = list.find((a) => a.id === applicationId)!;
  expect(mine).toMatchObject({ stage: "eligibility_review", eligibility_decision: "eligible", grant_opportunities: { title: TITLE } });
  expect(mine.grant_eligibility_checks).toMatchObject({ checked_at: expect.any(String) });
  const page = (await loadApplication(staff.client, applicationId, fx.agencyId))!;
  expect(page.record.title).toBe(TITLE);
  expect(page.latest).toMatchObject({ decision: "eligible", trigger: "review_approved" });
  expect(page.previous).toMatchObject({ decision: "needs_verification" });
  expect(page.findings.length).toBeGreaterThan(0);
  expect(page.facts.get(factId)).toMatchObject({ field_key: "entity_type", state: "confirmed" });
  expect(page.events.at(-1)).toMatchObject({ from_stage: "discovered", to_stage: "eligibility_review", note: "Application started" });
  expect(page.review).toEqual({ deadline_at: null, deadline_tz: null }); // the approved review of this version, which states no deadline
  expect(page.taskOpen).toBe(true);
  // R1: another agency's member reaches no workspace of this client, so the page is none (the house 404)
  const other = await Fixture.create(admin);
  try {
    expect(await loadApplication((await other.owner()).client, applicationId, other.agencyId)).toBeNull();
  } finally {
    await other.cleanup();
  }
});

it("two re-checks saved in reverse order leave latest_check_id on the newest reading", async () => {
  const newer = await runCheck(admin, applicationId, "fact_change", null);
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(Date.now() - 60_000); // this one read its data a minute earlier and saves last
    const older = await runCheck(admin, applicationId, "fact_change", null);
    expect(older.checkId).toBeGreaterThan(newer.checkId!);
  } finally {
    vi.useRealTimers();
  }
  expect((await application()).latest_check_id).toBe(newer.checkId);
});

it("the sync's re-check of a changed record fans out to each open application, and names only changes since the last check", async () => {
  // the record went stale (no sync for 5 days), and its only change row is years old: the notice must not name that one (M-3)
  superuserExec(`insert into public.grant_opportunity_changes (opportunity_id, detected_at, fields, before, after) values (${openId}, '2020-01-01T00:00:00Z', '{award_floor_cents}', '{}', '{}')`);
  superuserExec(`update public.grant_opportunities set last_verified_at = now() - interval '5 days' where id = ${openId}`);
  await grantJobHandlers.recheck!({ id: 0, kind: "recheck", payload: { opportunity_id: openId }, client_id: null, attempts: 1 }, { admin, deadline: Date.now() + 30_000 });
  expect((await queued()).map((j) => j.payload)).toEqual([{ application_id: applicationId, trigger: "opportunity_change" }]);
  await drain();
  const latest = (await checks()).at(-1)!;
  expect(latest).toMatchObject({ trigger: "opportunity_change", decision: "needs_verification" });
  expect(latest.reasons).toContain("source_stale");
  const told = ok(await admin.from("notifications").select("text").eq("client_id", clientId).like("text", "%Needs verification (was Eligible)%"), "read the notice");
  expect(told).toEqual([{ text: `Harbor Seeds Co: ${TITLE} is now Needs verification (was Eligible). What changed: the grant's record changed.` }]);
});

it("withdrawing needs a reason, then ends the application", async () => {
  as(staff);
  expect(await withdrawApplication({ application_id: applicationId, note: " " })).toMatchObject({ ok: false, fieldErrors: { note: expect.any(String) } });
  expect(await withdrawApplication({ application_id: applicationId, note: "The customer chose another program" })).toEqual({ ok: true, data: { application_id: applicationId } });
  expect((await application()).stage).toBe("withdrawn");
  expect((await loadWorkspaces(staff.client, clientId)).map((w) => w.openApplications)).toEqual([0]);
  expect(await openTasks()).toEqual([]); // its missing-information task is completed with it (M-5)
});

it("a first check that fails is queued to run again shortly, and the worker runs it (M-6)", async () => {
  as(staff);
  flaky.fail = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await startApplication({ workspace_id: workspaceId, opportunity_id: retryId }))
    .toEqual({ ok: false, error: "The application was started, but its eligibility check could not run. It will run again shortly." });
  const id = ok(await admin.from("grant_applications").select("id").eq("workspace_id", workspaceId).eq("opportunity_id", retryId).single(), "read the application").id;
  const jobs = ok(await admin.from("grant_jobs").select("payload, client_id, dedupe_key").eq("kind", "recheck").eq("status", "queued").eq("client_id", clientId), "read the jobs");
  expect(jobs).toEqual([{ payload: { application_id: id, trigger: "manual" }, client_id: clientId, dedupe_key: `recheck:application:${id}` }]);
  await drain();
  expect(ok(await admin.from("grant_eligibility_checks").select("trigger, decision").eq("application_id", id), "read the checks"))
    .toEqual([{ trigger: "manual", decision: "needs_verification" }]);
});

it("a first check that fails and cannot be queued either says so, and how to run it by hand (Task 23a)", async () => {
  as(staff);
  flaky.fail = true;
  flaky.queue = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await startApplication({ workspace_id: workspaceId, opportunity_id: unqueuedId })).toEqual({
    ok: false,
    error: "The application was started, but its eligibility check did not run. Open it under the customer's Applications and choose Check eligibility.",
  });
  // Check eligibility on the application page starts it again: the same application, now checked
  const again = await startApplication({ workspace_id: workspaceId, opportunity_id: unqueuedId });
  expect(again).toMatchObject({ ok: true, data: { decision: "needs_verification" } });
  const id = (again as { data: { application_id: number } }).data.application_id;
  expect(ok(await admin.from("grant_eligibility_checks").select("trigger").eq("application_id", id), "read the checks")).toEqual([{ trigger: "manual" }]);
});

it("an application on a grant that closed is never checked again, by hand or by a trigger, and keeps its result, stage and task (T23-c)", async () => {
  as(staff);
  const id = ok(await admin.from("grant_applications").select("id").eq("workspace_id", workspaceId).eq("opportunity_id", unqueuedId).single(), "read the application").id;
  const before = await (async () => ok(await admin.from("grant_applications").select("stage, eligibility_decision, latest_check_id, missing_task_id").eq("id", id).single(), "read it"))();
  const checksOf = async () => ok(await admin.from("grant_eligibility_checks").select("id").eq("application_id", id), "read the checks").length;
  const count = await checksOf();
  ok(await record(`${STAMP}-unqueued`, { source_status: "closed" }), "close the record at its source");
  // a trigger: a confirmed fact queues the re-check of every open application of the workspace but this one
  expect((await staff.client.rpc("grant_fact_add", { p_workspace_id: workspaceId, p_field_key: "state", p_claim: "Based in Iowa", p_value: "IA", p_source: "staff_entry", p_confirm: true, p_note: "Checked the state filing" })).error).toBeNull();
  const ids = (await queued()).map((j) => (j.payload as { application_id: number }).application_id);
  const open = ok(await admin.from("grant_applications").select("id").eq("workspace_id", workspaceId).eq("opportunity_id", retryId).single(), "read the open one").id;
  expect(ids).toContain(open);
  expect(ids).not.toContain(id);
  await drain();
  // the worker's re-check of a job queued before it closed, and a check by hand, save nothing
  expect(await runCheck(admin, id, "fact_change", null)).toEqual({ checkId: null, decision: null });
  expect(await startApplication({ workspace_id: workspaceId, opportunity_id: unqueuedId }))
    .toEqual({ ok: false, error: "This grant is closed, so its eligibility is not checked again. The application keeps its last result." });
  expect(ok(await admin.from("grant_applications").select("stage, eligibility_decision, latest_check_id, missing_task_id").eq("id", id).single(), "read it")).toEqual(before);
  expect(await checksOf()).toBe(count);
  expect(ok(await admin.from("tasks").select("done_at").eq("id", before.missing_task_id!).single(), "read the task").done_at).toBeNull();
  // fix wave B (carry, Task 23a): Withdraw still ends it, and completes its missing-information task
  expect(await withdrawApplication({ application_id: id, note: "The customer missed the deadline" })).toEqual({ ok: true, data: { application_id: id } });
  expect(ok(await admin.from("grant_applications").select("stage").eq("id", id).single(), "read it").stage).toBe("withdrawn");
  expect(ok(await admin.from("tasks").select("done_at").eq("id", before.missing_task_id!).single(), "read the task").done_at).not.toBeNull();
});

it("a fact whose document was disposed of counts in no component of the assessment (Review Focus 5, Task 31)", async () => {
  as(staff);
  const opportunityId = ok(await record(`${STAMP}-assess`, { award_floor_cents: 1_000_000, award_ceiling_cents: 10_000_000, locations: ["TX"], cost_sharing: true }),
    "write the record")[0]!.id;
  const started = await startApplication({ workspace_id: workspaceId, opportunity_id: opportunityId });
  expect(started).toMatchObject({ ok: true });
  const id = (started as { data: { application_id: number } }).data.application_id;
  // as the database would hold them after research, review and an approved brief (superuser, synthetic): four facts read from one filing,
  // newer than the staff-entered LLC and Iowa facts above; a 50% cost-share rule; ten award records to nonprofits ($10,000 to $100,000);
  // research with one scoring criterion, approved by the agency; and an approved brief whose verified-fact claim cites that criterion and
  // the filing's state fact
  superuserExec(`do $$
declare
  v_ws bigint := ${workspaceId};
  v_client bigint := ${clientId};
  v_opp bigint := ${opportunityId};
  v_company bigint;
  v_doc bigint; v_state bigint; v_item bigint; v_version bigint; v_section bigint; v_profile bigint; v_pitem bigint; v_brief bigint; v_claim bigint;
  v_text text := 'Applications are scored on how well the project serves small businesses in Texas.';
begin
  select company_id into v_company from public.grant_workspaces where id = v_ws;
  insert into public.vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
    values (v_client, v_company, 'grant_evidence', 'filing-1.pdf', 'application/pdf', 10, 'stored', 'staff', v_client || '/' || gen_random_uuid()) returning id into v_doc;
  insert into public.grant_documents (client_id, company_id, workspace_id, vault_document_id, kind) values (v_client, v_company, v_ws, v_doc, 'other');
  insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, state, confirmed_by, confirmed_at, confirm_note)
    select v_client, v_ws, x.k, x.c, x.v::jsonb, 'document', v_doc, 'page 1', x.q, 'confirmed', '${staff.id}'::uuid, now(), 'Seen on the filing'
    from (values ('state', 'Based in Texas', '"TX"', 'Our office is in Austin, Texas.'),
                 ('entity_type', 'A 501(c)(3) nonprofit', '"nonprofit_501c3"', 'We are a 501(c)(3) public charity.'),
                 ('desired_amount', 'Wants $50,000', '5000000', 'We ask for fifty thousand dollars.'),
                 ('matching_funds', 'Has $30,000 for a match', '3000000', 'Thirty thousand dollars is set aside for a match.')) x (k, c, v, q);
  select id into v_state from public.grant_facts where document_id = v_doc and field_key = 'state';
  insert into public.grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, origin, review_state, approved_hash)
    select v_opp, ${fx.agencyId}, 'cost_share', '{"share_pct": 50}', 'A match of half the amount asked for', 'https://grants.gov/assess', 'Section 4', 'staff', 'approved', o.content_hash
    from public.grant_opportunities o where o.id = v_opp;
  insert into public.grant_awards (source_id, official_url, content_hash, retrieved_from, data_origin, recipient_classes, amount_obligated_cents)
    select '${STAMP}-aw-' || g, 'https://www.usaspending.gov/award/${STAMP}-aw-' || g, 'x', 'https://api.usaspending.gov', 'live', '{nonprofit}', g * 1000000
    from generate_series(1, 10) g;
  insert into public.grant_award_links (award_id, opportunity_id, match_level)
    select a.id, v_opp, 'exact' from public.grant_awards a where a.source_id like '${STAMP}-aw-%';
  insert into public.grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
    values ('program', v_opp, 'nofo', 'Assessed NOFO', 'https://grants.gov/assess/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://grants.gov')
    returning id into v_item;
  insert into public.grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
    values (v_item, encode(sha256(convert_to(v_text, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://grants.gov', 'live') returning id into v_version;
  insert into public.grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
    values (v_version, v_item, 1, 'Scoring', 0, char_length(v_text), encode(sha256(convert_to(v_text, 'UTF8')), 'hex'), v_text) returning id into v_section;
  insert into public.grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, sections_read, sections_total, data_origin)
    values (v_opp, 1, 'ready', repeat('c', 64), array[v_version], 1, 1, 'live') returning id into v_profile;
  insert into public.grant_profile_items (profile_id, position, origin, part, claim_type, text, section_id, quote, char_start, char_end, page)
    values (v_profile, 0, 'extract', 'criterion', 'official_requirement', 'Applications are scored on service to small businesses in Texas.', v_section, v_text, 0,
            char_length(v_text), 1)
    returning id into v_pitem;
  insert into public.grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_at, approved_at)
    values (${fx.agencyId}, v_profile, repeat('c', 64), true, now(), now());
  insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, profile_id, approved_at)
    values (v_client, v_ws, ${id}, v_opp, 1, 'approved', repeat('d', 64), now(), v_profile, now()) returning id into v_brief;
  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin)
    values (v_client, v_ws, v_brief, 'criteria', 0, 'verified_fact', 'The customer serves small businesses in Texas.', 'model') returning id into v_claim;
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, profile_item_id) values (v_client, v_ws, v_brief, v_claim, 'profile_item', v_pitem);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, fact_id) values (v_client, v_ws, v_brief, v_claim, 'fact', v_state);
end $$`);
  // each component's points and possible points, as the assessment shown stores them
  const shown = async () => {
    await runAssessment(admin, id);
    const app = ok(await admin.from("grant_applications").select("latest_check_id, latest_assessment_id").eq("id", id).single(), "read the application");
    const a = ok(await admin.from("grant_assessments").select("eligibility_check_id, components").eq("id", app.latest_assessment_id!).single(), "read the assessment");
    expect(assessmentShown(app, a)).toBe("show");
    const match = (a.components as { match: { key: string; points: number | null; possible: number | null }[] }).match;
    return Object.fromEntries(match.map((c) => [c.key, [c.points, c.possible]]));
  };
  // with the filing's evidence there: every component counts the filing's facts
  expect(await shown()).toEqual({
    purpose: [45, 45], recipient_pattern: [15, 15], award_size_stated: [10, 10], award_size_pattern: [5, 5], place: [10, 10], cost_share: [15, 15],
  });
  // the filing is disposed of, as grant_dispose_confirm leaves it (the file marked disposed, the marker in its facts' quotes; a disposed file
  // no longer holds up the client's delete): none of its facts counts. Ruling T31-a (I-2): each of its keys is not known, and the older
  // staff-entered LLC and Iowa facts it displaced never come back, as the check and readiness also read the disposed fact as the one in
  // force; so the recipient pattern, award size, place and cost share are not assessed, and the brief's claim cites a fact with no evidence
  superuserExec(`do $$ begin
  perform set_config('app.grant_disposing', 'on', true);
  update public.vault_documents set status = 'disposed', disposed_at = now() where client_id = ${clientId} and file_name = 'filing-1.pdf';
  perform set_config('app.grant_disposing', '', true);
  update public.grant_facts set quote = '[document disposed]' where workspace_id = ${workspaceId} and document_id is not null;
end $$`);
  expect(await shown()).toEqual({
    purpose: [0, 45], recipient_pattern: [null, null], award_size_stated: [null, null], award_size_pattern: [null, null], place: [null, null], cost_share: [null, null],
  });
});

it("client confirmations count in readiness: the objectives and budget sign-offs and each accepted missing item, and a sign-off queues the re-check (Task 33 carry 1)", async () => {
  as(staff);
  const opportunityId = ok(await record(`${STAMP}-confirm`, {}), "write the record")[0]!.id;
  const started = await startApplication({ workspace_id: workspaceId, opportunity_id: opportunityId });
  expect(started).toMatchObject({ ok: true });
  const id = (started as { data: { application_id: number } }).data.application_id;
  // as the database would hold them after research and a brief build (superuser, synthetic): research approved by the agency, and a ready
  // brief with an objectives claim and one missing item
  superuserExec(`do $$
declare
  v_profile bigint; v_brief bigint;
begin
  insert into public.grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, sections_read, sections_total, data_origin)
    values (${opportunityId}, 1, 'ready', repeat('e', 64), '{}', 0, 0, 'live') returning id into v_profile;
  insert into public.grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_at, approved_at)
    values (${fx.agencyId}, v_profile, repeat('e', 64), true, now(), now());
  insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, profile_id,
                                            recommendation_cap)
    values (${clientId}, ${workspaceId}, ${id}, ${opportunityId}, 1, 'ready', repeat('f', 64), now() - interval '1 minute', v_profile, 'investigate')
    returning id into v_brief;
  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs, needed_doc_kind)
    values (${clientId}, ${workspaceId}, v_brief, 'objectives', 0, 'reasonable_analysis', 'Two new staff in the first year look realistic.', 'model', 'ask_client', null),
           (${clientId}, ${workspaceId}, v_brief, 'missing_evidence', 0, 'missing_evidence', 'A project budget is needed.', 'code', 'none', 'project_budget');
end $$`);
  const confirmations = ["Client confirmation of the objectives", "Client confirmation of the budget", "A project budget is needed."];
  const shown = async () => {
    const app = ok(await admin.from("grant_applications").select("latest_check_id, latest_assessment_id").eq("id", id).single(), "read the application");
    const a = ok(await admin.from("grant_assessments").select("eligibility_check_id, package_in_hand, package_total, components").eq("id", app.latest_assessment_id!).single(),
      "read the assessment");
    expect(assessmentShown(app, a)).toBe("show");
    return { inHand: a.package_in_hand, total: a.package_total, missing: (a.components as { package_missing: { label: string }[] }).package_missing.map((m) => m.label) };
  };
  await runAssessment(admin, id);
  const before = await shown();
  expect(before.missing).toEqual(expect.arrayContaining(confirmations));

  const claimId = ok(await admin.from("grant_brief_claims").select("id").eq("workspace_id", workspaceId).eq("text", "A project budget is needed.").single(), "read the claim").id;
  const signoff = (step: string, note: string) =>
    staff.client.rpc("grant_signoff_add", { p: { application_id: id, step_key: step, kind: "client_confirmed", person_name: "Ines Rivera", person_role: "Owner", note } as Json });
  ok(await signoff("objectives", "Confirmed on a call with the owner."), "record the objectives confirmation");
  ok(await signoff("budget", "The owner read the budget section and agreed."), "record the budget confirmation");
  ok(await signoff(`evidence:${claimId}`, "The owner accepts applying without a separate budget file."), "record the accepted missing item");
  expect((await queued()).filter((j) => (j.payload as { application_id?: number }).application_id === id)).toHaveLength(1);

  // the worker runs the re-check, which assesses again: the three are in hand, and nothing was added to the count
  await drain();
  const after = await shown();
  for (const label of confirmations) expect(after.missing).not.toContain(label);
  expect(after).toMatchObject({ inHand: before.inHand + 3, total: before.total });
});
