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
import { TEST_RUN } from "../ai/run-fixture";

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
async function chat(lines: string[], ctx: Context, io: TextIO, from: State = initialState(), start = T0) {
  let state = from;
  const outs = [];
  for (const [i, text] of lines.entries()) {
    const out = await runTurn(state, { type: "caller_turn", text, now: start + 10_000 * (i + 1) }, ctx, io);
    state = JSON.parse(JSON.stringify(out.state)) as State;
    outs.push(out);
  }
  return { state, said: outs.map((out) => out.said), effects: outs.flatMap((out) => out.effects), usage: outs.flatMap((out) => out.usage) };
}

// demo spec §3: HVAC's prefilled urgent words; the fee from the prospect's row
const URGENT = ["no heat", "heat is out", "heats out", "furnace is out", "furnace stopped", "not heating", "no ac", "ac is out", "no air"];
const FEE = { cents: 8_900, label: "diagnostic" } as const;
const demo = (over: Partial<Context> = {}): Context =>
  context({ kind: "live", business: "Harbor Heating", template: { ...context().template, urgent: URGENT }, fee: FEE, codeTimes: true, ...over });
const SLOTS: Slot[] = ["2026-11-03T15:00:00Z", "2026-11-03T20:00:00Z", "2026-11-04T16:00:00Z"].map((start) => ({ start, serviceId: 1, calendarId: 5, fee: false, address: true }));
const TIMES = LINES.times(["Tuesday at 9 AM", "Tuesday at 2 PM", "Wednesday at 10 AM"]);

describe("the six behaviours through the text runner", () => {
  it("books: the model asks find_times, code reads the times, asks the address, reads it back, and a yes books it", async () => {
    // DS-8 rounds 2 and 3: the visit line's times and "The first one, please" are code's, so the model is never asked
    const { io, model, tools } = fake([], (r) => (r.name === "find_times" ? { ok: true, slots: SLOTS } : { ok: true }));
    const call = await chat(["My furnace is making a loud noise, can someone come out?", "The first one, please", "12 Main Street", "Yes"], demo(), io);
    expect(call.said).toEqual([[TIMES], [LINES.address], [LINES.thanks, "That's Tuesday at 9 AM for your Furnace tune-up, at 12 Main Street. Should I book it?"], [LINES.booked("Tuesday at 9 AM")]]);
    expect(model).not.toHaveBeenCalled();
    expect(tools.map((r) => r.name)).toEqual(["find_times", "book", "set_field"]);
    expect(tools[1]).toMatchObject({ name: "book", input: { choice: 1 }, slot: SLOTS[0], address: "12 Main Street" });
    expect(call.state.outcome).toBe("booked");
    expect(call.effects).toEqual([]);
    expect(call.usage).toEqual([]);
  });

  it("urgent words: code offers the on-call team at once; a yes puts the caller through (no model call)", async () => {
    const { io, model } = fake([]);
    const call = await chat(["No heat, it's 15 degrees", "Yes"], demo(), io);
    expect(call.said).toEqual([[LINES.urgentOffer], [LINES.transferOnCall]]);
    expect(call.effects).toEqual([{ type: "end", next: { kind: "transfer", to: "on_call", category: "urgent" }, outcome: "transferred" }]);
    expect(model).not.toHaveBeenCalled();
  });

  it("urgent words: anything but a yes goes on to the model; the offer is made once a call; none without on-call people", async () => {
    const no = fake([says("I can help with that.")], () => ({ ok: true, slots: SLOTS }));
    const call = await chat(["My furnace stopped", "No, just book a visit", "It's still not heating"], demo(), no.io);
    expect(call.said).toEqual([[LINES.urgentOffer], [TIMES], ["I can help with that."]]);
    expect(no.model).toHaveBeenCalledTimes(1); // DS-8 round 3: the visit line's times are code's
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

  // fix round 1 (EN813 Minor 5): this proves the unchanged AMOUNT checks (a sign or a money word); a bare "89" passes them, so the model is
  // never given the amount (I2, below)
  it("a model sentence with an amount in digits or money words is never said: the AMOUNT checks are unchanged", async () => {
    const { io, tools } = fake([says("Our visit is $89 to come out.")]);
    const call = await chat(["Tell me about your company"], demo(), io);
    expect(call.said).toEqual([[LINES.getSomeone, LINES.message]]);
    expect(tools.map((r) => r.name)).toEqual(["take_message"]);
    for (const text of ["Our visit is $89 to come out.", "It's 89 dollars to come out.", "It's eighty-nine dollars.", "About 89 bucks."])
      expect(sentenceProblem(text, { business: "Harbor Heating", thread: "", hours: "", services: [] }), text).toBe("amount");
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
    expect(JSON.parse(JSON.stringify(out.state))).toStrictEqual(out.state); // EN813 Minor 5: a field JSON drops fails here
  });

  it("at most 40 steps a turn", async () => {
    const { io } = fake([says(...Array.from({ length: 100 }, () => "Okay."))]);
    vi.mocked(step).mockClear();
    const out = await runTurn(initialState(), { type: "caller_turn", text: "hello", now: at(1_000) }, demo(), io);
    expect(vi.mocked(step)).toHaveBeenCalledTimes(40);
    expect(out.said).toEqual(["Okay.", "Okay."]); // the brain's two-sentence limit; the rest past the bound is never stepped
    // fix round 1 (EN813 Minor 3): the lines said before the bound are in the turns, so the transcript and the next turn stay in step
    expect(out.state.unplayed).toEqual([]);
    expect(out.state.turns.filter((t) => t.who === "receptionist").map((t) => t.text)).toEqual(out.said);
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
  // fix round 2 (EN815 Minor 5): each file read once, and room for a cold disk
  it("no file outside src/lib/demo gives a receptionist context a fee, and only brain.ts says the fee line", { timeout: 20_000 }, () => {
    const texts = new Map(globSync("src/**/*.{ts,tsx}").map((file) => [file.replace(/\\/g, "/"), readFileSync(file, "utf8")] as const));
    const files = [...texts.keys()];
    const read = (file: string) => texts.get(file)!;
    const brainUsers = files.filter((file) => /receptionist\/brain"|from "\.\/brain"/.test(read(file)));
    expect(brainUsers.length).toBeGreaterThan(0);
    // `fee:` with anything but null (the old pattern let `\s*` back off before "null"), or the shorthand `{ fee }` (EN813 Minor 5).
    // shortcut: a spread (`{ ...prospect }`) is not caught, so a driver that spreads a row into a Context needs its own review line
    const setsFee = (text: string) => /\bfee\s*:(?!\s*null\b)|[{,]\s*fee\s*[,}]/.test(text);
    expect(brainUsers.filter((file) => !file.startsWith("src/lib/demo/") && setsFee(read(file)))).toEqual([]);
    expect([setsFee("{ fee: 8900 }"), setsFee("({ ...base, fee })"), setsFee("{ fee: null }")]).toEqual([true, true, false]);
    expect(files.filter((file) => read(file).includes("feeQuote"))).toEqual(["src/lib/receptionist/brain.ts", "src/lib/receptionist/lines.ts"]);
  });
});

describe("fix round 1 (EN813)", () => {
  const TO_TEAM = [{ type: "end", next: { kind: "transfer", to: "team", category: "person" }, outcome: "transferred" }];
  const TO_ON_CALL = [{ type: "end", next: { kind: "transfer", to: "on_call", category: "urgent" }, outcome: "transferred" }];
  const PLAIN = ["Yes", "Yes please", "Sure", "Yes, put me through"];

  it("I1: only a short plain yes takes the person offered; any other turn goes on as usual", async () => {
    for (const yes of PLAIN) expect((await chat(["Are you a robot?", yes], demo(), fake([]).io)).effects, yes).toEqual(TO_TEAM);
    const book = fake([asks("find_times", {})], () => ({ ok: true, slots: SLOTS }));
    const booking = await chat(["Are you a robot?", "Ok cool, can you book me for tomorrow?"], demo(), book.io);
    expect([booking.said, booking.effects]).toEqual([[[LINES.ai("Harbor Heating")], [TIMES]], []]);
    for (const text of ["Okay, well, I need to book a cleaning.", "Yeah, I figured. I need a tune-up.", "OK. My furnace is making a noise.",
      "Yes, you sound like one. Anyway I need a repair.", "Sure, book me in"]) {
      const other = fake([says("I can help with that.")], () => ({ ok: true, slots: SLOTS }));
      const call = await chat(["Are you a robot?", text], demo(), other.io);
      // the turn goes on once: to the model, or (DS-8 round 3) to code's own times for a visit line
      expect([call.effects, other.model.mock.calls.length + other.tools.filter((r) => r.name === "find_times").length], text).toEqual([[], 1]);
    }
  });

  it("I1: only a short plain yes takes the urgent offer; 'Sure, but first how much is it?' gets the fee, not a transfer", async () => {
    for (const yes of PLAIN) expect((await chat(["No heat, it's 15 degrees", yes], demo(), fake([]).io)).effects, yes).toEqual(TO_ON_CALL);
    const first = await chat(["No heat, it's 15 degrees", "Sure, but first how much is it?"], demo(), fake([]).io);
    expect([first.said, first.effects]).toEqual([[[LINES.urgentOffer], [LINES.feeQuote(FEE)]], []]);
  });

  it("Minor 4: the on-call refusal is read again at the yes: nobody to reach by then is a message", async () => {
    const { io, tools } = fake([]);
    const offered = await runTurn(initialState(), { type: "caller_turn", text: "No heat", now: at(1_000) }, demo(), io);
    const out = await runTurn(offered.state, { type: "caller_turn", text: "Yes", now: at(2_000) }, demo({ onCall: false }), io);
    expect([out.said, out.effects, tools.map((r) => r.name)]).toEqual([[LINES.message], [], ["take_message"]]);
  });

  it("I2: the model never reads the fee: its copy of the turns has the fee line without the amount; the turns keep the line as said", async () => {
    for (const fee of [FEE, { cents: 8_950, label: "trip" }, { cents: 125_000, label: "diagnostic" }] as const) {
      const { io, model } = fake([says("It can be.")]);
      const call = await chat(["How much to fix a furnace?", "Is that taken off the repair?"], demo({ fee }), io);
      const input = model.mock.calls[0]![0];
      expect(JSON.stringify(input)).not.toMatch(/\$|\d|eighty|ninety|hundred|thousand|dollar|bucks/i);
      expect(input).toContainEqual({ who: "receptionist", text: `There is a ${fee.label} fee for the visit. The technician prices the repair once they've seen it. Want me to find a time?` });
      expect(call.state.turns).toContainEqual({ who: "receptionist", text: LINES.feeQuote(fee) }); // the transcript shows what was said
    }
  });

  it("Minor 1: urgent words match inside one clause, never across a comma or a stop", async () => {
    for (const text of ["No, AC tune-up please.", "No, heat pump install."]) {
      const { io, model } = fake([says("Sure.")]);
      expect((await chat([text], demo(), io)).said, text).toEqual([["Sure."]]);
      expect(model, text).toHaveBeenCalledTimes(1);
    }
    expect((await chat(["It's freezing. No heat since last night"], demo(), fake([]).io)).said).toEqual([[LINES.urgentOffer]]);
  });

  it("Minor 2: an identity question with urgent words gets its honest answer, then the urgent offer, whose yes goes to on-call", async () => {
    const call = await chat(["No heat. Are you a real person?", "Yes"], demo(), fake([]).io);
    expect(call.said).toEqual([[LINES.person("Harbor Heating"), LINES.urgentOffer], [LINES.transferOnCall]]);
    expect(call.effects).toEqual(TO_ON_CALL);
  });
});

describe("fix round 2 (EN815)", () => {
  const TO_TEAM = [{ type: "end", next: { kind: "transfer", to: "team", category: "person" }, outcome: "transferred" }];
  const TO_ON_CALL = [{ type: "end", next: { kind: "transfer", to: "on_call", category: "urgent" }, outcome: "transferred" }];

  it("R1: after the urgent offer a long yes, or a yes that asks for a person, goes to on-call, open or closed; 'Yes?' goes to the model", async () => {
    for (const open of [true, false])
      for (const yes of ["Yes I want a person please", "Yes, please put me through.", "Yes please hurry", "Yes, right away", "Yes, asap", "Yes, quickly"]) {
        const { io, model } = fake([]);
        const call = await chat(["No heat, it's 15 degrees", yes], demo({ open }), io);
        expect([call.effects, model.mock.calls.length], `${yes} (open: ${open})`).toEqual([TO_ON_CALL, 0]);
      }
    // a yes asked back is no answer: the model has the turns and the transfer tool
    const { io, model } = fake([says("I can help with that.")]);
    const asked = await chat(["No heat, it's 15 degrees", "Yes?"], demo(), io);
    expect([asked.effects, model.mock.calls.length]).toEqual([[], 1]);
  });

  it("R2: after the person offer, an okay that only acknowledges goes to the model, open or closed: no transfer, no message", async () => {
    for (const open of [true, false])
      for (const text of ["Ok cool", "Okay", "Okay, thank you", "Yes?"]) {
        const { io, model, tools } = fake([says("Sure, what can I help with?")]);
        const call = await chat(["Are you a robot?", text], demo({ open }), io);
        expect([call.effects, tools, model.mock.calls.length], `${text} (open: ${open})`).toEqual([[], [], 1]);
      }
    for (const yes of ["Yes", "Yeah", "Sure", "Ok, put me through", "Okay, please", "Ok go ahead", "Okay, transfer me", "Yes, connect me"])
      expect((await chat(["Are you a robot?", yes], demo(), fake([]).io)).effects, yes).toEqual(TO_TEAM);
  });

  it("Minor 1: while the fee is set, a model sentence naming its figure is never said ('So 89 then?')", async () => {
    const TRIP = { cents: 8_950, label: "trip" } as const;
    for (const [fee, answer] of [[FEE, "Yes, 89 to come out."], [TRIP, "Right, 89.50 for the visit."], [TRIP, "That's 89 for the trip."]] as const) {
      const { io } = fake([says(answer)]);
      const call = await chat(["How much to fix a furnace?", "So 89 then?"], demo({ fee }), io);
      expect(call.said, answer).toEqual([[LINES.feeQuote(fee)], [LINES.getSomeone, LINES.message]]);
    }
    // narrow: other numbers are said (the general bare-amount check is C517), and with no fee set nothing changes
    expect((await chat(["How many vans do you have?"], demo(), fake([says("We have 3 vans.")]).io)).said).toEqual([["We have 3 vans."]]);
    expect((await chat(["So 89 then?"], demo({ fee: null }), fake([says("Yes, 89 to come out.")]).io)).said).toEqual([["Yes, 89 to come out."]]);
  });
});

// DS-8 (staging, Release 10): the typed demo never booked. The model reads the spoken turns only, no tool history, so it could not tell that
// "I have ..." was find_times' answer, for which service, or which number book takes, and it asked find_times again on every pick.
describe("DS-8: a time the caller picks by its day and hour is booked", () => {
  const NOW = Date.parse("2026-11-13T19:00:00Z"); // Friday 2 PM in New York, as on staging
  const OFFER: Slot[] = ["2026-11-13T21:00:00Z", "2026-11-16T14:00:00Z", "2026-11-16T17:00:00Z"].map((start) => ({ start, serviceId: 1, calendarId: 2, fee: false, address: true }));
  const ctx = demo({ zone: "America/New_York", startedAt: NOW, fee: null, services: [{ id: 1, name: "Diagnostic visit", priceCents: null, deposit: false }] });
  const OFFERED = "1 Friday at 4 PM (Diagnostic visit); 2 Monday at 9 AM (Diagnostic visit); 3 Monday at 12 PM (Diagnostic visit)";
  const WATER_HEATER = "Hi, can someone come look at my water heater next week? It's making a banging noise.";
  const TIMES_READ = ["I have Friday at 4 PM, Monday at 9 AM, or Monday at 12 PM."]; // round 3: the water heater line's times are code's
  // the staging model's moves: with no times it can see on offer (or, `blind`, whatever it is given), a check of the service and
  // find_times again (what staging showed); given the times by number, book the "Monday at 9 AM" one
  const staging = (blind = false) => {
    const model = vi.fn<TextIO["model"]>(async function* (turns, facts) {
      const choice = blind ? undefined : facts?.["call.times_offered"]?.match(/(\d) Monday at 9 AM/)?.[1];
      if (choice) yield { type: "tool", name: "book", input: { choice: Number(choice) } };
      else yield* [{ type: "sentence", text: "I'd like to be sure I have the right service." }, { type: "sentence", text: "Would you like me to check times for a diagnostic visit to look at the noise?" },
        { type: "tool", name: "find_times", input: { service: "Diagnostic visit" } }] as const;
      yield done;
    });
    const tools: ToolRequest[] = [];
    let clock = NOW;
    const io: TextIO = { model, tool: async (r) => (tools.push(r), r.name === "find_times" ? { ok: true, slots: OFFER } : { ok: true }), now: () => (clock += 100) };
    return { model, tools, io };
  };

  it("a pick code cannot read goes to the model, given today and the times by number; its book books it, the address asked for", async () => {
    const { model, tools, io } = staging();
    const call = await chat([WATER_HEATER, "Let's do the Monday morning one.", "12 Orchard Lane in Alburtis", "Yes"], ctx, io, initialState(), NOW);
    expect(call.said).toEqual([
      TIMES_READ,
      [LINES.address],
      [LINES.thanks, "That's Monday at 9 AM for your Diagnostic visit, at 12 Orchard Lane in Alburtis. Should I book it?"],
      [LINES.booked("Monday at 9 AM")],
    ]);
    expect(model.mock.calls.map(([, facts]) => facts)).toEqual([{ "call.today": "Friday 2026-11-13", "call.times_offered": OFFERED }]);
    expect(tools.map((r) => r.name)).toEqual(["find_times", "book", "set_field"]); // the fixture allows code's address field
    expect(tools[1]).toMatchObject({ name: "book", input: { choice: 2 }, slot: OFFER[1], address: "12 Orchard Lane in Alburtis" });
    expect(call.state.outcome).toBe("booked");
  });

  // round 2 (EN829): the demo never rests on the prompt alone
  it("pick by time, model searches again: code reads the pick and the address in the line, and a yes books choice 2", async () => {
    const { model, tools, io } = staging(true);
    const call = await chat([WATER_HEATER, "Monday at 9 works. I'm at 1405 Orchard Lane in Alburtis.", "Yes"], ctx, io, initialState(), NOW);
    expect(call.said).toEqual([TIMES_READ, ["That's Monday at 9 AM for your Diagnostic visit, at 1405 Orchard Lane in Alburtis. Should I book it?"], [LINES.booked("Monday at 9 AM")]]);
    expect(model).not.toHaveBeenCalled(); // the water heater line's times, the pick and the yes are code's
    expect(tools.map((r) => r.name)).toEqual(["find_times", "book", "set_field"]);
    expect(tools[1]).toMatchObject({ name: "book", input: { choice: 2 }, slot: OFFER[1], address: "1405 Orchard Lane in Alburtis" });
    expect(tools[2]).toMatchObject({ name: "set_field", input: { key: "contact.service_address", value: "1405 Orchard Lane in Alburtis" } });
    // the stored read-back is masked as an asked one is (§8.7: a run of 3 or more digits is "[number]"; EN832 M4: a 4-digit house number)
    expect(call.state.turns.find((turn) => turn.text.startsWith("That's Monday"))?.text).toBe("That's Monday at 9 AM for your Diagnostic visit, at [number] Orchard Lane in Alburtis. Should I book it?");
  });

  it("EN832 M4: a pick-line address the caller says no to is let go: nothing is booked or written", async () => {
    // DS-10 fix round 1 (EN852 R1): the typed demo's first no keeps it, in memory only, for the other times it offers; the next no lets it go
    const { tools, io } = staging(true);
    const call = await chat([WATER_HEATER, "Monday at 9 works. I'm at 12 Orchard Lane in Alburtis.", "No", "Monday at 12 works", "No"], ctx, io, initialState(), NOW);
    expect(tools.some((r) => r.name === "book" || r.name === "set_field")).toBe(false);
    expect(call.state.address).toBeNull();
  });

  it("EN832 M2: the read-back's own time said again keeps the address given with it; a yes then books it there", async () => {
    const { tools, io } = staging(true);
    const AT_ORCHARD = "That's Monday at 9 AM for your Diagnostic visit, at 12 Orchard Lane in Alburtis. Should I book it?";
    const call = await chat([WATER_HEATER, "Monday at 9 works. I'm at 12 Orchard Lane in Alburtis.", "Monday at 9 works", "Yes"], ctx, io, initialState(), NOW);
    expect(call.said.slice(1)).toEqual([[AT_ORCHARD], [AT_ORCHARD], [LINES.booked("Monday at 9 AM")]]);
    expect(tools.find((r) => r.name === "book")).toMatchObject({ input: { choice: 2 }, address: "12 Orchard Lane in Alburtis" });
  });

  // round 3 (EN831): the worst case, a model that only talks and asks no tool: code still finds the times, reads the pick and books
  it("pick by time and booking, model only talks: code asks the times, reads the pick, and a yes books it", async () => {
    const talker = () => {
      const model = vi.fn<TextIO["model"]>(async function* () {
        yield* says("I can help with that.");
      });
      const tools: ToolRequest[] = [];
      const io: TextIO = { model, tool: async (r) => (tools.push(r), r.name === "find_times" ? { ok: true, slots: OFFER } : { ok: true }), now: () => NOW };
      return { model, tools, io };
    };
    const pick = talker();
    const call = await chat([WATER_HEATER, "The 9 AM one works. I'm at 12 Orchard Lane in Alburtis.", "Yes"], ctx, pick.io, initialState(), NOW);
    expect(call.said).toEqual([TIMES_READ, ["That's Monday at 9 AM for your Diagnostic visit, at 12 Orchard Lane in Alburtis. Should I book it?"], [LINES.booked("Monday at 9 AM")]]);
    expect(pick.tools[0]).toEqual({ name: "find_times", input: { from_day: "2026-11-16" }, serviceId: 1 });
    expect(pick.tools[1]).toMatchObject({ name: "book", input: { choice: 2 } });
    const booking = talker();
    const booked = await chat(["My furnace is making a loud noise, can someone come out?", "The first time works for me", "12 Main Street", "Yes"], ctx, booking.io, initialState(), NOW);
    expect(booked.said.at(-1)).toEqual([LINES.booked("Friday at 4 PM")]);
    expect(booking.tools.filter((r) => r.name === "book")).toHaveLength(1);
    expect(pick.model).not.toHaveBeenCalled();
    expect(booking.model).not.toHaveBeenCalled();
  });

  it("EN832 C1: a turned-down time is no pick, and \"Ok, what else do you have?\" books nothing", async () => {
    const { model, tools, io } = staging(true);
    const call = await chat([WATER_HEATER, "Monday at 9 is too early, I'm at 12 Oak Lane", "Ok, what else do you have?"], ctx, io, initialState(), NOW);
    expect(call.said.flat().some((line) => line.startsWith("That's Monday"))).toBe(false);
    expect(tools.some((r) => r.name === "book" || r.name === "set_field")).toBe(false);
    expect(model).toHaveBeenCalledTimes(2);
  });

  it("a pick with no address in it asks for the address; a line naming two times, or another day, is the model's", async () => {
    const asked = staging(true);
    expect((await chat([WATER_HEATER, "the second one"], ctx, asked.io, initialState(), NOW)).said).toEqual([TIMES_READ, [LINES.address]]);
    for (const line of ["Monday at 9 or 12?", "Monday at 9 or Tuesday?", "Monday"]) {
      const { model, io } = staging(true);
      const call = await chat([WATER_HEATER, line], ctx, io, initialState(), NOW);
      expect(model, line).toHaveBeenCalledTimes(1);
      expect(call.said[1]!.at(-1), line).toBe(TIMES_READ[0]);
    }
  });

  // Task DS-10 (C554): Release 10.2's live chat ended at the first no to the read-back. The typed demo offers the other times code read, once,
  // in code's words; a second no is the model's, as before (it ends the chat politely). Voice keeps its own path: the model answers the no.
  const scripted = (answers: ReceptionistEvent[][], slots = OFFER) => {
    const model = vi.fn<TextIO["model"]>(async function* () {
      const next = answers.shift();
      if (next === undefined) throw new Error("the model was not expected here");
      yield* next;
    });
    const tools: ToolRequest[] = [];
    let clock = NOW;
    const io: TextIO = { model, tool: async (r) => (tools.push(r), r.name === "find_times" ? { ok: true, slots } : { ok: true }), now: () => (clock += 100) };
    return { model, tools, io };
  };
  const PICKED = "Monday at 9 works. I'm at 12 Orchard Lane in Alburtis.";
  const AT_NINE = "That's Monday at 9 AM for your Diagnostic visit, at 12 Orchard Lane in Alburtis. Should I book it?";
  const OTHERS = "No problem. I also have Friday at 4 PM or Monday at 12 PM. Would one of those work?";
  const BYE = says("Okay, no booking has been made.", "Thanks for chatting with us. Goodbye.");

  it("C554: a no to the read-back offers the other times once, with no model call; a second no is the model's", async () => {
    const { model, tools, io } = scripted([BYE]);
    const call = await chat([WATER_HEATER, PICKED, "No, not now, thanks", "No thanks"], ctx, io, initialState(), NOW);
    expect(call.said).toEqual([TIMES_READ, [AT_NINE], [OTHERS], ["Okay, no booking has been made.", "Thanks for chatting with us. Goodbye."]]);
    expect(model).toHaveBeenCalledTimes(1); // the second no only
    expect(tools.map((r) => r.name)).toEqual(["find_times"]);
  });

  const AT_TWELVE = "That's Monday at 12 PM for your Diagnostic visit, at 12 Orchard Lane in Alburtis. Should I book it?";

  // DS-10 fix round 1 (EN852 R1): the address given before the no is kept for the times offered, read back again, and saved only on a yes
  it("C554: after the offer a time is picked and read back with the address kept; a yes books it there", async () => {
    const { model, tools, io } = scripted([]);
    const call = await chat([WATER_HEATER, PICKED, "No", "Monday at 12 works", "Yes"], ctx, io, initialState(), NOW);
    expect(call.said).toEqual([TIMES_READ, [AT_NINE], [OTHERS], [AT_TWELVE], [LINES.booked("Monday at 12 PM")]]);
    expect(model).not.toHaveBeenCalled();
    expect(tools.map((r) => r.name)).toEqual(["find_times", "book", "set_field"]);
    expect(tools[1]).toMatchObject({ name: "book", slot: OFFER[2], address: "12 Orchard Lane in Alburtis" });
    expect(tools[2]).toMatchObject({ name: "set_field", input: { value: "12 Orchard Lane in Alburtis" } });
  });

  it("C554: a no to the kept read-back is the model's, with no second offer, and lets the address go", async () => {
    const { model, tools, io } = scripted([says("Okay, no booking has been made.")]);
    const call = await chat([WATER_HEATER, PICKED, "No", "Monday at 12 works", "Nope"], ctx, io, initialState(), NOW);
    expect(call.said).toEqual([TIMES_READ, [AT_NINE], [OTHERS], [AT_TWELVE], ["Okay, no booking has been made."]]);
    expect(model).toHaveBeenCalledTimes(1);
    expect(tools.some((r) => r.name === "book" || r.name === "set_field")).toBe(false);
    expect(call.state.address).toBeNull();
  });

  it("C554: a new address said with the pick wins over the kept one", async () => {
    const { tools, io } = scripted([]);
    const call = await chat([WATER_HEATER, PICKED, "No", "Monday at 12 works, I'm at 14 Oak Drive in Emmaus.", "Yes"], ctx, io, initialState(), NOW);
    expect(call.said[3]).toEqual(["That's Monday at 12 PM for your Diagnostic visit, at 14 Oak Drive in Emmaus. Should I book it?"]);
    expect(tools.find((r) => r.name === "book")).toMatchObject({ address: "14 Oak Drive in Emmaus" });
  });

  it("C554: a visit at the business's own place reads back no address after the offer", async () => {
    const { io } = scripted([], OFFER.map((slot) => ({ ...slot, address: false })));
    const call = await chat([WATER_HEATER, "Monday at 9 works", "No", "Monday at 12 works"], ctx, io, initialState(), NOW);
    expect(call.said.slice(1)).toEqual([
      ["That's Monday at 9 AM for your Diagnostic visit. Should I book it?"],
      [OTHERS],
      ["That's Monday at 12 PM for your Diagnostic visit. Should I book it?"],
    ]);
    expect(call.state.address).toBeNull();
  });

  // review I1: the offer says only the other times, so a place in the order counts from those
  it("C554: after the offer, a place in the order counts from the times offered, never the one turned down", async () => {
    const second = scripted([]);
    const call = await chat([WATER_HEATER, PICKED, "No", "The second one"], ctx, second.io, initialState(), NOW);
    expect(call.said.slice(2)).toEqual([[OTHERS], [AT_TWELVE]]);
    const first = scripted([]);
    const friday = await chat([WATER_HEATER, "Friday at 4 works. I'm at 12 Orchard Lane in Alburtis.", "No", "The first one"], ctx, first.io, initialState(), NOW);
    expect(friday.said.slice(2)).toEqual([
      ["No problem. I also have Monday at 9 AM or Monday at 12 PM. Would one of those work?"],
      [AT_NINE],
    ]);
  });

  // review M2: after the offer, another day or a bare yes is the model's, and books nothing
  it("C554: after the offer, \"What about Wednesday?\" or a bare \"Yes\" is the model's and books nothing", async () => {
    for (const line of ["What about Wednesday?", "Yes"]) {
      const { model, tools, io } = scripted([says("Let me check for you.")]);
      const call = await chat([WATER_HEATER, PICKED, "No", line], ctx, io, initialState(), NOW);
      expect(call.said.slice(2), line).toEqual([[OTHERS], ["Let me check for you."]]);
      expect(model, line).toHaveBeenCalledTimes(1);
      expect(tools.some((r) => r.name === "book" || r.name === "set_field"), line).toBe(false);
    }
  });

  it("C554: a no that asks for something else, a question or no no at all is the model's; a yes after the offer books the time picked", async () => {
    // review M3: "That's not me" is a denial, and "No, that works for me" a yes
    for (const line of ["No, do you have anything on Wednesday?", "No, Tuesday instead", "No?", "Thanks", "That's not me", "No, that works for me"]) {
      const elsewhere = scripted([says("Let me check for you.")]);
      const other = await chat([WATER_HEATER, PICKED, line], ctx, elsewhere.io, initialState(), NOW);
      expect(other.said.at(-1), line).toEqual(["Let me check for you."]);
    }
    const { model, tools, io } = scripted([]);
    const call = await chat([WATER_HEATER, PICKED, "No", "Friday at 4 works. I'm at 12 Orchard Lane in Alburtis.", "Yes"], ctx, io, initialState(), NOW);
    expect(call.said.slice(2)).toEqual([[OTHERS], ["That's Friday at 4 PM for your Diagnostic visit, at 12 Orchard Lane in Alburtis. Should I book it?"], [LINES.booked("Friday at 4 PM")]]);
    expect(model).not.toHaveBeenCalled();
    expect(tools.find((r) => r.name === "book")).toMatchObject({ input: { choice: 1 }, slot: OFFER[0] });
  });

  it("C554: with no other time read, a no to the read-back is the model's", async () => {
    const { model, io } = scripted([says("Okay, no booking has been made.")], [OFFER[1]!]);
    const call = await chat([WATER_HEATER, PICKED, "No"], ctx, io, initialState(), NOW);
    expect(call.said).toEqual([["I have Monday at 9 AM."], [AT_NINE], ["Okay, no booking has been made."]]);
    expect(model).toHaveBeenCalledTimes(1);
  });

  it("C554: voice keeps its own path: a no to the read-back goes to the model", async () => {
    const { model, io } = scripted([asks("find_times", { service: "Diagnostic visit" }), says("Okay.")]);
    const call = await chat([WATER_HEATER, PICKED, "No, not now, thanks"], { ...ctx, codeTimes: false }, io, initialState(), NOW);
    expect(call.said).toEqual([TIMES_READ, [AT_NINE], ["Okay."]]);
    expect(model).toHaveBeenCalledTimes(2);
  });

  // DS-10 fix round 2 (re-review m4): voice too, a new address said with a pick replaces the one held ("Ok, what else do you have?" keeps it)
  it("voice: a pick line's new address replaces the one held, and is read back", async () => {
    const { io } = scripted([asks("find_times", { service: "Diagnostic visit" }), says("I also have Friday at 4 PM or Monday at 12 PM.")]);
    const call = await chat([WATER_HEATER, PICKED, "Ok, what else do you have?", "Monday at 12 PM works, I'm at 14 Oak Drive in Emmaus."], { ...ctx, codeTimes: false }, io, initialState(), NOW);
    expect(call.said.at(-1)).toEqual(["That's Monday at 12 PM for your Diagnostic visit, at 14 Oak Drive in Emmaus. Should I book it?"]);
  });

  // DS-10 fix round 2 (re-review m1): one offer can mix visits at the caller's address with visits at the business's place
  const [FRI, MON9, MON12] = OFFER;
  const at = (slot: Slot, home: boolean): Slot => ({ ...slot, address: home });
  it("mixed calendars: a business-place pick with a new address books with that address in its notes, never the kept one", async () => {
    const { tools, io } = scripted([], [at(FRI!, true), at(MON9!, true), at(MON12!, false)]);
    const call = await chat([WATER_HEATER, PICKED, "Nope", "Monday at 12 works, I'm at 14 Oak Drive in Emmaus.", "Sure"], ctx, io, initialState(), NOW);
    expect(call.said.slice(3)).toEqual([["That's Monday at 12 PM for your Diagnostic visit. Should I book it?"], [LINES.booked("Monday at 12 PM")]]);
    expect(tools.find((r) => r.name === "book")).toMatchObject({ slot: { start: MON12!.start }, address: "14 Oak Drive in Emmaus" });
    expect(tools.some((r) => r.name === "set_field")).toBe(false); // a business-place visit's read-back held no address
  });

  it("mixed calendars: a no to a read-back with no address, after the offer, lets the kept address go", async () => {
    const { tools, io } = scripted([], [at(FRI!, false), at(MON9!, true), at(MON12!, true)]);
    const call = await chat([WATER_HEATER, PICKED, "No", "The first one", "No"], ctx, io, initialState(), NOW);
    expect(call.said[3]).toEqual(["That's Friday at 4 PM for your Diagnostic visit. Should I book it?"]);
    expect(call.state.address).toBeNull();
    expect(tools.some((r) => r.name === "book" || r.name === "set_field")).toBe(false);
  });
});

// DS-10 fix round 2 (EN855): the answer to "What's the address for the visit?" is held, read back and saved without its lead-in words, and a
// line that also names a time keeps only its address part; anything else stays as typed
describe("DS-10 fix round 2: the address asked for", () => {
  const NOW = Date.parse("2026-11-13T19:00:00Z");
  const OFFER: Slot[] = ["2026-11-13T21:00:00Z", "2026-11-16T14:00:00Z", "2026-11-16T17:00:00Z"].map((start) => ({ start, serviceId: 1, calendarId: 2, fee: false, address: true }));
  const ctx = demo({ zone: "America/New_York", startedAt: NOW, fee: null, services: [{ id: 1, name: "Diagnostic visit", priceCents: null, deposit: false }] });
  const WATER_HEATER = "Hi, can someone come look at my water heater next week? It's making a banging noise.";
  const tools = () => {
    const sent: ToolRequest[] = [];
    let clock = NOW;
    const io: TextIO = { model: vi.fn<TextIO["model"]>(async function* () { throw new Error("the model was not expected here"); }), tool: async (r) => (sent.push(r), r.name === "find_times" ? { ok: true, slots: OFFER } : { ok: true }), now: () => (clock += 100) };
    return { sent, io };
  };
  const readBack = (address: string) => `That's Monday at 9 AM for your Diagnostic visit, at ${address}. Should I book it?`;
  const asked = async (answer: string) => {
    const { sent, io } = tools();
    const call = await chat([WATER_HEATER, "The second one", answer, "Yes"], ctx, io, initialState(), NOW);
    expect(call.said[1], answer).toEqual([LINES.address]);
    return { said: call.said[2], book: sent.find((r) => r.name === "book"), field: sent.find((r) => r.name === "set_field") };
  };

  it("each lead-in is left out of the address read back, booked and saved", async () => {
    const clean = "3 Pine Road in Emmaus";
    for (const lead of ["I'm at", "I am at", "It's", "We're at", "My address is", "The address is", "At", "It is"]) {
      const { said, book, field } = await asked(`${lead} ${clean}`);
      expect(said, lead).toEqual([LINES.thanks, readBack(clean)]);
      expect(book, lead).toMatchObject({ address: clean });
      expect(field, lead).toMatchObject({ input: { key: "contact.service_address", value: clean } });
    }
  });

  it("a pick line typed as the answer keeps only its address part", async () => {
    const { said, book, field } = await asked("Monday at 12 works, I'm at 14 Oak Drive in Emmaus.");
    expect(said).toEqual([LINES.thanks, readBack("14 Oak Drive in Emmaus")]);
    expect(book).toMatchObject({ address: "14 Oak Drive in Emmaus" });
    expect(field).toMatchObject({ input: { value: "14 Oak Drive in Emmaus" } });
  });

  it("an address with no lead-in, or with no house number, is kept as typed", async () => {
    for (const typed of ["Apartment 4, 12 Main Street", "The Miller farm on Route 9", "Atlantic Avenue 12"]) {
      const { said, book } = await asked(typed);
      expect(said, typed).toEqual([LINES.thanks, readBack(typed)]);
      expect(book, typed).toMatchObject({ address: typed });
    }
  });
});

describe("site_facts (§4.5)", () => {
  it("runs on Claude Haiku 5.5 with no fallback, structured", async () => {
    expect(AI_MODELS.site_facts).toBe("claude-haiku-5-5");
    const create = vi.fn(async (params: { model: string }) => ({
      model: params.model, stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ area: "Allentown" }) }], usage: { input_tokens: 900, output_tokens: 40 },
    }));
    const out = await runAiStructured({ run: TEST_RUN, kind: "site_facts", system: "Read it.", input: "{}", schema: z.object({ area: z.string() }), funding: false, client: { beta: { messages: { create } } } as unknown as Anthropic });
    expect(out).toMatchObject({ output: { area: "Allentown" }, model: "claude-haiku-5-5" });
    const sent = create.mock.calls[0]![0] as Record<string, unknown>;
    expect([sent.model, sent.fallbacks]).toEqual(["claude-haiku-5-5", undefined]);
  });
});
