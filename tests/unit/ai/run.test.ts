// Task AIO-1 Part A (EN1000, EN1007). B3: every door to the model asks its run first and calls nothing while AI is off for the client (fail
// closed). B4: each call's row gets its result: status, tokens, cost and error code, never the prompt or the answer. B12: every prompt that
// depends on dates carries today's date in the client's time zone; the list below names every prompt builder and whether it carries it.
import type Anthropic from "@anthropic-ai/sdk";
import { APIConnectionTimeoutError, APIError } from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { aiRun } from "@/lib/ai/run";
import { readStatement } from "@/lib/ai/statement";
import { AI_RUN_CODE_WORDS, runCodeWords } from "@/lib/ai/activity-words";
import { AI_MODELS, AiError, receptionistSystem, runAiStep, runAiStructured, streamReceptionist } from "@/lib/ai/step";
import { DbError } from "@/lib/automation/errors";
import { runAnswerCheck } from "@/lib/business-audit/answers";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { todayWords } from "@/lib/time";
import { fakeClaude } from "../receptionist/fixtures";
import { testRun } from "./run-fixture";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// beta.messages.create answering with the text given (runAiStep, runAiStructured, the audit's answers)
function fake(text: string, over: Record<string, unknown> = {}) {
  const create = vi.fn(async (params: { model: string }) => ({
    model: params.model, stop_reason: "end_turn", content: [{ type: "text", text, citations: null }], usage: { input_tokens: 1_000, output_tokens: 200 }, ...over,
  }));
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}
// beta.messages.stream for the statement reader
function fakeStream(text: string) {
  const stream = vi.fn((params: { model: string }) => ({
    finalMessage: async () => ({ model: params.model, stop_reason: "end_turn", content: [{ type: "text", text }], usage: { input_tokens: 2_000, output_tokens: 300 } }),
  }));
  return { client: { beta: { messages: { stream } } } as unknown as Anthropic, stream };
}
const codeOf = (work: Promise<unknown>) => work.then(() => "no error", (e: unknown) => (e instanceof AiError ? e.code : String(e)));
const drain = async (events: AsyncIterable<unknown>) => {
  for await (const _ of events) void _;
};
const step = (over: Partial<Parameters<typeof runAiStep>[0]> & { client: Anthropic; run: Parameters<typeof runAiStep>[0]["run"] }) =>
  runAiStep({ kind: "summarize", input: { "contact.first_name": "Ana" }, guardrails: [], funding: false, timeZone: "America/Chicago", ...over } as Parameters<typeof runAiStep>[0]);
const NOT_A_STATEMENT = JSON.stringify({ is_bank_statement: false, unreadable_pages: [], periods: [] });
const AUDIT = { name: "Lumen", domain: "lumen.example", city: "Austin", region: "TX", timezone: null, questions: ["q1 Austin"] };

describe("B3: every door asks its run first and calls nothing while AI is off", () => {
  it.each([
    ["runAiStep", async (run: ReturnType<typeof testRun>["run"]) => {
      const { client, create } = fake(JSON.stringify({ note: "Called back." }));
      return { code: await codeOf(step({ client, run })), calls: create.mock.calls.length };
    }],
    ["runAiStructured", async (run: ReturnType<typeof testRun>["run"]) => {
      const { client, create } = fake(JSON.stringify({ ok: true }));
      return { code: await codeOf(runAiStructured({ kind: "fact_check", system: "S", input: "{}", schema: z.object({ ok: z.boolean() }), funding: false, client, run })), calls: create.mock.calls.length };
    }],
    ["streamReceptionist", async (run: ReturnType<typeof testRun>["run"]) => {
      const { client, create } = fakeClaude({ chunks: ["Thanks."] });
      const system = receptionistSystem({ business: "Harbor Air", never: [], rules: [], script: "Greet.", knowledge: "", funding: false });
      const code = await codeOf(drain(streamReceptionist({ system, facts: {}, tools: [], turns: [{ who: "caller", text: "Hi" }], funding: false, client: client as unknown as Anthropic, run })));
      return { code, calls: create.mock.calls.length };
    }],
    ["readStatement", async (run: ReturnType<typeof testRun>["run"]) => {
      const { client, stream } = fakeStream(NOT_A_STATEMENT);
      return { code: await codeOf(readStatement({ pdf: new Uint8Array([1]), pageCount: 1, client, run })), calls: stream.mock.calls.length };
    }],
    ["runAnswerCheck", async (run: ReturnType<typeof testRun>["run"]) => {
      const { client, create } = fake("Radiance Clinic.");
      const code = await runAnswerCheck(AUDIT, client, Date.now() + 80_000, run).then(() => "no error", (e: unknown) => (e as { code?: string }).code ?? String(e));
      return { code, calls: create.mock.calls.length };
    }],
  ])("%s", async (_door, call) => {
    const off = testRun({ off: true });
    expect(await call(off.run)).toEqual({ code: "AI_OFF", calls: 0 });
    const on = testRun();
    const made = await call(on.run);
    expect(made.calls).toBe(1);
    expect(on.begun).toHaveLength(1);
    expect(on.ends).toHaveLength(1);
  });
});

describe("B4: each call's row gets its result", () => {
  it("runAiStep: worked, with the model that answered, its tokens and cost", async () => {
    const { run, begun, ends } = testRun();
    const out = await step({ client: fake(JSON.stringify({ note: "Called back." })).client, run });
    expect(begun).toEqual([AI_MODELS.summarize]);
    expect(ends).toEqual([{ status: "ok", model: out.model, tokens: out.tokens, costMicrocents: out.costMicrocents, code: null }]);
    expect(JSON.stringify(ends)).not.toContain("Called back"); // never the answer
  });
  it("a refusal, an unusable answer, an API failure and a timeout, each with what it cost", async () => {
    const refused = testRun();
    await codeOf(step({ client: fake("", { stop_reason: "refusal" }).client, run: refused.run }));
    expect(refused.ends[0]).toMatchObject({ status: "refused", code: "AI_REFUSED", tokens: { input: 1_000, output: 200 } });
    expect(refused.ends[0]!.costMicrocents).toBeGreaterThan(0);
    const bad = testRun();
    await codeOf(step({ client: fake("not json").client, run: bad.run }));
    expect(bad.ends[0]).toMatchObject({ status: "error", code: "AI_BAD_OUTPUT" });
    const amount = testRun();
    await codeOf(step({ client: fake(JSON.stringify({ note: "They owe $400." })).client, run: amount.run }));
    expect(amount.ends[0]).toMatchObject({ status: "error", code: "AI_AMOUNT" });
    const http = testRun();
    const failing = { beta: { messages: { create: vi.fn(async () => { throw APIError.generate(529, { error: { type: "overloaded_error", message: "x" } }, "x", new Headers()); }) } } } as unknown as Anthropic;
    await codeOf(step({ client: failing, run: http.run }));
    expect(http.ends[0]).toEqual({ status: "error", model: AI_MODELS.summarize, tokens: { input: 0, output: 0 }, costMicrocents: 0, code: "AI_HTTP_529" });
    const slow = testRun();
    const timing = { beta: { messages: { create: vi.fn(async () => { throw new APIConnectionTimeoutError(); }) } } } as unknown as Anthropic;
    await codeOf(step({ client: timing, run: slow.run }));
    expect(slow.ends[0]).toMatchObject({ status: "timeout", code: "AI_NO_ANSWER" });
  });
  it("the receptionist's turn: worked, or cancelled by a barge-in, with what streamed", async () => {
    const system = receptionistSystem({ business: "Harbor Air", never: [], rules: [], script: "Greet.", knowledge: "", funding: false });
    const done = testRun();
    await drain(streamReceptionist({ system, facts: {}, tools: [], turns: [{ who: "caller", text: "Hi" }], funding: false, client: fakeClaude({ chunks: ["Thanks."] }).client as unknown as Anthropic, run: done.run }));
    expect(done.ends[0]).toMatchObject({ status: "ok", code: null });
    const stop = new AbortController();
    stop.abort();
    const cut = testRun();
    await drain(streamReceptionist({ system, facts: {}, tools: [], turns: [{ who: "caller", text: "Hi" }], funding: false, client: fakeClaude({ chunks: ["Thanks."] }).client as unknown as Anthropic, run: cut.run, signal: stop.signal }));
    expect(cut.ends[0]).toMatchObject({ status: "cancelled", code: null });
  });
  // fix round 1 (review L3): the turn's `done` reaches the caller first; the result is written once, after it, in finally
  it("the receptionist's turn yields done before its result is written, and writes it once", async () => {
    const system = receptionistSystem({ business: "Harbor Air", never: [], rules: [], script: "Greet.", knowledge: "", funding: false });
    const { run, ends } = testRun();
    const seen: number[] = [];
    for await (const event of streamReceptionist({ system, facts: {}, tools: [], turns: [{ who: "caller", text: "Hi" }], funding: false, client: fakeClaude({ chunks: ["Thanks."] }).client as unknown as Anthropic, run })) {
      if (event.type === "done") seen.push(ends.length);
    }
    expect(seen).toEqual([0]);
    expect(ends).toEqual([expect.objectContaining({ status: "ok", code: null })]);
    // a caller that stops at the first sentence: the turn is cancelled, written once
    const early = testRun();
    for await (const event of streamReceptionist({ system, facts: {}, tools: [], turns: [{ who: "caller", text: "Hi" }], funding: false, client: fakeClaude({ chunks: ["Thanks. ", "We can come."] }).client as unknown as Anthropic, run: early.run })) {
      if (event.type === "sentence") break;
    }
    expect(early.ends).toEqual([expect.objectContaining({ status: "cancelled", code: null })]);
  });
  it("the audit's answers: one row a question", async () => {
    const { run, ends } = testRun();
    await runAnswerCheck({ ...AUDIT, questions: ["q1 Austin", "q2 Austin"] }, fake("Radiance Clinic.").client, Date.now() + 80_000, run);
    expect(ends.map((e) => e.status)).toEqual(["ok", "ok"]);
    expect(ends[0]!.costMicrocents).toBeGreaterThan(0);
  });
});

describe("aiRun: the ledger through the client's scopedDb", () => {
  const db = (begin: { data: unknown; error: { code: string } | null }, finish: { error: { code: string } | null } = { error: null }) => {
    const rpc = vi.fn(async (name: string) => (name === "ai_run_begin" ? begin : { data: true, ...finish }));
    return { db: { rpc } as unknown as ScopedDb, rpc };
  };
  it("begins with the door and model, and writes the result to that row", async () => {
    const { db: scoped, rpc } = db({ data: 41, error: null });
    const finish = await aiRun(scoped, "call_summary").begin("claude-haiku-5-5");
    await finish({ status: "error", model: "claude-haiku-5-5", tokens: { input: 3, output: 1 }, costMicrocents: 70, code: "AI_BAD_OUTPUT" });
    expect(rpc.mock.calls).toEqual([
      ["ai_run_begin", { p_door: "call_summary", p_job: "call_summary", p_model: "claude-haiku-5-5" }],
      ["ai_run_finish", { p_id: 41, p_status: "error", p_model: "claude-haiku-5-5", p_input: 3, p_output: 1, p_cost: 70, p_error: "AI_BAD_OUTPUT" }],
    ]);
  });
  it("AI off is AI_OFF; any other failure to begin is a database error; nothing is called either way", async () => {
    await expect(aiRun(db({ data: null, error: { code: "AI001" } }).db, "workflow").begin("claude-haiku-5-5")).rejects.toMatchObject({ code: "AI_OFF" });
    // item 12: the door's job off is that job's own code, so its words name the job
    await expect(aiRun(db({ data: null, error: { code: "AI002" } }).db, "fact_check").begin("claude-haiku-5-5")).rejects.toMatchObject({ code: "AI_JOB_OFF_OUTREACH" });
    await expect(aiRun(db({ data: null, error: { code: "AI002" } }).db, "review_reply").begin("claude-haiku-5-5")).rejects.toMatchObject({ code: "AI_JOB_OFF_REVIEW_REPLIES" });
    await expect(aiRun(db({ data: null, error: { code: "57014" } }).db, "workflow").begin("claude-haiku-5-5")).rejects.toBeInstanceOf(DbError);
  });
  it("a lost result write is logged by its code only and never throws away the paid answer", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const finish = await aiRun(db({ data: 7, error: null }, { error: { code: "08006" } }).db, "suggest").begin("claude-haiku-5-5");
    await expect(finish({ status: "ok", model: "claude-haiku-5-5", tokens: { input: 1, output: 1 }, costMicrocents: 1, code: null })).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith("AI run result not saved", { door: "suggest", code: "08006" });
  });
});

// ---------------------------------------------------------------- B12: today's date

// Every prompt builder, whether its prompt depends on dates (so it carries today's date in the client's time zone), and why.
const PROMPTS: Record<string, { today: boolean; why: string }> = {
  classify: { today: false, why: "sorts one message, review or note into the step's labels; no day is read or written" },
  draft: { today: true, why: "a workflow's follow-up or reminder message can name a day" },
  summarize: { today: true, why: "a note on what happened, with 'today', 'tomorrow' or a deadline" },
  call: { today: true, why: "the call's next step ('call back Friday') against the day of the summary" },
  reply: { today: true, why: "a suggested reply can answer about a time or a booking" },
  autopilot: { today: true, why: "Auto-pilot's reply can answer about a time; it hands over a date the thread does not hold" },
  outreach_draft: { today: false, why: "a prospecting email or follow-up: no date, weekday or time but its bound facts'; a follow-up's day is code's slot (previous_send_day)" },
  fact_check: { today: false, why: "judges an email's sentences against their sources only" },
  site_facts: { today: false, why: "reads weekly hours and services off a prospect's own pages" },
  judge: { today: false, why: "AIO-1 B5: checks one Auto-pilot reply against the thread it answers and the checklist; it writes no date" },
  receptionist: { today: true, why: "booking and times: brain.ts gives call.today (todayWords) on every ask" },
  statement: { today: false, why: "reads the periods printed on a statement; the reader's checks bound the dates, not the prompt" },
  audit_answers: { today: false, why: "asks the industry's question as a customer would; the answer is a sample, never steered" },
  // the grant desk's kinds (merged from the grant branch): each copies a date as its source writes it and never reads one against today
  // FR-5 (merge review M-5): what the model reads is the grant strip's (grantSafe, ruling FR-aw), which keeps every date but a labelled birth date
  grant_facts: { today: false, why: "reads a customer's document for facts and their quotes; a date reaches it as the document writes it (the grant strip keeps dates) and is never read against today" },
  grant_extract: { today: false, why: "lists what a funder's official section states; every number and date as its quote writes it" },
  grant_support: { today: false, why: "checks that a quote supports its statement; it reads no day" },
  grant_infer: { today: false, why: "a funder profile's reasoned statements; the prompt allows no number or date at all" },
  grant_brief: { today: false, why: "a strategy brief from its cited inputs; the grant strip keeps their dates, so every date is written as what it cites holds it" },
  // Phase 4 (final merge): the writer's kinds read the frozen writer input through the grant strip; a deadline's state is code's (review/compliance.ts)
  grant_outline: { today: false, why: "a section's plan from the writer input's sources; its purpose holds no number and it writes no date" },
  grant_write: { today: false, why: "a section's sentences: every date traces to a source it cites as written (draft/check.ts rule 3), never to today" },
  grant_budget: { today: false, why: "a budget's lines by category and period; people enter every amount, and no date is written" },
  grant_review: { today: false, why: "judges the text against its cited sources and the funder's criteria; whether the deadline has passed is code's compliance check" },
};

describe("B12: today's date in every date-aware prompt", () => {
  it("the list names every prompt builder", () => {
    const builders = [...Object.keys(AI_MODELS).filter((k) => k !== "opus"), "statement", "audit_answers"].sort();
    expect(Object.keys(PROMPTS).sort()).toEqual(builders);
  });
  it("todayWords is the weekday and the date where the business is", () => {
    expect(todayWords("America/Los_Angeles", new Date("2026-11-23T03:00:00Z"))).toBe("Sunday 2026-11-22");
    expect(todayWords("America/New_York", new Date("2026-11-23T05:30:00Z"))).toBe("Monday 2026-11-23");
  });
  // fix round 1 (review L5): the days the clocks change in New York (2026-03-08 springs ahead, 2026-11-01 falls back), at each midnight
  it.each([
    ["2026-03-08T04:59:00Z", "Saturday 2026-03-07"], // 23:59 EST
    ["2026-03-08T05:00:00Z", "Sunday 2026-03-08"], // midnight EST, the day of 23 hours
    ["2026-03-09T03:59:00Z", "Sunday 2026-03-08"], // 23:59 EDT
    ["2026-03-09T04:00:00Z", "Monday 2026-03-09"], // midnight EDT
    ["2026-11-01T03:59:00Z", "Saturday 2026-10-31"], // 23:59 EDT
    ["2026-11-01T04:00:00Z", "Sunday 2026-11-01"], // midnight EDT, the day of 25 hours
    ["2026-11-02T04:59:00Z", "Sunday 2026-11-01"], // 23:59 EST
    ["2026-11-02T05:00:00Z", "Monday 2026-11-02"], // midnight EST
  ])("todayWords in New York at %s is %s", (at, words) => {
    expect(todayWords("America/New_York", new Date(at))).toBe(words);
  });
  // correctness L1: a run the sweep closed shows why
  it("a run with no result, closed by the sweep, reads in plain words", () => {
    expect(runCodeWords("NO_RESULT")).toBe(AI_RUN_CODE_WORDS.NO_RESULT);
    expect(AI_RUN_CODE_WORDS.NO_RESULT).toBe("No result came back");
  });
  const kinds = ["classify", "draft", "summarize", "call", "reply", "autopilot"] as const;
  it.each(kinds)("runAiStep %s", async (kind) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-23T03:00:00Z")); // Sunday evening in Los Angeles, Monday in UTC
    const answer = kind === "classify" ? { label: "question" } : kind === "call" ? { wanted: "A visit.", agreed: "Nothing agreed.", next_step: "No next step." }
      : kind === "autopilot" ? { action: "reply", text: "Thanks, we will look.", reason: "none" } : kind === "summarize" ? { note: "Called." } : { text: "Thanks for writing." };
    const { client, create } = fake(JSON.stringify(answer));
    const input = { "message.last_inbound": "Can you come?", "thread.messages": "Contact: Can you come?", "call.transcript": "Contact: Can you come?", "contact.first_name": "Ana" };
    await runAiStep({ kind, ...(kind === "reply" && { channel: "sms" }), input, guardrails: [], labels: ["question"], instructions: "Thank them.", funding: false, timeZone: "America/Los_Angeles", client, run: testRun().run } as Parameters<typeof runAiStep>[0]);
    const sent = create.mock.calls[0]![0] as unknown as { system: string; messages: { content: string }[] };
    const data = sent.messages[0]!.content;
    expect(data.includes("Sunday 2026-11-22"), kind).toBe(PROMPTS[kind]!.today);
    expect(sent.system.includes('"today"'), kind).toBe(PROMPTS[kind]!.today);
    expect(data).not.toContain("Monday 2026-11-23");
  });
});
