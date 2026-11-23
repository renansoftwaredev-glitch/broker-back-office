// Task AIO-1 Part A (EN1000, EN1007), against the database: B3 every door to the model asks the client's run first (ai_run_begin), which
// refuses while an owner or admin has turned AI off for the client, so nothing is called and nothing is written; B4 each call's ledger row
// gets its result, and a caller that counts the month's use (ai_usage_add) agrees with the ledger's sums. The doors take a fake client (no
// key, no network); the other doors' callers are in autopilot, reply-suggest, call-transcripts, demo-chat and receptionist-voice.
import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { z } from "zod";
import { AI_DOOR_JOBS, AI_JOBS, type AiDoor, type AiJob, jobOffCode } from "@/lib/ai/activity-words";
import { aiRun } from "@/lib/ai/run";
import { readStatement } from "@/lib/ai/statement";
import { AiError, receptionistSystem, runAiStep, runAiStructured, streamReceptionist } from "@/lib/ai/step";
import { runAnswerCheck } from "@/lib/business-audit/answers";
import { labelReply } from "@/lib/outreach/replies/labels";
import { scopedDb } from "@/lib/sync/scoped-db";
import { fakeClaude } from "../unit/receptionist/fixtures";
import { Fixture, localAdmin, ok, superuserExec } from "./db";

const admin = localAdmin();
let fx: Fixture;
let clientId: number;

const create = (text: string) =>
  vi.fn(async (params: { model: string }) => ({ model: params.model, stop_reason: "end_turn", content: [{ type: "text", text, citations: null }], usage: { input_tokens: 1_200, output_tokens: 80 } }));
const runsOf = async (id: number) =>
  ok(await admin.from("ai_runs").select("door, model, status, input_tokens, output_tokens, cost_microcents, error_code, finished_at").eq("client_id", id).order("id"), "read the AI runs");
const off = (id: number) => superuserExec(`insert into public.client_ai_off (client_id) values (${id}) on conflict do nothing`);
const on = (id: number) => superuserExec(`delete from public.client_ai_off where client_id = ${id}`);
const codeOf = (work: Promise<unknown>) => work.then(() => "no error", (e: unknown) => (e instanceof AiError ? e.code : (e as { code?: string }).code ?? String(e)));

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client("AI runs")).id;
  ok(await admin.from("client_billing").upsert({ client_id: clientId, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "give the AI add-on");
});
afterAll(async () => {
  await fx.cleanup();
});

test("every door: with AI off it calls nothing and writes nothing; on, one row with its result", async () => {
  const db = scopedDb(admin, clientId);
  const system = receptionistSystem({ business: "Harbor Air", never: [], rules: [], script: "Greet.", knowledge: "", funding: false });
  const doors: [string, (client: Anthropic & { calls: () => number }) => Promise<unknown>][] = [
    ["runAiStep", (c) => runAiStep({ kind: "summarize", input: { "contact.first_name": "Ana" }, guardrails: [], funding: false, timeZone: "America/Chicago", run: aiRun(db, "workflow"), client: c })],
    ["runAiStructured", (c) => runAiStructured({ kind: "fact_check", system: "S", input: "{}", schema: z.object({ ok: z.boolean() }), funding: false, run: aiRun(db, "fact_check"), client: c })],
    ["readStatement", (c) => readStatement({ pdf: new Uint8Array([1]), pageCount: 1, run: aiRun(db, "statement"), client: c })],
    ["runAnswerCheck", (c) => runAnswerCheck({ name: "Lumen", domain: "lumen.example", city: "Austin", region: "TX", timezone: null, questions: ["q1 Austin"] }, c, Date.now() + 80_000, aiRun(db, "audit_answers"))],
    ["streamReceptionist", async (c) => {
      for await (const _ of streamReceptionist({ system, facts: {}, tools: [], turns: [{ who: "caller", text: "Hi" }], funding: false, run: aiRun(db, "demo_chat"), client: c })) void _;
    }],
  ];
  const clientFor = (name: string) => {
    if (name === "streamReceptionist") {
      const { client, create: made } = fakeClaude({ chunks: ["Thanks."] });
      return Object.assign(client as unknown as Anthropic, { calls: () => made.mock.calls.length });
    }
    const answer = name === "runAiStep" ? JSON.stringify({ note: "Called back." }) : name === "runAiStructured" ? JSON.stringify({ ok: true })
      : name === "readStatement" ? JSON.stringify({ is_bank_statement: false, unreadable_pages: [], periods: [] }) : "Radiance Clinic.";
    const messages = name === "readStatement"
      ? { stream: vi.fn((params: { model: string }) => ({ finalMessage: async () => ({ model: params.model, stop_reason: "end_turn", content: [{ type: "text", text: answer }], usage: { input_tokens: 2_000, output_tokens: 300 } }) })) }
      : { create: create(answer) };
    const made = (messages as { create?: ReturnType<typeof create>; stream?: ReturnType<typeof vi.fn> }).create ?? (messages as { stream: ReturnType<typeof vi.fn> }).stream;
    return Object.assign({ beta: { messages } } as unknown as Anthropic, { calls: () => made!.mock.calls.length });
  };

  off(clientId);
  for (const [name, door] of doors) {
    const c = clientFor(name);
    expect(await codeOf(door(c)), name).toBe("AI_OFF");
    expect(c.calls(), name).toBe(0);
  }
  expect(await runsOf(clientId)).toEqual([]);

  on(clientId);
  for (const [name, door] of doors) {
    const c = clientFor(name);
    await door(c);
    expect(c.calls(), name).toBe(1);
  }
  const runs = await runsOf(clientId);
  expect(runs.map((r) => [r.door, r.status, r.error_code])).toEqual([
    ["workflow", "ok", null], ["fact_check", "ok", null], ["statement", "ok", null], ["audit_answers", "ok", null], ["demo_chat", "ok", null],
  ]);
  for (const r of runs) {
    expect(r.finished_at).not.toBeNull();
    expect(Number(r.input_tokens)).toBeGreaterThan(0);
    expect(Number(r.cost_microcents)).toBeGreaterThan(0);
  }
  superuserExec(`delete from public.ai_runs where client_id = ${clientId}`); // only definers write the ledger; the superuser clears it
});

test("a caller that counts the month's use agrees with the ledger's sums, a failed billed call included; the switch stops it first", async () => {
  const other = (await fx.client("AI runs labels")).id;
  ok(await admin.from("client_billing").upsert({ client_id: other, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "give the AI add-on");
  const db = scopedDb(admin, other);
  const label = (text: string) => ({ beta: { messages: { create: create(text) } } }) as unknown as Anthropic;
  // two labels and one unusable answer (billed, its cost counted too)
  expect(await labelReply(db, "Sure, what did you find?", label(JSON.stringify({ label: "interested" })))).toBe("interested");
  expect(await labelReply(db, "Some reply.", label(JSON.stringify({ label: "not now" })))).toBe("not_now");
  expect(await labelReply(db, "Another reply.", label("not json"))).toBeNull();
  const runs = await runsOf(other);
  expect(runs.map((r) => [r.door, r.status, r.error_code])).toEqual([["reply_labels", "ok", null], ["reply_labels", "ok", null], ["reply_labels", "error", "AI_BAD_OUTPUT"]]);
  const usage = ok(await admin.from("ai_usage").select("cost_microcents").eq("client_id", other).single(), "read the AI use");
  expect(Number(usage.cost_microcents)).toBe(runs.reduce((sum, r) => sum + Number(r.cost_microcents), 0));
  // turned off: nothing called, nothing more counted
  off(other);
  const silent = create(JSON.stringify({ label: "interested" }));
  expect(await labelReply(db, "A third reply.", { beta: { messages: { create: silent } } } as unknown as Anthropic)).toBeNull();
  expect(silent).not.toHaveBeenCalled();
  expect(await runsOf(other)).toHaveLength(3);
  on(other);
});

// AIO-1 fix round 1, item 12: a switch per AI job. Each door names its one job; ai_run_begin refuses AI002 while that job is off (the door's
// AiError is the job's own code), AI001 while all AI is off, and a job turned back on runs again. Auto-pilot's job is its own switch.
test("each job off stops only that job's doors, all AI off stops every door, and a job back on runs again", async () => {
  const id = (await fx.client("AI jobs")).id;
  const owner = await fx.owner();
  const db = scopedDb(admin, id);
  const doors = Object.keys(AI_DOOR_JOBS) as AiDoor[];
  const attempt = async () =>
    Object.fromEntries(await Promise.all(doors.map(async (door) => [door, await aiRun(db, door).begin("claude-haiku-5-5").then(() => "ran", (e: unknown) => (e instanceof AiError ? e.code : String(e)))])));
  const all = (result: string) => Object.fromEntries(doors.map((door) => [door, result]));
  // Auto-pilot's own switch (ai_replies_set's row), on for this test
  ok(await admin.from("client_ai_replies").insert({ client_id: id, auto_pilot: true, auto_suggest: false }).select("client_id"), "turn Auto-pilot on");
  expect(await attempt()).toEqual(all("ran"));
  for (const job of Object.keys(AI_JOBS) as AiJob[]) {
    if (job === "autopilot") ok(await admin.from("client_ai_replies").update({ auto_pilot: false }).eq("client_id", id).select("client_id"), "turn Auto-pilot off");
    else expect((await owner.client.rpc("ai_job_set", { p_client_id: id, p_job: job, p_on: false })).error).toBeNull();
    expect(await attempt(), job).toEqual(Object.fromEntries(doors.map((door) => [door, AI_DOOR_JOBS[door] === job ? jobOffCode(job) : "ran"])));
    if (job === "autopilot") ok(await admin.from("client_ai_replies").update({ auto_pilot: true }).eq("client_id", id).select("client_id"), "turn Auto-pilot on");
    else expect((await owner.client.rpc("ai_job_set", { p_client_id: id, p_job: job, p_on: true })).error).toBeNull();
    expect(await attempt(), `${job} back on`).toEqual(all("ran"));
  }
  // all off wins over every job's own switch, and back on everything runs
  expect((await owner.client.rpc("ai_job_set", { p_client_id: id, p_job: "workflow", p_on: false })).error).toBeNull();
  expect((await owner.client.rpc("ai_switch_set", { p_client_id: id, p_on: false })).error).toBeNull();
  expect(await attempt()).toEqual(all("AI_OFF"));
  expect((await owner.client.rpc("ai_switch_set", { p_client_id: id, p_on: true })).error).toBeNull();
  expect((await owner.client.rpc("ai_job_set", { p_client_id: id, p_job: "workflow", p_on: true })).error).toBeNull();
  expect(await attempt()).toEqual(all("ran"));
  // each flip is audited once with who and which job (Auto-pilot's own switch through its own audit)
  const audited = ok(await admin.from("audit_log").select("action, actor_user_id, after").eq("client_id", id).like("action", "ai.job_%").order("id"), "read the audit log");
  expect(audited).toHaveLength(2 * (Object.keys(AI_JOBS).length - 1) + 2);
  expect(audited.every((a) => a.actor_user_id === owner.id)).toBe(true);
  expect(audited[0]).toMatchObject({ action: "ai.job_turned_off", after: { job: "suggest", on: false } });
  superuserExec(`delete from public.ai_runs where client_id = ${id}`);
});
