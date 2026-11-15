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
  await fx?.cleanup();
  superuserExec(`delete from public.grant_opportunities where source_key = 'grants_gov' and source_id like '${STAMP}-%'`);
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
