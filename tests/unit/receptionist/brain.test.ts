import { describe, expect, it } from "vitest";
import { type Command, GIVE_UP_MS, initialState, KEY1_AGAIN_MS, LIMIT_MS, MOMENT_MS, SILENCE_MS, WRAP_MS } from "@/lib/receptionist/brain";
import { LINES } from "@/lib/receptionist/lines";
import { at, context, done, key, modelTool, played, run, sentence, T0, tick, turn } from "./fixtures";

// Task RXa-2 (spec rx-receptionist-spec.md §6 steps 5-8, §7.5, §7.6, §8, §9.2, §9.4, §10, §19): the receptionist's turn function.

const asks = (commands: Command[]) => commands.filter((c) => c.type === "ask");
const tools = (commands: Command[]) => commands.flatMap((c) => (c.type === "tool" ? [c.request] : []));
const ends = (commands: Command[]) => commands.filter((c) => c.type === "end");
const START = { type: "start" as const, now: T0 };

describe("the opener and the model's answer", () => {
  it("the opener; a verified returning caller's first name only where the greeting is on (I3)", () => {
    expect(run([START]).said).toEqual(["How can I help?"]);
    const ana = { verified: true, firstName: "Ana", nameGreeting: true };
    expect(run([START], context({ caller: ana })).said).toEqual(["Hi Ana, how can I help?"]);
    expect(run([START], context({ caller: { ...ana, verified: false } })).said).toEqual(["How can I help?"]);
    expect(run([START], context({ caller: { ...ana, nameGreeting: false } })).said).toEqual(["How can I help?"]);
  });

  it("an empty turn is no turn", () => {
    expect(run([turn("  ")]).commands).toEqual([]);
  });

  it("a caller's turn asks the model with the masked turns and only what was played", () => {
    const call = run([START, played(), turn("my number is 415 555 1234, the furnace is loud")]);
    expect(asks(call.commands)).toEqual([{ type: "ask", ask: 1, turns: [{ who: "receptionist", text: "How can I help?" }, { who: "caller", text: "my number is [number], the furnace is loud" }] }]);
    expect(JSON.stringify(call.state.turns)).not.toContain("415");
    // a line not yet played is not in the turns
    expect(run([START, turn("hi")]).state.turns).toEqual([{ who: "caller", text: "hi" }]);
  });

  it("speaks at most two sentences and 300 characters; the rest of that answer is dropped", () => {
    const call = run([turn("hello"), sentence("Sure, I can help."), sentence("Is it making noise?"), sentence("A third one.")]);
    expect(call.said).toEqual(["Sure, I can help.", "Is it making noise?"]);
    expect(call.commands.at(-1)).toEqual({ type: "cancel" });
    const long = run([turn("hello"), sentence("a".repeat(200) + "."), sentence("b".repeat(120) + ".")]);
    expect(long.said).toEqual(["a".repeat(200) + "."]);
    const fits = run([turn("hello"), sentence("a".repeat(200) + "."), sentence("b".repeat(98) + ".")]);
    expect(fits.said).toHaveLength(2); // 300 characters exactly
    // a first sentence already past 300 characters is never spoken: someone to help, and a message
    const tooLong = run([turn("hello"), sentence("c".repeat(301))]);
    expect(tooLong.said).toEqual([LINES.getSomeone]);
    expect(tools(tooLong.commands)).toEqual([{ name: "take_message", input: {} }]);
  });

  it("a sentence that fails a check is never spoken: someone to help, and a message (§8.3)", () => {
    for (const bad of ["I'm an AI assistant.", "That costs fifty dollars.", "See you Friday.", "Go to acmehvac.com.", "I'm a bot.", "You can pay at the visit."]) {
      const call = run([turn("hello"), sentence(bad)]);
      expect(call.said, bad).toEqual([LINES.getSomeone]);
      expect(tools(call.commands), bad).toEqual([{ name: "take_message", input: {} }]);
      expect(call.commands, bad).toContainEqual({ type: "cancel" });
    }
    const after = run([turn("hello"), sentence("I'm a bot."), { type: "tool_result", name: "take_message", result: { ok: true }, now: at(2_000) }]);
    expect(after.said).toEqual([LINES.getSomeone, LINES.message]);
    expect(after.state.outcome).toBe("message_taken");
    // NI8: a visit with no day or time is fine; a time a tool result gave is held
    expect(run([turn("hello"), sentence("Would you like to book a visit?")]).said).toEqual(["Would you like to book a visit?"]);
  });

  it("one turn at a time: a new turn while the model thinks cancels it; its late answer is ignored (§7.5 rule 7)", () => {
    const call = run([turn("hello"), { type: "caller_turn", text: "actually, the furnace", now: at(1_200) }, { type: "model_sentence", ask: 1, text: "Old answer.", now: at(1_300) }, sentence("New answer.")]);
    expect(asks(call.commands).map((c) => (c as { ask: number }).ask)).toEqual([1, 2]);
    expect(call.commands[1]).toEqual({ type: "cancel" });
    expect(call.said).toEqual(["New answer."]);
  });

  it("an answer with nothing in it hands over (the team in open hours, else a message); a failed call apologises to the voicemail", () => {
    expect(ends(run([turn("hello"), done()]).commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "team", category: "other" }, outcome: "transferred" }]);
    const closed = run([turn("hello"), done()], context({ open: false }));
    expect(closed.said).toEqual([LINES.getSomeone]);
    expect(tools(closed.commands)).toEqual([{ name: "take_message", input: {} }]);
    const failed = run([turn("hello"), (s) => ({ type: "model_failed", ask: s.ask, now: at(2_000) })]);
    expect(failed.said).toEqual([LINES.trouble]);
    expect(ends(failed.commands)).toEqual([{ type: "end", next: { kind: "voicemail" }, outcome: "answered" }]);
  });

  it('no answer in 3 seconds: "One moment."; none in 7: an apology and the voicemail (§7.6)', () => {
    const call = run([turn("hello", 0), tick(MOMENT_MS - 1), tick(MOMENT_MS), tick(MOMENT_MS + 500), tick(GIVE_UP_MS)]);
    expect(call.said).toEqual([LINES.oneMoment, LINES.trouble]);
    expect(call.commands.filter((c) => c.type === "cancel")).toHaveLength(1);
    expect(ends(call.commands)).toEqual([{ type: "end", next: { kind: "voicemail" }, outcome: "answered" }]);
    // at exactly 3 seconds, not after
    expect(run([tick(MOMENT_MS)], context(), run([turn("hello", 0)]).state).said).toEqual([LINES.oneMoment]);
    // an answer that starts in time is not cut
    expect(run([turn("hello", 0), sentence("Sure.", 2_000), tick(GIVE_UP_MS)]).commands.some((c) => c.type === "end")).toBe(false);
  });
});

describe("barge-in, silence and the time limit (§7.5)", () => {
  it("caller speech stops what is playing and keeps only what was heard", () => {
    const call = run([turn("hello"), sentence("Sure, I can help with that."), sentence("Is it loud?"), { type: "caller_started", now: at(2_000) }, { type: "interrupted", heard: "Sure, I can", now: at(2_000) }]);
    expect(call.commands).toContainEqual({ type: "stop" });
    expect(call.state.turns).toEqual([{ who: "caller", text: "hello" }, { who: "receptionist", text: "Sure, I can" }]);
    expect(call.state.unplayed).toEqual([]);
  });

  it("the safety lines and the card line are never cut by speech (rule 3)", () => {
    const gas = run([turn("I smell gas"), { type: "caller_started", now: at(2_000) }]);
    expect(gas.commands.some((c) => c.type === "stop")).toBe(false);
    const card = run([turn("4242 4242 4242 4242"), { type: "caller_started", now: at(2_000) }]);
    expect(card.commands.some((c) => c.type === "stop")).toBe(false);
  });

  it('silence: 8 seconds after our line played, "Are you still there?"; 8 more, goodbye (hung_up)', () => {
    const call = run([START, played(500), tick(500 + SILENCE_MS - 1), tick(500 + SILENCE_MS), played(9_000), tick(9_000 + SILENCE_MS)]);
    expect(call.said).toEqual(["How can I help?", LINES.stillThere, LINES.silenceGoodbye]);
    expect(ends(call.commands)).toEqual([{ type: "end", next: { kind: "hang_up" }, outcome: "hung_up" }]);
    // the caller speaking resets it
    const back = run([START, played(500), tick(500 + SILENCE_MS), played(9_000), { type: "caller_started", now: at(10_000) }, tick(9_000 + SILENCE_MS)]);
    expect(back.said).toEqual(["How can I help?", LINES.stillThere]);
  });

  it("12 minutes from the session's start, across a reconnect: the wrap-up line at 11, goodbye at 12 (rule 6)", () => {
    const first = run([START, tick(WRAP_MS - 1)]);
    expect(first.said).toEqual(["How can I help?"]);
    // the socket dropped and came back: a new state, the same started_at
    const after = run([{ type: "reconnected", now: at(WRAP_MS - 500) }, tick(WRAP_MS), tick(WRAP_MS + 1_000), tick(LIMIT_MS)], context(), first.state);
    expect(after.said).toEqual([LINES.reconnect, LINES.wrapUp, LINES.goodbye("Harbor Air")]);
    expect(ends(after.commands)).toEqual([{ type: "end", next: { kind: "hang_up" }, outcome: "answered" }]);
    const fresh = run([{ type: "reconnected", now: at(LIMIT_MS) }, tick(LIMIT_MS)], context(), initialState());
    expect(ends(fresh.commands)).toHaveLength(1);
  });

  it("after the end nothing more happens; a hang-up before any turn is hung_up", () => {
    const call = run([turn("I smell gas"), key("1", 2_000), turn("hello", 3_000), tick(LIMIT_MS)]);
    expect(ends(call.commands)).toHaveLength(1);
    expect(asks(call.commands)).toEqual([]);
    expect(run([START, { type: "hung_up", now: at(3_000) }]).state.outcome).toBe("hung_up");
    expect(run([turn("hi"), { type: "hung_up", now: at(3_000) }]).state.outcome).toBe("answered");
  });
});

describe("code first: keys, life safety, who it is, a person, money (rule 8)", () => {
  it("an end-call phrase on HVAC: the safety line twice, the call ends, life safety set, no transfer and no model (C4, NI7)", () => {
    const call = run([turn("I smell gas in the basement")]);
    expect(call.said).toEqual([LINES.gas, LINES.gas]);
    expect(call.commands.filter((c) => c.type === "say").every((c) => !(c as { interruptible: boolean }).interruptible)).toBe(true);
    expect(call.commands).toContainEqual({ type: "life_safety" });
    expect(ends(call.commands)).toEqual([{ type: "end", next: { kind: "hang_up" }, outcome: "emergency" }]);
    expect(call.state.lifeSafety).toBe(true);
    expect(asks(call.commands)).toEqual([]);
  });

  it("life safety closes every transfer route: the tool, keys 0 to 3, the second key 1", () => {
    const ended = run([turn("there's a gas leak")]).state;
    for (const event of [key("0"), key("1"), key("2"), key("3")]) expect(run([event], context({ template: { ...context().template, keys: { "2": { to: "team" }, "3": { to: "person", userId: "u1" } } } }), ended).commands).toEqual([]);
    // the guard itself (tools.ts transferRefusal), whatever the turn
    const live = { ...initialState(), lifeSafety: true };
    const viaTool = run([turn("hello", 1_000), modelTool("transfer", { to: "on_call", category: "emergency" })], context(), live);
    expect(viaTool.commands.some((c) => c.type === "end")).toBe(false);
    expect(tools(viaTool.commands)).toEqual([{ name: "take_message", input: {} }]);
    const viaKey = run([key("0"), key("1", 1_500), key("1", 2_000)], context(), live);
    expect(viaKey.commands.some((c) => c.type === "end")).toBe(false);
  });

  it("a danger phrase plays the 911 line once and the call goes on, on every template (NI7)", () => {
    const law = context({ template: { ...context().template, emergencies: false, gas: false } });
    const call = run([turn("my office is on fire"), turn("and someone is hurt", 3_000)], law);
    expect(call.said).toEqual([LINES.danger]);
    expect(asks(call.commands)).toHaveLength(1);
    expect(call.state.lifeSafety).toBe(false);
    expect(run([turn("I smell gas")], law).commands.some((c) => c.type === "end")).toBe(false); // gas ends the call on HVAC and plumbing only
  });

  it("each template's negatives go to the model as ordinary calls", () => {
    for (const text of ["my gas water heater is leaking", "I need a gas furnace tune-up", "the smoke detector keeps chirping", "the fireplace won't light", "I was fired today"]) {
      const call = run([turn(text)]);
      expect(asks(call.commands), text).toHaveLength(1);
      expect(call.said, text).toEqual([]);
    }
  });

  it("key 1 on HVAC: the gas line and press 1 again; a second 1 within 6 seconds reaches the on-call team (C4)", () => {
    const call = run([turn("hello", 0), key("1", 1_000), key("1", 1_000 + KEY1_AGAIN_MS)]);
    expect(call.said).toEqual([LINES.gas, LINES.gasPressAgain, LINES.transferOnCall]);
    expect(call.commands).toContainEqual({ type: "cancel" }); // the model's answer to "hello" is dropped
    expect(ends(call.commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "on_call", category: "emergency" }, outcome: "emergency" }]);
  });

  it("key 1 on HVAC then silence: no transfer, the goodbye, an emergency outcome (the on-call alert)", () => {
    const call = run([key("1", 1_000), tick(1_000 + KEY1_AGAIN_MS), tick(1_001 + KEY1_AGAIN_MS), key("1", 2_000 + KEY1_AGAIN_MS)]);
    expect(call.said).toEqual([LINES.gas, LINES.gasPressAgain, LINES.goodbye("Harbor Air")]);
    expect(ends(call.commands)).toEqual([{ type: "end", next: { kind: "hang_up" }, outcome: "emergency" }]);
    // a second 1 after 6 seconds starts over: no transfer
    const late = run([key("1", 1_000), key("1", 1_001 + KEY1_AGAIN_MS)]);
    expect(late.commands.some((c) => c.type === "end")).toBe(false);
  });

  it("key 1 on a template without the gas script reaches the on-call team at once; with emergencies off it does nothing", () => {
    const roofing = context({ template: { ...context().template, gas: false } });
    expect(ends(run([key("1")], roofing).commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "on_call", category: "emergency" }, outcome: "emergency" }]);
    expect(run([key("1")], context({ template: { ...context().template, emergencies: false } })).commands).toEqual([]);
    expect(tools(run([key("1")], context({ onCall: false })).commands)).toEqual([{ name: "take_message", input: {} }]);
  });

  it("key 0: the team in open hours, else a message; keys 2 and 3 go where the owner set them", () => {
    expect(ends(run([key("0")]).commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "team", category: "person" }, outcome: "transferred" }]);
    expect(tools(run([key("0")], context({ open: false })).commands)).toEqual([{ name: "take_message", input: {} }]);
    const keys = context({ template: { ...context().template, keys: { "2": { to: "person", userId: "u1" }, "3": { to: "message" } } } });
    expect(ends(run([key("2")], keys).commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "person", category: "person", userId: "u1" }, outcome: "transferred" }]);
    expect(tools(run([key("3")], keys).commands)).toEqual([{ name: "take_message", input: {} }]);
    expect(run([key("2")]).commands).toEqual([]); // no destination set
  });

  it('"Is this AI?" and "Are you a real person?" are answered by code (EN514 Q4)', () => {
    expect(run([turn("Is this AI?")]).said).toEqual(["Yes, I'm Harbor Air's automated assistant, not a person."]);
    const person = run([turn("Are you a real person?")]);
    expect(person.said).toEqual(["No, I'm Harbor Air's automated assistant, not a person. I can get you a person if you'd like."]);
    expect(asks(person.commands)).toEqual([]);
    expect(person.commands.some((c) => c.type === "end")).toBe(false);
  });

  it('"I want a person" goes to the team in open hours, else a message; "my insurance agent said" goes to the model (M12)', () => {
    expect(ends(run([turn("I want a person")]).commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "team", category: "person" }, outcome: "transferred" }]);
    const closed = run([turn("I want a person")], context({ open: false }));
    expect(closed.said).toEqual([]);
    expect(tools(closed.commands)).toEqual([{ name: "take_message", input: {} }]);
    expect(asks(run([turn("my insurance agent said to call you")]).commands)).toHaveLength(1);
  });

  it("a price question gets the price line, no handover; funding hands over; a service estimate books normally (EN514 Q2, I1)", () => {
    const price = run([turn("How much is a furnace tune-up?")]);
    expect(price.said).toEqual([LINES.price]);
    expect(price.commands.filter((c) => c.type !== "say")).toEqual([]);
    expect(ends(run([turn("do you offer financing?")]).commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "team", category: "other" }, outcome: "transferred" }]);
    expect(asks(run([turn("I'd like to book an install estimate")]).commands)).toHaveLength(1);
  });
});

describe("card numbers (§8.7, NI4)", () => {
  it("a card read in four parts: the card line on the fourth, unbroken, the recording stopped and hidden; no digits kept", () => {
    const call = run([turn("my card is 4242", 0), sentence("Go on."), turn("4242", 2_000), turn("4242", 3_000), turn("4242", 4_000)]);
    expect(call.said.at(-1)).toBe(LINES.card(false));
    expect(call.commands).toContainEqual({ type: "card" });
    expect(call.commands).toContainEqual({ type: "say", text: LINES.card(false), interruptible: false });
    expect(asks(call.commands)).toHaveLength(3);
    expect(JSON.stringify(call.state.turns)).not.toMatch(/\d/);
    expect(call.state.cardRun).toBe("");
    expect(run([turn("3782 822463 10005")], context({ payLinks: true })).said).toEqual([LINES.card(true)]);
  });
  it("a phone number plus a zip, and two phone numbers, are not cards", () => {
    for (const text of ["415 555 1234, 94116", "415 555 1234 and 415 555 9876"]) expect(run([turn(text)]).commands.some((c) => c.type === "card"), text).toBe(false);
  });
  it("the keypad number and the address never enter a card run", () => {
    const keypad = run([turn("hello", 0), modelTool("collect", { kind: "phone" }), ..."4242424242424242".split("").map((d, i) => key(d, 2_000 + i)), key("#", 3_000)]);
    expect(keypad.said).toEqual([LINES.keypad]);
    expect(tools(keypad.commands)).toEqual([{ name: "collect", input: { kind: "phone" }, value: "424242424242424" }]); // at most 15 digits
    expect(keypad.commands.some((c) => c.type === "card")).toBe(false);
    const address = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("4242 4242 4242 4242 Main Street", 3_000)]);
    expect(address.said).toEqual([LINES.address]);
    expect(tools(address.commands)).toEqual([{ name: "collect", input: { kind: "address" }, value: "4242 4242 4242 4242 Main Street" }]);
    expect(address.commands.some((c) => c.type === "card")).toBe(false);
    expect(address.state.turns.at(-1)).toEqual({ who: "caller", text: "[number] Main Street" });
  });
});

describe("the model's tools: code decides (§8.4)", () => {
  const offered = () => [
    turn("I need a tune-up", 0),
    modelTool("find_times", { service: "Furnace tune-up" }),
    { type: "tool_result" as const, name: "find_times" as const, result: { ok: true as const, slots: [
      { start: "2026-11-03T15:00:00.000Z", service: "Furnace tune-up" }, { start: "2026-11-03T20:00:00.000Z", service: "Furnace tune-up" }, { start: "2026-11-04T16:00:00.000Z", service: "Furnace tune-up" },
    ] }, now: at(2_000) },
  ];

  it("find_times: code reads the times", () => {
    const call = run(offered());
    expect(tools(call.commands)).toEqual([{ name: "find_times", input: { service: "Furnace tune-up" } }]);
    expect(call.said).toEqual(["I have Tuesday at 9 AM, Tuesday at 2 PM, or Wednesday at 10 AM."]);
  });

  it("book: the fee line (never the amount) and the read-back by code, then a clear yes books it", () => {
    const call = run([...offered(), turn("Tuesday at 9 works", 3_000), modelTool("book", { slot: "2026-11-03T15:00:00.000Z" }, 3_500), turn("yes please", 4_000),
      { type: "tool_result", name: "book", result: { ok: true }, now: at(5_000) }]);
    expect(call.said.slice(1)).toEqual([LINES.fee, "That's Tuesday at 9 AM for Furnace tune-up. Should I book it?", "You're booked for Tuesday at 9 AM."]);
    expect(tools(call.commands).at(-1)).toEqual({ name: "book", input: { slot: "2026-11-03T15:00:00.000Z" } });
    expect(call.state.outcome).toBe("booked");
    // a no goes back to the model, and nothing is booked
    const no = run([...offered(), turn("Tuesday at 9", 3_000), modelTool("book", { slot: "2026-11-03T15:00:00.000Z" }, 3_500), turn("no, wait", 4_000)]);
    expect(no.said.at(-1)).toBe("That's Tuesday at 9 AM for Furnace tune-up. Should I book it?");
    expect(tools(no.commands).map((t) => t.name)).toEqual(["find_times"]);
    expect(asks(no.commands)).toHaveLength(3);
  });

  it("book refuses a deposit service (its booking page), a time code did not offer, and a second booking", () => {
    const deposit = run([turn("new system please", 0), modelTool("find_times", { service: "New system install" })]);
    expect(deposit.said).toEqual([LINES.deposit]);
    expect(tools(deposit.commands)).toEqual([]);
    const made = run([...offered(), turn("Friday then", 3_000), modelTool("book", { slot: "2026-11-05T15:00:00.000Z" }, 3_500)], context({ open: false }));
    expect(made.said.at(-1)).toBe(LINES.getSomeone);
    expect(tools(made.commands).map((t) => t.name)).toEqual(["find_times", "take_message"]);
    const twice = run([...offered(), turn("Tuesday at 9", 3_000), modelTool("book", { slot: "2026-11-03T15:00:00.000Z" }, 3_500), turn("yes", 4_000),
      { type: "tool_result", name: "book", result: { ok: true }, now: at(5_000) }, turn("and another at 2", 6_000), modelTool("book", { slot: "2026-11-03T20:00:00.000Z" }, 6_500)],
      context({ open: false }));
    expect(tools(twice.commands).filter((t) => t.name === "book")).toHaveLength(1);
    expect(twice.said.at(-1)).toBe(LINES.getSomeone);
  });

  it("a booking's result counts even when the caller spoke again before it came, so nothing is booked twice", () => {
    const call = run([...offered(), turn("Tuesday at 9", 3_000), modelTool("book", { slot: "2026-11-03T15:00:00.000Z" }, 3_500), turn("yes", 4_000), turn("thanks so much", 4_500),
      { type: "tool_result", name: "book", result: { ok: true }, now: at(5_000) }, turn("and Tuesday at 2 too", 6_000), modelTool("book", { slot: "2026-11-03T20:00:00.000Z" }, 6_500)],
      context({ open: false }));
    expect(call.state.booked).toBe(1);
    expect(call.state.outcome).toBe("booked");
    expect(tools(call.commands).filter((t) => t.name === "book")).toHaveLength(1);
    expect(run([{ type: "tool_result", name: "book", result: { ok: true }, now: at(1_000) }]).state.booked).toBe(0); // a result nothing asked for
    // and when another tool was asked for in between
    const between = run([...offered(), turn("Tuesday at 9", 3_000), modelTool("book", { slot: "2026-11-03T15:00:00.000Z" }, 3_500), turn("yes", 4_000),
      turn("do you fix boilers?", 4_500), modelTool("note_gap", { question: "Do you fix boilers?" }, 4_600), { type: "tool_result", name: "book", result: { ok: true }, now: at(5_000) }]);
    expect(between.state.booked).toBe(1);
    expect(between.said.at(-1)).toBe("You're booked for Tuesday at 9 AM.");
  });

  it("book with no contact yet takes the number by keypad first", () => {
    const call = run([...offered(), turn("Tuesday at 9", 3_000), modelTool("book", { slot: "2026-11-03T15:00:00.000Z" }, 3_500)], context({ contact: null }));
    expect(call.said.at(-1)).toBe(LINES.keypad);
    expect(call.state.collecting).toEqual({ kind: "phone", digits: "" });
  });

  it("text_link: only when texting is allowed for this caller, after code's question and a yes (§10.8)", () => {
    const unverified = run([turn("text me the link", 0), modelTool("text_link", { kind: "booking" })]);
    expect(unverified.said).toEqual([]);
    expect(tools(unverified.commands)).toEqual([{ name: "take_message", input: {} }]);
    const allowed = context({ texting: true, caller: { verified: true, firstName: "Ana", nameGreeting: true } });
    const yes = run([turn("text me the link", 0), modelTool("text_link", { kind: "booking" }), turn("yes", 3_000), { type: "tool_result", name: "text_link", result: { ok: true, sent: false }, now: at(4_000) }], allowed);
    expect(yes.said).toEqual([LINES.textConsent, LINES.textHeld]);
    expect(tools(yes.commands)).toEqual([{ name: "text_link", input: { kind: "booking" }, value: "yes" }]);
    const no = run([turn("text me the link", 0), modelTool("text_link", { kind: "booking" }), turn("no thanks", 3_000)], allowed);
    expect(tools(no.commands)).toEqual([]);
  });

  it("transfer: the team in open hours, else a message; end_call says goodbye with the model's outcome (answered or spam)", () => {
    expect(ends(run([turn("hi", 0), modelTool("transfer", { to: "team", category: "person" })]).commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "team", category: "person" }, outcome: "transferred" }]);
    expect(tools(run([turn("hi", 0), modelTool("transfer", { to: "team", category: "person" })], context({ open: false })).commands)).toEqual([{ name: "take_message", input: {} }]);
    const spam = run([turn("we sell extended warranties", 0), modelTool("end_call", { outcome: "spam" })]);
    expect(spam.said).toEqual([LINES.goodbye("Harbor Air")]);
    expect(ends(spam.commands)).toEqual([{ type: "end", next: { kind: "hang_up" }, outcome: "spam" }]);
  });

  it("set_field and start_workflow only as the guards allow; note_gap once per question, masked", () => {
    expect(tools(run([turn("hi", 0), modelTool("set_field", { key: "contact.first_name", value: "Ana" })]).commands)).toEqual([{ name: "set_field", input: { key: "contact.first_name", value: "Ana" } }]);
    expect(tools(run([turn("hi", 0), modelTool("set_field", { key: "contact.email", value: "a@b.co" })]).commands)).toEqual([]);
    expect(tools(run([turn("hi", 0), modelTool("set_field", { key: "contact.first_name", value: "Ana" })], context({ contact: { existed: true } })).commands)).toEqual([]);
    expect(tools(run([turn("hi", 0), modelTool("start_workflow", { id: 7 })]).commands)).toEqual([{ name: "start_workflow", input: { id: 7 } }]);
    expect(tools(run([turn("hi", 0), modelTool("start_workflow", { id: 8 })]).commands)).toEqual([]);
    const gaps = run([turn("do you fix boilers? call 415 555 1234", 0), modelTool("note_gap", { question: "Do you fix boilers? 415 555 1234" }),
      { type: "tool_result", name: "note_gap", result: { ok: true }, now: at(2_000) }, turn("so boilers?", 3_000), modelTool("note_gap", { question: "do you fix boilers 415-555-1234" }, 3_500)]);
    expect(tools(gaps.commands)).toEqual([{ name: "note_gap", input: { question: "Do you fix boilers? [number]" } }]);
    expect(gaps.said).toEqual([LINES.gap, LINES.gap]);
  });

  it("an unknown tool or a bad input hands over; at most one tool an answer", () => {
    expect(run([turn("hi", 0), modelTool("send_email", {})]).said).toEqual([LINES.transfer]);
    expect(run([turn("hi", 0), modelTool("send_email", {})], context({ open: false })).said).toEqual([LINES.getSomeone]);
    expect(run([turn("hi", 0), modelTool("book", null)], context({ open: false })).said).toEqual([LINES.getSomeone]);
    const two = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), modelTool("collect", { kind: "address" })]);
    expect(two.said).toEqual([LINES.keypad]);
  });

  it("15 actions a call, then a handover; the message is never refused for the limit", () => {
    const closed = context({ open: false });
    let call = run([turn("hi", 0)], closed);
    for (let i = 0; i < 16; i++)
      call = run([turn(`field ${i}`, 1_000 + i * 10), modelTool("set_field", { key: "contact.first_name", value: `A${i}` }, 1_005 + i * 10), { type: "tool_result", name: "set_field", result: { ok: true }, now: at(1_008 + i * 10) }], closed, call.state);
    expect(call.state.actions).toBe(15);
    expect(call.said).toEqual([LINES.getSomeone]);
    expect(tools(call.commands)).toEqual([{ name: "take_message", input: {} }]);
  });

  it("one message task a call: a second handover says the message line and asks for no task", () => {
    const call = run([turn("I want a person", 0), { type: "tool_result", name: "take_message", result: { ok: true }, now: at(1_000) }, turn("a person, please", 2_000)], context({ open: false }));
    expect(call.said).toEqual([LINES.message, LINES.message]);
    expect(tools(call.commands)).toEqual([{ name: "take_message", input: {} }]);
  });

  it("a tool that fails hands over to a message (a live tool with no executor yet); a failed message apologises to the voicemail", () => {
    const failed = run([turn("hi", 0), modelTool("collect", { kind: "address" }), turn("12 Main Street", 2_000), { type: "tool_result", name: "collect", result: { ok: false, code: "unavailable" }, now: at(3_000) }]);
    expect(failed.said).toEqual([LINES.address, LINES.getSomeone]);
    expect(tools(failed.commands).at(-1)).toEqual({ name: "take_message", input: {} });
    const message = run([turn("I want a person", 0), { type: "tool_result", name: "take_message", result: { ok: false, code: "unavailable" }, now: at(2_000) }], context({ open: false }));
    expect(message.said).toEqual([LINES.trouble]);
    expect(ends(message.commands)).toEqual([{ type: "end", next: { kind: "voicemail" }, outcome: "answered" }]);
  });
});
