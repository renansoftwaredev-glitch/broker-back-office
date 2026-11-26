// Phase 5 bridge B6 (fix round 1, I1 and I2) against the local Supabase: the guide of an application being written whose decision is not Eligible, read by
// staff on its workspace through row-level security (loadGuideSnapshot and loadNextSteps, which the application page, the Strategy page, the Writing page
// through Phase 3's packet, and the customers' list read). A live grant with a hard rule judged by hand; the customer's fact is edited while the application
// is drafted. The step says the check is running while one waits; then what the check lists, who settles it and where, as staff record a new judgement and
// an owner confirms it; "Check eligibility again" only when a check now would answer differently with none waiting (the grant's record went stale and was
// read again); and Withdraw alone on a closed grant. The record is a synthetic live Grants.gov row, removed at the end. No model. Fix round 2 (I-A): a
// stale record is read again by what the grant's page does when it opens (detailDue, queueDetailFetch, the worker's fetch_detail), against a Grants.gov
// stand-in (the connector's grantsGovBackend); no test reaches Grants.gov. Fix round 3 (I-A): while that read waits the step says so and names no one; a
// read Grants.gov answers without the record leaves Withdraw alone, for an owner or admin; m8: the read is this record's own job, run as the worker runs
// it, so no other file's job is touched.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
// React's cache as a render has it (fix round 2, M-h): memoized while `render.scope` is set, passed through outside it, as React does outside a render
const render = vi.hoisted(() => ({ scope: null as Map<unknown, unknown> | null }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A): R => {
    if (!render.scope) return fn(...args);
    let at = render.scope;
    for (const arg of [fn, ...args]) at = (at.get(arg) ?? at.set(arg, new Map()).get(arg)) as Map<unknown, unknown>;
    if (!at.has("result")) at.set("result", fn(...args));
    return at.get("result") as R;
  },
}));
// the engine's runs for the writing check (writing-check.ts reads evaluate from here; runCheck uses its own)
vi.mock("@/lib/grants/check-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/grants/check-service")>();
  return { ...actual, evaluate: vi.fn(actual.evaluate) };
});
// what Grants.gov gives for the record now (null: it no longer has it); nothing here searches
const gov = vi.hoisted(() => ({ answer: null as Record<string, unknown> | null }));
vi.mock("@/lib/grants/connectors/grants-gov", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/grants/connectors/grants-gov")>()),
  grantsGovBackend: () => ({ name: "legacy", fetch: async () => gov.answer, search: async () => { throw new Error("no search in this file"); } }),
}));

import { startApplication } from "@/lib/actions/grant-applications";
import { evaluate } from "@/lib/grants/check-service";
import { decideJudgement, recordJudgement } from "@/lib/actions/grant-judgements";
import type { Json } from "@/lib/database.types";
import { formatDateTime } from "@/lib/format";
import { loadGuideSnapshot, loadNextSteps } from "@/lib/grants/data";
import { queueDetailFetch } from "@/lib/grants/detail-fetch";
import { getWriterPacket, packetIsCurrent } from "@/lib/grants/handoff/packet";
import { guideFor, nextStep } from "@/lib/grants/guide/steps";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { detailDue } from "@/lib/grants/search";
import { reviewSentences } from "@/lib/grants/sentences";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "../db";

const admin = localAdmin();
const STAMP = `wchk-${Date.now()}`;
const RURAL = "The project must be in a rural area.";
let fx: Fixture;
let clientId = 0;
let workspaceId = 0;
let owner: Member;
let staff: Member;
let recordId = 0;
let ruleId = 0;
let applicationId = 0;
let factId = 0;
let app = "";
let SOURCE: Record<string, unknown> = {}; // the record as Grants.gov gives it

const as = (member: Member) => (session.client = member.client);
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
async function drain() {
  for (let i = 0; i < 10; i++) if ((await runGrantWorker({ admin, handlers: grantJobHandlers })).processed === 0) return;
  throw new Error("the queue never emptied");
}
const decision = async () => ok(await admin.from("grant_applications").select("eligibility_decision").eq("id", applicationId).single(), "read the application").eligibility_decision;
// the guide's one step, the same on the application's pages and in the customers' list
async function now() {
  const snapshot = await loadGuideSnapshot(staff.client as never, clientId, applicationId);
  const step = nextStep(snapshot)!;
  expect(guideFor(snapshot).filter((s) => s.state === "current")).toHaveLength(1);
  const { applicationId: of, grantTitle, ...listed } = (await loadNextSteps(staff.client as never, clientId, [workspaceId])).get(workspaceId)!;
  expect([of, grantTitle]).toEqual([applicationId, "Rural storefront grant (synthetic)"]);
  expect(listed).toEqual(step);
  return { step, check: snapshot.check };
}
const record = (fields: string) => superuserExec(`update public.grant_opportunities set ${fields} where id = ${recordId}`);
// fix round 4 (ruling 1): Grants.gov's state as its daily sync leaves it (sources.ts setSourceState), put back at the end as sync.test.ts does
type SourceState = { status: string; last_error_code: string | null; last_attempt_at: string | null; last_success_at: string | null };
let govState: SourceState;
const govSource = async (state: SourceState) => ok(await admin.from("grant_sources").update(state).eq("key", "grants_gov").select("key"), "set Grants.gov's state");
const brief = (status: string) => superuserExec(`update public.grant_strategy_briefs set status = '${status}', stale_reason = ${status === "stale" ? "'A fact was edited.'" : "null"} where application_id = ${applicationId}`);

beforeAll(async () => {
  govState = ok(await admin.from("grant_sources").select("status, last_error_code, last_attempt_at, last_success_at").eq("key", "grants_gov").single(), "keep Grants.gov's state");
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant writing check ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: "Meadow Market LLC" }).select("id").single(), "make the company").id;
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Rae", company_id: company }).select("id").single(), "make the contact").id;
  owner = await fx.owner();
  staff = await fx.member("staff", [clientId]);
  workspaceId = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: company, p_primary_contact_id: contact, p_staff: [staff.id] }), "make the workspace");
  factId = ok(await owner.client.rpc("grant_fact_add", { p_workspace_id: workspaceId, p_field_key: "entity_type", p_claim: "An LLC", p_value: "llc", p_source: "staff_entry", p_confirm: true,
    p_note: "Checked the state filing" }), "add the fact");
  const url = `https://grants.gov/search-results-detail/${STAMP}-rural`;
  SOURCE = {
    source_key: "grants_gov", source_id: `${STAMP}-rural`, record_type: "opportunity", title: "Rural storefront grant (synthetic)", official_url: url, instruments: ["grant"],
    source_status: "posted", close_date: inDays(90), close_time_basis: "unknown", applicant_codes: ["22", "23"], eligibility_text: `For-profit businesses may apply. ${RURAL}`,
  };
  recordId = ok(await admin.rpc("grant_opportunity_upsert", { p: { ...SOURCE, data_origin: "live", retrieved_from: "https://api.grants.gov", detail: true } as Json }), "write the record")[0]!.id;
  ruleId = ok(await staff.client.rpc("grant_requirement_add", {
    p_opportunity_id: recordId, p: { agency_id: fx.agencyId, kind: "other", rule: {}, requirement_text: RURAL, citation_url: url, citation_section: "Eligibility" } as Json,
  }), "add the rule");
  expect((await owner.client.rpc("grant_requirement_decide", { p_id: ruleId, p_approve: true, p_note: "Matches the NOFO" })).error).toBeNull();
  const read = ok(await admin.from("grant_opportunities").select("content_hash, eligibility_text").eq("id", recordId).single(), "read the record");
  const sentences = reviewSentences(read.eligibility_text);
  const reviewId = ok(await owner.client.rpc("grant_requirement_review_save", {
    p: { agency_id: fx.agencyId, opportunity_id: recordId, content_hash: read.content_hash, sources_read: [{ url, retrieved_on: inDays(0) }], missing_sources: [], sentences,
         no_requirement: sentences.filter((s) => s !== RURAL).map((quote) => ({ quote })) } as Json,
  }), "save the review");
  expect((await owner.client.rpc("grant_requirement_review_approve", { p_id: reviewId })).error).toBeNull();

  // Eligible on a judgement an owner confirmed, then written: the stage and an approved brief that rests on the fact, as the strategy steps leave them
  as(staff);
  const started = await startApplication({ workspace_id: workspaceId, opportunity_id: recordId });
  applicationId = (started as { data: { application_id: number } }).data.application_id;
  app = `/clients/${clientId}/grants/applications/${applicationId}`;
  const judged = await recordJudgement({ application_id: applicationId, requirement_id: ruleId, outcome: "met", note: "The store is in Lake County, rural on the USDA map" });
  as(owner);
  await decideJudgement({ fact_id: (judged as { data: { fact_id: number } }).data.fact_id, approve: true, note: "Checked the USDA eligibility map" });
  await drain();
  expect(await decision()).toBe("eligible");
  superuserExec(`do $$ declare a public.grant_applications; v_profile bigint; begin
    update public.grant_applications set stage = 'drafting' where id = ${applicationId} returning * into a;
    insert into public.grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
    values (a.opportunity_id, 1, 'ready', repeat('b', 64), '{}', 'live') returning id into v_profile;
    insert into public.grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_at, approved_at)
    values (${fx.agencyId}, v_profile, repeat('b', 64), true, now(), now());
    insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, opportunity_hash, profile_id,
                                              profile_inputs_hash, eligibility_check_id, facts_used, recommendation, professional_review, approved_by, approved_at)
    values (a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, 'approved', repeat('c', 64), now(), (select content_hash from public.grant_opportunities where id = a.opportunity_id),
            v_profile, repeat('b', 64), a.latest_check_id, jsonb_build_array(jsonb_build_object('id', ${factId}, 'state', 'confirmed')), 'proceed', 'waived', '${owner.id}', now());
    insert into public.grant_step_signoffs (client_id, workspace_id, application_id, step_key, kind, person_name, person_role, note, points_acknowledged)
    select a.client_id, a.workspace_id, a.id, k, 'client_confirmed', 'Rae', 'Owner', 'Confirmed on a call.', '[]' from unnest(array['objectives', 'budget']) k;
  end $$`);
}, 120_000);
afterAll(async () => {
  if (govState) await govSource(govState);
  superuserExec(`delete from public.grant_applications where opportunity_id in (select id from public.grant_opportunities where source_id like '${STAMP}-%')`); // T20-d
  await fx?.cleanup();
  superuserExec(`delete from public.grant_opportunities where source_key = 'grants_gov' and source_id like '${STAMP}-%'`);
});
beforeEach(async () => {
  // jobs another file left due would take the claims: set them aside (local database only; the files run one at a time)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).neq("client_id", clientId).select("id"), "set aside");
});

it("with the brief in force and the customer Eligible, no check is asked about and the writing is the step", async () => {
  const snapshot = await loadGuideSnapshot(staff.client as never, clientId, applicationId);
  expect(snapshot.check).toBeUndefined();
  expect(nextStep(snapshot)).toBeNull();
  expect((await loadNextSteps(staff.client as never, clientId, [workspaceId])).get(workspaceId)).toMatchObject({ title: "Write the application", action: { href: `${app}/writing` } });
});

it("a fact edited while it is written: the check that waits is the step, before a brief the database would refuse (GR058)", async () => {
  ok(await staff.client.rpc("grant_fact_edit", { p_fact_id: factId, p_claim: "An LLC taxed as a partnership", p_value: "llc" as never, p_note: "The new filing", p_confirm: true }), "edit the fact");
  const { step, check } = await now();
  expect(check).toEqual({ queued: true, outdated: false, needs: {} });
  expect(step).toMatchObject({ key: "eligibility", title: "Eligibility is being checked again", who: null, action: null });
  expect((await staff.client.rpc("grant_brief_request", { p_application_id: applicationId })).error?.code).toBe("GR058");
});

it("the check ran: the judgement confirmed before the edit is out of date, so staff record it again, at its place on the page", async () => {
  await drain();
  expect(await decision()).toBe("needs_verification");
  const { step, check } = await now();
  expect(check).toMatchObject({ queued: false, outdated: false });
  expect(step).toMatchObject({ key: "eligibility", title: "Settle what the eligibility check lists", who: "you", action: { label: "Record a new judgement", href: `${app}#judge-${ruleId}` },
    why: "The project must be in a rural area: not settled yet. Next: Record a new judgement. Eligibility is checked again by itself after that. Next: the strategy brief, then the new research." });
  // pressing the check again would never end it
  as(staff);
  expect(await startApplication({ workspace_id: workspaceId, opportunity_id: recordId })).toMatchObject({ ok: true, data: { decision: "needs_verification" } });
  expect((await now()).step).toEqual(step);
});

it("the new judgement waits for an owner or admin, who is named; once confirmed the check runs, then the brief is the step", async () => {
  as(staff);
  const judged = await recordJudgement({ application_id: applicationId, requirement_id: ruleId, outcome: "met", note: "Still in Lake County on the new filing" });
  expect((await now()).step).toMatchObject({ who: "owner_or_admin", action: { label: "Confirm or reject the new judgement", href: `${app}#judge-${ruleId}` },
    why: expect.stringMatching(/^The project must be in a rural area: a new judgement waits\. Next: An owner or admin confirms or rejects it\. /) });
  as(owner);
  expect(await decideJudgement({ fact_id: (judged as { data: { fact_id: number } }).data.fact_id, approve: true, note: "Checked the map again" })).toMatchObject({ ok: true });
  expect((await now()).step).toMatchObject({ title: "Eligibility is being checked again", action: null });
  await drain();
  expect(await decision()).toBe("eligible");
  const { step, check } = await now();
  expect(check).toEqual({ queued: false, outdated: false, needs: {} });
  expect(step).toMatchObject({ key: "brief", action: { label: "Build the brief again", href: `${app}/strategy` },
    why: "Something the brief rests on changed while the application was being written: a fact was edited. Build the brief again and have it approved. Next: take the new research on the Writing page." });
});

it("a record gone stale: the grant's page asks Grants.gov to read it again; while the read waits the step says so; a source that no longer has it leaves Withdraw alone; given again, Check eligibility again", async () => {
  brief("approved");
  record("last_verified_at = now() - interval '5 days', detail_retrieved_at = now() - interval '5 days', source_missing_at = null"); // as three days without a sync leave it
  as(staff);
  await startApplication({ workspace_id: workspaceId, opportunity_id: recordId });
  expect(await decision()).toBe("needs_verification");
  const grantPage = `/clients/${clientId}/grants/${recordId}`;
  expect((await now()).step).toMatchObject({ title: "Settle what the eligibility check lists", who: "you", action: { label: "Refresh the record from its source", href: grantPage },
    why: expect.stringContaining("Next: Refresh the record from its source.") });
  // what the grant's page does when it opens (page.tsx: detailDue, then queueDetailFetch after the response), and the worker's read (the stand-in)
  vi.stubEnv("GRANTS_GOV_BASE_URL", "https://api.grants.gov"); // the vendor's own origin: the record read stays live (originFor); the stand-in answers
  try {
    const verified = async () => ok(await admin.from("grant_opportunities").select("last_verified_at").eq("id", recordId).single(), "read the record").last_verified_at!;
    const reads = async () => ok(await admin.from("grant_jobs").select("id").eq("dedupe_key", `fetch_detail:${recordId}`), "read the reads").length;
    // m8: this record's queued read, run by its handler as the worker runs it and finished, so no other file's job is claimed here
    const read = async () => {
      const job = ok(await admin.from("grant_jobs").select("id, payload").eq("dedupe_key", `fetch_detail:${recordId}`).eq("status", "queued").single(), "read the queued read");
      await grantJobHandlers.fetch_detail!({ id: job.id, kind: "fetch_detail", payload: job.payload as Record<string, unknown>, client_id: null, attempts: 1 }, { admin, deadline: Date.now() + 30_000 });
      ok(await admin.from("grant_jobs").update({ status: "done", finished_at: new Date().toISOString() }).eq("id", job.id).select("id"), "finish the read");
    };
    const seen = ok(await staff.client.from("grant_opportunities").select("source_key, data_origin, detail_retrieved_at").eq("id", recordId).single(), "read the record as staff");
    expect(detailDue(seen, new Date())).toBe(true);
    await queueDetailFetch(recordId);
    // fix round 4 (ruling 1): while Grants.gov's daily sync fails, nothing reads it by itself: an owner or admin sees to the source on the Sources page,
    // which staff cannot open, so only the owner's step links it (review-fix3.md m-4)
    const lastRun = new Date(Date.now() - 2 * 86_400_000).toISOString();
    await govSource({ status: "failing", last_error_code: "http_503", last_attempt_at: new Date().toISOString(), last_success_at: lastRun });
    expect((await now()).step).toMatchObject({ key: "eligibility", title: "The grant's source is not being read", who: "owner_or_admin", action: null,
      why: `Grants.gov has not been read since ${formatDateTime(lastRun, "UTC")}, so the grant's record is not read again by itself. Next: An owner or admin sees to the source on the Sources page, where its state, key and terms are. Then check eligibility again on this page.` });
    expect(nextStep(await loadGuideSnapshot(owner.client as never, clientId, applicationId))).toMatchObject({ who: "owner_or_admin",
      action: { label: "Open the Sources page", href: `/clients/${clientId}/grants/sources#source-grants_gov-heading` } });
    // the read waits while the daily sync ran whole within the day: it comes by itself, so nothing is pressed and no one is named
    await govSource({ status: "available", last_error_code: null, last_attempt_at: new Date().toISOString(), last_success_at: new Date().toISOString() });
    expect((await now()).step).toMatchObject({ key: "eligibility", title: "The grant's record is being read again", who: null, action: null,
      why: "The grant's record is being read again from Grants.gov by itself. It takes about a minute: open this page again then. Then check eligibility again on this page." });
    // Grants.gov no longer has the record: it stays as it was, the database records the answer, and the one step left is Withdraw, for an owner or admin
    const before = await verified();
    gov.answer = null;
    await read();
    expect(await verified()).toBe(before);
    expect((await now()).step).toEqual({ key: "eligibility", title: "The grant is no longer listed", state: "current", who: "owner_or_admin", action: { label: "Withdraw", href: app },
      blockedBy: null, why: "Grants.gov no longer lists this grant, so its record cannot be verified. Withdraw the application and tell the client." });
    // the page asks once a day (DETAIL_MAX_AGE_HOURS), so opening it again asks for nothing
    await queueDetailFetch(recordId);
    expect(await reads()).toBe(1);
    // the next day the page asks again, and Grants.gov gives the record: it is verified, and listed again
    superuserExec(`update public.grant_jobs set created_at = created_at - interval '25 hours' where dedupe_key = 'fetch_detail:${recordId}'`);
    gov.answer = SOURCE;
    await queueDetailFetch(recordId);
    await read();
    expect(Date.parse(await verified())).toBeGreaterThan(Date.now() - 60_000);
  } finally {
    vi.unstubAllEnvs();
  }
  const { step, check } = await now(); // read again with nothing changed, it queues no check
  expect(check).toMatchObject({ queued: false, outdated: true });
  expect(step).toMatchObject({ key: "eligibility", title: "Check eligibility again", who: "you", action: { label: "Check eligibility again", href: app } });
  expect(await startApplication({ workspace_id: workspaceId, opportunity_id: recordId })).toMatchObject({ ok: true, data: { decision: "eligible" } }); // and it ends it
});

it("the check is compared with what a check reads (the newest 20 reviews), and a page's readers share one run of the engine (M-i, M-h)", async () => {
  // twenty newer reviews of other versions of the record push the approved one out of what a check reads (runCheck), so a check answers Needs verification
  superuserExec(`insert into public.grant_requirement_reviews (owner_agency_id, opportunity_id, content_hash, reviewed_at)
    select ${fx.agencyId}, ${recordId}, 'other-version-' || n, now() + make_interval(mins => n) from generate_series(1, 20) n`);
  try {
    as(staff);
    await startApplication({ workspace_id: workspaceId, opportunity_id: recordId });
    expect(await decision()).toBe("needs_verification");
    const { step, check } = await now();
    // a new check would answer the same, so it is not the step: the review is
    expect(check).toMatchObject({ queued: false, outdated: false });
    expect(step).toMatchObject({ title: "Settle what the eligibility check lists", action: { label: "Review the official requirements", href: `/clients/${clientId}/grants/${recordId}/requirements` } });
    // the application page, the research's currency (packetIsCurrent, through loadWriterSnapshot) and Phase 3's packet, in one render, with one client
    vi.mocked(evaluate).mockClear();
    render.scope = new Map();
    try {
      await loadGuideSnapshot(staff.client as never, clientId, applicationId);
      expect(await packetIsCurrent(staff.client as never, applicationId,
        { opportunityHash: "", profileInputsHash: "", briefInputsHash: "", checkId: 0, engineVersion: "", assessVersion: "" })).toBe(false);
      expect(await getWriterPacket(staff.client as never, applicationId)).toMatchObject({ blocked: "not_eligible" });
    } finally {
      render.scope = null;
    }
    expect(evaluate).toHaveBeenCalledTimes(1);
  } finally {
    superuserExec(`delete from public.grant_requirement_reviews where opportunity_id = ${recordId} and content_hash like 'other-version-%'`);
    as(staff);
    await startApplication({ workspace_id: workspaceId, opportunity_id: recordId });
  }
  expect(await decision()).toBe("eligible");
});

it("a closed grant: Withdraw alone, and the database refuses everything else", async () => {
  brief("stale");
  record("source_status = 'closed'");
  try {
    const { step, check } = await now();
    expect(check).toBeUndefined();
    expect(step).toEqual({ key: "writing", title: "Not ready for writing", why: "The grant is closed. Withdraw the application and tell the client.", state: "current", who: "you",
      action: { label: "Withdraw", href: app }, blockedBy: null });
    expect((await staff.client.rpc("grant_brief_request", { p_application_id: applicationId })).error?.code).toBe("GR006");
    as(staff);
    expect(await startApplication({ workspace_id: workspaceId, opportunity_id: recordId })).toMatchObject({ ok: false, error: expect.stringMatching(/closed/i) });
  } finally {
    record("source_status = 'posted'");
  }
});

it("no other member is told about a check that waits: only the applications they reach", async () => {
  const other = await fx.member("staff", [clientId]);
  superuserExec(`select private.grant_recheck_enqueue(${applicationId}, ${clientId}, 'manual')`);
  expect(ok(await staff.client.rpc("grant_rechecks_waiting", { p_application_ids: [applicationId] }), "read the checks that wait")).toEqual([applicationId]);
  expect(ok(await other.client.rpc("grant_rechecks_waiting", { p_application_ids: [applicationId] }), "read the checks that wait")).toEqual([]);
  expect(superuserQuery(`select count(*)::int as n from public.grant_jobs where client_id = ${clientId} and status = 'queued'`)).toEqual([{ n: 1 }]);
});
