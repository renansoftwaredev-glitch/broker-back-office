// Grant intelligence Task 23b (spec §7.1, §8, §9.6; R2; rulings T23-c, T23-e) against the local Supabase: a hard `other` rule ("the project
// must be in a rural area") on a reviewed grant. With no judgement the application needs verification (the rule is unresolved); staff record
// a judgement from the application, which waits for an owner or admin (facts to confirm) and tells them; staff cannot confirm it; the owner
// confirms it, which queues the re-check that the worker runs with the production handlers: ELIGIBLE, and the finding cites the judgement
// and who confirmed it. A newer not-met judgement confirmed makes it INELIGIBLE; rejecting that one goes back to the older confirmed one.
// The record is a synthetic live Grants.gov row written through the worker's own upsert (no request leaves the machine) and removed at the end.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { ADMIN_ONLY } from "@/lib/actions/common";
import { startApplication, withdrawApplication } from "@/lib/actions/grant-applications";
import { decideJudgement, recordJudgement } from "@/lib/actions/grant-judgements";
import type { Json } from "@/lib/database.types";
import { loadJudgementsWaiting, loadReviewQueue } from "@/lib/grants/data";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { reviewSentences } from "@/lib/grants/sentences";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";

const admin = localAdmin();
const STAMP = `t23b-${Date.now()}`;
const TITLE = "Rural storefront grant (synthetic)";
const RURAL = "The project must be in a rural area.";
let fx: Fixture;
let clientId = 0;
let workspaceId = 0;
let owner: Member;
let staff: Member;
let ownerEmail = "";
let recordId = 0;
let ruleId = 0;
let applicationId = 0;
let metId = 0;

const as = (member: Member) => (session.client = member.client);
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const latest = async () => {
  const app = ok(await admin.from("grant_applications").select("eligibility_decision, latest_check_id").eq("id", applicationId).single(), "read the application");
  const check = ok(await admin.from("grant_eligibility_checks").select("decision, reasons, trigger").eq("id", app.latest_check_id!).single(), "read the check");
  const other = ok(await admin.from("grant_eligibility_findings").select("outcome, fact_id, explanation").eq("check_id", app.latest_check_id!).eq("kind", "other").single(), "read the finding");
  return { ...check, other };
};
const queued = async () =>
  ok(await admin.from("grant_jobs").select("payload").eq("kind", "recheck").eq("client_id", clientId).eq("status", "queued").order("id"), "read the jobs").map((j) => j.payload);
async function drain() {
  for (let i = 0; i < 10; i++) if ((await runGrantWorker({ admin, handlers: grantJobHandlers })).processed === 0) return;
  throw new Error("the queue never emptied");
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant judgement ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: "Meadow Market LLC" }).select("id").single(), "make the company").id;
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Rae", company_id: company }).select("id").single(), "make the contact").id;
  owner = await fx.owner();
  staff = await fx.member("staff", [clientId]);
  ownerEmail = (await admin.auth.admin.getUserById(owner.id)).data.user!.email!;
  workspaceId = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: company, p_primary_contact_id: contact, p_staff: [staff.id] }), "make the workspace");
  ok(await owner.client.rpc("grant_fact_add", { p_workspace_id: workspaceId, p_field_key: "entity_type", p_claim: "An LLC", p_value: "llc", p_source: "staff_entry", p_confirm: true, p_note: "Checked the state filing" }), "add the fact");
  recordId = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: `${STAMP}-rural`, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: TITLE,
      official_url: `https://grants.gov/search-results-detail/${STAMP}-rural`, instruments: ["grant"], source_status: "posted", close_date: inDays(90),
      close_time_basis: "unknown", applicant_codes: ["22", "23"], eligibility_text: `For-profit businesses may apply. ${RURAL}`, detail: true,
    } as Json,
  }), "write the record")[0]!.id;
  // the agency's review: the rural sentence is a staff `other` rule, approved; the review is complete and approved
  ruleId = ok(await staff.client.rpc("grant_requirement_add", {
    p_opportunity_id: recordId,
    p: { agency_id: fx.agencyId, kind: "other", rule: {}, requirement_text: RURAL, citation_url: `https://grants.gov/search-results-detail/${STAMP}-rural`, citation_section: "Eligibility" } as Json,
  }), "add the rule");
  expect((await owner.client.rpc("grant_requirement_decide", { p_id: ruleId, p_approve: true, p_note: "Matches the NOFO" })).error).toBeNull();
  // fix wave A, F-A5: the version read and every sentence (the rural one is the rule's); the database derives that it is complete
  const read = ok(await admin.from("grant_opportunities").select("content_hash, eligibility_text").eq("id", recordId).single(), "read the record");
  const sentences = reviewSentences(read.eligibility_text);
  const reviewId = ok(await owner.client.rpc("grant_requirement_review_save", {
    p: { agency_id: fx.agencyId, opportunity_id: recordId, content_hash: read.content_hash, sources_read: [{ url: `https://grants.gov/search-results-detail/${STAMP}-rural`, retrieved_on: inDays(0) }],
         missing_sources: [], sentences, no_requirement: sentences.filter((s) => s !== RURAL).map((quote) => ({ quote })) } as Json,
  }), "save the review");
  expect((await owner.client.rpc("grant_requirement_review_approve", { p_id: reviewId })).error).toBeNull();
});
afterAll(async () => {
  superuserExec(`delete from public.grant_applications where opportunity_id in (select id from public.grant_opportunities where source_id like '${STAMP}-%')`); // T20-d
  await fx?.cleanup();
  superuserExec(`delete from public.grant_opportunities where source_key = 'grants_gov' and source_id like '${STAMP}-%'`);
});
beforeEach(async () => {
  // jobs another file left due would take the claims: set them aside (local database only; the files run one at a time)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
});

it("with no judgement, the hard other rule leaves the application needing verification: its text is not resolved", async () => {
  as(staff);
  const started = await startApplication({ workspace_id: workspaceId, opportunity_id: recordId });
  expect(started).toMatchObject({ ok: true, data: { decision: "needs_verification" } });
  applicationId = (started as { data: { application_id: number } }).data.application_id;
  expect(await latest()).toMatchObject({ decision: "needs_verification", reasons: ["text_unresolved"], other: { outcome: "unknown", fact_id: null } });
});

it("staff record a judgement: it waits for an owner or admin (facts to confirm), queues no re-check and tells the owners and admins", async () => {
  as(staff);
  const recorded = await recordJudgement({ application_id: applicationId, requirement_id: ruleId, outcome: "met", note: "The store is in Lake County, rural on the USDA map" });
  expect(recorded).toMatchObject({ ok: true });
  metId = (recorded as { data: { fact_id: number } }).data.fact_id;
  expect(await queued()).toEqual([]); // T20-c: an unconfirmed fact cannot change the decision
  const told = ok(await admin.from("notifications").select("user_id, link").eq("client_id", clientId).like("engine_key", "grant_judgement:%"), "read the notices");
  expect(told).toContainEqual({ user_id: owner.id, link: `/clients/${clientId}/grants/applications/${applicationId}#judge-${ruleId}` }); // the finding (fix round 1, M-1)
  expect(told.map((n) => n.user_id)).not.toContain(staff.id);
  // a check run now reads it as unconfirmed
  expect(await startApplication({ workspace_id: workspaceId, opportunity_id: recordId })).toMatchObject({ ok: true, data: { decision: "needs_verification" } });
  expect(await latest()).toMatchObject({ reasons: ["facts_to_confirm"], other: { outcome: "unknown", fact_id: metId } });
});

// Fix round 1 (review 1, M-1): a waiting judgement is on the Review page and in its menu count (owners and admins), and on the workspace's
// overview and the customers list (its own staff too), each with the application and rule it links to
it("a waiting judgement is on the Review page and in its count, and its workspace's staff read it too (M-1)", async () => {
  const expected = { fact_id: metId, application_id: applicationId, requirement_id: ruleId, workspace_id: workspaceId, requirement_text: RURAL, title: TITLE };
  // Task 25 fix round 1 (I-6): a live grant's judgement carries no test data tag (the journey e2e shows a fixture grant's does)
  expect((await loadReviewQueue(owner.client, fx.agencyId, clientId)).judgements).toEqual([expect.objectContaining({ ...expected, testData: false })]);
  expect((ok(await owner.client.rpc("grant_review_counts", { p_client_id: clientId }), "count the review") as { judgements: number }).judgements).toBe(1);
  expect(await loadJudgementsWaiting(staff.client, clientId, workspaceId)).toEqual([expect.objectContaining(expected)]);
});

it("staff cannot confirm it: refused in code, and by the database (GR004)", async () => {
  as(staff);
  expect(await decideJudgement({ fact_id: metId, approve: true, note: "I checked it myself" })).toEqual({ ok: false, error: ADMIN_ONLY });
  expect((await staff.client.rpc("grant_fact_confirm", { p_fact_id: metId, p_note: "I checked it myself" })).error?.code).toBe("GR004");
});

it("the owner confirms it: the re-check runs and the application is ELIGIBLE, the finding citing the judgement and who confirmed it", async () => {
  as(owner);
  expect(await decideJudgement({ fact_id: metId, approve: true, note: "Checked the USDA eligibility map" })).toEqual({ ok: true, data: { fact_id: metId } });
  expect(await queued()).toEqual([{ application_id: applicationId, trigger: "fact_change" }]);
  await drain();
  const now = await latest();
  expect(now).toMatchObject({ decision: "eligible", reasons: [], trigger: "fact_change", other: { outcome: "met", fact_id: metId } });
  expect(now.other.explanation).toBe(`A staff judgement says this is met: The store is in Lake County, rural on the USDA map. Confirmed by ${ownerEmail}: Checked the USDA eligibility map`);
});

it("a newer not-met judgement, once confirmed, makes it INELIGIBLE; rejecting that one goes back to the older confirmed judgement", async () => {
  as(staff);
  const recorded = await recordJudgement({ application_id: applicationId, requirement_id: ruleId, outcome: "not_met", note: "The store moved into the city limits" });
  const notMetId = (recorded as { data: { fact_id: number } }).data.fact_id;
  as(owner);
  expect(await decideJudgement({ fact_id: notMetId, approve: true, note: "Checked the new lease" })).toMatchObject({ ok: true });
  await drain();
  expect(await latest()).toMatchObject({ decision: "ineligible", other: { outcome: "not_met", fact_id: notMetId } });
  expect(await decideJudgement({ fact_id: notMetId, approve: false, note: "The lease was never signed" })).toMatchObject({ ok: true });
  expect(await queued()).toEqual([{ application_id: applicationId, trigger: "fact_change" }]);
  await drain();
  expect(await latest()).toMatchObject({ decision: "eligible", other: { outcome: "met", fact_id: metId } });
  const told = ok(await admin.from("notifications").select("user_id").eq("client_id", clientId).like("engine_key", `grant_judgement_rejected:${notMetId}:%`), "read the notices");
  expect(told).toEqual([{ user_id: staff.id }]);
});

it("once the application is withdrawn, no judgement is recorded, confirmed or rejected on it, in the house words (M-2), and none waits", async () => {
  as(staff);
  const pending = await recordJudgement({ application_id: applicationId, requirement_id: ruleId, outcome: "met", note: "Still rural after the move" });
  const pendingId = (pending as { data: { fact_id: number } }).data.fact_id;
  expect(await withdrawApplication({ application_id: applicationId, note: "The customer chose a state program" })).toMatchObject({ ok: true });
  const ended = "This application has ended or its grant has closed, so its judgements can no longer change.";
  expect(await recordJudgement({ application_id: applicationId, requirement_id: ruleId, outcome: "met", note: "One more" })).toEqual({ ok: false, error: ended });
  as(owner);
  expect(await decideJudgement({ fact_id: pendingId, approve: true, note: "Checked" })).toEqual({ ok: false, error: ended });
  expect(await decideJudgement({ fact_id: pendingId, approve: false, note: "Wrong" })).toEqual({ ok: false, error: ended });
  expect((await loadReviewQueue(owner.client, fx.agencyId, clientId)).judgements).toEqual([]);
});

