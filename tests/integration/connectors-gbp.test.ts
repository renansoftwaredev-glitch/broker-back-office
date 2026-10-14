// Google Business Profile reviews, end to end against the local Supabase and a mock of Google (engine Task 31): Business Profile connected
// through the app's own action and callback, a location chosen from what Google lists, the 30-minute poll inside the Google connection's
// poll (a new review stored once and "Review received" once; the first read starts nothing), the review goal by full name (one customer ends
// their run; two make a "Who left this review?" task), Google's zero quota before approval read as waiting, and a reply posted once (by an
// owner on the Reviews page, or by a workflow only while the owner allows it, EN171). Nothing reaches Google: GOOGLE_BASE_URL points at the
// mock for the whole file.
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown, redirectedTo: null as string | null }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    session.redirectedTo = url;
    throw new Error("NEXT_REDIRECT");
  },
}));

import { GET as googleCallback } from "@/app/api/oauth/google/callback/route";
import { findGbpLocations, saveGbpLocations, startGoogleConnect } from "@/lib/actions/connections";
import { replyToReview, setReviewAutoReply } from "@/lib/actions/reviews";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { GOOGLE_SCOPES } from "@/lib/connectors/google/spec";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";
import { type GbpMock, googleError, startGbpMock } from "./mocks/gbp";

const admin = localAdmin();
const CLIENT_ID = "integration-gbp-client";
const CLIENT_SECRET = "integration-gbp-secret";
const LOCATION = "accounts/101/locations/201";
const HOUR = 3_600_000;
let fx: Fixture;
let owner: Member;
let gbp: GbpMock;
let logged: unknown[][] = [];

async function client(name: string): Promise<number> {
  const row = ok(
    await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: "America/Chicago" }).select("id").single(),
    "make a client",
  );
  return row.id;
}
const as = (member: Member) => {
  session.client = member.client;
  session.redirectedTo = null;
};
// Connect Business Profile as the owner (the app's own action, the mock's sign-in, the callback), then choose the one location Google lists.
async function reviewsClient(name: string): Promise<number> {
  const id = await client(name);
  as(owner);
  const refused = await startGoogleConnect({ client_id: id, scopes: ["gbp"] }).catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
    return null;
  });
  if (refused) throw new Error(`Connect Business Profile was refused: ${JSON.stringify(refused)}`);
  const back = (await fetch(session.redirectedTo!, { redirect: "manual" })).headers.get("location")!;
  const to = new URL((await googleCallback(new NextRequest(back))).headers.get("location")!);
  expect(to.pathname + to.search).toBe(`/clients/${id}/settings/connections?connected=google`);
  const found = await findGbpLocations({ client_id: id });
  expect(found).toMatchObject({ ok: true, data: { locations: [{ ref: LOCATION, title: "Main St Plumbing", verified: true }] } });
  expect(await saveGbpLocations({ client_id: id, refs: [LOCATION] })).toEqual({ ok: true, data: { saved: 1 } });
  return id;
}
const locationOf = async (clientId: number) =>
  ok(
    await admin.from("review_locations").select("poll_cursor, note_code, average_rating, total_reviews, polled_at, next_poll_at, new_review_uri, full_read_at").eq("client_id", clientId).single(),
    "read the location",
  );
const connectionOf = async (clientId: number) => ok(await admin.from("connections").select("status, scopes, last_error_code").eq("client_id", clientId).eq("provider", "google").single(), "read the connection");
const reviewsOf = async (clientId: number) =>
  ok(await admin.from("reviews").select("id, review_ref, rating, reviewer_name, comment, reply_text, reply_state").eq("client_id", clientId).order("id"), "read the reviews");
// The client's Google poll and its location are due now; one engine tick runs it (and matches, starts and steps whatever it queued).
async function poll(clientId: number) {
  ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", clientId).select("id"), "make the poll due");
  ok(await admin.from("review_locations").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", clientId).select("id"), "make the location due");
  await tick();
}
const runsOf = async (workflowId: number) =>
  ok(await admin.from("enrollments").select("id, status, error_code, contact_id, vars, subject_type, subject_id").eq("workflow_id", workflowId).order("id"), "read the runs");
const flow = (def: Partial<WorkflowDefinition> & { nodes: WorkflowNode[] }): WorkflowDefinition => ({
  schema: 1,
  triggers: [{ id: "t_review01", kind: "review.received", params: {} }],
  settings: { subject: "review", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  ...def,
});
const wait: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 1440 }, max_days: 2 };
// A review request waiting a day for each new contact, ended by a review (its goal), as the pack's template is
async function reviewRequest(clientId: number) {
  return (
    await publishWorkflow(
      fx,
      { id: clientId },
      flow({
        triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
        settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
        goals: [{ on: "review.received", then: { exit: true } }],
        nodes: [wait],
      }),
    )
  ).workflowId;
}
const contact = async (clientId: number, first: string, last: string) =>
  ok(await admin.from("contacts").insert({ client_id: clientId, first_name: first, last_name: last }).select("id").single(), "make a contact").id;

beforeAll(async () => {
  vi.stubEnv("APP_URL", "http://app.example.test");
  vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", CLIENT_SECRET);
  gbp = await startGbpMock({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  gbp.accounts = [{ name: "accounts/101", locations: [{ name: "locations/201", title: "Main St Plumbing" }] }];
  gbp.reviews.clear();
  gbp.lists.length = 0;
  gbp.replies.length = 0;
  gbp.gets.length = 0;
  gbp.failNext.length = 0;
  gbp.quota = "approved";
  gbp.loseNextReply = false;
  gbp.dropNextReply = false;
  gbp.failGetsAfter = Number.POSITIVE_INFINITY;
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // codes and ids only: no token, no reviewer's name, no review's words
  const text = JSON.stringify(logged);
  for (const secret of [...gbp.refreshTokens, ...gbp.accessTokens, CLIENT_SECRET, "Dana Fox", "Ana Lopez", "Great job"]) expect(text.toLowerCase()).not.toContain(secret.toLowerCase());
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await gbp.close();
  vi.unstubAllEnvs();
});

test("a new review is stored once and emits review.received", async () => {
  const c = await reviewsClient("Stored");
  expect((await connectionOf(c)).scopes).toContain(GOOGLE_SCOPES.gbp);
  expect((await locationOf(c)).new_review_uri).toBe("https://search.google.com/local/writereview?placeid=201");
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow({ nodes: [wait] }));
  gbp.put(LOCATION, "old1", { name: "Old Timer", comment: "Years ago", at: Date.now() - 400 * 24 * HOUR });

  await poll(c); // the first read records what Google has and starts nothing
  expect(gbp.lists[0]).toMatchObject({ location: LOCATION, query: { pageSize: "50", orderBy: "updateTime desc" } });
  expect(await reviewsOf(c)).toMatchObject([{ reviewer_name: "Old Timer", rating: 5, comment: "Years ago" }]);
  expect(fx.automationEvents({ id: c }, "review.received")).toBe(0);
  expect(await locationOf(c)).toMatchObject({ average_rating: 5, total_reviews: 1, note_code: null, poll_cursor: expect.any(String), polled_at: expect.any(String) });
  expect(Date.parse((await locationOf(c)).next_poll_at)).toBeGreaterThan(Date.now() + 29 * 60_000); // every 30 minutes

  gbp.put(LOCATION, "new1", { name: "Dana Fox", stars: "THREE", comment: "Great job, a bit late" });
  await poll(c);
  await poll(c); // Google returns it again: stored once, emitted once
  const reviews = await reviewsOf(c);
  expect(reviews).toHaveLength(2);
  const dana = reviews.find((r) => r.reviewer_name === "Dana Fox")!;
  expect(dana).toMatchObject({ rating: 3, review_ref: `${LOCATION}/reviews/new1` });
  expect(fx.automationEvents({ id: c }, "review.received")).toBe(1);
  expect(await runsOf(workflowId)).toMatchObject([{ status: "active", vars: { review_id: dana.id } }]);
  expect(await locationOf(c)).toMatchObject({ average_rating: 4, total_reviews: 2 }); // Google's own numbers, as the list call gave them
  // a page that Google says goes on is read until the cursor; the next poll asks for page 1 only
  expect(gbp.lists.at(-1)!.query).not.toHaveProperty("pageToken");
});

test("a review request run whose contact matches the reviewer ends on the goal", async () => {
  const c = await reviewsClient("Goal");
  const workflowId = await reviewRequest(c);
  const ana = await contact(c, "Ana", "Lopez");
  await contact(c, "Bo", "Lee");
  await tick();
  expect(await runsOf(workflowId)).toMatchObject([{ status: "active" }, { status: "active" }]);
  await poll(c); // the first read

  gbp.put(LOCATION, "ana1", { name: "ana  LOPEZ", comment: "Great job" });
  await poll(c);
  await tick();
  const runs = await runsOf(workflowId);
  expect(runs.find((r) => r.contact_id === ana)).toMatchObject({ status: "exited", error_code: "GOAL" });
  expect(runs.find((r) => r.contact_id !== ana)).toMatchObject({ status: "active" }); // Bo Lee's goes on

  // an anonymous reviewer is never matched, whatever Google shows
  gbp.put(LOCATION, "anon1", { anonymous: true });
  await poll(c);
  await tick();
  expect((await runsOf(workflowId)).find((r) => r.contact_id !== ana)).toMatchObject({ status: "active" });
});

test('a reviewer name that fits two contacts makes a "Who left this review?" task and ends no run', async () => {
  const c = await reviewsClient("Twins");
  const second = await fx.member("admin");
  const workflowId = await reviewRequest(c);
  await contact(c, "Ana", "Lopez");
  await contact(c, "Ana", "Lopez");
  await tick();
  await poll(c);
  gbp.put(LOCATION, "ana2", { name: "Ana Lopez", comment: "Great job" });
  await poll(c);
  await tick();
  expect((await runsOf(workflowId)).map((r) => r.status)).toEqual(["active", "active"]);
  const [review] = (await reviewsOf(c)).filter((r) => r.review_ref.endsWith("/ana2"));
  const tasks = ok(await admin.from("tasks").select("title, engine_key, assignee_user_id").eq("client_id", c), "read the tasks");
  // fix round 1 (I2): no reviewer's name in the stored words; the alert opens the Reviews page, where the name shows while it is kept
  const words = "Who left this review? The reviewer's name matches 2 customers";
  expect(tasks).toEqual([{ title: words, engine_key: `review_match:${review!.id}`, assignee_user_id: owner.id }]);
  const alerts = ok(await admin.from("notifications").select("user_id, text, link").eq("client_id", c).order("user_id"), "read the alerts");
  expect(alerts).toEqual([owner.id, second.id].sort().map((user_id) => ({ user_id, text: words, link: `/clients/${c}/reviews` })));
});

test("zero quota before approval reads as waiting, not failed", async () => {
  const c = await reviewsClient("Waiting");
  gbp.quota = "zero";
  await poll(c);
  expect(await locationOf(c)).toMatchObject({ note_code: "GBP_WAITING_APPROVAL", polled_at: null });
  expect(await connectionOf(c)).toMatchObject({ status: "connected", last_error_code: null });
  expect(gbp.lists).toEqual([]); // the mock refused before listing: one call, no retry loop
  expect(Date.parse((await locationOf(c)).next_poll_at)).toBeGreaterThan(Date.now() + 29 * 60_000);

  // the other shape of "not approved yet": the API is not enabled for the project (403 SERVICE_DISABLED)
  gbp.quota = "approved";
  gbp.failNext.push({ status: 403, body: googleError(403, "PERMISSION_DENIED", "SERVICE_DISABLED") });
  await poll(c);
  expect(await locationOf(c)).toMatchObject({ note_code: "GBP_WAITING_APPROVAL" });
  // any other 403 is a real problem for this location, and still not the connection's
  gbp.failNext.push({ status: 403, body: googleError(403, "PERMISSION_DENIED") });
  await poll(c);
  expect(await locationOf(c)).toMatchObject({ note_code: "GBP_FORBIDDEN" });
  expect(await connectionOf(c)).toMatchObject({ status: "connected", last_error_code: null });
  // fix round 1 (M3): a 429 without a zero quota is Google asking to slow down after approval, not "waiting"
  gbp.failNext.push({ status: 429, body: googleError(429, "RESOURCE_EXHAUSTED", "RATE_LIMIT_EXCEEDED", { quota_limit_value: "300" }) });
  await poll(c);
  expect(await locationOf(c)).toMatchObject({ note_code: "GBP_HTTP_429" });
  // approved: the next poll reads the reviews and the note goes
  await poll(c);
  expect(await locationOf(c)).toMatchObject({ note_code: null, total_reviews: 0, polled_at: expect.any(String) });
  // listing the locations says the same in words
  gbp.quota = "zero";
  expect(await findGbpLocations({ client_id: c })).toEqual({
    ok: false,
    error: "Waiting for Google's API approval: the locations can be listed once Google approves this app's Business Profile access.",
  });
});

test("an owner replies to a review once; a lost answer is checked on Google before anything is sent again", async () => {
  const c = await reviewsClient("Replies");
  await poll(c);
  gbp.put(LOCATION, "r1", { name: "Dana Fox", comment: "Great job" });
  gbp.put(LOCATION, "r2", { name: "Eve Moss" });
  gbp.put(LOCATION, "r3", { name: "Fay Hart" });
  await poll(c);
  const byRef = new Map((await reviewsOf(c)).map((r) => [r.review_ref.split("/").at(-1), r.id]));

  as(owner);
  expect(await replyToReview({ review_id: byRef.get("r1")!, text: "  Thank you, Dana!  " })).toEqual({ ok: true, data: { state: "PENDING" } });
  expect(gbp.replies).toEqual([{ review: `${LOCATION}/reviews/r1`, body: { comment: "Thank you, Dana!" } }]);
  expect((await reviewsOf(c)).find((r) => r.id === byRef.get("r1"))).toMatchObject({ reply_text: "Thank you, Dana!", reply_state: "PENDING" });
  const audit = ok(await admin.from("audit_log").select("action, actor_user_id, object_id, after").eq("client_id", c).eq("action", "review.replied"), "read the audit");
  expect(audit).toEqual([{ action: "review.replied", actor_user_id: owner.id, object_id: String(byRef.get("r1")), after: null }]);
  expect(await replyToReview({ review_id: byRef.get("r1")!, text: "Again" })).toEqual({ ok: false, error: "This review already has a reply." });
  expect(gbp.replies).toHaveLength(1);

  // Google stored it but the answer was lost: the review is read, the reply is there, nothing is sent again
  gbp.loseNextReply = true;
  expect(await replyToReview({ review_id: byRef.get("r2")!, text: "Thanks, Eve" })).toEqual({ ok: true, data: { state: "PENDING" } });
  expect(gbp.replies.filter((r) => r.review.endsWith("/r2"))).toHaveLength(1);
  // fix round 1 (M5): read once before the first PUT, then once to settle the lost answer
  expect(gbp.gets.filter((name) => name.endsWith("/r2"))).toEqual([`${LOCATION}/reviews/r2`, `${LOCATION}/reviews/r2`]);

  // lost before Google stored it, then the check fails too: not known, so the owner is told to look on Google
  gbp.dropNextReply = true;
  gbp.failGetsAfter = gbp.gets.length + 1; // the read before the PUT answers; the settling read does not
  expect(await replyToReview({ review_id: byRef.get("r3")!, text: "Thanks, Fay" })).toEqual({ ok: false, error: "Not sure it was posted: check Google before trying again" });
  expect(gbp.replies.filter((r) => r.review.endsWith("/r3"))).toHaveLength(1);
  expect((await reviewsOf(c)).find((r) => r.id === byRef.get("r3"))).toMatchObject({ reply_text: null });
  gbp.failGetsAfter = Number.POSITIVE_INFINITY;

  // fix round 1 (M6): lost before Google stored it, and the settling read shows no reply: the same PUT once more, one reply on Google
  gbp.dropNextReply = true;
  expect(await replyToReview({ review_id: byRef.get("r3")!, text: "Thanks, Fay" })).toEqual({ ok: true, data: { state: "PENDING" } });
  expect(gbp.replies.filter((r) => r.review.endsWith("/r3")).map((r) => r.body)).toEqual([{ comment: "Thanks, Fay" }, { comment: "Thanks, Fay" }, { comment: "Thanks, Fay" }]);
  expect(gbp.reviews.get(LOCATION)!.find((r) => r.reviewId === "r3")!.reviewReply).toMatchObject({ comment: "Thanks, Fay" });

  // fix round 1 (M5): a reply written on Google since the last poll is never replaced: it is stored, and nothing is posted
  gbp.put(LOCATION, "r4", { name: "Gus Pine" });
  await poll(c);
  const r4 = (await reviewsOf(c)).find((r) => r.review_ref.endsWith("/r4"))!;
  gbp.reviews.get(LOCATION)!.find((r) => r.reviewId === "r4")!.reviewReply = { comment: "Thanks Gus, from the team", updateTime: new Date().toISOString(), reviewReplyState: "APPROVED" };
  const puts = gbp.replies.length;
  expect(await replyToReview({ review_id: r4.id, text: "Thank you!" })).toEqual({ ok: false, error: "This review already has a reply on Google. It shows here now." });
  expect(gbp.replies).toHaveLength(puts);
  expect((await reviewsOf(c)).find((r) => r.id === r4.id)).toMatchObject({ reply_text: "Thanks Gus, from the team", reply_state: "APPROVED" });

  // too long for Google (4,096 bytes): refused before any call
  expect(await replyToReview({ review_id: byRef.get("r3")!, text: "é".repeat(2049) })).toMatchObject({ ok: false, fieldErrors: { text: expect.stringContaining("4,096 bytes") } });
  // staff cannot reply
  const staff = await fx.member("staff", [c]);
  as(staff);
  expect(await replyToReview({ review_id: byRef.get("r1")!, text: "Hi" })).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(gbp.replies).toHaveLength(puts);
});

test("a workflow posts a reply only while the owner allows it (EN171)", async () => {
  const c = await reviewsClient("Workflow reply");
  const replies = flow({ nodes: [{ id: "n_reply001", type: "action", kind: "gbp.reply", params: { text: "Thank you for the review." } }] });
  const { workflowId } = await publishWorkflow(fx, { id: c }, replies);
  await poll(c);
  gbp.put(LOCATION, "w1", { name: "Dana Fox" });
  await poll(c);
  await tick();
  // fix round 1 (I1 interim, EN183): the switch being off skips the step with its reason; the run ends, so the workflow takes the next review
  expect(await runsOf(workflowId)).toMatchObject([{ status: "completed", error_code: null }]);
  const skipped = ok(await admin.from("step_runs").select("status, error_code").eq("node_id", "n_reply001").eq("client_id", c), "read the step");
  expect(skipped).toEqual([{ status: "done", error_code: "REVIEW_CONSENT" }]);
  expect(gbp.replies).toEqual([]);

  as(owner);
  expect(await setReviewAutoReply({ client_id: c, on: true })).toEqual({ ok: true, data: { on: true } });
  const admin2 = await fx.member("admin");
  as(admin2);
  expect(await setReviewAutoReply({ client_id: c, on: false })).toEqual({ ok: false, error: "Only the owner can change this." });
  gbp.put(LOCATION, "w2", { name: "Eve Moss" });
  await poll(c);
  await tick();
  expect((await runsOf(workflowId)).map((r) => r.status)).toEqual(["completed", "completed"]);
  expect(gbp.replies).toEqual([{ review: `${LOCATION}/reviews/w2`, body: { comment: "Thank you for the review." } }]);
  expect((await reviewsOf(c)).find((r) => r.review_ref.endsWith("/w2"))).toMatchObject({ reply_text: "Thank you for the review.", reply_state: "PENDING" });
});

// Task 31b (EN183, review I1): each review is the subject of its own run, so two reviews in one poll start two runs and each gets its reply.
const replyStep: WorkflowNode = { id: "n_reply001", type: "action", kind: "gbp.reply", params: { text: "Thank you for the review." } };
const stepsOf = async (runId: number) => ok(await admin.from("step_runs").select("status, error_code").eq("enrollment_id", runId).order("id"), "read the steps");
async function allowReplies(clientId: number) {
  as(owner);
  expect(await setReviewAutoReply({ client_id: clientId, on: true })).toEqual({ ok: true, data: { on: true } });
}
// The run's day of waiting passes, as in client-trash.test.ts
async function waitPasses(runId: number) {
  const past = new Date(Date.now() - 1_000).toISOString();
  const { wait: waiting } = ok(await admin.from("enrollments").select("wait").eq("id", runId).single(), "read the wait");
  const moved = { ...(waiting as Record<string, unknown>), ...("until" in (waiting as object) ? { until: past } : {}) };
  ok(await admin.from("enrollments").update({ next_run_at: past, wait: moved as never }).eq("id", runId).select("id"), "make the run due");
}
// A database refusal (one trigger on public.reviews) for the length of `body`; one statement per superuserExec call (db.ts)
async function refusing(name: string, when: string, body: () => Promise<unknown>) {
  superuserExec(`create function public.${name}() returns trigger language plpgsql as $f$ begin raise exception 'test refusal'; end $f$`);
  superuserExec(`create trigger ${name} before insert or update on public.reviews for each row when (${when}) execute function public.${name}()`);
  try {
    await body();
  } finally {
    superuserExec(`drop trigger ${name} on public.reviews`);
    superuserExec(`drop function public.${name}()`);
  }
}

test("two reviews in one poll start two runs of a Review received workflow, and each review gets its reply", async () => {
  const c = await reviewsClient("Two at once");
  await allowReplies(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow({ nodes: [replyStep] }));
  await poll(c);
  gbp.put(LOCATION, "t1", { name: "Dana Fox" });
  gbp.put(LOCATION, "t2", { name: "Eve Moss", at: Date.now() + 1_000 });
  await poll(c);
  await tick();
  expect(fx.automationEvents({ id: c }, "review.received")).toBe(2);
  const ids = new Map((await reviewsOf(c)).map((r) => [r.review_ref.split("/").at(-1), r.id]));
  const runs = await runsOf(workflowId);
  expect(runs.map((r) => `${r.status} ${r.subject_type} ${r.subject_id}`).sort()).toEqual([`completed review ${ids.get("t1")}`, `completed review ${ids.get("t2")}`].sort());
  expect(gbp.replies.map((r) => r.review).sort()).toEqual([`${LOCATION}/reviews/t1`, `${LOCATION}/reviews/t2`]);
  expect((await reviewsOf(c)).map((r) => r.reply_text)).toEqual(["Thank you for the review.", "Thank you for the review."]);
  expect(ok(await admin.from("enrollment_events").select("id").eq("workflow_id", workflowId).eq("kind", "blocked"), "read the run log")).toEqual([]);
});

test("a failed run for one review does not hold the next review", async () => {
  const c = await reviewsClient("Failed first");
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow({ nodes: [wait] }));
  await poll(c);
  gbp.put(LOCATION, "f1", { name: "Dana Fox" });
  await poll(c);
  const [first] = await runsOf(workflowId);
  ok(await admin.from("enrollments").update({ status: "failed", error_code: "GBP_FORBIDDEN" }).eq("id", first!.id).select("id"), "fail the first run");
  gbp.put(LOCATION, "f2", { name: "Eve Moss" });
  await poll(c);
  const f2 = (await reviewsOf(c)).find((r) => r.review_ref.endsWith("/f2"))!;
  expect((await runsOf(workflowId)).map((r) => [r.status, r.subject_id])).toEqual([
    ["failed", first!.subject_id],
    ["active", f2.id],
  ]);
});

test("a run whose review was purged after 30 days ends with a plain reason, and posts nothing", async () => {
  const c = await reviewsClient("Purged");
  await allowReplies(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow({ nodes: [wait, replyStep] }));
  await poll(c);
  gbp.put(LOCATION, "p1", { name: "Dana Fox" });
  await poll(c);
  const [run] = await runsOf(workflowId);
  expect(run).toMatchObject({ status: "active", subject_type: "review" });
  // the review is purged (EN172) while the run waits its day; then the day passes
  superuserExec(`update public.reviews set fetched_at = now() - interval '31 days' where client_id = ${c}`);
  superuserExec("select private.reviews_purge()");
  expect(await reviewsOf(c)).toEqual([]);
  await waitPasses(run!.id);
  await tick();
  expect((await runsOf(workflowId))[0]).toMatchObject({ status: "completed", error_code: null });
  expect((await stepsOf(run!.id)).at(-1)).toEqual({ status: "done", error_code: "REVIEW_GONE" });
  expect(gbp.replies).toEqual([]);
});

test("a reply already on Google that cannot be saved here still ends the step as already replied, never unknown", async () => {
  const c = await reviewsClient("Kept reply");
  await allowReplies(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow({ nodes: [wait, replyStep] }));
  await poll(c);
  gbp.put(LOCATION, "k1", { name: "Dana Fox" });
  await poll(c);
  const [run] = await runsOf(workflowId);
  // the business answered on Google before the step ran; saving that reply here fails
  gbp.reviews.get(LOCATION)!.find((r) => r.reviewId === "k1")!.reviewReply = { comment: "Thanks from the team", updateTime: new Date().toISOString(), reviewReplyState: "APPROVED" };
  await waitPasses(run!.id);
  await refusing(`refuse_kept_${c}`, `new.client_id = ${c} and new.reply_text is not null`, () => tick());
  expect((await runsOf(workflowId))[0]).toMatchObject({ status: "completed" });
  expect((await stepsOf(run!.id)).at(-1)).toEqual({ status: "done", error_code: "ALREADY_REPLIED" });
  expect(gbp.replies).toEqual([]);
  expect(logged).toContainEqual(["gbp: a reply already on Google could not be saved", { code: "P0001", clientId: c, reviewId: run!.subject_id }]);
});

test("one location's database failure is noted on it, and the other locations are still checked", async () => {
  const c = await reviewsClient("Two places");
  const OTHER = "accounts/101/locations/202";
  gbp.accounts = [{ name: "accounts/101", locations: [{ name: "locations/201", title: "Main St Plumbing" }, { name: "locations/202", title: "Oak Ave Plumbing" }] }];
  as(owner);
  expect(await saveGbpLocations({ client_id: c, refs: [OTHER, LOCATION] })).toEqual({ ok: true, data: { saved: 2 } });
  gbp.put(OTHER, "o1", { name: "Dana Fox" });
  gbp.put(LOCATION, "m1", { name: "Eve Moss" });
  // the failing location comes first in the poll's order
  ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", c).select("id"), "make the poll due");
  ok(await admin.from("review_locations").update({ next_poll_at: new Date(Date.now() - 60_000).toISOString() }).eq("client_id", c).eq("location_ref", OTHER).select("id"), "due first");
  ok(await admin.from("review_locations").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", c).eq("location_ref", LOCATION).select("id"), "due second");
  await refusing(`refuse_place_${c}`, `new.client_id = ${c} and new.location_ref = '${OTHER}'`, () => tick());
  const places = ok(await admin.from("review_locations").select("location_ref, note_code, polled_at, next_poll_at").eq("client_id", c), "read the locations");
  const failed = places.find((l) => l.location_ref === OTHER)!;
  expect(failed).toMatchObject({ note_code: "DB_P0001", polled_at: null });
  expect(Date.parse(failed.next_poll_at)).toBeGreaterThan(Date.now() + 29 * 60_000); // moved on: it no longer comes first every poll
  expect(places.find((l) => l.location_ref === LOCATION)).toMatchObject({ note_code: null, polled_at: expect.any(String) });
  expect((await reviewsOf(c)).map((r) => r.review_ref)).toEqual([`${LOCATION}/reviews/m1`]);
  expect(await connectionOf(c)).toMatchObject({ status: "connected", last_error_code: null });
  expect(logged).toContainEqual(["gbp: a location's check failed", { code: "DB_P0001", clientId: c, locationId: expect.any(Number) }]);
});

// M6: the daily full re-read counts as done only when it reached the end of Google's list
test("a full re-read cut short by its page limit is done again on the next poll", async () => {
  const c = await reviewsClient("Many");
  for (let i = 0; i < 501; i++) gbp.put(LOCATION, `m${i}`, { name: "A Customer", at: Date.now() - (i + 1) * 60_000 });
  await poll(c);
  expect(gbp.lists).toHaveLength(10); // 10 pages of 50: one review left unread
  expect(await locationOf(c)).toMatchObject({ full_read_at: null, poll_cursor: expect.any(String) });
  gbp.reviews.set(LOCATION, gbp.reviews.get(LOCATION)!.slice(0, 3));
  gbp.lists.length = 0;
  await poll(c);
  expect(gbp.lists).toHaveLength(1);
  expect((await locationOf(c)).full_read_at).toEqual(expect.any(String));
});

test("only a location Google lists can be chosen", async () => {
  const c = await reviewsClient("Choice");
  as(owner);
  expect(await saveGbpLocations({ client_id: c, refs: ["accounts/999/locations/1"] })).toEqual({ ok: false, error: "Google no longer lists one of these locations. Find the locations again." });
  expect(await saveGbpLocations({ client_id: c, refs: [] })).toEqual({ ok: true, data: { saved: 0 } });
  expect(ok(await admin.from("review_locations").select("id").eq("client_id", c), "read the locations")).toEqual([]);
  const staff = await fx.member("staff", [c]);
  as(staff);
  expect(await findGbpLocations({ client_id: c })).toEqual({ ok: false, error: "Only owners and admins can do this." });
});
