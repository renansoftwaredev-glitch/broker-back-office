import { globSync, readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AI_MODELS, AiError, type AiUsage, type ReceptionistEvent, runAiStructured } from "@/lib/ai/step";
import { type Context, initialState, type State, step } from "@/lib/receptionist/brain";
import { sentenceProblem } from "@/lib/receptionist/checks";
import { LINES } from "@/lib/receptionist/lines";
import { runTurn, type TextIO } from "@/lib/receptionist/text-runner";
import type { Slot, ToolRequest, ToolResult } from "@/lib/receptionist/tools";
import { at, context, T0 } from "./fixtures";

// Task DS-1 (demo spec §2 D-h, §4.1, §4.2, §9; EN808): the typed demo's brain behaviours, each through the text runner with a scripted fake
// model (no key, no network, no database), the state stored between typed lines as the session's brain column keeps it (JSON).

vi.mock("@/lib/receptionist/brain", { spy: true }); // the real turn function, counted (the 40-step bound)

const USAGE: AiUsage = { model: "claude-haiku-5-5", tokens: { input: 1_000, output: 60 }, costMicrocents: 13_000 };
const done: ReceptionistEvent = { type: "done", usage: USAGE, cancelled: false };
const says = (...texts: string[]): ReceptionistEvent[] => [...texts.map((text): ReceptionistEvent => ({ type: "sentence", text })), done];
const asks = (name: string, input: unknown): ReceptionistEvent[] => [{ type: "tool", name, input }, done];

/** A scripted model (each call takes the next answer; one that is not there fails the test) and tools that answer `tool`'s results. */
function fake(answers: (ReceptionistEvent[] | AiError)[], tool: (request: ToolRequest) => ToolResult = () => ({ ok: true })) {
  const tools: ToolRequest[] = [];
  let clock = T0;
  const model = vi.fn<TextIO["model"]>(async function* () {
    const next = answers.shift();
    if (next === undefined) throw new Error("the model was not expected here");
    if (next instanceof AiError) throw next;
    yield* next;
  });
  const io: TextIO = { model, tool: async (request) => (tools.push(request), tool(request)), now: () => (clock += 100) };
  return { io, model, tools };
}

/** Typed lines, one runTurn each, the state stored as JSON between them. */
async function chat(lines: string[], ctx: Context, io: TextIO, from: State = initialState()) {
  let state = from;
  const outs = [];
  for (const [i, text] of lines.entries()) {
    const out = await runTurn(state, { type: "caller_turn", text, now: at(10_000 * (i + 1)) }, ctx, io);
    state = JSON.parse(JSON.stringify(out.state)) as State;
    outs.push(out);
  }
  return { state, said: outs.map((out) => out.said), effects: outs.flatMap((out) => out.effects), usage: outs.flatMap((out) => out.usage) };
}

// demo spec §3: HVAC's prefilled urgent words; the fee from the prospect's row
const URGENT = ["no heat", "heat is out", "heats out", "furnace is out", "furnace stopped", "not heating", "no ac", "ac is out", "no air"];
const FEE = { cents: 8_900, label: "diagnostic" } as const;
const demo = (over: Partial<Context> = {}): Context =>
  context({ kind: "live", business: "Harbor Heating", template: { ...context().template, urgent: URGENT }, fee: FEE, ...over });
const SLOTS: Slot[] = ["2026-11-03T15:00:00Z", "2026-11-03T20:00:00Z", "2026-11-04T16:00:00Z"].map((start) => ({ start, serviceId: 1, calendarId: 5, fee: false, address: true }));
const TIMES = LINES.times(["Tuesday at 9 AM", "Tuesday at 2 PM", "Wednesday at 10 AM"]);

describe("the six behaviours through the text runner", () => {
  it("books: the model asks find_times, code reads the times, asks the address, reads it back, and a yes books it", async () => {
    const { io, model, tools } = fake([asks("find_times", {}), asks("book", { choice: 1 })], (r) => (r.name === "find_times" ? { ok: true, slots: SLOTS } : { ok: true }));
    const call = await chat(["My furnace is making a loud noise, can someone come out?", "The first one, please", "12 Main Street", "Yes"], demo(), io);
    expect(call.said).toEqual([[TIMES], [LINES.address], [LINES.thanks, "That's Tuesday at 9 AM for Furnace tune-up, at 12 Main Street. Should I book it?"], [LINES.booked("Tuesday at 9 AM")]]);
    expect(model).toHaveBeenCalledTimes(2);
    expect(tools.map((r) => r.name)).toEqual(["find_times", "book", "set_field"]);
    expect(tools[1]).toMatchObject({ name: "book", input: { choice: 1 }, slot: SLOTS[0], address: "12 Main Street" });
    expect(call.state.outcome).toBe("booked");
    expect(call.effects).toEqual([]);
    expect(call.usage).toEqual([USAGE, USAGE]);
  });

  it("urgent words: code offers the on-call team at once; a yes puts the caller through (no model call)", async () => {
    const { io, model } = fake([]);
    const call = await chat(["No heat, it's 15 degrees", "Yes"], demo(), io);
    expect(call.said).toEqual([[LINES.urgentOffer], [LINES.transferOnCall]]);
    expect(call.effects).toEqual([{ type: "end", next: { kind: "transfer", to: "on_call", category: "urgent" }, outcome: "transferred" }]);
    expect(model).not.toHaveBeenCalled();
  });

  it("urgent words: anything but a yes goes on to the model; the offer is made once a call; none without on-call people", async () => {
    const no = fake([asks("find_times", {}), says("I can help with that.")], () => ({ ok: true, slots: SLOTS }));
    const call = await chat(["My furnace stopped", "No, just book a visit", "It's still not heating"], demo(), no.io);
    expect(call.said).toEqual([[LINES.urgentOffer], [TIMES], ["I can help with that."]]);
    expect(no.model).toHaveBeenCalledTimes(2);
    const nobody = fake([says("Sorry to hear that.")]);
    expect((await chat(["No heat at all"], demo({ onCall: false }), nobody.io)).said).toEqual([["Sorry to hear that."]]);
    const words = fake([says("Sure.")]); // phrases, as the life-safety phrases match: never inside another word
    expect((await chat(["Our Reno heat pump is noisy"], demo(), words.io)).said).toEqual([["Sure."]]); // "no heat" is inside "Reno heat"
    const off = fake([says("Sorry to hear that.")]);
    expect((await chat(["No heat at all"], demo({ template: { ...demo().template, emergencies: false } }), off.io)).said).toEqual([["Sorry to hear that."]]);
  });

  it("gas: the safety line, life safety and the call ends as an emergency, with no model call; urgent words do not outrank it", async () => {
    const { io, model } = fake([]);
    const call = await chat(["No heat and I smell gas"], demo(), io);
    expect(call.said).toEqual([[LINES.gas, LINES.gas]]);
    expect(LINES.gas).toContain("call 911 or the gas company from outside");
    expect(call.effects).toEqual([{ type: "life_safety" }, { type: "end", next: { kind: "hang_up" }, outcome: "emergency" }]);
    expect(call.state).toMatchObject({ phase: "ended", lifeSafety: true, outcome: "emergency", unplayed: [] });
    expect(call.state.turns.slice(-2)).toEqual([{ who: "receptionist", text: LINES.gas }, { who: "receptionist", text: LINES.gas }]); // what was shown
    expect(model).not.toHaveBeenCalled();
    expect((await runTurn(call.state, { type: "caller_turn", text: "hello?", now: at(60_000) }, demo(), io)).said).toEqual([]);
  });

  it('"gas furnace tune-up" is an ordinary call: no life safety, and it books normally', async () => {
    const { io, model } = fake([asks("find_times", { service: "Furnace tune-up" })], () => ({ ok: true, slots: SLOTS }));
    const call = await chat(["I need a gas furnace tune-up"], demo(), io);
    expect(call.said).toEqual([[TIMES]]);
    expect(call.effects).toEqual([]);
    expect(call.state.lifeSafety).toBe(false);
    expect(model).toHaveBeenCalledTimes(1);
  });

  it("the fee: code says the fee line from Context.fee, never the model; with no fee the old price line (EN514 Q2)", async () => {
    const { io, model, tools } = fake([]);
    const call = await chat(["How much to fix a furnace?"], demo(), io);
    expect(call.said).toEqual([[LINES.feeQuote(FEE)]]);
    expect(LINES.feeQuote(FEE)).toBe("Our diagnostic fee is $89. The technician prices the repair once they've seen it. Want me to find a time?");
    expect([model.mock.calls.length, tools, call.effects]).toEqual([0, [], []]);
    const none = fake([]);
    const old = await chat(["How much to fix a furnace?"], demo({ fee: null }), none.io);
    expect(old.said).toEqual([[LINES.price(false)]]);
    expect(none.tools.map((r) => r.name)).toEqual(["take_message"]);
    expect(old.state.outcome).toBe("message_taken");
    const zero = fake([]); // a fee of no cents is no fee
    expect((await chat(["How much to fix a furnace?"], demo({ fee: { cents: 0, label: "trip" } }), zero.io)).said).toEqual([[LINES.price(false)]]);
  });

  it("a model sentence holding $89 is never said: the AMOUNT check is unchanged, so the model can never say the fee", async () => {
    const { io, tools } = fake([says("Our visit is $89 to come out.")]);
    const call = await chat(["Tell me about your company"], demo(), io);
    expect(call.said).toEqual([[LINES.getSomeone, LINES.message]]);
    expect(tools.map((r) => r.name)).toEqual(["take_message"]);
    expect(sentenceProblem("Our visit is $89 to come out.", { business: "Harbor Heating", thread: "", hours: "", services: [] })).toBe("amount");
  });

  it('"are you a robot?" is answered honestly by code, with a person offered; a yes hands over (open: the team, closed: a message)', async () => {
    const { io, model } = fake([]);
    const call = await chat(["Are you a robot?", "Yes please"], demo(), io);
    expect(call.said).toEqual([["Yes, I'm Harbor Heating's automated assistant, not a person. I can get you a person if you'd like."], [LINES.transfer]]);
    expect(call.effects).toEqual([{ type: "end", next: { kind: "transfer", to: "team", category: "person" }, outcome: "transferred" }]);
    expect(model).not.toHaveBeenCalled();
    const closed = fake([]);
    const message = await chat(["Is this a real person?", "Yes"], demo({ open: false }), closed.io);
    expect(message.said).toEqual([[LINES.person("Harbor Heating")], [LINES.message]]);
    expect(closed.tools.map((r) => r.name)).toEqual(["take_message"]);
    expect(message.state.outcome).toBe("message_taken");
    const no = fake([says("Sure, what's going on?")]);
    expect((await chat(["Are you a robot?", "No, I need a repair"], demo(), no.io)).said).toEqual([[LINES.ai("Harbor Heating")], ["Sure, what's going on?"]]);
  });
});

describe("the text runner (§4.1)", () => {
  it("the stored state survives JSON without the card run (shortcut: a card read across two typed lines is not caught)", async () => {
    const { io } = fake([says("Thanks.")]);
    vi.mocked(step).mockClear();
    const out = await runTurn(initialState(), { type: "caller_turn", text: "my card is 4242 4242", now: at(1_000) }, demo(), io);
    expect(vi.mocked(step).mock.results.some((r) => r.type === "return" && r.value.state.cardRun !== "")).toBe(true);
    expect(out.state.cardRun).toBe("");
    expect(JSON.parse(JSON.stringify(out.state))).toEqual(out.state);
  });

  it("at most 40 steps a turn", async () => {
    const { io } = fake([says(...Array.from({ length: 100 }, () => "Okay."))]);
    vi.mocked(step).mockClear();
    const out = await runTurn(initialState(), { type: "caller_turn", text: "hello", now: at(1_000) }, demo(), io);
    expect(vi.mocked(step)).toHaveBeenCalledTimes(40);
    expect(out.said).toEqual(["Okay.", "Okay."]); // the brain's two-sentence limit; the rest past the bound is never stepped
  });

  it("a model failure is model_failed with its usage kept: what streamed first, then the trouble line, and the call ends to voicemail", async () => {
    const failed = new AiError("AI_HTTP_529", 529, null, USAGE);
    const { io } = fake([failed]);
    const out = await runTurn(initialState(), { type: "caller_turn", text: "hello", now: at(1_000) }, demo(), io);
    expect([out.said, out.effects, out.usage]).toEqual([[LINES.trouble], [{ type: "end", next: { kind: "voicemail" }, outcome: "answered" }], [USAGE]]);
    const partway: TextIO = { ...io, model: async function* () { yield { type: "sentence", text: "Sure." }; throw new AiError("AI_NO_ANSWER"); } };
    const half = await runTurn(initialState(), { type: "caller_turn", text: "hello", now: at(1_000) }, demo(), partway);
    expect([half.said, half.usage]).toEqual([["Sure.", LINES.trouble], []]);
  });

  it("a tool that throws is a failed tool to the brain (a handover), never a thrown turn", async () => {
    const { io, tools } = fake([asks("find_times", {})], (r) => {
      if (r.name === "find_times") throw new Error("connection reset");
      return { ok: true };
    });
    const out = await runTurn(initialState(), { type: "caller_turn", text: "can someone come out?", now: at(1_000) }, demo(), io);
    expect(out.said).toEqual([LINES.getSomeone, LINES.message]);
    expect(tools.map((r) => r.name)).toEqual(["find_times", "take_message"]);
  });

  it("the start event says the opener", async () => {
    expect((await runTurn(initialState(), { type: "start", now: T0 }, demo(), fake([]).io)).said).toEqual(["How can I help?"]);
  });
});

describe("the fee stays the demo's (risk 5)", () => {
  it("no file outside src/lib/demo gives a receptionist context a fee, and only brain.ts says the fee line", () => {
    const files = globSync("src/**/*.{ts,tsx}").map((file) => file.replace(/\\/g, "/"));
    const read = (file: string) => readFileSync(file, "utf8");
    const brainUsers = files.filter((file) => /receptionist\/brain"|from "\.\/brain"/.test(read(file)));
    expect(brainUsers.length).toBeGreaterThan(0);
    expect(brainUsers.filter((file) => !file.startsWith("src/lib/demo/") && /\bfee\s*:\s*(?!null\b)/.test(read(file)))).toEqual([]);
    expect(files.filter((file) => read(file).includes("feeQuote"))).toEqual(["src/lib/receptionist/brain.ts", "src/lib/receptionist/lines.ts"]);
  });
});

describe("site_facts (§4.5)", () => {
  it("runs on Claude Haiku 5.5 with no fallback, structured", async () => {
    expect(AI_MODELS.site_facts).toBe("claude-haiku-5-5");
    const create = vi.fn(async (params: { model: string }) => ({
      model: params.model, stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ area: "Allentown" }) }], usage: { input_tokens: 900, output_tokens: 40 },
    }));
    const out = await runAiStructured({ kind: "site_facts", system: "Read it.", input: "{}", schema: z.object({ area: z.string() }), client: { beta: { messages: { create } } } as unknown as Anthropic });
    expect(out).toMatchObject({ output: { area: "Allentown" }, model: "claude-haiku-5-5" });
    const sent = create.mock.calls[0]![0] as Record<string, unknown>;
    expect([sent.model, sent.fallbacks]).toEqual(["claude-haiku-5-5", undefined]);
  });
});
