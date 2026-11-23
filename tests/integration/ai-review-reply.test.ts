// The AI step end to end (engine Task 33) against the local Supabase, the Google Business Profile mock and a fake Anthropic client: a new
// review gets an AI draft, waits for an owner's approval, and the approved text (with the owner's edit) is posted on Google; the monthly
// cap, a client without the AI add-on and a funding client stop the step into its on_fail with nothing called; what goes on Google passes
// the content gate (EN199 M3). No real Anthropic call and no key: ANTHROPIC_API_KEY is empty for the whole file.
import type Anthropic from "@anthropic-ai/sdk";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
import { setReviewAutoReply } from "@/lib/actions/reviews";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { REASON_TEXT } from "@/lib/automation/describe";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";
import { type GbpMock, startGbpMock } from "./mocks/gbp";

const admin = localAdmin();
const CLIENT_ID = "integration-ai-client";
const CLIENT_SECRET = "integration-ai-secret";
const LOCATION = "accounts/101/locations/201";
const REVIEW_WORDS = "Fixed our leak in an hour";
const DRAFT = "Thank you, we are glad the leak is fixed.";
let fx: Fixture;
let owner: Member;
let gbp: GbpMock;
let logged: unknown[][] = [];

// The fake Anthropic client: beta.messages.create answers with the draft and a fixed usage, and records what it was asked.
function fakeAi(text = DRAFT) {
  const create = vi.fn(async (params: { model: string }) => ({
    model: params.model,
    stop_reason: "end_turn",
    content: [{ type: "text", text: JSON.stringify({ text }) }],
    usage: { input_tokens: 1_000, output_tokens: 200, iterations: null },
  }));
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}

const as = (member: Member) => {
  session.client = member.client;
  session.redirectedTo = null;
};
// A client with Business Profile connected through the app (the mock's sign-in and the callback), its one location chosen, and workflow
// replies allowed by the owner.
async function reviewsClient(name: string): Promise<number> {
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: "America/Chicago" }).select("id").single(), "make a client").id;
  as(owner);
  await startGoogleConnect({ client_id: id, scopes: ["gbp"] }).catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
  });
  const back = (await fetch(session.redirectedTo!, { redirect: "manual" })).headers.get("location")!;
  await googleCallback(new NextRequest(back));
  await findGbpLocations({ client_id: id });
  expect(await saveGbpLocations({ client_id: id, refs: [LOCATION] })).toEqual({ ok: true, data: { saved: 1 } });
  expect(await setReviewAutoReply({ client_id: id, on: true })).toEqual({ ok: true, data: { on: true } });
  return id;
}
const withAddon = async (clientId: number) => ok(await admin.from("client_billing").upsert({ client_id: clientId, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "give the AI add-on");
// EN217: the Starter plan includes AI Plus (1,500 written replies a month); no Stripe add-on
const onStarter = async (clientId: number) => ok(await admin.from("client_plans").upsert({ client_id: clientId, plan_key: "starter" }, { onConflict: "client_id" }).select("client_id"), "put the client on Starter");
// The 1st of this month in the client's zone (America/Chicago), as private.usage_month keys usage_counters
const clientMonth = () => `${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit" }).format(new Date())}-01`;
const repliesUsed = async (clientId: number) =>
  ok(await admin.from("usage_counters").select("used").eq("client_id", clientId).eq("metric", "ai_messages").eq("month", clientMonth()), "read the written replies")[0]?.used ?? 0;
async function poll(clientId: number, ai: Anthropic) {
  ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", clientId).select("id"), "make the poll due");
  ok(await admin.from("review_locations").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", clientId).select("id"), "make the location due");
  await tick({ providers: { ai } });
}
const runsOf = async (workflowId: number) => ok(await admin.from("enrollments").select("id, status, error_code, node_id, vars, wait").eq("workflow_id", workflowId).order("id"), "read the runs");
const tasksOf = async (clientId: number) => ok(await admin.from("tasks").select("title").eq("client_id", clientId).order("id"), "read the tasks");
const usageOf = async (clientId: number) => ok(await admin.from("ai_usage").select("cost_microcents, calls").eq("client_id", clientId), "read the AI use");
const failedLines = async (workflowId: number) => ok(await admin.from("enrollment_events").select("reason_code").eq("workflow_id", workflowId).eq("kind", "step_failed"), "read the run log").map((e) => e.reason_code);

// The pack template itself (packs/shared/workflows.json "Reply to new reviews"): a draft, an owner's approval, the reply on Google; a draft
// that cannot be written leaves a task to reply by hand and ends the run.
const reviewReply = (): WorkflowDefinition => JSON.parse(readFileSync(join(process.cwd(), "packs/shared/workflows.json"), "utf8")).review_reply.definition;
// The first poll records what Google has and starts nothing; the next one brings the new review.
async function newReview(clientId: number, ai: Anthropic, ref = "r1") {
  await poll(clientId, ai);
  gbp.put(LOCATION, ref, { name: "Dana Fox", stars: "FIVE", comment: REVIEW_WORDS });
  await poll(clientId, ai);
  await tick({ providers: { ai } });
}
async function approve(runId: number, edits: Record<string, string>) {
  const since = ((await runsOf((await admin.from("enrollments").select("workflow_id").eq("id", runId).single()).data!.workflow_id)).find((r) => r.id === runId)!.wait as { since: string }).since;
  const { error } = await owner.client.rpc("enrollment_approve", { p_enrollment_id: runId, p_node_id: "n_appr0001", p_since: since, p_approve: true, p_edits: edits });
  expect(error).toBeNull();
}

beforeAll(async () => {
  vi.stubEnv("APP_URL", "http://app.example.test");
  vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", CLIENT_SECRET);
  vi.stubEnv("ANTHROPIC_API_KEY", "");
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
  gbp.replies.length = 0;
  gbp.quota = "approved";
  logged = [];
  for (const level of ["error", "info", "log", "warn"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push([level, ...args]));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // the log holds codes, ids, the model, the token counts and the label: never the review, the prompt or the draft
  const text = JSON.stringify(logged).toLowerCase();
  for (const secret of [REVIEW_WORDS, DRAFT, "Dana Fox", "two sentences", CLIENT_SECRET]) expect(text).not.toContain(secret.toLowerCase());
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await gbp.close();
  vi.unstubAllEnvs();
});

test("a review gets a draft, an owner approves it with an edit, and the reply is posted", async () => {
  const c = await reviewsClient("Reply");
  await withAddon(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, reviewReply());
  const ai = fakeAi();
  await newReview(c, ai.client);

  // the draft: Sonnet 5.5, the review's words inside the input tags, nothing posted yet, the run waiting for an owner or admin
  expect(ai.create).toHaveBeenCalledTimes(1);
  const asked = ai.create.mock.calls[0]![0] as { model: string; messages: { content: string }[] };
  expect(asked.model).toBe("claude-sonnet-5-5");
  expect(asked.messages[0]!.content).toContain(REVIEW_WORDS);
  expect(asked.messages[0]!.content).not.toContain("Dana Fox"); // the reviewer's name is never an input
  const [run] = await runsOf(workflowId);
  expect(run).toMatchObject({ status: "active", node_id: "n_appr0001", vars: { draft_reply: DRAFT } });
  expect(gbp.replies).toEqual([]);
  // its cost, from the price table: 1,000 input and 200 output tokens on Sonnet 5.5
  expect(await usageOf(c)).toEqual([{ cost_microcents: 400_000, calls: 1 }]);
  expect(logged.find((line) => line[0] === "info")?.[2]).toMatchObject({ model: "claude-sonnet-5-5", inputTokens: 1_000, outputTokens: 200 });

  await approve(run!.id, { reply: "Thank you, Dana! We are glad the leak is fixed." });
  await tick({ providers: { ai: ai.client } });
  expect(gbp.replies).toEqual([{ review: `${LOCATION}/reviews/r1`, body: { comment: "Thank you, Dana! We are glad the leak is fixed." } }]);
  expect((await runsOf(workflowId))[0]).toMatchObject({ status: "completed" });
  expect(ai.create).toHaveBeenCalledTimes(1);
});

test("an approved reply that promises results is not posted (the content gate on Google replies)", async () => {
  const c = await reviewsClient("Gate");
  await withAddon(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, reviewReply());
  const ai = fakeAi();
  await newReview(c, ai.client);
  const [run] = await runsOf(workflowId);
  await approve(run!.id, { reply: "We guarantee more revenue for you next time." });
  await tick({ providers: { ai: ai.client } });
  expect(gbp.replies).toEqual([]);
  expect((await runsOf(workflowId))[0]).toMatchObject({ status: "failed", error_code: "REVENUE_PROMISE" });
});

test("the monthly cap stops AI steps into on_fail", async () => {
  const c = await reviewsClient("Cap");
  await withAddon(c);
  ok(await admin.from("messaging_settings").upsert({ client_id: c, ai_monthly_cap_cents: 0 }, { onConflict: "client_id" }).select("client_id"), "set the cap to zero");
  const { workflowId } = await publishWorkflow(fx, { id: c }, reviewReply());
  const ai = fakeAi();
  await newReview(c, ai.client);
  expect(ai.create).not.toHaveBeenCalled();
  expect(await failedLines(workflowId)).toEqual(["AI_CAP_REACHED"]);
  // the template's own on_fail: a task to reply by hand, and the run ends before the approval
  expect((await tasksOf(c)).map((t) => t.title)).toEqual(["Reply to the new review yourself: no draft could be written"]);
  expect((await runsOf(workflowId))[0]).toMatchObject({ status: "exited" });
  expect(gbp.replies).toEqual([]);
});

// Fix round 1 (EN217, review I1): AI from the plan, counted against its written replies
test("a Starter client (AI tier from its plan) runs the draft, counted against its written replies", async () => {
  const c = await reviewsClient("Starter");
  await onStarter(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, reviewReply());
  const ai = fakeAi();
  await newReview(c, ai.client);
  expect(ai.create).toHaveBeenCalledTimes(1);
  expect((await runsOf(workflowId))[0]).toMatchObject({ status: "active", node_id: "n_appr0001", vars: { draft_reply: DRAFT } });
  expect(await repliesUsed(c)).toBe(1);
});

test("written replies at the plan's limit stop the step into on_fail, with nothing called", async () => {
  const c = await reviewsClient("Used up");
  await onStarter(c);
  ok(await admin.from("usage_counters").insert({ client_id: c, metric: "ai_messages", month: clientMonth(), used: 1_500 }).select("client_id"), "use up the written replies");
  const { workflowId } = await publishWorkflow(fx, { id: c }, reviewReply());
  const ai = fakeAi();
  await newReview(c, ai.client);
  expect(ai.create).not.toHaveBeenCalled();
  expect(await failedLines(workflowId)).toEqual(["AI_REPLIES_USED_UP"]);
  expect((await tasksOf(c)).map((t) => t.title)).toEqual(["Reply to the new review yourself: no draft could be written"]);
  expect(await repliesUsed(c)).toBe(1_500); // a refused take adds nothing
  expect(await usageOf(c)).toEqual([]);
});

// Task 92 C84 (T33 re-review m2): with no key and no client handed in, nothing can be called, so no written reply is taken for it
test("with no AI key the step fails AI_NOT_CONFIGURED before a written reply is taken", async () => {
  const c = await reviewsClient("No key");
  await onStarter(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, reviewReply());
  await newReview(c, undefined as unknown as Anthropic);
  expect(await failedLines(workflowId)).toEqual(["AI_NOT_CONFIGURED"]);
  expect(await repliesUsed(c)).toBe(0);
  expect(await usageOf(c)).toEqual([]);
});

test("a client without the AI add-on, and a funding client, call nothing", async () => {
  const plain = await reviewsClient("No add-on");
  const { workflowId } = await publishWorkflow(fx, { id: plain }, reviewReply());
  const ai = fakeAi();
  await newReview(plain, ai.client);
  expect(await failedLines(workflowId)).toEqual(["AI_ADDON_NEEDED"]);

  const funding = await reviewsClient("Funding");
  await withAddon(funding);
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", funding).select("id"), "make it a funding client");
  const second = await publishWorkflow(fx, { id: funding }, reviewReply());
  await newReview(funding, ai.client, "r2");
  expect(await failedLines(second.workflowId)).toEqual(["AI_PACK_EXCLUDED"]);
  expect(ai.create).not.toHaveBeenCalled();
  expect(await usageOf(plain)).toEqual([]);
  expect(await usageOf(funding)).toEqual([]);
});

// AIO-1 fix round 1 (review L5): the engine's AI step with AI off fails into the template's on_fail with its reason, nothing called and no
// written reply taken; item 12: a review's AI step is the Review replies job, so that job off stops it and Workflow AI steps off does not
test("with AI off, or Review replies off, the review's AI step fails into on_fail with its reason and calls nothing; Workflow AI steps off does not stop it", async () => {
  const cases = [["AI off", "ai_switch_set", "AI_OFF"], ["Reviews off", "review_replies", "AI_JOB_OFF_REVIEW_REPLIES"], ["Workflows off", "workflow", null]] as const;
  for (const [i, [name, off, reason]] of cases.entries()) {
    const c = await reviewsClient(name);
    await withAddon(c);
    const { error } = off === "ai_switch_set" ? await owner.client.rpc("ai_switch_set", { p_client_id: c, p_on: false }) : await owner.client.rpc("ai_job_set", { p_client_id: c, p_job: off, p_on: false });
    expect(error).toBeNull();
    const { workflowId } = await publishWorkflow(fx, { id: c }, reviewReply());
    const ai = fakeAi();
    await newReview(c, ai.client, `r${i + 10}`);
    if (reason === null) {
      expect(ai.create, name).toHaveBeenCalledTimes(1);
      expect((await runsOf(workflowId))[0], name).toMatchObject({ status: "active", node_id: "n_appr0001", vars: { draft_reply: DRAFT } });
      continue;
    }
    expect(ai.create, name).not.toHaveBeenCalled();
    expect(await failedLines(workflowId), name).toEqual([reason]);
    expect((await tasksOf(c)).map((t) => t.title), name).toEqual(["Reply to the new review yourself: no draft could be written"]);
    expect(await usageOf(c), name).toEqual([]);
  }
  expect(REASON_TEXT.AI_OFF).toBe("AI is off for this client (an owner or admin turned it off in Settings, AI)");
  expect(REASON_TEXT.AI_JOB_OFF_REVIEW_REPLIES).toBe('the AI job "Review replies" is off for this client (an owner or admin can turn it back on in Settings, AI)');
});
