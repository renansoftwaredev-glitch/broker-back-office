// Grant writer Phase 4 Task 6 (spec §7.1 to §7.3, §9.2) against the local Supabase and the Claude mock (ANTHROPIC_BASE_URL and a test-only
// key: no test reaches the real model or spends money). The nsf-rubric-full fixture is seeded into a funding client of its own, its
// writing started and its plan built through the actions as assigned staff; "request notes" queues one write_outline job a section, which
// the grant worker runs. The mock answers with tests/fixtures/grants/writer/model/outline-nsf.json (hand-written to the schema).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
// Task FW-f fix round 1 (M6): the guard's limits are frozen; this file's own copy stands in for them, so a test can lower one
const limits = vi.hoisted(() => ({}) as Record<string, number>);
vi.mock("@/lib/ai/step", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/step")>();
  Object.assign(limits, actual.GRANT_WRITER_INPUT_MAX);
  return { ...actual, GRANT_WRITER_INPUT_MAX: limits };
});

import { buildPlan, requestPlanNotes } from "@/lib/actions/grant-writing";
import { aiCostMicrocents } from "@/lib/ai/prices";
import { JOB_MAX_ATTEMPTS } from "@/lib/grants/jobs/backoff";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { writeOutline } from "@/lib/grants/jobs/write-outline";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";
import { type AnthropicMock, startAnthropicMock } from "../mocks/anthropic";
import { switchesOf, whileOff } from "./ai-switches";

const admin = localAdmin();
const ANSWER = (JSON.parse(readFileSync("tests/fixtures/grants/writer/model/outline-nsf.json", "utf8")) as { recorded: string; answer: Record<string, unknown> });
const USAGE = { input_tokens: 5_000, output_tokens: 1_500 };
const COST = aiCostMicrocents("claude-opus-5-5", { input: USAGE.input_tokens, output: USAGE.output_tokens });
// the answer as saved: fact:-9999 is no ref and the second question promises a result, so both are dropped; a gap keeps its one need
const KEPT = {
  purpose: "Show the reviewers how the field test of the soil sensor answers Intellectual Merit and Broader Impacts.",
  answers: ["item:-1408", "item:-1409"],
  evidence: ["fact:-1104", "fact:-1107", "item:-1416"],
  carry: ["claim:-1507", "claim:-1508"],
  gaps: [{ factKey: "staff_experience" }, { docKind: "support_letter" }],
  questions: ["Who leads the field test, and what is their experience?"],
};
let fx: Fixture;
let claude: AnthropicMock;
let staff: Member;
let clientId = 0;
let applicationId = 0;
let proposalId = 0;
let title = "";

const message = (body: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  status: 200,
  body: { id: "msg_plan", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(ANSWER.answer) }], stop_reason: "end_turn", stop_sequence: null, usage: USAGE, ...over },
});
const work = () => runGrantWorker({ admin, handlers: { write_outline: writeOutline } });
const sections = async () =>
  ok(await admin.from("grant_proposal_sections").select("id, title, plan_notes, notes_requested_at, notes_requested_by, notes_error").eq("proposal_id", proposalId).order("position"), "read the sections");
// the runs and jobs of this test's plan (each test builds the plan again, so earlier sections are gone)
const runs = async () =>
  ok(await admin.from("grant_writing_runs").select("id, section_id, workflow, prompt_version, model, input_tokens, output_tokens, cost_microcents, outcome, error_code, error_type, error_message, dropped")
    .in("section_id", (await sections()).map((s) => s.id)).order("id"), "read the runs");
const jobs = async () =>
  ok(await admin.from("grant_jobs").select("id, status, last_error_code, payload, client_id").in("dedupe_key", (await sections()).map((s) => `write_outline:${s.id}`))
    .order("id"), "read the jobs");
const told = async () => ok(await admin.from("notifications").select("user_id, text, link").eq("client_id", clientId).like("engine_key", `grant_plan_notes:${proposalId}:%`), "read the notices");
const used = async () => (await admin.from("ai_usage").select("cost_microcents").eq("client_id", clientId).maybeSingle()).data?.cost_microcents ?? 0;
const askAll = async () => {
  session.client = staff.client;
  const asked = await requestPlanNotes(clientId, applicationId, (await sections()).map((s) => s.id));
  if (!asked.ok) throw new Error(asked.error);
  return asked.data.asked;
};
// fix round 1 (I1): one section asked for, so its end alone decides the notice
const askFirst = async () => {
  session.client = staff.client;
  const [first] = await sections();
  const asked = await requestPlanNotes(clientId, applicationId, [first!.id]);
  if (!asked.ok) throw new Error(asked.error);
  return first!.id;
};
const noticed = async () => ok(await admin.from("notifications").select("text, repeats").eq("client_id", clientId).like("engine_key", `grant_plan_notes:${proposalId}:%`), "read the notices");
// a request whose job failed before any end: no call, no notes, the request over as failed, the requester told once
const endedFailed = async (sectionId: number) => {
  expect(claude.requests).toEqual([]);
  expect((await sections()).find((s) => s.id === sectionId)).toMatchObject({ plan_notes: null, notes_requested_at: null, notes_error: "failed" });
  expect(await noticed()).toEqual([{ text: `Some plan notes for ${title} could not be written. Open the plan to try again, or write them by hand.`, repeats: 1 }]);
};

beforeAll(async () => {
  claude = await startAnthropicMock({ keepBodies: true });
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant plan ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/seed-grant-writer.ts", "--client", String(clientId)], { encoding: "utf8", stdio: "pipe", timeout: 240_000 });
  const app = ok(await admin.from("grant_applications").select("id, workspace_id, grant_opportunities!inner(source_id, title)").eq("client_id", clientId)
    .eq("grant_opportunities.source_id", "fixture-writer-nsf-rubric-full").single(), "read the nsf application");
  applicationId = app.id;
  title = app.grant_opportunities.title;
  staff = await fx.member("staff", [clientId]);
  superuserExec(`insert into public.grant_workspace_staff (client_id, workspace_id, user_id) values (${clientId}, ${app.workspace_id}, '${staff.id}')`);
  proposalId = ok(await staff.client.rpc("grant_writing_start", { p_application_id: applicationId }), "start the writing");
}, 300_000);
afterAll(async () => {
  await fx?.cleanup();
  await claude?.close();
});
beforeEach(async () => {
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-a-real-one");
  claude.reply = (body) => message(body);
  claude.requests.length = 0;
  claude.bodies.length = 0;
  superuserExec(`update public.ai_usage set cost_microcents = 0 where client_id = ${clientId}`);
  // jobs another test or run left due would take the claims: set them aside (local database only)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
  superuserExec(`delete from public.notifications where client_id = ${clientId} and engine_key like 'grant_plan_notes:%'`);
  // a fresh plan from the fixture (no section has text, so it builds again)
  session.client = staff.client;
  const built = await buildPlan(clientId, applicationId);
  expect(built).toEqual({ ok: true, data: { sections: 3 } });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("writes the notes of each section: one high-effort call and one run each, the cost added before the run, and the requester told", async () => {
  expect(grantJobHandlers.write_outline).toBe(writeOutline);
  expect(ANSWER.recorded).toBe("hand-written");
  const calls = vi.spyOn(admin as unknown as { rpc: (name: string, ...rest: unknown[]) => unknown }, "rpc"); // untyped: the typed spy is too deep for tsc
  const before = await used();
  expect(await askAll()).toBe(3);
  const bySection = (a: { sectionId: number }, b: { sectionId: number }) => a.sectionId - b.sectionId;
  expect((await jobs()).map((j) => ({ ...(j.payload as { sectionId: number }), status: j.status, client: j.client_id })).sort(bySection))
    .toEqual((await sections()).map((s) => ({ proposalId, sectionId: s.id, status: "queued", client: clientId })).sort(bySection));
  expect(await work()).toEqual({ processed: 3 });

  expect(claude.requests).toEqual([{ model: "claude-opus-5-5" }, { model: "claude-opus-5-5" }, { model: "claude-opus-5-5" }]);
  const sent = claude.bodies.map((b) => JSON.parse(b) as { output_config: { effort: string }; max_tokens: number; system: string; messages: { content: string }[] });
  expect(sent.map((s) => [s.output_config.effort, s.max_tokens])).toEqual([["high", 8_000], ["high", 8_000], ["high", 8_000]]);
  expect(sent[0]!.system).toMatch(/untrusted/i);
  // one section a call (in the order the jobs were claimed)
  expect(sent.map((s) => JSON.parse(s.messages[0]!.content.replace(/^<input>\n/, "").replace(/\n<\/input>$/, "")).section.title).sort())
    .toEqual(["Commercialization Plan", "Project Description", "Project Summary"]);

  const rows = await sections();
  for (const s of rows) expect(s, s.title).toMatchObject({ plan_notes: KEPT, notes_requested_at: null, notes_error: null });
  const made = await runs();
  expect(made.map((r) => r.section_id).sort()).toEqual(rows.map((s) => s.id).sort());
  for (const r of made)
    expect(r).toMatchObject({ workflow: "plan", prompt_version: "plan-2", model: "claude-opus-5-5", input_tokens: 5_000, output_tokens: 1_500, cost_microcents: COST, outcome: "ok", error_code: null, dropped: 2 });
  expect(await used()).toBe(before + 3 * COST);
  // per section: the cost, then the run, then the notes
  const order = calls.mock.calls.map((c) => c[0]).filter((name) => ["ai_usage_add", "grant_writing_run_add", "grant_plan_notes_save"].includes(name));
  expect(order).toEqual(Array(3).fill(["ai_usage_add", "grant_writing_run_add", "grant_plan_notes_save"]).flat());

  expect(await told()).toEqual([{ user_id: staff.id, text: `The plan notes for ${title} are ready to review.`, link: `/clients/${clientId}/grants/applications/${applicationId}/writing/plan` }]);
  expect((await jobs()).map((j) => [j.status, j.last_error_code])).toEqual([["done", null], ["done", null], ["done", null]]);
});

it("a re-run after the lock ran out makes no second call: none once the notes are saved, none when the run was saved but not the notes", async () => {
  await askAll();
  await work();
  const [job] = await jobs();
  const rerun = () => writeOutline({ id: job!.id, kind: "write_outline", payload: job!.payload as Record<string, unknown>, client_id: clientId, attempts: 2 },
    { admin, deadline: Date.now() + 35_000 });
  await rerun();
  expect([claude.requests.length, (await runs()).length]).toEqual([3, 3]);

  // the first try's run landed, its notes did not, and the request is still open
  const sectionId = Number((job!.payload as { sectionId: number }).sectionId);
  superuserExec(`update public.grant_proposal_sections s set plan_notes = null,
                   notes_requested_at = (select r.created_at - interval '1 second' from public.grant_writing_runs r where r.section_id = s.id)
                 where s.id = ${sectionId}`);
  await rerun();
  expect([claude.requests.length, (await runs()).length]).toEqual([3, 3]);
  expect((await sections()).find((s) => s.id === sectionId)).toMatchObject({ plan_notes: null, notes_requested_at: null, notes_error: "not_saved" });
});

it("a refusal saves no notes, records the refused run and its cost, ends the job refused and tells the requester", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  claude.reply = (body) => message(body, { stop_reason: "refusal", content: [] });
  const before = await used();
  await askAll();
  await work();
  expect(claude.requests.length).toBe(3);
  for (const s of await sections()) expect(s).toMatchObject({ plan_notes: null, notes_requested_at: null, notes_error: "refused" });
  const made = await runs();
  expect(made.map((r) => [r.outcome, r.error_code, r.cost_microcents])).toEqual(Array(3).fill(["refused", "AI_REFUSED", COST]));
  expect(await used()).toBe(before + 3 * COST); // a refusal is billed
  expect((await jobs()).map((j) => [j.status, j.last_error_code])).toEqual(Array(3).fill(["failed", "AI_REFUSED"]));
  expect((await told()).map((n) => n.text)).toEqual([`Some plan notes for ${title} could not be written. Open the plan to try again, or write them by hand.`]);
});

it("an answer that misses the schema saves no notes and ends bad_output", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  claude.reply = (body) => message(body, { content: [{ type: "text", text: JSON.stringify({ purpose: "Only a purpose." }) }] });
  await askAll();
  await work();
  for (const s of await sections()) expect(s).toMatchObject({ plan_notes: null, notes_error: "bad_output" });
  expect((await runs()).map((r) => r.outcome)).toEqual(["bad_output", "bad_output", "bad_output"]);
});

it("cap reached: no call reaches the model, each run is cap_reached and no notes are saved", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  superuserExec(`insert into public.ai_usage (client_id, month, cost_microcents, calls) values (${clientId}, private.usage_month(${clientId}), 2000000000, 1)
                 on conflict (client_id, month) do update set cost_microcents = 2000000000`);
  await askAll();
  await work();
  expect(claude.requests).toEqual([]);
  expect((await runs()).map((r) => [r.outcome, r.error_code, r.model, r.cost_microcents])).toEqual(Array(3).fill(["cap_reached", "cap_reached", null, 0]));
  for (const s of await sections()) expect(s).toMatchObject({ plan_notes: null, notes_error: "cap_reached" });
  expect((await jobs()).map((j) => [j.status, j.last_error_code])).toEqual(Array(3).fill(["failed", "cap_reached"]));
});

// final merge fix round 1 (review I-4, M-7; ruling M-g)
it("AI off or the Grants job off: the request names the switch and queues nothing; turned off after it, each job makes no call, its run names the switch and it ends http_error", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const before = await used();
  for (const off of switchesOf(clientId)) {
    const { code, words } = off;
    session.client = staff.client;
    const ids = (await sections()).map((s) => s.id);
    const queued = (await jobs()).length;
    expect(await whileOff(off, () => requestPlanNotes(clientId, applicationId, ids))).toEqual({ ok: false, error: words });
    expect((await jobs()).length).toBe(queued);
    expect((await sections()).map((s) => s.notes_requested_at)).toEqual([null, null, null]);
    await askAll();
    await whileOff(off, work);
    expect(claude.requests, code).toEqual([]);
    expect((await runs()).slice(-3).map((r) => [r.outcome, r.error_code, r.cost_microcents])).toEqual(Array(3).fill(["http_error", code, 0]));
    for (const s of await sections()) expect(s).toMatchObject({ plan_notes: null, notes_requested_at: null, notes_error: "http_error" });
    expect((await jobs()).slice(-3).map((j) => [j.status, j.last_error_code])).toEqual(Array(3).fill(["failed", code]));
  }
  expect(await used()).toBe(before);
});

// fix round 1 (I1, T7-m): the three ways a job fails before it can end its request, each ended by the job's failure
it("an input that does not parse fails the job at once (GR100), ends the request and tells the requester once", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const sectionId = await askFirst();
  const input = `(select p.input_id from public.grant_proposals p where p.id = ${proposalId})`;
  superuserExec(`update public.grant_writer_inputs set packet = jsonb_set(packet, '{contractVersion}', '"writer-packet/9"') where id = ${input}`);
  try {
    await work();
  } finally {
    superuserExec(`update public.grant_writer_inputs set packet = jsonb_set(packet, '{contractVersion}', '"writer-packet/1"') where id = ${input}`);
  }
  expect((await jobs()).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "GR100"]]);
  await endedFailed(sectionId);
});

// Task FW-f: the API's own reason is kept on the run, scrubbed; an input over the kind's limit is refused before any call
const LIMIT = "You have reached your specified workspace API usage limits. You will regain access on 2026-12-01 at 00:00 UTC.";
it("an HTTP 400 keeps the API's error type and message on the run, a key in it taken out, and ends the request http_error", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  claude.reply = () => ({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message: `${LIMIT} Key sk-ant-api03-TESTONLY-0000.` }, request_id: "req_fwf" } });
  const sectionId = await askFirst();
  await work();
  expect(claude.requests.length).toBe(1);
  expect((await runs()).map((r) => [r.outcome, r.error_code, r.error_type, r.error_message, r.cost_microcents]))
    .toEqual([["http_error", "AI_HTTP_400", "invalid_request_error", `${LIMIT} Key [key].`, 0]]);
  expect((await sections()).find((s) => s.id === sectionId)).toMatchObject({ plan_notes: null, notes_requested_at: null, notes_error: "http_error" });
  expect((await jobs()).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "AI_HTTP_400"]]);
});

// fix round 1 (M1): what a request already ran counts whatever prompt version made it (a request open across a deploy)
it("a run this request made under another prompt version ends it: no second call", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const sectionId = await askFirst();
  const s = ok(await admin.from("grant_proposal_sections").select("workspace_id").eq("id", sectionId).single(), "read the section");
  ok(await admin.rpc("grant_writing_run_add", { p: { client_id: clientId, workspace_id: s.workspace_id, application_id: applicationId, proposal_id: proposalId,
    section_id: sectionId, workflow: "plan", prompt_version: "plan-0", outcome: "refused", error_code: "AI_REFUSED" } }), "a run under an older version");
  await work();
  expect(claude.requests).toEqual([]);
  expect((await sections()).find((x) => x.id === sectionId)).toMatchObject({ plan_notes: null, notes_requested_at: null, notes_error: "refused" });
});

// delta review M3: research that changes while the call runs is refused at the save (GR101), and the request ends stale, as for the job's
// own check before the call
it("research replaced while the call runs: the save refuses it, the request ends stale and the requester is told the research changed", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const input = `(select input_id from public.grant_proposals where id = ${proposalId})`;
  claude.reply = (body) => {
    superuserExec(`update public.grant_writer_inputs set superseded_at = now() where id = ${input}`);
    return message(body);
  };
  const sectionId = await askFirst();
  try {
    await work();
  } finally {
    superuserExec(`update public.grant_writer_inputs set superseded_at = null where id = ${input}`);
  }
  expect(claude.requests.length).toBe(1);
  expect((await runs()).map((r) => [r.outcome, r.error_code])).toEqual([["ok", null], ["stale", "GR101"]]);
  expect((await sections()).find((s) => s.id === sectionId)).toMatchObject({ plan_notes: null, notes_requested_at: null, notes_error: "stale" });
  expect((await jobs()).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "stale"]]);
  expect(await noticed()).toEqual([{ text: `Some plan notes for ${title} were not written. The research changed. Take the new research to go on.`, repeats: 1 }]);
});

it("an input over the plan's limit is refused before any call or run (input_too_large), and the requester is told to write the notes by hand", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const sectionId = await askFirst();
  const saved = limits.grant_outline!;
  limits.grant_outline = 100;
  try {
    await work();
  } finally {
    limits.grant_outline = saved;
  }
  expect(claude.requests).toEqual([]);
  expect(await runs()).toEqual([]);
  expect((await jobs()).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "input_too_large"]]);
  // FW-f-d: the requester is told why, and not to try again
  expect((await sections()).find((s) => s.id === sectionId)).toMatchObject({ plan_notes: null, notes_requested_at: null, notes_error: "too_large" });
  expect(await noticed()).toEqual([{ text: `Some plan notes for ${title} were not written: the research for a section is too large to send in one piece, and its notes can be written by hand.`, repeats: 1 }]);
});

it("the last try running out of time (no_time) ends the request and tells the requester once", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const sectionId = await askFirst();
  ok(await admin.from("grant_jobs").update({ attempts: JOB_MAX_ATTEMPTS }).eq("dedupe_key", `write_outline:${sectionId}`).eq("status", "queued").select("id"), "make the next try the last");
  // the handler is handed a deadline long past, so its call can never end in the route's time
  await runGrantWorker({ admin, handlers: { write_outline: (job, ctx) => writeOutline(job, { ...ctx, deadline: Date.now() - 300_000 }) } });
  expect((await jobs()).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "no_time"]]);
  await endedFailed(sectionId);
});

it("a lock that ran out on the last try (lock_expired, where no handler runs) ends the request and tells the requester once", async () => {
  const sectionId = await askFirst();
  ok(await admin.from("grant_jobs").update({ status: "running", attempts: JOB_MAX_ATTEMPTS + 1, locked_until: new Date(Date.now() - 60_000).toISOString() })
    .eq("dedupe_key", `write_outline:${sectionId}`).eq("status", "queued").select("id"), "a try that took its lock and never ended");
  expect(await work()).toEqual({ processed: 0 });
  expect((await jobs()).map((j) => [j.status, j.last_error_code])).toEqual([["failed", "lock_expired"]]);
  await endedFailed(sectionId);
});
