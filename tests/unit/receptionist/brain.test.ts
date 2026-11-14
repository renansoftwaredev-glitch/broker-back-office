import { describe, expect, it } from "vitest";
import { ADDRESS_IDLE_MS, callerName, type Command, GIVE_UP_MS, initialState, KEY1_AGAIN_MS, LIMIT_MS, MOMENT_MS, SILENCE_MS, WRAP_MS } from "@/lib/receptionist/brain";
import { LINES } from "@/lib/receptionist/lines";
import type { Slot } from "@/lib/receptionist/tools";
import { at, context, done, heard, key, modelTool, played, run, sentence, T0, tick, turn } from "./fixtures";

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
    expect(asks(call.commands)).toEqual([{ type: "ask", ask: 1, turns: [{ who: "receptionist", text: "How can I help?" }, { who: "caller", text: "my number is [number], the furnace is loud" }], facts: { "call.today": "Monday 2026-11-02" } }]);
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
    // RXc-2: the caller's words are noted as a knowledge gap first, quietly
    expect(tools(closed.commands)).toEqual([{ name: "note_gap", input: { question: "hello" } }, { name: "take_message", input: {} }]);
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

  it("a model sentence that comes while the caller is speaking is not said over them (m3)", () => {
    const call = run([turn("hello", 0), { type: "caller_started", now: at(1_000) }, sentence("Sure, I can help.", 1_200)]);
    expect(call.said).toEqual([]);
  });

  it("a model sentence with markup or a masked number is never said (m4)", () => {
    for (const text of ["Is your number [number]?", "Sure <input>.", "Let me find_times now.", "Sure *thing*."]) expect(run([turn("hello", 0), sentence(text)]).said, text).toEqual([LINES.getSomeone]);
  });

  it("a reconnect drops the lines the old socket never played, so silence still counts (m9)", () => {
    const call = run([START, { type: "caller_started", now: at(100) }, { type: "reconnected", now: at(1_000) }, played(2_000), tick(2_000 + SILENCE_MS)]);
    expect(call.said).toEqual(["How can I help?", LINES.reconnect, LINES.stillThere]);
    expect(call.state.turns).toEqual([{ who: "receptionist", text: LINES.reconnect }]);
  });

  const typed = (digits: string, from: number, gap = 300) => digits.split("").map((d, i) => key(d, from + i * gap));

  it("a keypad number is the caller's to type: speech during it does not end it, so its digits never reach key 1 (R1)", () => {
    const call = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), turn("okay", 3_000), ...typed("4155551234#", 4_000)]);
    expect(call.said).toEqual([LINES.keypad, LINES.thanks]);
    expect(call.commands.some((c) => c.type === "life_safety" || c.type === "end")).toBe(false);
    // RXb-3: the number is code's, in memory only: no tool, never in the turns
    expect(call.state.keypad).toBe("+14155551234");
    expect(tools(call.commands)).toEqual([]);
    expect(JSON.stringify(call.state.turns)).not.toContain("555");
    // speech during the capture still goes through life safety first (C1)
    const gas = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), turn("wait, I smell gas", 3_000)]);
    expect(ends(gas.commands)).toEqual([{ type: "end", next: { kind: "hang_up" }, outcome: "emergency" }]);
  });

  it("a slow typist is never hung up on: each key restarts the silence clock and the keypad's 10 seconds (R1, R3)", () => {
    // a key every 7.5 seconds, a tick just before each
    const slow = "4155551234#".split("").flatMap((d, i) => [tick(5_500 + i * 7_500), key(d, 6_000 + i * 7_500)]);
    const call = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), ...slow]);
    expect(call.said).toEqual([LINES.keypad, LINES.thanks]);
    expect(call.commands.some((c) => c.type === "end" || c.type === "life_safety")).toBe(false);
    expect(call.state.keypad).toBe("+14155551234");
  });

  it("a keypad number with no key for 10 seconds is let go, counted from the prompt; key 0 then works (R1)", () => {
    const open = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), tick(12_000), key("0", 12_050)]);
    expect(open.state.collecting).toMatchObject({ kind: "phone", digits: "0" });
    const gone = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), tick(12_001), key("0", 12_100)]);
    expect(gone.state.collecting).toBeNull();
    expect(ends(gone.commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "team", category: "person" }, outcome: "transferred" }]);
    // not before the prompt has played
    expect(run([turn("hi", 0), modelTool("collect", { kind: "phone" }), tick(30_000)]).state.collecting).toMatchObject({ kind: "phone" });
  });

  it("a pause mid-number: the caller answers 'Are you still there?' and types on; the whole number is theirs, no menu key (R1-r)", () => {
    const call = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), ...typed("415", 3_000), tick(11_700), played(13_000), tick(13_700),
      turn("yes, sorry, one second", 15_000), sentence("Take your time.", 15_500), done(15_600), ...typed("5551234#", 16_000), tick(25_000), tick(25_001)]);
    expect(call.said).toEqual([LINES.keypad, LINES.stillThere, "Take your time.", LINES.thanks]);
    expect(call.commands.some((c) => c.type === "life_safety" || c.type === "end")).toBe(false);
    expect(call.state.keypad).toBe("+14155551234");
  });

  it("speech during the keypad number restarts its 10 seconds; a keypad prompt cut off by the caller starts them (R1-r)", () => {
    const talk = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), turn("hang on", 9_000), tick(12_500), key("0", 12_600)]);
    expect(talk.state.collecting).toMatchObject({ kind: "phone", digits: "0" });
    const cut = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), { type: "caller_started", now: at(1_800) }, { type: "interrupted", heard: "Please type", now: at(1_900) },
      tick(11_901), key("0", 12_000)]);
    expect(cut.state.collecting).toBeNull();
    expect(ends(cut.commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "team", category: "person" }, outcome: "transferred" }]);
  });

  it("after a let-go, a 0 to 3 within 2 seconds of another digit is part of a typed number, never a menu key (R1-r)", () => {
    const call = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), ...typed("415", 3_000), tick(13_700), ...typed("5551234", 15_000)]);
    expect(call.state.collecting).toBeNull();
    expect(call.said).not.toContain(LINES.gas);
    expect(call.commands.some((c) => c.type === "end" || (c.type === "tool" && c.request.name === "take_message"))).toBe(false);
    // a lone key, or one more than 2 seconds after a digit, is still a menu key
    const lone = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), tick(12_001), key("5", 14_000), key("0", 16_001)]);
    expect(ends(lone.commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "team", category: "person" }, outcome: "transferred" }]);
  });

  it("after a let-go, a leading 1 followed by more digits is a typed number, collected as one: no gas line (EN531)", () => {
    const call = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), tick(12_001), ...typed("14155551234#", 14_000), tick(16_100), tick(30_000)]);
    expect(call.said).toEqual([LINES.keypad, LINES.stillThere, LINES.thanks]);
    expect(call.commands.some((c) => c.type === "life_safety" || c.type === "end")).toBe(false);
    expect(call.state.outcome).toBe("answered");
    expect(call.state.keypad).toBe("+14155551234");
  });

  it("after a let-go, a lone key 1 is held 2 seconds, then starts the gas flow (EN531)", () => {
    const held = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), tick(12_001), key("1", 14_000), tick(16_000)]);
    expect(held.said).toEqual([LINES.keypad, LINES.stillThere]);
    const call = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), tick(12_001), key("1", 14_000), tick(16_001)]);
    expect(call.said).toEqual([LINES.keypad, LINES.stillThere, LINES.gas, LINES.gasPressAgain]);
    // a digit more than 2 seconds after it no longer makes it a number
    const late = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), tick(12_001), key("1", 14_000), key("4", 16_001)]);
    expect(late.state.collecting).toBeNull();
  });

  it("during the press-again window, a digit other than 1 never cancels the gas alert: the window's end still sends it (EN532)", () => {
    const call = run([key("1", 1_000), played(8_000), played(15_000), key("4", 16_000), tick(15_001 + KEY1_AGAIN_MS)]);
    expect(call.said).toEqual([LINES.gas, LINES.gasPressAgain, LINES.goodbye("Harbor Air")]);
    expect(call.commands).toContainEqual({ type: "life_safety" });
    expect(ends(call.commands)).toEqual([{ type: "end", next: { kind: "hang_up" }, outcome: "emergency" }]);
    // the second 1 in the window still reaches the on-call team
    expect(ends(run([key("1", 1_000), played(8_000), played(15_000), key("1", 16_000)]).commands)).toEqual([
      { type: "end", next: { kind: "transfer", to: "on_call", category: "emergency" }, outcome: "emergency" },
    ]);
  });

  it("a new turn clears a dropped answer, even one code answers itself (m-r3)", () => {
    const call = run([turn("hello", 0), { type: "caller_started", now: at(500) }, sentence("Sure, I can help.", 900), turn("how much is a tune-up?", 1_500), played(4_000),
      { type: "caller_started", now: at(6_000) }, turn(" ", 6_300)]);
    expect(asks(call.commands)).toHaveLength(1);
  });

  it("asking for the keypad again while it is open keeps the digits and says nothing over the typing (m-r4)", () => {
    const again = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), played(2_000), turn("okay", 3_000), key("4", 3_500), key("1", 3_800),
      modelTool("collect", { kind: "phone" }, 4_000), ...typed("55551234#", 4_200)]);
    expect(again.said).toEqual([LINES.keypad, LINES.thanks]);
    expect(again.state.keypad).toBe("+14155551234");
    const slot = { type: "tool_result" as const, name: "find_times" as const, result: { ok: true as const, slots: [{ start: "2026-11-03T15:00:00.000Z", serviceId: 1 }] }, now: at(1_000) };
    const book = run([turn("a tune-up", 0), modelTool("find_times", {}, 500), slot, turn("the first", 2_000), modelTool("book", { choice: 1 }, 2_500), key("4", 6_000), key("1", 6_300),
      turn("sorry", 7_000), modelTool("book", { choice: 1 }, 7_500), ...typed("55551234#", 8_000)], context({ contact: null }));
    // C312: the number typed, the booking picks up where it stopped
    expect(book.said).toEqual(["I have Tuesday at 9 AM.", LINES.keypad, LINES.thanks, LINES.fee, "That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?"]);
    expect(tools(book.commands)).toEqual([{ name: "find_times", input: {}, serviceId: null }]);
  });

  it("an empty turn after noise: the caller is no longer speaking, a dropped answer is asked again, and silence still counts (R2)", () => {
    const call = run([turn("hello", 0), { type: "caller_started", now: at(1_000) }, sentence("Sure, I can help.", 1_200), done(1_300), turn("", 1_500), sentence("Sure, I can help.", 2_000)]);
    expect(asks(call.commands).map((c) => (c as { ask: number }).ask)).toEqual([1, 2]);
    expect(call.said).toEqual(["Sure, I can help."]);
    // dropped while the answer still streams: that answer is cancelled and asked again, never said from its middle
    const midway = run([turn("hello", 0), { type: "caller_started", now: at(1_000) }, sentence("Sure, I can help.", 1_200), turn("", 1_500),
      { type: "model_sentence", ask: 1, text: "Is it loud?", now: at(1_600) }, sentence("Sure, I can help.", 2_000)]);
    expect(midway.commands.filter((c) => c.type === "cancel")).toHaveLength(1);
    expect(midway.said).toEqual(["Sure, I can help."]);
    const quiet = run([START, played(500), { type: "caller_started", now: at(1_000) }, turn("  ", 1_500), tick(1_500 + SILENCE_MS)]);
    expect(quiet.said).toEqual(["How can I help?", LINES.stillThere]);
  });

  it("an address turn ends the card run (n1)", () => {
    const call = run([turn("my card is 4242 4242", 0), modelTool("collect", { kind: "address" }), turn("12 Main Street", 2_000), turn("4242 4242", 3_000)]);
    expect(call.commands.some((c) => c.type === "card")).toBe(false);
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
    const viaTool = run([turn("hello", 1_000), modelTool("transfer", { to: "on_call", category: "urgent" })], context(), live);
    expect(viaTool.commands.some((c) => c.type === "end")).toBe(false);
    expect(tools(viaTool.commands)).toEqual([{ name: "take_message", input: {} }]);
    const viaKey = run([key("0"), key("1", 1_500), key("1", 2_000)], context(), live);
    expect(viaKey.commands.some((c) => c.type === "end")).toBe(false);
  });

  it("life safety comes first on every turn: an address turn with a gas phrase ends the call and saves no address (C1)", () => {
    const call = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("12 Main St, and I smell gas now", 3_000)]);
    expect(call.said).toEqual([LINES.address, LINES.gas, LINES.gas]);
    expect(tools(call.commands)).toEqual([]);
    expect(call.state.collecting).toBeNull(); // no address capture is left waiting
    expect(ends(call.commands)).toEqual([{ type: "end", next: { kind: "hang_up" }, outcome: "emergency" }]);
  });

  it("a danger phrase in the address turn plays the 911 line and keeps the address capture open (C1)", () => {
    const call = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("hold on, someone is hurt", 3_000), turn("12 Main Street", 5_000)]);
    expect(call.said).toEqual([LINES.address, LINES.danger, LINES.thanks]);
    expect(call.state.address).toBe("12 Main Street"); // fix round 5 (EN569): kept; the field is written only after a yes to its read-back
    expect(tools(call.commands)).toEqual([]);
  });

  it("a card turn with a gas phrase: the card is reported, and the gas ends the call (C1)", () => {
    const call = run([turn("my card is 4242 4242 4242 4242 and I smell gas")]);
    expect(call.commands).toContainEqual({ type: "card" });
    expect(call.said).toEqual([LINES.gas, LINES.gas]);
    expect(ends(call.commands)).toEqual([{ type: "end", next: { kind: "hang_up" }, outcome: "emergency" }]);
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

  // the gas line and the press-again line play for some seconds (the two played events at 8 and 15 seconds)
  it("key 1 on HVAC: the gas line, then press 1 again; the 6-second window opens when that prompt has played (C2, C4)", () => {
    const call = run([turn("hello", 0), key("1", 1_000), played(8_000), played(15_000), key("1", 18_000)]);
    expect(call.said).toEqual([LINES.gas, LINES.gasPressAgain, LINES.transferOnCall]);
    expect(call.commands).toContainEqual({ type: "cancel" }); // the model's answer to "hello" is dropped
    expect(ends(call.commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "on_call", category: "emergency" }, outcome: "emergency" }]);
    const edge = run([key("1", 1_000), played(8_000), played(15_000), key("1", 15_000 + KEY1_AGAIN_MS)]);
    expect(ends(edge.commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "on_call", category: "emergency" }, outcome: "emergency" }]);
    // a press after the 6 seconds, before the tick closes the window, is a first press again: the lines, no transfer
    const late = run([key("1", 1_000), played(8_000), played(15_000), key("1", 15_001 + KEY1_AGAIN_MS)]);
    expect(late.said).toEqual([LINES.gas, LINES.gasPressAgain, LINES.gas, LINES.gasPressAgain]);
    expect(ends(late.commands)).toEqual([]);
  });

  it("a press while the gas lines play counts as nothing: a double tap never transfers, and no tick ends the call before the prompt played (C2)", () => {
    const tap = run([key("1", 1_000), key("1", 1_300), played(8_000), key("1", 8_500), played(15_000), tick(15_001 + KEY1_AGAIN_MS)]);
    expect(tap.said).toEqual([LINES.gas, LINES.gasPressAgain, LINES.goodbye("Harbor Air")]);
    expect(ends(tap.commands)).toEqual([{ type: "end", next: { kind: "hang_up" }, outcome: "emergency" }]);
    expect(run([key("1", 1_000), played(8_000), tick(30_000)]).commands.some((c) => c.type === "end")).toBe(false);
  });

  it("key 1 on HVAC then silence: no transfer, the goodbye, life safety and an emergency outcome (C4, m10)", () => {
    const call = run([key("1", 1_000), played(8_000), played(15_000), tick(15_000 + KEY1_AGAIN_MS), tick(15_001 + KEY1_AGAIN_MS)]);
    expect(call.said).toEqual([LINES.gas, LINES.gasPressAgain, LINES.goodbye("Harbor Air")]);
    expect(call.commands).toContainEqual({ type: "life_safety" });
    expect(call.state.lifeSafety).toBe(true);
    expect(ends(call.commands)).toEqual([{ type: "end", next: { kind: "hang_up" }, outcome: "emergency" }]);
  });

  it("key 1 on HVAC with nobody on call: the gas lines first; the second press takes a message (I2)", () => {
    const call = run([key("1", 1_000), played(8_000), played(15_000), key("1", 16_000)], context({ onCall: false }));
    expect(call.said).toEqual([LINES.gas, LINES.gasPressAgain]);
    expect(tools(call.commands)).toEqual([{ name: "take_message", input: {} }]);
  });

  it("a reconnect while the gas lines play says them again; the window opens once the prompt has played (m9)", () => {
    const call = run([key("1", 1_000), { type: "reconnected", now: at(3_000) }, played(4_000), key("1", 6_000), played(10_000), played(14_000), key("1", 16_000)]);
    expect(call.said).toEqual([LINES.gas, LINES.gasPressAgain, LINES.reconnect, LINES.gas, LINES.gasPressAgain, LINES.transferOnCall]);
  });

  it("a reconnect after the prompt played says the prompt again; the 6 seconds start again when it has played (n1)", () => {
    const call = run([key("1", 1_000), played(8_000), played(15_000), { type: "reconnected", now: at(18_000) }, played(19_000), tick(22_000), played(24_000), key("1", 27_000)]);
    expect(call.said).toEqual([LINES.gas, LINES.gasPressAgain, LINES.reconnect, LINES.gasPressAgain, LINES.transferOnCall]);
    expect(ends(call.commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "on_call", category: "emergency" }, outcome: "emergency" }]);
  });

  it("a danger phrase and a card in one turn: the 911 line, then the card line", () => {
    const call = run([turn("someone is hurt, and my card is 4242 4242 4242 4242")]);
    expect(call.said).toEqual([LINES.danger, LINES.card(false)]);
    expect(call.commands).toContainEqual({ type: "card" });
  });

  it("key 1 on a template without the gas script reaches the on-call team at once; with emergencies off it does nothing", () => {
    const roofing = context({ template: { ...context().template, gas: false } });
    expect(ends(run([key("1")], roofing).commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "on_call", category: "emergency" }, outcome: "emergency" }]);
    expect(run([key("1")], context({ template: { ...context().template, emergencies: false } })).commands).toEqual([]);
    expect(tools(run([key("1")], context({ onCall: false, template: { ...context().template, gas: false } })).commands)).toEqual([{ name: "take_message", input: {} }]);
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
    expect(run([turn("Is this AI?")]).said).toEqual(["Yes, I'm Harbor Air's automated assistant, not a person. I can get you a person if you'd like."]); // DS-1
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
    const texting = context({ texting: true, caller: { verified: true, firstName: "Ana", nameGreeting: true } });
    const price = run([turn("How much is a furnace tune-up?")], texting);
    expect(price.said).toEqual([LINES.price(true)]);
    expect(price.commands.filter((c) => c.type !== "say")).toEqual([]);
    expect(ends(run([turn("do you offer financing?")]).commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "team", category: "other" }, outcome: "transferred" }]);
    expect(asks(run([turn("I'd like to book an install estimate")]).commands)).toHaveLength(1);
  });

  // Fix round 2 (Ruling EN588 R1): the business's own name is no money question
  it("a caller who names a business called Discount Plumbing is answered; the same words to another business hand over", () => {
    expect(asks(run([turn("Is this Discount Plumbing?")], context({ business: "Discount Plumbing" })).commands)).toHaveLength(1);
    expect(ends(run([turn("Is this Discount Plumbing?")]).commands)).toEqual([{ type: "end", next: { kind: "transfer", to: "team", category: "other" }, outcome: "transferred" }]);
  });

  it("with no text allowed, the price line offers no text: the team follows up, and a message is taken with no more words (m7, NI3)", () => {
    const price = run([turn("How much is a furnace tune-up?")]);
    expect(price.said).toEqual([LINES.price(false)]);
    expect(tools(price.commands)).toEqual([{ name: "take_message", input: {} }]);
    const after = run([turn("How much is a furnace tune-up?"), { type: "tool_result", name: "take_message", result: { ok: true }, now: at(2_000) }]);
    expect(after.said).toEqual([LINES.price(false)]);
    expect(after.state.outcome).toBe("message_taken");
  });

  it("identity questions only when the caller asks what they are talking to (I5)", () => {
    for (const text of ["Are you able to send someone today?", "Is this where I can get someone out to fix my furnace?", "Is it a real emergency if my heat is out?",
      "Is that a computer controlled thermostat?"]) {
      const call = run([turn(text)]);
      expect(call.said, text).toEqual([]);
      expect(asks(call.commands), text).toHaveLength(1);
    }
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
    // at most 15 digits, which is no phone number: the keypad is asked for once more
    expect(keypad.said).toEqual([LINES.keypad, LINES.keypad]);
    expect(keypad.state.keypad).toBeNull();
    expect(keypad.state.cardRun).toBe("");
    expect(keypad.commands.some((c) => c.type === "card")).toBe(false);
    // m7 (EN541): at most 15 digits are kept while typing (RXa-2's cap)
    const sixteen = run([turn("hello", 0), modelTool("collect", { kind: "phone" }), ..."4242424242424242".split("").map((d, i) => key(d, 2_000 + i))]);
    expect(sixteen.state.collecting).toMatchObject({ kind: "phone", digits: "424242424242424" });
    // fix round 6 (EN571 S1): a card read out as the address: the card line and its command, asked again; never held, spoken or stored
    const address = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("4242 4242 4242 4242 Main Street", 3_000)]);
    expect(address.said).toEqual([LINES.address, LINES.card(false), LINES.address]);
    expect(address.commands.filter((c) => c.type === "card")).toHaveLength(1);
    expect(address.state.address).toBeNull();
    expect(address.state.collecting).toEqual({ kind: "address" });
    expect(tools(address.commands)).toEqual([]);
    expect(address.state.turns.at(-1)).toEqual({ who: "caller", text: "[number] Main Street" });
    expect(address.state.cardRun).toBe(""); // the card ends the run (C357 item 8: the address turn carries a run that ends on digits)
  });
});

describe("the model's tools: code decides (§8.4)", () => {
  const SLOTS = [
    { start: "2026-11-03T15:00:00.000Z", serviceId: 1 }, { start: "2026-11-03T20:00:00.000Z", serviceId: 1 }, { start: "2026-11-04T16:00:00.000Z", serviceId: 1 },
  ];
  const times = (slots: { start: string; serviceId: number | null }[], ms = 2_000) => ({ type: "tool_result" as const, name: "find_times" as const, result: { ok: true as const, slots }, now: at(ms) });
  // the model's own words for the service ("furnace  Tune-Up"), mapped by code to the client's "Furnace tune-up" (id 1)
  const offered = () => [turn("I need a tune-up", 0), modelTool("find_times", { service: "furnace  Tune-Up" }), times(SLOTS)];

  it("find_times: the model's service becomes the client's own service, by id; code reads the times", () => {
    const call = run(offered());
    expect(tools(call.commands)).toEqual([{ name: "find_times", input: {}, serviceId: 1 }]);
    expect(call.said).toEqual(["I have Tuesday at 9 AM, Tuesday at 2 PM, or Wednesday at 10 AM."]);
  });

  it("the model's service words never reach the caller: a name that is not one of the client's services is refused (C3)", () => {
    const bait = run([turn("book a tune-up please", 0), modelTool("find_times", { service: "Tune-up for $89 by our AI robot" })], context({ open: false }));
    expect(bait.said).toEqual([LINES.getSomeone]);
    expect(tools(bait.commands)).toEqual([{ name: "take_message", input: {} }]);
    // a paraphrase of a deposit service is not a service: never offered times
    const para = run([turn("new system please", 0), modelTool("find_times", { service: "new system installation" })], context({ open: false }));
    expect(tools(para.commands).map((t) => t.name)).toEqual(["take_message"]);
    // the read-back speaks the client's own name; a service that is not one of theirs is "your visit", with no fee line
    const unknown = run([turn("any time", 0), modelTool("find_times", {}), times([{ start: "2026-11-03T15:00:00.000Z", serviceId: 99 }]), turn("that one", 3_000),
      modelTool("book", { choice: 1 }, 3_500)]);
    expect(unknown.said.slice(1)).toEqual(["That's Tuesday at 9 AM for your visit. Should I book it?"]);
  });

  it("the deposit and fee guards read the service by id (C3): a deposit service's time is never booked by voice", () => {
    const deposit = run([turn("any time", 0), modelTool("find_times", {}), times([{ start: "2026-11-03T15:00:00.000Z", serviceId: 3 }]), turn("that one", 3_000),
      modelTool("book", { choice: 1 }, 3_500)]);
    expect(deposit.said.at(-1)).toBe(LINES.deposit(false));
    expect(tools(deposit.commands).map((t) => t.name)).toEqual(["find_times", "take_message"]);
  });

  it("book: the fee line (never the amount) and the read-back by code, then a clear yes books it", () => {
    const call = run([...offered(), turn("the 9 one", 3_000), modelTool("book", { choice: 1 }, 3_500), heard(4_000 - 100), turn("yes please", 4_000),
      { type: "tool_result", name: "book", result: { ok: true }, now: at(5_000) }]);
    expect(call.said.slice(1)).toEqual([LINES.fee, "That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?", "You're booked for Tuesday at 9 AM."]);
    expect(tools(call.commands).at(-1)).toEqual({ name: "book", input: { choice: 1 }, slot: { start: "2026-11-03T15:00:00.000Z", serviceId: 1 } });
    expect(call.state.outcome).toBe("booked");
    // I3: the choice is the order code read the times in
    const third = run([...offered(), turn("Wednesday", 3_000), modelTool("book", { choice: 3 }, 3_500)]);
    expect(third.said.at(-1)).toBe("That's Wednesday at 10 AM for your Furnace tune-up. Should I book it?");
    // a no goes back to the model, and nothing is booked
    const no = run([...offered(), turn("the 9 one", 3_000), modelTool("book", { choice: 1 }, 3_500), turn("no, wait", 4_000)]);
    expect(no.said.at(-1)).toBe("That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?");
    expect(tools(no.commands).map((t) => t.name)).toEqual(["find_times"]);
    expect(asks(no.commands)).toHaveLength(3);
  });

  it("DS-8 round 2 (EN829): a line naming one time on offer is read back by code with no model asked; never once a booking is made or in flight", () => {
    const pick = run([...offered(), turn("Tuesday at 2 works", 3_000)]);
    expect(pick.said.slice(1)).toEqual([LINES.fee, "That's Tuesday at 2 PM for your Furnace tune-up. Should I book it?"]);
    expect(asks(pick.commands)).toHaveLength(1); // the tune-up turn's only
    // "Tuesday at 2 too" after a booking is a second one: the model answers it (and code refuses a second book), never code's read-back
    const yes = [...offered(), turn("Tuesday at 9", 3_000), heard(3_900), turn("yes", 4_000)];
    const made = run([...yes, { type: "tool_result", name: "book", result: { ok: true }, now: at(5_000) }, turn("Tuesday at 2 too", 6_000)]);
    expect(asks(made.commands)).toHaveLength(2);
    expect(tools(made.commands).filter((t) => t.name === "book")).toHaveLength(1);
    expect(asks(run([...yes, turn("Tuesday at 2 too", 4_500)]).commands)).toHaveLength(2);
  });

  it("DS-8 round 3 (EN831): with codeTimes (the typed demo) code asks find_times for a visit line, the day asked and the service named; voice asks the model", () => {
    const demo = context({ codeTimes: true });
    const visit = run([turn("Can someone come out Tuesday for an install estimate?", 1_000)], demo);
    expect(tools(visit.commands)).toEqual([{ name: "find_times", input: { from_day: "2026-11-03" }, serviceId: 2 }]);
    expect(asks(visit.commands)).toHaveLength(0);
    // no service named: the first that books; an hour alone then picks from the times read
    const picked = run([turn("Can someone come out?", 0), times(SLOTS), turn("9 works", 3_000)], demo);
    expect(tools(picked.commands)[0]).toEqual({ name: "find_times", input: {}, serviceId: 1 });
    expect(picked.said.at(-1)).toBe("That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?");
    // round 4 (EN835 M1): voice reads no hour alone; the model answers it
    expect(asks(run([...offered(), turn("9 works", 3_000)]).commands)).toHaveLength(2);
    // a deposit service named: its booking page, as the model's find_times gets
    expect(run([turn("Can someone come out for a new system install?", 0)], demo).said).toEqual([LINES.deposit(false)]);
    // a price question is the price line's, never find_times
    expect(tools(run([turn("How much is a visit?", 0)], demo).commands).map((t) => t.name)).not.toContain("find_times");
    // the model answers an hours question, a second danger line, and every line on voice (codeTimes off)
    for (const [events, ctx] of [[[turn("Are you open Tuesday?", 0)], demo], [[turn("someone is hurt", 0), turn("someone is hurt, can someone come out?", 1_000)], demo],
      [[turn("Can someone come out?", 0)], context()]] as const) {
      const call = run([...events], ctx);
      expect(asks(call.commands)).toHaveLength(1);
      expect(tools(call.commands)).toEqual([]);
    }
  });

  it("DS-8 round 3 (EN832 M4): code-first lines win over a pick while times are on offer: a price, a person, the robot question and gas", () => {
    const after = (line: string) => run([...offered(), turn(line, 3_000)]);
    const price = after("Tuesday at 9, how much is it?");
    const person = after("Tuesday at 9, can I talk to a person");
    const robot = after("Are you a robot? Tuesday at 9");
    const gas = after("Tuesday at 9, I smell gas");
    expect([price, person, robot, gas].map((call) => call.said.slice(1))).toEqual([[LINES.price(false)], [LINES.transfer], [LINES.ai("Harbor Air")], [LINES.gas, LINES.gas]]);
  });

  it("DS-8 round 3 (EN832 I3): the times go to the model only while one can be booked: none once a booking is in flight or made", () => {
    const facts = (commands: Command[]) => asks(commands).map((c) => (c.type === "ask" ? c.facts : null));
    const yes = [...offered(), turn("Tuesday at 9", 3_000), heard(3_900), turn("yes", 4_000)];
    expect(facts(run([...offered(), turn("the 9 one", 3_000)]).commands).at(-1)).toHaveProperty("call.times_offered");
    expect(facts(run([...yes, turn("thanks so much", 4_500)]).commands).at(-1)).toEqual({ "call.today": "Monday 2026-11-02" }); // in flight
    const made = run([...yes, { type: "tool_result", name: "book", result: { ok: true }, now: at(5_000) }, turn("Great, so Tuesday at 9 then. Thanks!", 6_000)]);
    expect(facts(made.commands).at(-1)).toEqual({ "call.today": "Monday 2026-11-02" });
  });

  it("DS-8 round 3 (EN832 M1): no pick on a line naming danger or urgent words, even one whose other words a service's name allows", () => {
    const repair = context({ onCall: false, template: { ...context().template, urgent: ["no heat"] },
      services: [...context().services, { id: 4, name: "No heat repair", priceCents: null, deposit: false }] });
    expect(asks(run([...offered(), turn("No heat repair Tuesday at 9", 3_000)], repair).commands)).toHaveLength(2);
    const danger = run([...offered(), turn("someone is hurt", 2_500), turn("Tuesday at 9, someone is hurt", 3_000)]);
    expect(danger.said).not.toContain("That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?");
    expect(asks(danger.commands)).toHaveLength(2);
    // round 4 (EN835 N1): a service named with a danger word ("Radiator bleeding") passes the allow-list, so only the danger guard stops it,
    // said a second time (the first gets the 911 line)
    const radiator = context({ services: [...context().services, { id: 5, name: "Radiator bleeding", priceCents: null, deposit: false }] });
    const bled = run([...offered(), turn("Radiator bleeding Tuesday at 9", 2_500), turn("Radiator bleeding Tuesday at 9", 3_000)], radiator);
    expect(bled.said).toContain(LINES.danger);
    expect(bled.said).not.toContain("That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?");
    expect(asks(bled.commands)).toHaveLength(2);
  });

  it("DS-8 round 3 (EN832 C1): only a plain yes books a read-back; a question or other words go on as any turn does", () => {
    // "the 9 one" is no pick code reads, so the model's book starts the read-back
    const readBack = (line: string) => run([...offered(), turn("the 9 one", 3_000), modelTool("book", { choice: 1 }, 3_500), heard(3_900), turn(line, 4_000)]);
    for (const line of ["Ok, what else do you have?", "Okay, is there anything else?", "ok so what other options are there", "Yes?", "Sure, how long does it take?", "Yes, but can you text me the link too?"]) {
      const call = readBack(line);
      expect(tools(call.commands).filter((t) => t.name === "book"), line).toHaveLength(0);
      expect(asks(call.commands), line).toHaveLength(3); // the tune-up, "the 9 one" and this line
    }
    for (const line of ["Yes", "Yes please", "yes please", "Ok", "Yes, book it", "Sounds good", "Yes, Tuesday at 9 is fine", "Tuesday at 9 sounds good"])
      expect(tools(readBack(line).commands).filter((t) => t.name === "book"), line).toHaveLength(1);
  });

  it("book refuses a deposit service (its booking page), a time code did not offer, and a second booking", () => {
    const texting = context({ texting: true, caller: { verified: true, firstName: "Ana", nameGreeting: true } });
    const deposit = run([turn("new system please", 0), modelTool("find_times", { service: "New system install" })], texting);
    expect(deposit.said).toEqual([LINES.deposit(true)]);
    expect(tools(deposit.commands)).toEqual([]);
    const noTimes = run([turn("Friday then", 0), modelTool("book", { choice: 1 })], context({ open: false }));
    expect(noTimes.said.at(-1)).toBe(LINES.getSomeone);
    expect(tools(noTimes.commands).map((t) => t.name)).toEqual(["take_message"]);
    const twice = run([...offered(), turn("the 9 one", 3_000), modelTool("book", { choice: 1 }, 3_500), heard(4_000 - 100), turn("yes", 4_000),
      { type: "tool_result", name: "book", result: { ok: true }, now: at(5_000) }, turn("and another at 2", 6_000), modelTool("book", { choice: 2 }, 6_500)],
      context({ open: false }));
    expect(tools(twice.commands).filter((t) => t.name === "book")).toHaveLength(1);
    expect(twice.said.at(-1)).toBe(LINES.getSomeone);
    // m2: a booking still in flight counts too
    const inFlight = run([...offered(), turn("the 9 one", 3_000), modelTool("book", { choice: 1 }, 3_500), heard(4_000 - 100), turn("yes", 4_000), turn("and at 2", 4_500),
      modelTool("book", { choice: 2 }, 4_600)], context({ open: false }));
    expect(tools(inFlight.commands).filter((t) => t.name === "book")).toHaveLength(1);
    expect(inFlight.said.at(-1)).toBe(LINES.getSomeone);
  });

  it("a booking's result counts even when the caller spoke again before it came, so nothing is booked twice", () => {
    const call = run([...offered(), turn("the 9 one", 3_000), modelTool("book", { choice: 1 }, 3_500), heard(4_000 - 100), turn("yes", 4_000), turn("thanks so much", 4_500),
      { type: "tool_result", name: "book", result: { ok: true }, now: at(5_000) }, turn("and Tuesday at 2 too", 6_000), modelTool("book", { choice: 2 }, 6_500)],
      context({ open: false }));
    expect(call.state.booked).toBe(1);
    expect(call.state.outcome).toBe("booked");
    expect(tools(call.commands).filter((t) => t.name === "book")).toHaveLength(1);
    expect(run([{ type: "tool_result", name: "book", result: { ok: true }, now: at(1_000) }]).state.booked).toBe(0); // a result nothing asked for
    // and when another tool was asked for in between
    const between = run([...offered(), turn("the 9 one", 3_000), modelTool("book", { choice: 1 }, 3_500), heard(4_000 - 100), turn("yes", 4_000),
      turn("do you fix boilers?", 4_500), modelTool("note_gap", { question: "Do you fix boilers?" }, 4_600), { type: "tool_result", name: "book", result: { ok: true }, now: at(5_000) }]);
    expect(between.state.booked).toBe(1);
    expect(between.said.at(-1)).toBe("You're booked for Tuesday at 9 AM.");
  });

  it("a tool's result after the call ended still counts, and nothing more is said (I4)", () => {
    const message = run([turn("I want a person", 0), { type: "hung_up", now: at(1_000) }, { type: "tool_result", name: "take_message", result: { ok: true }, now: at(2_000) }],
      context({ open: false }));
    expect(message.state.outcome).toBe("message_taken");
    expect(message.said).toEqual([]);
    const booked = run([...offered(), turn("the 9 one", 3_000), modelTool("book", { choice: 1 }, 3_500), heard(4_000 - 100), turn("yes", 4_000), { type: "hung_up", now: at(4_500) },
      { type: "tool_result", name: "book", result: { ok: true }, now: at(5_000) }]);
    expect(booked.state.booked).toBe(1);
    expect(booked.state.outcome).toBe("booked");
    expect(booked.said.at(-1)).toBe("That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?");
  });

  it("book with no contact yet takes the number by keypad first", () => {
    const call = run([...offered(), turn("the 9 one", 3_000), modelTool("book", { choice: 1 }, 3_500)], context({ contact: null }));
    expect(call.said.at(-1)).toBe(LINES.keypad);
    expect(call.state.collecting).toEqual({ kind: "phone", digits: "", since: null });
  });

  it("text_link: only when texting is allowed for this caller, after code's question and a yes (§10.8)", () => {
    const unverified = run([turn("text me the link", 0), modelTool("text_link", { kind: "booking" })]);
    expect(unverified.said).toEqual([]);
    expect(tools(unverified.commands)).toEqual([{ name: "take_message", input: {} }]);
    const allowed = context({ texting: true, caller: { verified: true, firstName: "Ana", nameGreeting: true } });
    const yes = run([turn("text me the link", 0), modelTool("text_link", { kind: "booking" }), heard(3_000 - 100), turn("yes", 3_000), { type: "tool_result", name: "text_link", result: { ok: true, sent: false }, now: at(4_000) }], allowed);
    expect(yes.said).toEqual([LINES.textConsent, LINES.textHeld]);
    expect(tools(yes.commands)).toEqual([{ name: "text_link", input: { kind: "booking" }, serviceId: null, value: "yes" }]);
    const no = run([turn("text me the link", 0), modelTool("text_link", { kind: "booking" }), turn("no thanks", 3_000)], allowed);
    expect(tools(no.commands)).toEqual([]);
  });

  it("the model's transfer is never an emergency: only key 1 and life safety are (m1)", () => {
    expect(ends(run([turn("it's an emergency, no heat", 0), modelTool("transfer", { to: "on_call", category: "urgent" })]).commands)).toEqual([
      { type: "end", next: { kind: "transfer", to: "on_call", category: "urgent" }, outcome: "transferred" },
    ]);
    expect(run([turn("hi", 0), modelTool("transfer", { to: "on_call", category: "emergency" })], context({ open: false })).said).toEqual([LINES.getSomeone]);
  });

  it("text_link carries the client's service by id, never the model's words (C3)", () => {
    const allowed = context({ texting: true, caller: { verified: true, firstName: "Ana", nameGreeting: true } });
    const named = run([turn("text me the tune-up page", 0), modelTool("text_link", { kind: "booking", service: "furnace tune up" }), heard(3_000 - 100), turn("yes", 3_000)], allowed);
    expect(tools(named.commands)).toEqual([{ name: "text_link", input: { kind: "booking" }, serviceId: 1, value: "yes" }]);
    const unknown = run([turn("text me the page", 0), modelTool("text_link", { kind: "booking", service: "Tune-up for $89" }), heard(3_000 - 100), turn("yes", 3_000)], allowed);
    expect(tools(unknown.commands)).toEqual([{ name: "text_link", input: { kind: "booking" }, serviceId: null, value: "yes" }]);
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

  it("a silent tool still starts the silence clock (I1)", () => {
    const done = run([turn("hi", 0), modelTool("set_field", { key: "contact.first_name", value: "Ana" }, 1_500),
      { type: "tool_result", name: "set_field", result: { ok: true }, now: at(2_000) }, tick(2_000 + SILENCE_MS)]);
    expect(done.said).toEqual([LINES.stillThere]);
    const refused = run([turn("hi", 0), modelTool("set_field", { key: "contact.email", value: "a@b.co" }, 1_500), tick(1_500 + SILENCE_MS)]);
    expect(refused.said).toEqual([LINES.stillThere]);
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
    const failed = run([turn("hi", 0), modelTool("find_times", {}), { type: "tool_result", name: "find_times", result: { ok: false, code: "unavailable" }, now: at(3_000) }], context({ open: false }));
    expect(failed.said).toEqual([LINES.getSomeone]);
    expect(tools(failed.commands).at(-1)).toEqual({ name: "take_message", input: {} });
    const message = run([turn("I want a person", 0), { type: "tool_result", name: "take_message", result: { ok: false, code: "unavailable" }, now: at(2_000) }], context({ open: false }));
    expect(message.said).toEqual([LINES.trouble]);
    expect(ends(message.commands)).toEqual([{ type: "end", next: { kind: "voicemail" }, outcome: "answered" }]);
  });
});

describe("RXb-3: fields, workflows, the keypad number and returning callers (spec §8.4, §8.7, §10.10; C312)", () => {
  const SLOT = { type: "tool_result" as const, name: "find_times" as const, result: { ok: true as const, slots: [{ start: "2026-11-03T15:00:00.000Z", serviceId: 1 }] }, now: at(1_000) };
  const typed = (digits: string, from: number, gap = 300) => digits.split("").map((d, i) => key(d, from + i * gap));
  const withheld = context({ contact: null });
  const toKeypad = [turn("a tune-up", 0), modelTool("find_times", {}, 500), SLOT, turn("the first", 2_000), modelTool("book", { choice: 1 }, 2_500)];

  it("C312: a caller with no number is asked to type it; once typed, the booking goes on and carries that number, in memory only", () => {
    const call = run([...toKeypad, ...typed("4155551234#", 3_000), heard(7_000 - 100), turn("yes", 7_000)], withheld);
    expect(call.said).toEqual(["I have Tuesday at 9 AM.", LINES.keypad, LINES.thanks, LINES.fee, "That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?"]);
    // RXb-1's book makes or matches the contact from the typed number, only for a caller with no caller ID (§8.4)
    expect(tools(call.commands).at(-1)).toEqual({ name: "book", input: { choice: 1 }, slot: { start: "2026-11-03T15:00:00.000Z", serviceId: 1 }, value: "+14155551234" });
    expect(JSON.stringify(call.state.turns)).not.toContain("555");
    // a caller with a contact never hands a typed number on: it is never a destination (§8.4)
    const own = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), ...typed("4155551234#", 2_000), turn("book Tuesday", 6_000), modelTool("find_times", {}, 6_500),
      { ...SLOT, now: at(7_000) }, turn("the first", 8_000), modelTool("book", { choice: 1 }, 8_500), heard(9_000 - 100), turn("yes", 9_000)]);
    expect(tools(own.commands).at(-1)).toEqual({ name: "book", input: { choice: 1 }, slot: { start: "2026-11-03T15:00:00.000Z", serviceId: 1 } });
  });

  it("n3 (EN543): a message asked for while the number is typed drops the waiting booking: the typed number gets only 'Thanks.'", () => {
    const call = run([...toKeypad, played(3_000), turn("actually just take a message", 3_500), modelTool("take_message", {}, 4_000), ...typed("4155551234#", 4_500)], withheld);
    expect(call.said).toEqual(["I have Tuesday at 9 AM.", LINES.keypad, LINES.thanks]);
    expect(run([heard(9_000 - 100), turn("yes", 9_000)], withheld, call.state).commands.some((c) => c.type === "tool" && c.request.name === "book")).toBe(false);
  });

  it("EN544: a price question while the number is typed keeps the waiting booking: the quiet follow-up message does not drop it", () => {
    const call = run([...toKeypad, played(3_000), turn("how much is it?", 3_500), ...typed("4155551234#", 4_500)], withheld);
    expect(tools(call.commands).map((t) => t.name)).toEqual(["find_times", "take_message"]); // the team follows up on the price
    expect(call.said).toEqual(["I have Tuesday at 9 AM.", LINES.keypad, LINES.price(false), LINES.thanks, LINES.fee, "That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?"]);
  });

  it("m2 (EN541): a booking waiting for the number is dropped when the keypad is let go or new times are read; it never resumes unasked", () => {
    // the keypad prompt plays, 10 seconds pass with no key: the capture and the booking waiting for it are let go
    const letGo = run([...toKeypad, played(3_000), tick(13_001)], withheld);
    expect(letGo.state.collecting).toBeNull();
    expect(letGo.state.bookAfter).toBeNull();
    // the model later takes a callback number: "Thanks." only, no fee line, no read-back
    const later = run([turn("just take a message", 14_000), modelTool("collect", { kind: "phone" }, 14_500), ...typed("4155551234#", 15_000)], withheld, letGo.state);
    expect(later.said).toEqual([LINES.keypad, LINES.thanks]);
    // new times read while the number is typed: the old choice is dropped
    const times = run([...toKeypad, turn("actually, what about Wednesday?", 3_000), modelTool("find_times", {}, 3_500), { ...SLOT, now: at(4_000) }, ...typed("4155551234#", 4_500)], withheld);
    expect(times.state.bookAfter).toBeNull();
    expect(times.said.slice(-1)).toEqual([LINES.thanks]);
  });

  it("m2 (EN541): each keypad number gets its own second try", () => {
    const first = run([turn("hi", 0), modelTool("collect", { kind: "phone" }), ...typed("415#", 1_000), ...typed("4155551234#", 3_000)]);
    expect(first.said).toEqual([LINES.keypad, LINES.keypad, LINES.thanks]);
    const second = run([turn("another number", 8_000), modelTool("collect", { kind: "phone" }, 8_500), ...typed("312#", 9_000)], context(), first.state);
    expect(second.said).toEqual([LINES.keypad, LINES.keypad]); // asked once more, not handed over
    expect(second.commands.some((c) => c.type === "end" || (c.type === "tool" && c.request.name === "take_message"))).toBe(false);
  });

  it("a typed number that is no US phone number is asked for once more; a second one goes to a person", () => {
    const retry = run([...toKeypad, ...typed("415#", 3_000), ...typed("4155551234#", 5_000)], withheld);
    expect(retry.said).toEqual(["I have Tuesday at 9 AM.", LINES.keypad, LINES.keypad, LINES.thanks, LINES.fee, "That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?"]);
    for (const bad of ["1155551234", "0155551234", "41555512345"]) expect(run([...toKeypad, ...typed(`${bad}#`, 3_000)], withheld).state.keypad, bad).toBeNull();
    const closed = context({ contact: null, open: false });
    const twice = run([...toKeypad, ...typed("415#", 3_000), ...typed("999#", 5_000)], closed);
    expect(twice.said.slice(-1)).toEqual([LINES.getSomeone]);
    expect(tools(twice.commands).at(-1)).toEqual({ name: "take_message", input: {} });
    expect(twice.state.keypad).toBeNull();
    // the booking waiting for the number is dropped with it
    expect(run([heard(9_000 - 100), turn("yes", 9_000)], closed, twice.state).commands.some((c) => c.type === "tool" && c.request.name === "book")).toBe(false);
  });

  it("the address: Thanks, kept in memory for the message and a later read-back; no field is written before a yes (NI5; fix round 5, EN569)", () => {
    const saved = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("12 Main Street", 2_000)]);
    expect(saved.said).toEqual([LINES.address, LINES.thanks]);
    expect(tools(saved.commands)).toEqual([]);
    expect(saved.state.address).toBe("12 Main Street");
    for (const ctx of [context({ fields: ["contact.first_name"] }), withheld, context({ contact: { existed: true } })]) {
      const call = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("12 Main Street", 2_000)], ctx);
      expect(tools(call.commands)).toEqual([]);
      expect(call.state.address).toBe("12 Main Street");
    }
    // the message task carries the address (RXa-4 puts it in the task's body)
    const message = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("12 Main Street", 2_000), turn("I want a person", 3_000)], context({ open: false }));
    expect(tools(message.commands).at(-1)).toEqual({ name: "take_message", input: {}, value: "12 Main Street" });
  });

  it("the model's set_field: never the address (code takes it), never a value with a number it never heard, never with no contact", () => {
    const fields = (input: unknown, ctx = context()) => tools(run([turn("hi", 0), modelTool("set_field", input)], ctx).commands);
    expect(fields({ key: "contact.service_address", value: "Main Street" })).toEqual([]);
    expect(fields({ key: "contact.first_name", value: "[number]" })).toEqual([]);
    expect(fields({ key: "contact.first_name", value: "Ana 415" })).toEqual([]);
    expect(fields({ key: "contact.first_name", value: "Ana" }, withheld)).toEqual([]);
    expect(fields({ key: "contact.first_name", value: "Ana" }, context({ contact: { existed: true }, caller: { verified: true, firstName: "Ann", nameGreeting: true } }))).toEqual([
      { name: "set_field", input: { key: "contact.first_name", value: "Ana" } },
    ]);
  });

  it("start_workflow: a listed workflow on the call's contact; an unverified caller's existing contact still asks, and the database notes it for staff", () => {
    const start = (ctx: ReturnType<typeof context>) => tools(run([turn("hi", 0), modelTool("start_workflow", { id: 7 })], ctx).commands);
    expect(start(context({ contact: { existed: true } }))).toEqual([{ name: "start_workflow", input: { id: 7 } }]);
    expect(start(withheld)).toEqual([]);
  });

  it("a field write or workflow start the database refused says nothing to the caller: the silence clock runs, no handover", () => {
    for (const name of ["set_field", "start_workflow"] as const) {
      const input = name === "set_field" ? { key: "contact.first_name", value: "Ana" } : { id: 7 };
      const call = run([turn("hi", 0), modelTool(name, input, 1_500), { type: "tool_result", name, result: { ok: false, code: "RC021" }, now: at(2_000) }, tick(2_000 + SILENCE_MS)]);
      expect(call.said, name).toEqual([LINES.stillThere]);
      expect(tools(call.commands), name).toHaveLength(1);
    }
  });

  it("'That's not me' (§10.10): the name is dropped for the rest of the call and nothing more is written to that contact", () => {
    const ana = context({ contact: { existed: true }, texting: true, caller: { verified: true, firstName: "Ana", nameGreeting: true } });
    const before = run([START, turn("hi", 500)], ana);
    expect(callerName(ana, before.state)).toBe("Ana");
    const call = run([START, turn("sorry, that's not me, it's her husband", 500)], ana);
    expect(call.state.notMe).toBe(true);
    expect(callerName(ana, call.state)).toBeNull();
    expect(asks(call.commands)).toHaveLength(1); // the turn still goes to the model
    const after = (events: Parameters<typeof run>[0]) => run(events, ana, call.state);
    expect(tools(after([modelTool("set_field", { key: "contact.first_name", value: "Bob" }, 1_000)]).commands)).toEqual([]);
    expect(tools(after([modelTool("start_workflow", { id: 7 }, 1_000)]).commands)).toEqual([]);
    expect(tools(after([turn("can you text me", 2_000), modelTool("text_link", { kind: "booking" }, 2_500)]).commands)).toEqual([{ name: "take_message", input: {} }]);
    const address = after([turn("ok", 2_000), modelTool("collect", { kind: "address" }, 2_500), turn("12 Main Street", 3_000)]);
    expect(address.said.at(-1)).toBe(LINES.thanks);
    expect(tools(address.commands)).toEqual([]);
    // the name the record holds is no sign by itself unless the caller denies it
    expect(run([turn("yes this is Ana", 500)], ana).state.notMe).toBe(false);
    expect(run([turn("I'm not Ana, I'm her son", 500)], ana).state.notMe).toBe(true);
    // I1 (EN541): the common forms
    for (const text of ["No, that isn't me, Ana's my wife", "Not me.", "That's not my name", "Sorry, wrong number", "I'm not her."])
      expect(run([turn(text, 500)], ana).state.notMe, text).toBe(true);
    // n1 (EN543): a caller naming themselves by relation
    for (const text of ["No, this is her husband.", "Ana's my wife."]) expect(run([turn(text, 500)], ana).state.notMe, text).toBe(true);
  });

  it("n2 (EN543): a denial said in the address turn sets notMe; the address is kept for the message and never saved to the contact", () => {
    const ana = context({ contact: { existed: true }, open: false, caller: { verified: true, firstName: "Ana", nameGreeting: true } });
    const text = "Oh, that's not me, I'm her husband. It's 12 Main Street";
    const call = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn(text, 2_000)], ana);
    expect(call.state.notMe).toBe(true);
    expect(call.said).toEqual([LINES.address, LINES.thanks]);
    expect(tools(call.commands)).toEqual([]);
    const message = run([turn("I want a person", 3_000)], ana, call.state);
    expect(tools(message.commands).at(-1)).toEqual({ name: "take_message", input: {}, value: text });
  });

  it("the opener's name is callerName's: a verified caller, the greeting on", () => {
    const ana = { verified: true, firstName: "Ana", nameGreeting: true };
    expect(callerName(context({ caller: ana }), initialState())).toBe("Ana");
    expect(callerName(context({ caller: { ...ana, verified: false } }), initialState())).toBeNull();
    expect(callerName(context({ caller: { ...ana, nameGreeting: false } }), initialState())).toBeNull();
  });
});

// Task RXc-2 (spec §8.6): a call the model gave no answer to notes the caller's question as a knowledge gap (masked, as the turns are), once
// per question a call, uncounted and unspoken: the handover speaks, and a gap that cannot be written changes nothing. The model's own
// note_gap is unchanged. Every other handover notes no gap.
describe("the capture seam: the model's empty answer is a knowledge gap (RXc-2)", () => {
  const result = (ok: boolean, ms: number) => ({ type: "tool_result" as const, name: "note_gap" as const, result: ok ? { ok: true as const } : { ok: false as const, code: "RC023" }, now: at(ms) });

  it("the caller's last turn, masked, is noted before the handover; uncounted; the handover speaks, the gap's result says nothing", () => {
    const open = run([turn("do you fix boilers? call 415 555 1234", 0), done()]);
    expect(tools(open.commands)).toEqual([{ name: "note_gap", input: { question: "do you fix boilers? call [number]" } }]);
    expect(open.commands.findIndex((c) => c.type === "tool")).toBeLessThan(open.commands.findIndex((c) => c.type === "end"));
    expect(open.state.actions).toBe(0);
    const closed = run([turn("do you fix boilers?", 0), done(), result(true, 2_000), { type: "tool_result", name: "take_message", result: { ok: true }, now: at(2_100) }],
      context({ open: false }));
    expect(tools(closed.commands)).toEqual([{ name: "note_gap", input: { question: "do you fix boilers?" } }, { name: "take_message", input: {} }]);
    expect(closed.said).toEqual([LINES.getSomeone, LINES.message]);
    expect(closed.state.outcome).toBe("message_taken");
  });

  it("a gap that cannot be written changes nothing: no second handover, nothing said", () => {
    const call = run([turn("do you fix boilers?", 0), done(), result(false, 2_000)], context({ open: false }));
    expect(call.said).toEqual([LINES.getSomeone]);
    expect(tools(call.commands)).toEqual([{ name: "note_gap", input: { question: "do you fix boilers?" } }, { name: "take_message", input: {} }]);
  });

  it("once per question a call: the same question again, or the model's own note of it, writes no second gap", () => {
    const closed = context({ open: false });
    const call = run([turn("Do you fix boilers?", 0), done(), result(true, 2_000), turn("do you fix boilers", 3_000), done(3_600), turn("so, boilers?", 3_800),
      modelTool("note_gap", { question: "Do you fix boilers?" }, 4_000)], closed);
    expect(tools(call.commands).filter((t) => t.name === "note_gap")).toEqual([{ name: "note_gap", input: { question: "Do you fix boilers?" } }]);
    expect(call.said.at(-1)).toBe(LINES.gap);
    // the model's own note still speaks its line when its result comes back
    const own = run([turn("do you fix boilers?", 0), modelTool("note_gap", { question: "Do you fix boilers?" }), result(true, 2_000)]);
    expect(own.said).toEqual([LINES.gap]);
  });

  it("another handover (a person, an unknown tool, no free times, a failed check), notes no gap", () => {
    const closed = context({ open: false });
    for (const call of [
      run([turn("can I talk to a person", 0)], closed),
      run([turn("hi", 0), modelTool("send_email", {})], closed),
      run([turn("book me", 0), modelTool("find_times", {}), { type: "tool_result", name: "find_times", result: { ok: true, slots: [] }, now: at(2_000) }], closed),
      run([turn("hello", 0), sentence("I'm a bot.")], closed),
    ]) expect(tools(call.commands).filter((t) => t.name === "note_gap")).toEqual([]);
  });
});

describe("RXb-1: booking by voice (spec §8.4; C334, EN514 Q2)", () => {
  const SLOT = { start: "2026-11-03T15:00:00.000Z", serviceId: 1, calendarId: 4 };
  const times = (ms: number) => ({ type: "tool_result" as const, name: "find_times" as const, result: { ok: true as const, slots: [SLOT] }, now: at(ms) });
  const typed = (digits: string, from: number) => digits.split("").map((d, i) => key(d, from + i * 300));
  const address = [turn("hi", 0), modelTool("collect", { kind: "address" }), turn("12 Main St, Apt 4", 2_000)];
  const book = (from: number) => [turn("book a tune-up", from), modelTool("find_times", {}, from + 500), times(from + 1_000), turn("the first", from + 2_000),
    modelTool("book", { choice: 1 }, from + 2_500)];
  const booked = (commands: Command[]) => tools(commands).filter((t) => t.name === "book");

  it("C334: an unverified caller's address on a contact that existed before is never written to it, so it goes into the booking's notes", () => {
    const call = run([...address, ...book(3_000), heard(6_000 - 100), turn("yes", 6_000)], context({ contact: { existed: true } }));
    expect(tools(call.commands).map((t) => t.name)).toEqual(["find_times", "book"]); // no set_field
    expect(booked(call.commands)).toEqual([{ name: "book", input: { choice: 1 }, slot: SLOT, address: "12 Main St, Apt 4" }]);
  });

  it("C334: a withheld caller's address (no contact to write it to) goes with the typed number into the booking", () => {
    const call = run([...address, ...book(3_000), ...typed("4155551234#", 6_000), heard(10_000 - 100), turn("yes", 10_000)], context({ contact: null }));
    expect(booked(call.commands)).toEqual([{ name: "book", input: { choice: 1 }, slot: SLOT, value: "+14155551234", address: "12 Main St, Apt 4" }]);
  });

  it("C334: the address goes into the booking's notes, as take_message carries it; a visit at the business's own place never reads it back, so no field (EN571 M1)", () => {
    const call = run([...address, ...book(3_000), heard(6_000 - 100), turn("yes", 6_000)]);
    expect(call.said).toContain("That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?");
    expect(tools(call.commands).map((t) => t.name)).toEqual(["find_times", "book"]);
    expect(booked(call.commands)[0]).toMatchObject({ address: "12 Main St, Apt 4" });
    // no address given: none in the booking
    expect(booked(run([...book(0), heard(3_000 - 100), turn("yes", 3_000)]).commands)).toEqual([{ name: "book", input: { choice: 1 }, slot: SLOT }]);
  });

  it("a booking takes a time from the last find_times only: new times replace the old ones", () => {
    const later = { start: "2026-11-05T21:00:00.000Z", serviceId: 1, calendarId: 5 };
    const call = run([...book(0).slice(0, 3), turn("anything Thursday?", 2_000), modelTool("find_times", { from_day: "2026-11-05" }, 2_500),
      { type: "tool_result", name: "find_times", result: { ok: true, slots: [later] }, now: at(3_000) }, turn("the first", 4_000), modelTool("book", { choice: 1 }, 4_500), heard(5_000 - 100), turn("yes", 5_000)]);
    expect(call.said.slice(-2)).toEqual([LINES.fee, "That's Thursday at 3 PM for your Furnace tune-up. Should I book it?"]);
    expect(booked(call.commands)).toEqual([{ name: "book", input: { choice: 1 }, slot: later }]);
  });

  it("I2 (EN547): the read-back says the service's name only when it passes the word checks; a name with an amount or a link is 'your visit'", () => {
    for (const name of ["$49 Tune-Up Special", "Tune-up, forty nine dollars", "Tune-up at acmehvac.com"]) {
      const ctx = context({ services: [{ id: 1, name, priceCents: 4_900, deposit: false }] });
      const call = run([...book(0), heard(3_000 - 100), turn("yes", 3_000)], ctx);
      expect(call.said.slice(-2), name).toEqual([LINES.fee, "That's Tuesday at 9 AM for your visit. Should I book it?"]);
      expect(booked(call.commands)[0]?.slot?.serviceId, name).toBe(1); // the service is still the one booked
    }
    // the business's own name in a service name is not a problem (wordProblem's rule)
    const own = run([...book(0)], context({ business: "Harbor Air", services: [{ id: 1, name: "Harbor Air tune-up", priceCents: null, deposit: false }] }));
    expect(own.said.at(-1)).toBe("That's Tuesday at 9 AM for your Harbor Air tune-up. Should I book it?");
  });

  it("m2 (EN547): the fee line follows the fee the database read with the time, not the services the call was given", () => {
    const at9 = (fee: boolean) => [turn("book a tune-up", 0), modelTool("find_times", {}, 500),
      { type: "tool_result" as const, name: "find_times" as const, result: { ok: true as const, slots: [{ ...SLOT, fee }] }, now: at(1_000) }, turn("the first", 2_000),
      modelTool("book", { choice: 1 }, 2_500)];
    // the call's services say no price, the database says a price: the fee line plays
    const priced = run(at9(true), context({ services: [{ id: 1, name: "Furnace tune-up", priceCents: null, deposit: false }] }));
    expect(priced.said.slice(-2)).toEqual([LINES.fee, "That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?"]);
    // and the other way round: no fee line
    const free = run(at9(false));
    expect(free.said.at(-1)).toBe("That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?");
    expect(free.said).not.toContain(LINES.fee);
    // a time with no fee flag (a test call's dry run) reads the call's services, as before
    expect(run([...book(0)]).said).toContain(LINES.fee);
  });

  it("a refused or failed booking hands over to a message; 'You're booked' is said only after the database says booked", () => {
    const call = run([...book(0), heard(3_000 - 100), turn("yes", 3_000), { type: "tool_result", name: "book", result: { ok: false, code: "BK001" }, now: at(4_000) }], context({ open: false }));
    expect(call.said).toEqual(["I have Tuesday at 9 AM.", LINES.fee, "That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?", LINES.getSomeone]);
    expect(tools(call.commands).map((t) => t.name)).toEqual(["find_times", "book", "take_message"]);
    expect(call.state.booked).toBe(0);
    expect(call.state.outcome).not.toBe("booked");
  });
});

// Carry C345 (EN550): a customer-address calendar (the visit is at the caller's address; the booking page refuses it with no address,
// BK005): code asks for the address before the fee line and the read-back; with none given, no booking, and staff call back (a message).
describe("C345: the address before the read-back on a customer-address calendar", () => {
  const HOME: Slot = { start: "2026-11-03T15:00:00.000Z", serviceId: 1, calendarId: 9, fee: true, address: true };
  const homeTimes = (slots: Slot[] = [HOME]) => [turn("a tune-up at my house", 0), modelTool("find_times", {}),
    { type: "tool_result" as const, name: "find_times" as const, result: { ok: true as const, slots }, now: at(2_000) }, turn("Tuesday at 9", 3_000),
    modelTool("book", { choice: 1 }, 3_500)];
  const READ_BACK = "That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?";
  // fix round 5 (EN569): a read-back holds the address the booking carries, so the caller's yes confirms it
  const READ_BACK_AT = (where: string) => `That's Tuesday at 9 AM for your Furnace tune-up, at ${where}. Should I book it?`;

  it("asks for the address first; then the fee line and the read-back, and the booking carries the address", () => {
    const asked = run(homeTimes());
    expect(asked.said.slice(1)).toEqual([LINES.address]);
    expect(asked.state.collecting).toEqual({ kind: "address" });
    expect(asked.state.pending).toBeNull(); // no read-back yet, so no yes can book
    const call = run([...homeTimes(), turn("12 Main Street", 4_000), heard(5_000 - 100), turn("yes", 5_000)]);
    expect(call.said.slice(1)).toEqual([LINES.address, LINES.thanks, LINES.fee, READ_BACK_AT("12 Main Street")]);
    expect(tools(call.commands).filter((t) => t.name === "book")).toEqual([{ name: "book", input: { choice: 1 }, slot: HOME, address: "12 Main Street" }]);
    // the address is saved to the contact's field once the caller said yes to its read-back (RXb-3; fix round 5, EN569)
    expect(tools(call.commands).filter((t) => t.name === "set_field")).toEqual([{ name: "set_field", input: { key: "contact.service_address", value: "12 Main Street" } }]);
  });

  it("an address the caller already gave is not asked again", () => {
    const call = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("12 Main Street", 500), ...homeTimes()]);
    expect(call.said.slice(-2)).toEqual([LINES.fee, READ_BACK_AT("12 Main Street")]);
    expect(call.said.filter((line) => line === LINES.address)).toHaveLength(1);
  });

  it("with no address given, no booking: a message for staff to call back", () => {
    for (const none of ["I'd rather not say", "no", "I don't know it"]) {
      const call = run([...homeTimes(), turn(none, 4_000), heard(5_000 - 100), turn("yes", 5_000), { type: "tool_result", name: "take_message", result: { ok: true }, now: at(6_000) }]);
      expect(tools(call.commands).map((t) => t.name), none).toEqual(["find_times", "take_message"]);
      expect(call.said.slice(1), none).toEqual([LINES.address, LINES.message]);
      expect(call.state.address, none).toBeNull();
      expect(call.state.bookAfter, none).toBeNull();
    }
  });

  // Fix round 1 (EN556 M1): a stall keeps the address open; a turn with no digit and no street word is asked again once, then a message; a
  // turn with a street word is an address, whatever else it says
  it("a stall (hold on, wait, one sec, let me check) keeps the address open: the address said next books", () => {
    for (const stall of ["Hold on, let me check", "Wait, it's on my lease", "one sec", "hang on a moment"]) {
      const call = run([...homeTimes(), turn(stall, 4_000), turn("12 Main Street", 6_000)]);
      expect(call.said.slice(1), stall).toEqual([LINES.address, LINES.takeYourTime, LINES.thanks, LINES.fee, READ_BACK_AT("12 Main Street")]);
      expect(call.state.address, stall).toBe("12 Main Street");
    }
    // a turn with a number in it is the address, a stall word or not
    expect(run([...homeTimes(), turn("Wait, it's 12 Main Street", 4_000)]).state.address).toBe("Wait, it's 12 Main Street");
  });

  // Fix round 2 (EN559 R1): every turn of the re-review's table. A stall only when the turn is no address; a time amount is a stall phrase,
  // set aside before the number test; a number in words counts as a number; a no word with a street word and no number is asked once more;
  // "St." before a name is a saint (a city), not a street
  const READ = (where: string) => {
    const call = run([...homeTimes(), turn(where, 4_000)]);
    const said = call.said.slice(2);
    if (call.state.address !== null) return "address";
    if (tools(call.commands).some((t) => t.name === "take_message")) return "message";
    return said[0] === LINES.takeYourTime ? "stall" : said[0] === LINES.address ? "ask again" : `said ${JSON.stringify(said)}`;
  };
  it.each([
    ["Hold on, it's on Elm Street", "address"],
    ["Wait, it's the farm on Route Nine", "address"],
    ["Give me 2 minutes", "stall"],
    ["Hold on 1 second", "stall"],
    ["1 sec", "stall"],
    ["Can you call me back in 5 minutes?", "message"], // fix round 3 (EN566 Nit 3): a call back is a message, before the stall
    ["I'd rather not give my street address", "ask again"],
    ["I don't want to give out my street", "ask again"],
    ["Not my apartment, I'm at my mom's", "ask again"],
    ["I live in St. Louis", "ask again"],
    ["one twenty three Oak Drive", "address"],
    ["It's on Maple Drive", "ask again"],
    ["Sunset Way", "ask again"],
    ["Oak Court", "ask again"],
    ["twelve Main Street", "address"],
    ["Let me see, it's 44 Elm", "address"],
    ["the yellow house on Elm St", "address"],
    ["no", "message"],
    ["I'd rather not say", "message"],
    // fix round 3 (EN566 Minor 1): a bare "one" is no house number; number words count as a run of two or more, or one other than "one"
    ["I don't have one", "message"],
    ["No one is home", "message"],
    ["Hold on, I don't have one", "message"],
    ["Use the one you have on file", "ask again"],
    ["It's the same one as before", "ask again"],
    ["Which one?", "ask again"],
    ["I already gave you one", "ask again"],
    ["not this one", "message"],
    ["One Main Street", "address"],
    ["one oh one Oak Drive", "address"],
    ["Hold on, one twenty Oak Drive", "address"],
    // fix round 3 (EN566 Nit 2): stall phrases set aside, a no word with no street word is a no
    ["Hold on, no, I don't want to", "message"],
    // fix round 4 (EN568 Minor 1): a looking-up phrase keeps the turn a stall, whatever no word follows; only a bare "hold on" or "wait"
    // followed by a refusal is a no
    ["Hold on, I don't remember the number, let me check", "stall"],
    ["Hold on, let me check, I don't have it handy", "stall"],
    ["Let me check, I'm not at home", "stall"],
    ["Wait, I don't know it offhand", "stall"],
    ["Wait, never mind", "message"],
    ["Hold on, I'd rather not", "message"],
    // fix round 5 (EN569 B1): a refusal after a bare hold or wait that names a street is asked once more, never a no
    ["Wait, no, it's Elm Street", "ask again"],
    ["Wait no, Elm Street", "ask again"],
    ["Hold on, no, the apartment on Oak Avenue", "ask again"],
    ["Wait, never mind, it's on Oak Street", "ask again"],
    ["Hold on, stop, it's Elm Street", "ask again"],
    ["No wait, it's the ranch on Mill Road", "ask again"],
  ])("R1: %j reads as %s", (where, read) => {
    expect(READ(where)).toBe(read);
  });

  // fix round 4 (EN568 Minor 2): the model's own address question, with no booking waiting, saves only an address; anything else closes the
  // question with nothing saved and goes to the model, and a later booking at the caller's address still asks for it
  it("Minor 2: the model's address question keeps only an address", () => {
    const asked = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("I don't have one", 1_000)]);
    expect(tools(asked.commands)).toEqual([]);
    expect(asked.state.address).toBeNull();
    expect(asked.state.collecting).toBeNull();
    expect(asked.said).toEqual([LINES.address]); // no "Thanks." for an answer that is no address
    expect(asks(asked.commands)).toHaveLength(2); // the model answers the turn
    const later = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("I don't have one", 1_000), ...homeTimes().map((e) =>
      typeof e === "function" ? e : { ...e, now: e.now + 10_000 })]);
    expect(later.said.at(-1)).toBe(LINES.address); // the customer-address booking still asks
    expect(later.state.pending).toBeNull();
    // an address is kept and saved as before
    const kept = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("12 Main Street", 1_000)]);
    expect(kept.state.address).toBe("12 Main Street");
    expect(tools(kept.commands)).toEqual([]); // fix round 5 (EN569): no field before a yes to its read-back
  });

  // fix round 4 (EN568 Nit 3): a call back asked for in the same turn as an address is a message that carries the address; nothing is booked
  it("B1 (EN569): mid-booking, a no then a street is asked once more, never a message", () => {
    const call = run([...homeTimes(), turn("Wait, no, it's Elm Street", 4_000)]);
    expect(tools(call.commands).map((t) => t.name)).toEqual(["find_times"]);
    expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
    expect(call.state.collecting).toEqual({ kind: "address" });
  });

  it("B2 (EN569): a call back's words go only into its message; a later booking at the caller's address asks for the address", () => {
    const call = run([...homeTimes(), turn("call me back, I'm at 12 Main Street", 4_000), { type: "tool_result", name: "take_message", result: { ok: true }, now: at(4_500) },
      turn("Actually, can you book Tuesday at 9 after all?", 6_000), modelTool("book", { choice: 1 }, 6_500)]);
    expect(tools(call.commands).filter((t) => t.name === "take_message")).toEqual([{ name: "take_message", input: {}, value: "call me back, I'm at 12 Main Street" }]);
    expect(call.state.address).toBeNull();
    expect(call.said.at(-1)).toBe(LINES.address);
    expect(tools(call.commands).some((t) => t.name === "book")).toBe(false);
  });

  // fix round 5 (EN569, bar (a)'s root): service_address is written only after the caller's yes to a read-back that holds the address
  it("the field: a misread address is never written before a yes; it is read back with the time", () => {
    const misread = run([...homeTimes(), turn("my unit is 4B", 4_000)]);
    expect(tools(misread.commands).some((t) => t.name === "set_field")).toBe(false);
    expect(misread.said.at(-1)).toBe(READ_BACK_AT("my unit is 4B"));
  });

  it("the field: a no to the read-back writes nothing, and the next booking asks for the address again", () => {
    const no = run([...homeTimes(), turn("my unit is 4B", 4_000), turn("no, that's wrong", 5_000), modelTool("book", { choice: 1 }, 5_500)]);
    expect(tools(no.commands).some((t) => t.name === "set_field" || t.name === "book")).toBe(false);
    expect(no.state.address).toBeNull();
    expect(no.said.at(-1)).toBe(LINES.address);
  });

  it("the field: a yes writes exactly the confirmed text, where the rules allow", () => {
    const yes = run([...homeTimes(), turn("12 Main Street, Apt 4", 4_000), heard(5_000 - 100), turn("yes", 5_000)]);
    expect(tools(yes.commands).filter((t) => t.name !== "find_times")).toEqual([
      { name: "book", input: { choice: 1 }, slot: HOME, address: "12 Main Street, Apt 4" },
      { name: "set_field", input: { key: "contact.service_address", value: "12 Main Street, Apt 4" } },
    ]);
    // never where the owner did not list the field, or on a contact that existed before for an unverified caller; a verified caller's is
    for (const ctx of [context({ fields: ["contact.first_name"] }), context({ contact: { existed: true } })]) {
      const call = run([...homeTimes(), turn("12 Main Street", 4_000), heard(5_000 - 100), turn("yes", 5_000)], ctx);
      expect(tools(call.commands).map((t) => t.name)).toEqual(["find_times", "book"]);
    }
    const verified = context({ contact: { existed: true }, caller: { verified: true, firstName: "Ana", nameGreeting: true } });
    expect(tools(run([...homeTimes(), turn("12 Main Street", 4_000), heard(5_000 - 100), turn("yes", 5_000)], verified).commands).map((t) => t.name)).toEqual(["find_times", "book", "set_field"]);
  });

  it("the field: the model's own address question writes no field; a later booking reads the address back first, and its yes writes it", () => {
    const asked = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("12 Main Street", 1_000)]);
    expect(tools(asked.commands)).toEqual([]);
    expect(asked.state.address).toBe("12 Main Street");
    const later = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("12 Main Street", 1_000), ...homeTimes(), heard(6_000 - 100), turn("yes", 6_000)]);
    expect(later.said).toContain(READ_BACK_AT("12 Main Street"));
    expect(later.said.filter((line) => line === LINES.address)).toHaveLength(1);
    expect(tools(later.commands).filter((t) => t.name === "set_field")).toEqual([{ name: "set_field", input: { key: "contact.service_address", value: "12 Main Street" } }]);
  });

  // fix round 6 (EN571 BL1, N1): a yes confirms a booking only as the caller's next turn after a read-back that played to its end, with no
  // other line between; else the booking is read back again, never booked on that yes
  it("BL1: a read-back cut off before the address: the yes reads it back again, and books nothing", () => {
    const call = run([...homeTimes(), turn("12 Main Street", 4_000), played(4_500), played(4_600),
      { type: "interrupted", heard: "That's Tuesday at 9 AM for your Furnace tune-up", now: at(4_700) }, turn("yes", 5_000)]);
    expect(tools(call.commands).some((t) => t.name === "book" || t.name === "set_field")).toBe(false);
    expect(call.said.at(-1)).toBe(READ_BACK_AT("12 Main Street"));
    expect(call.state.pending).toMatchObject({ name: "book" });
    // heard to its end this time, the next yes books
    const then = run([heard(5_500), turn("yes", 6_000)], context(), call.state);
    expect(tools(then.commands).map((t) => t.name)).toEqual(["book", "set_field"]);
  });

  it("BL1: a barge-in during the fee line: the yes reads the booking back again, and books nothing", () => {
    const call = run([...homeTimes(), turn("12 Main Street", 4_000), played(4_500), { type: "interrupted", heard: "There is a fee", now: at(4_600) }, turn("yes", 5_000)]);
    expect(tools(call.commands).some((t) => t.name === "book" || t.name === "set_field")).toBe(false);
    expect(call.said.slice(-2)).toEqual([LINES.fee, READ_BACK_AT("12 Main Street")]);
  });

  it("N1: a danger line between the read-back and the yes: read back again, never booked on that yes", () => {
    const call = run([...homeTimes(), turn("12 Main Street", 4_000), heard(4_500), turn("someone is hurt", 5_000), turn("yes", 7_000)]);
    expect(tools(call.commands).some((t) => t.name === "book" || t.name === "set_field")).toBe(false);
    expect(call.said.slice(-3)).toEqual([LINES.danger, LINES.fee, READ_BACK_AT("12 Main Street")]);
    // any other line between them too ("Are you still there?")
    const quiet = run([...homeTimes(), turn("12 Main Street", 4_000), heard(4_500), tick(4_600 + ADDRESS_IDLE_MS), turn("yes", 40_000)]);
    expect(quiet.said).toContain(LINES.stillThere);
    expect(tools(quiet.commands).some((t) => t.name === "book")).toBe(false);
  });

  // fix round 6 (EN571 BL2): a yes to a read-back that holds the address counts only with no new address and no correction word in it
  it("BL2: a yes with a new address reads the new one back; a yes that disputes the address asks for it; neither books the old one", () => {
    const fixed = run([...homeTimes(), turn("12 Main Street", 4_000), heard(4_500), turn("Yes, actually it's 14 Main Street", 6_000)]);
    expect(tools(fixed.commands).some((t) => t.name === "book" || t.name === "set_field")).toBe(false);
    expect(fixed.said.at(-1)).toContain("14 Main Street");
    expect(fixed.said.at(-1)).not.toContain("12 Main Street");
    expect(fixed.said.at(-1)).toBe(READ_BACK_AT("14 Main Street")); // fix round 6b (EN574 point 2): only the address is read back
    expect(fixed.state.pending).toMatchObject({ name: "book", address: "14 Main Street" });
    const wrong = run([...homeTimes(), turn("12 Main Street", 4_000), heard(4_500), turn("Sounds good, but that's the wrong address", 6_000)]);
    expect(tools(wrong.commands).some((t) => t.name === "book" || t.name === "set_field")).toBe(false);
    expect(wrong.said.at(-1)).toBe(LINES.address);
    expect(wrong.state.collecting).toEqual({ kind: "address" });
    expect(wrong.state.address).toBeNull();
    // a new address with no correction word is read back too; one that fails the word checks is asked for (S2)
    const plain = run([...homeTimes(), turn("12 Main Street", 4_000), heard(4_500), turn("Yes, 14 Main Street", 6_000)]);
    expect(tools(plain.commands).some((t) => t.name === "book" || t.name === "set_field")).toBe(false);
    expect(plain.said.at(-1)).toBe(READ_BACK_AT("14 Main Street"));
    const priced = run([...homeTimes(), turn("12 Main Street", 4_000), heard(4_500), turn("Yes, 14 Main Street, it's $200 right?", 6_000)]);
    expect(tools(priced.commands).some((t) => t.name === "book" || t.name === "set_field")).toBe(false);
    expect(priced.said.at(-1)).toBe(LINES.address);
    expect(priced.state.address).toBeNull();
  });

  it("S1: a card in a call back asked for at the address question is never carried into the message", () => {
    const call = run([...homeTimes(), turn("Call me back, the card is 4111 1111 1111 1111", 4_000)]);
    expect(call.commands.filter((c) => c.type === "card")).toHaveLength(1);
    expect(JSON.stringify(tools(call.commands))).not.toMatch(/4111|1111/);
    expect(call.said.some((line) => /4111|1111/.test(line))).toBe(false);
    expect(call.state.address).toBeNull();
  });

  // fix round 6 (EN571 S1): a card read out as the address is the card line and its command, and asked again; never spoken back or stored
  it("S1: a card as the address mid-booking: the card line, asked again; the card is in no spoken line and no field", () => {
    const call = run([...homeTimes(), turn("4111 1111 1111 1111", 4_000), heard(4_500), turn("yes", 6_000)]);
    expect(call.commands.filter((c) => c.type === "card")).toHaveLength(1);
    expect(call.said.slice(1, 4)).toEqual([LINES.address, LINES.card(false), LINES.address]);
    expect(call.said.some((line) => /4111|1111/.test(line))).toBe(false);
    expect(JSON.stringify(tools(call.commands))).not.toMatch(/4111|1111/);
    expect(call.state.address).toBeNull();
  });

  // fix round 6 (EN571 S2): code speaks the address back only when it passes the word checks the service name passes; else asked again
  it.each(["12 Main Street, it's $200 right?", "12 Main Street, see www.example.com", "12 Main Street near the Twilio office"])(
    "S2: %j is never spoken back: asked again", (where) => {
      const call = run([...homeTimes(), turn(where, 4_000)]);
      expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
      expect(call.said.some((line) => line.includes(where))).toBe(false);
      expect(call.state.address).toBeNull();
    });

  // fix round 6b (EN574 point 1): the S2 check on an address drops only the long digit run rule (a house number and a street number), and
  // keeps amounts, links and vendor names; a card is still S1's
  it("6b point 1: a long house number is read back; an amount, a link, a vendor and a card are still not", () => {
    const long = run([...homeTimes(), turn("12345 67th Ave, Apt 4", 4_000)]);
    expect(long.said.at(-1)).toBe(READ_BACK_AT("12345 67th Ave, Apt 4"));
    expect(long.state.pending).toMatchObject({ name: "book", address: "12345 67th Ave, Apt 4" });
    const priced = run([...homeTimes(), turn("12345 67th Ave, it's $200 right?", 4_000)]);
    expect(priced.said.slice(1)).toEqual([LINES.address, LINES.address]);
    const card = run([...homeTimes(), turn("12 Main Street 4111 1111 1111 1111", 4_000)]);
    expect(card.commands.filter((c) => c.type === "card")).toHaveLength(1);
    expect(card.said.some((line) => /4111|1111/.test(line))).toBe(false);
    expect(card.state.address).toBeNull();
  });

  // fix round 6b (EN574 point 2): a leading yes, correction or filler word is not part of the address held and read back
  it.each([["Yes, actually it's 14 Main Street", "14 Main Street"], ["Yeah, the address is 14 Main Street", "14 Main Street"],
    ["No, but it is 14 Main Street", "14 Main Street"], ["That's 14 Main Street", "14 Main Street"], ["Yep 14 Main Street", "14 Main Street"]])(
    "6b point 2: %j is held and read back as %j", (said, where) => {
      const call = run([...homeTimes(), turn(said, 4_000)]);
      expect(call.said.at(-1)).toBe(READ_BACK_AT(where));
      expect(call.state.address).toBe(where);
    });

  it("6b point 2: nothing left after those words is asked for again; the model's own question holds the address alone", () => {
    const empty = run([...homeTimes(), turn("Yes, actually", 4_000)]);
    expect(empty.said.slice(1)).toEqual([LINES.address, LINES.address]);
    expect(empty.state.address).toBeNull();
    const asked = run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("Yes, it's 12 Main Street", 1_000)]);
    expect(asked.state.address).toBe("12 Main Street");
  });

  // fix round 6b (EN574 point 3): each new address question from the model asks once more for an answer that cannot be spoken back
  // fix round 7 (EN576 point 1): a card read straight into more digits is still a card at the address question and in a yes: the card line
  // and its command; never spoken, held or written
  it.each(["4242 4242 4242 4242 12 27", "4111 1111 1111 1111 12 Main Street"])("7 point 1: %j at the address question is a card", (said) => {
    const call = run([...homeTimes(), turn(said, 4_000)]);
    expect(call.commands.filter((c) => c.type === "card")).toHaveLength(1);
    expect(call.said.slice(1)).toEqual([LINES.address, LINES.card(false), LINES.address]);
    expect(call.said.some((line) => /4242|4111|1111/.test(line))).toBe(false);
    expect(JSON.stringify(tools(call.commands))).not.toMatch(/4242|4111|1111/);
    expect(JSON.stringify(call.state)).not.toMatch(/4242|4111|1111/);
  });

  it("7 point 1: a card read straight into more digits in a yes to the read-back is a card; nothing is booked", () => {
    const call = run([...homeTimes(), turn("12 Main Street", 4_000), heard(4_500), turn("Yes, actually it's 4242 4242 4242 4242 12 27", 6_000)]);
    expect(call.commands.filter((c) => c.type === "card")).toHaveLength(1);
    expect(call.said.at(-1)).toBe(LINES.card(false));
    expect(call.said.some((line) => /4242/.test(line))).toBe(false);
    expect(tools(call.commands).some((t) => t.name === "book" || t.name === "set_field")).toBe(false);
    expect(JSON.stringify(tools(call.commands))).not.toMatch(/4242/);
    expect(JSON.stringify(call.state)).not.toMatch(/4242/);
  });

  // fix round 7 (EN576 point 2): the phone exemption only for runs a phone number can be: none longer than 11 digits, none in an SSN's shape
  it("7 point 2: a phone number and a long house number are read back; an SSN shape and a 12-digit run are asked again", () => {
    for (const where of ["12 Main Street, 555 123 4567", "12345 67th Ave, Apt 4"])
      expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1)).toBe(READ_BACK_AT(where));
    for (const where of ["123-45-6789 Main Street", "123 45 6789 Main Street", "1234 5678 9012 Main Street"]) {
      const call = run([...homeTimes(), turn(where, 4_000)]);
      expect(call.said.slice(1), where).toEqual([LINES.address, LINES.address]);
      expect(call.state.address, where).toBeNull();
    }
  });

  // fix round 7 (EN576 point 3, N-b): the read-back is heard only when no other line is left to play after it
  it("7 point 3: a line queued after the read-back keeps it unheard; the yes reads it back again", () => {
    const state = run([...homeTimes(), turn("12 Main Street", 4_000)]).state;
    state.unplayed.push({ text: LINES.stillThere, interruptible: true });
    const call = run([heard(4_500), turn("yes", 6_000)], context(), state);
    expect(tools(call.commands).some((t) => t.name === "book" || t.name === "set_field")).toBe(false);
    expect(call.said.at(-1)).toBe(READ_BACK_AT("12 Main Street"));
  });

  it("6b point 3: a second address question asks once more again", () => {
    const call = run([turn("hello", 0), modelTool("collect", { kind: "address" }, 500), turn("12 Main Street, it's $200 right?", 1_000),
      turn("I'd say later", 2_000), modelTool("collect", { kind: "address" }, 2_500), turn("14 Main Street, it's $5 right?", 3_000)]);
    expect(call.said.filter((line) => line === LINES.address)).toHaveLength(4);
    expect(call.state.collecting).toEqual({ kind: "address" });
    expect(call.state.address).toBeNull();
  });

  // fix round 6 (EN571 M1): a visit at the business's own place is never read back at the caller's address, and writes no field
  it("M1: an earlier address is not read back for a visit at the business's own place", () => {
    const OFFICE: Slot = { ...HOME, calendarId: 8, address: false };
    const call = run([turn("hello", 0), modelTool("collect", { kind: "address" }, 500), turn("12 Main Street", 1_000), ...homeTimes([OFFICE]), heard(5_000), turn("yes", 6_000)]);
    expect(call.said).toContain(READ_BACK);
    expect(call.said.some((line) => line.includes(", at 12 Main Street"))).toBe(false);
    expect(tools(call.commands).filter((t) => t.name === "set_field")).toEqual([]);
  });

  it("Nit 3: a call back with an address is a message carrying the address", () => {
    const call = run([...homeTimes(), turn("call me back at 123 Main Street", 4_000)]);
    expect(tools(call.commands).filter((t) => t.name !== "find_times")).toEqual([{ name: "take_message", input: {}, value: "call me back at 123 Main Street" }]);
    expect(tools(call.commands).some((t) => t.name === "book" || t.name === "set_field")).toBe(false);
    expect(call.state.bookAfter).toBeNull();
    // with no address in it, the message carries none
    const bare = run([...homeTimes(), turn("Just call me back", 4_000)]);
    expect(tools(bare.commands).filter((t) => t.name !== "find_times")).toEqual([{ name: "take_message", input: {} }]);
  });

  it("R1: a refusal that names a street is asked once more; the farm on Route Nine said then books", () => {
    const call = run([...homeTimes(), turn("I'd rather not give my street address", 4_000), turn("OK, the farm on Route Nine", 5_000)]);
    expect(call.said.slice(1)).toEqual([LINES.address, LINES.address, LINES.thanks, LINES.fee, READ_BACK_AT("OK, the farm on Route Nine")]);
    expect(call.state.address).toBe("OK, the farm on Route Nine");
  });

  // Fix round 2 (EN559 R2): after a stall, one short line; the open address question waits longer before "Are you still there?"; if silence
  // still ends the call, the message is taken before the goodbye
  it("R2: a stall hears one short line, and the open address question waits longer in silence", () => {
    expect(LINES.takeYourTime).toBe("Sure, take your time.");
    const stalled = [...homeTimes(), turn("Hold on, let me check", 4_000), played(4_500), played(4_600), played(4_700)];
    expect(run(stalled).said.at(-1)).toBe(LINES.takeYourTime);
    const early = run([...stalled, tick(4_700 + SILENCE_MS + 100)]);
    expect(early.said.at(-1)).toBe(LINES.takeYourTime); // not yet "Are you still there?"
    const asked = run([...stalled, tick(4_700 + ADDRESS_IDLE_MS + 100)]);
    expect(asked.said.at(-1)).toBe(LINES.stillThere);
    expect(asked.state.collecting).toEqual({ kind: "address" });
  });

  it("R2: silence that ends the call while a booking waits for its address takes the message before the goodbye", () => {
    const t = 4_700 + ADDRESS_IDLE_MS + 100;
    const call = run([...homeTimes(), turn("Hold on, let me check", 4_000), played(4_500), played(4_600), played(4_700), tick(t), played(t + 100),
      tick(t + 100 + ADDRESS_IDLE_MS + 100)]);
    expect(call.said.slice(-2)).toEqual([LINES.stillThere, LINES.silenceGoodbye]);
    const order = call.commands.flatMap((c) => (c.type === "tool" ? [c.request.name] : c.type === "end" ? ["end"] : []));
    expect(order).toEqual(["find_times", "take_message", "end"]);
    expect(tools(call.commands).filter((r) => r.name === "book")).toEqual([]);
    // a call with no booking waiting ends as before, with no message
    const plain = run([turn("hello", 0), modelTool("collect", { kind: "address" }), played(1_000), played(1_100), tick(1_100 + ADDRESS_IDLE_MS + 100), played(40_000),
      tick(40_000 + ADDRESS_IDLE_MS + 100)]);
    expect(plain.said.slice(-2)).toEqual([LINES.stillThere, LINES.silenceGoodbye]);
    expect(tools(plain.commands)).toEqual([]);
  });

  it("a turn with no digit and no street word is not an address: asked once more, then a message and no booking", () => {
    const again = run([...homeTimes(), turn("Why do you need that?", 4_000)]);
    expect(again.said.slice(1)).toEqual([LINES.address, LINES.address]);
    expect(again.state.collecting).toEqual({ kind: "address" });
    expect(again.state.address).toBeNull();
    const then = run([...homeTimes(), turn("Why do you need that?", 4_000), turn("12 Main Street", 5_000)]);
    expect(then.said.slice(1)).toEqual([LINES.address, LINES.address, LINES.thanks, LINES.fee, READ_BACK_AT("12 Main Street")]);
    const twice = run([...homeTimes(), turn("Why do you need that?", 4_000), turn("Is that really needed?", 5_000),
      { type: "tool_result", name: "take_message", result: { ok: true }, now: at(6_000) }]);
    expect(tools(twice.commands).map((t) => t.name)).toEqual(["find_times", "take_message"]);
    expect(twice.said.slice(1)).toEqual([LINES.address, LINES.address, LINES.message]);
    expect(twice.state.address).toBeNull();
    // the time asked for again on the same call: its address gets its own second ask
    const retry = run([...homeTimes(), turn("Why?", 4_000), turn("no", 4_500), { type: "tool_result", name: "take_message", result: { ok: true }, now: at(4_600) },
      turn("Fine, book Tuesday at 9 after all", 5_000), modelTool("book", { choice: 1 }, 5_500), turn("What for?", 6_000)]);
    expect(retry.said.slice(-2)).toEqual([LINES.address, LINES.address]);
    expect(retry.state.collecting).toEqual({ kind: "address" });
  });

  it("a street word makes an address even with no digit or with a no word in it", () => {
    for (const where of ["I don't have a house number, it's the farm on Route Nine", "the yellow house on Elm Street", "Apartment B, Oak Avenue"]) {
      const call = run([...homeTimes(), turn(where, 4_000)]);
      expect(call.said.slice(1), where).toEqual([LINES.address, LINES.thanks, LINES.fee, READ_BACK_AT(where)]);
      expect(call.state.address, where).toBe(where);
    }
  });

  it("a time on a calendar with a place of its own (or a test call's time) books as before, with no address asked", () => {
    const office = run([...homeTimes([{ ...HOME, address: false }])]);
    expect(office.said.slice(1)).toEqual([LINES.fee, READ_BACK]);
    const dry = run([...homeTimes([{ start: HOME.start, serviceId: 1 }])]);
    expect(dry.said.slice(1)).toEqual([LINES.fee, READ_BACK]);
  });

  it("a withheld caller types the number first, then gives the address, then hears the read-back", () => {
    const call = run([...homeTimes(), key("4", 4_000), ...[..."155550101"].map((d, i) => key(d, 4_100 + i * 10)), key("#", 4_300), turn("9 Elm Road", 5_000)], context({ contact: null }));
    expect(call.said.slice(1)).toEqual([LINES.keypad, LINES.thanks, LINES.address, LINES.thanks, LINES.fee, READ_BACK_AT("9 Elm Road")]);
  });

  // Carry C357 (EN598): the address turns' heuristics, under EN568's bar: (a) no address the caller did not confirm is booked or saved; (b) no
  // caller mid-booking is cut to a message by a misread; (c) no card or SSN shape is read back or stored
  const BOOKED = (where: string) => [{ name: "book", input: { choice: 1 }, slot: HOME, address: where },
    { name: "set_field", input: { key: "contact.service_address", value: where } }];
  const afterYes = (where: string, yes: string) => run([...homeTimes(), turn(where, 4_000), heard(4_500), turn(yes, 6_000)]);
  const sent = (call: ReturnType<typeof run>) => tools(call.commands).filter((t) => t.name !== "find_times");

  it.each(["I'll be home after five", "I'm only home after 5", "at two pm", "Saturday at ten", "I'm not sure, maybe two", "I'm at Four Seasons",
    "I have two addresses", "5:30"])("C357 item 1: %j is no address: asked once more, never read back", (said) => {
    const call = run([...homeTimes(), turn(said, 4_000)]);
    expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
    expect(call.state.address).toBeNull();
  });

  it("C357 item 1: a number with a street word, or a house number after 'at', is still an address; a yes with a time is a plain yes", () => {
    for (const where of ["12 Main Street", "twelve Main Street", "One Main Street", "Nine Mile Road", "a hundred and five Oak Drive", "We're at 12 Oak Drive",
      "Let me see, it's 44 Elm"])
      expect(READ(where), where).toBe("address");
    // C384 item 1: the read-back's own time (a yes naming another, "Yes, 2 PM works", is no yes)
    expect(sent(afterYes("12 Main Street", "Yes, 9 AM works"))).toEqual(BOOKED("12 Main Street"));
    // a call back at a time carries no address
    expect(sent(run([...homeTimes(), turn("call me back after five", 4_000)]))).toEqual([{ name: "take_message", input: {} }]);
  });

  it.each([
    ["One sec, no, I don't want to", "message"],
    ["let me see, I'd rather not", "message"],
    ["Give me a minute, I don't want to give it", "message"],
    ["Wait, don't book it", "message"],
    ["Let me check, don't book it", "message"],
    // EN568 Minor 1 stays: don't know, remember or have it handy with a looking-up phrase is a stall
    ["Hold on, I don't remember the number, let me check", "stall"],
    ["Let me check, I don't know it offhand", "stall"],
    ["One sec, I don't have it handy", "stall"],
    // bar (b): a refusal phrase that waits on something keeps a caller looking it up; a refusal naming a street is asked once more (EN569)
    ["Hang on, don't book it yet", "stall"],
    ["One sec, I'd rather not guess", "stall"],
    ["I'd rather not give my street address", "ask again"],
  ])("C357 item 2: %j reads as %s", (said, read) => {
    expect(READ(said)).toBe(read);
  });

  it("C357 item 3: a street named Call Back Lane is an address, not a call back", () => {
    for (const where of ["12 Call Back Lane", "Call Back Lane"]) {
      const call = run([...homeTimes(), turn(where, 4_000)]);
      expect(call.said.at(-1), where).toBe(READ_BACK_AT(where));
      expect(sent(call), where).toEqual([]);
    }
    expect(sent(run([...homeTimes(), turn("call me back at 12 Main Street", 4_000)]))).toEqual([{ name: "take_message", input: {}, value: "call me back at 12 Main Street" }]);
  });

  it("DS-8 round 4 (EN835 I1): a clear yes and a closing book at the address read back; a line with a yes word and no no word keeps it", () => {
    for (const yes of ["Perfect", "great", "alright", "Awesome", "Yes, thank you so much", "Yes that would be great", "Yes, sounds good to me", "Yes, I'll be there",
      "Yes, see you then", "Yeah go for it", "yes sir", "Yes thanks, bye", "Yes please and thank you", "Yes I'll be home", "Great, thanks", "Sounds great"])
      expect(sent(afterYes("12 Main Street", yes)), yes).toEqual(BOOKED("12 Main Street"));
    for (const no of ["Ok, what else do you have?", "Great, what else do you have?", "Great, how long does it take?", "Okay, is there anything else?", "Sure, see you Wednesday"]) {
      const call = afterYes("12 Main Street", no);
      expect(sent(call), no).toEqual([]);
      expect(call.state.address, no).toBe("12 Main Street"); // kept: the next read-back says it, and still needs a plain yes
    }
    for (const no of ["Perfect, but not Tuesday", "yeah no", "nope"]) {
      const call = afterYes("12 Main Street", no);
      expect(sent(call), no).toEqual([]);
      expect(call.state.address, no).toBeNull();
    }
  });

  it("C357 item 4: a yes that repeats the address read back books it; a different address is read back", () => {
    for (const yes of ["Yes, 12 Main Street", "yes, 12 main street.", "Yes, it's 12  Main Street!"]) expect(sent(afterYes("12 Main Street", yes)), yes).toEqual(BOOKED("12 Main Street"));
    const other = afterYes("12 Main Street", "Yes, 12 Main Street, Apt 4");
    expect(sent(other)).toEqual([]);
    expect(other.said.at(-1)).toBe(READ_BACK_AT("12 Main Street, Apt 4"));
  });

  it("C357 item 5: 'yes, but' with a request keeps the address; with a unit it joins the address and reads it back", () => {
    // DS-8 round 3 (EN832 C1): a yes with a question books nothing; the model answers it, and a plain yes after books
    expect(sent(afterYes("12 Main Street", "Yes, but can you text me the link too?"))).toEqual([]);
    const unit = afterYes("12 Main Street", "Yes, but the apartment is 4B");
    expect(sent(unit)).toEqual([]);
    expect(unit.said.at(-1)).toBe(READ_BACK_AT("12 Main Street, the apartment is 4B"));
    expect(sent(run([heard(6_500), turn("yes", 7_000)], context(), unit.state))).toEqual(BOOKED("12 Main Street, the apartment is 4B"));
    // bar (a): a "but" about another place, or with no request, still asks for the address; nothing is booked
    for (const yes of ["Yes, but can you send it to my other house?", "Yes, but I moved"]) {
      const call = afterYes("12 Main Street", yes);
      expect(sent(call), yes).toEqual([]);
      expect(call.said.at(-1), yes).toBe(LINES.address);
    }
  });

  it("C357 item 6: at the address question, an address called wrong is asked once more, never read back", () => {
    const call = run([...homeTimes(), turn("No, 12 Main Street is wrong", 4_000)]);
    expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
    expect(call.said.some((line) => line.includes("is wrong"))).toBe(false);
    expect(sent(call)).toEqual([]);
    expect(call.state.address).toBeNull();
    expect(run([...homeTimes(), turn("No, 12 Main Street is wrong", 4_000), turn("14 Main Street", 5_000)]).said.at(-1)).toBe(READ_BACK_AT("14 Main Street"));
    expect(READ("Let me check, I don't want to give you the wrong one")).toBe("stall");
  });

  it.each(["12 Main Street, my social security number is 123456789", "12 Main Street, SSN 123456789", "12 123-45-6789 Main Street"])(
    "C357 item 7: %j is never read back or held", (where) => {
    const call = run([...homeTimes(), turn(where, 4_000)]);
    expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
    expect(call.state.address).toBeNull();
    expect(JSON.stringify([call.state.turns, call.state.unplayed])).not.toMatch(/6789/); // the card run alone holds digits, in memory (NI4)
  });

  it("C357 item 7: a call back with an SSN in it carries nothing into the message", () => {
    expect(sent(run([...homeTimes(), turn("call me back at 12 Main Street, my social is 123-45-6789", 4_000)]))).toEqual([{ name: "take_message", input: {} }]);
  });

  it("C357 item 8: a card split across the address answer and the next turn is caught; neither half is read back or held", () => {
    const clean = (call: ReturnType<typeof run>) => {
      expect(call.commands.filter((c) => c.type === "card")).toHaveLength(1);
      expect(call.said.some((line) => /4242/.test(line))).toBe(false);
      expect(JSON.stringify(tools(call.commands))).not.toMatch(/4242/);
      expect(JSON.stringify(call.state)).not.toMatch(/4242/);
    };
    clean(run([...homeTimes(), turn("4242 4242", 4_000), turn("4242 4242 12 27", 5_000)]));
    clean(run([turn("hello", 0), modelTool("collect", { kind: "address" }), turn("4242 4242", 2_000), turn("4242 4242 12 27", 3_000)]));
    clean(run([turn("my card is 4242 4242", 0), modelTool("collect", { kind: "address" }), turn("4242 4242 12 27", 2_000)]));
    // an address read back ending on digits a card goes on from: on the rest the address is let go and asked for again; nothing is booked
    // or written (fix round 1, EN600 M1: two 4-digit groups are refused at the address question, so the first part is one group)
    const held = run([...homeTimes(), turn("12 Main Street 4242", 4_000), heard(4_500), turn("4242 4242 4242 12 27", 6_000)]);
    expect(held.commands.filter((c) => c.type === "card")).toHaveLength(1);
    expect(held.said.slice(-2)).toEqual([LINES.card(false), LINES.address]);
    expect(JSON.stringify(held.state)).not.toMatch(/4242/);
    expect(sent(run([heard(6_500), turn("yes", 7_000)], context(), held.state))).toEqual([]);
  });

  it.each(["12 Main Street 60601 312 555 0100", "12 Main Street, 4155551234 4155559876"])("C357 item 9: %j (a ZIP or a phone joined to a phone) is read back", (where) => {
    expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1)).toBe(READ_BACK_AT(where));
  });

  it.each(["1234 5678 9012 Main Street", "3782 822463 10006 Main Street", "4242 4242 4242 4241 Main Street"])(
    "C357 item 9: %j (a card's length or grouping) is still asked again", (where) => {
      const call = run([...homeTimes(), turn(where, 4_000)]);
      expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
      expect(call.state.address).toBeNull();
    });

  // C357 fix round 1 (EN600; review task-c357-review.md): the reviewer's probe turns
  it.each([
    "One sec, I don't want to give you my old one",
    "Let me check, I don't want to give you my old one",
    "Let me see, I don't want to lose the booking",
    "One sec, I don't want to miss this appointment",
    "Let me look it up, I don't want to mess it up",
    "Hold on, I don't want to hang up, let me check",
    "Give me a minute, I'd rather not read it off my license",
    "I don't want to give the old one, one sec",
    "Wait, don't book it till I find it",
    "Hold on, don't book it until I check",
    "One sec, don't book it, I'm getting the address",
    "Let me find it, don't book it without the gate code",
    "Hang on, I don't want to give you the old address",
  ])("fix 1 I1: %j (a refusal phrase that goes on) is a stall", (said) => {
    expect(READ(said)).toBe("stall");
  });

  it("fix 1 I1: a refusal that ends the turn is still a no", () => {
    for (const said of ["Hold on, no, I don't want to", "I'd rather not", "I'd rather not say.", "One sec, no, I don't want to", "Give me a minute, I don't want to give it",
      "Wait, don't book it", "Let me check, don't book it"])
      expect(READ(said), said).toBe("message");
  });

  it.each([
    "Yes, but can you send the tech to my office?",
    "Yes, but could you send him to my work?",
    "Yes, but can you send someone to my mom's?",
    // C384 item 1: the three that ask for another day or time ("...move it to Wednesday?") book nothing and go to the model (below)
    "Yes, but could you text me first, I need to check with my wife",
  ])("fix 1 I2: %j books nothing and asks for the address again", (yes) => {
    const call = afterYes("12 Main Street", yes);
    expect(sent(call)).toEqual([]);
    expect(call.said.at(-1)).toBe(LINES.address);
  });

  it("fix 1 I2, DS-8 round 3 (EN832 C1): a text, email or send-me request with the yes is a question: nothing is booked, and the model answers it", () => {
    for (const yes of ["Yes, but can you text me the link too?", "Yes, but can you also send me the details?", "Yes, but could you email me the confirmation?"]) {
      const call = afterYes("12 Main Street", yes);
      expect(sent(call), yes).toEqual([]);
      expect(asks(call.commands).length, yes).toBeGreaterThan(0);
    }
  });

  it.each(["Yes, 14", "Yes, it's 14", "Yes, 1400", "Yep, 21", "Yeah, it's one forty"])("fix 1 I3: %j (a number the address does not hold) books nothing", (yes) => {
    const call = afterYes("12 Main Street", yes);
    expect(sent(call)).toEqual([]);
    expect(call.said.at(-1)).toBe(LINES.address);
    expect(call.state.address).toBeNull();
  });

  it("fix 1 I3: the address's own number or a time is a plain yes; a card's second half in the yes never books or writes", () => {
    expect(sent(afterYes("12 Main Street", "Yes, 12"))).toEqual(BOOKED("12 Main Street"));
    expect(sent(afterYes("12 Main Street", "Yes, 9 AM works"))).toEqual(BOOKED("12 Main Street"));
    const split = afterYes("12 Main Street 4242 4242", "yes 4242 4242 12 27");
    expect(tools(split.commands).some((t) => t.name === "book" || t.name === "set_field")).toBe(false);
    expect(JSON.stringify(tools(split.commands))).not.toMatch(/4242/);
  });

  it("fix 1 I4: a lone number word before a name and a road word is a house number, without capitals; times and 'maybe two' are not", () => {
    for (const where of ["twelve Oak Drive", "five Oak Drive", "Seven Oaks Drive", "seven oaks drive", "Nine Elms Way", "two Elm Court", "eleven Maple Place"])
      expect(READ(where), where).toBe("address");
    for (const said of ["I'm not sure, maybe two", "I'm at Four Seasons", "I have two addresses", "I'll be home after five", "Saturday at ten"])
      expect(READ(said), said).toBe("ask again");
  });

  it("fix 1 I5: a phone number said before the address never joins its house number into a card", () => {
    const cell = [turn("a tune-up at my house", 0), modelTool("find_times", {}),
      { type: "tool_result" as const, name: "find_times" as const, result: { ok: true as const, slots: [HOME] }, now: at(2_000) },
      turn("Tuesday at 9, my cell is 415 555 1234", 3_000), modelTool("book", { choice: 1 }, 3_500)];
    for (const house of ["105", "113", "121", "139", "147"]) {
      const call = run([...cell, turn(`${house} Main Street`, 4_000)]);
      expect(call.commands.some((c) => c.type === "card"), house).toBe(false);
      expect(call.said.at(-1), house).toBe(READ_BACK_AT(`${house} Main Street`));
    }
    const asked = run([...homeTimes(), turn("415 555 1234", 4_000), turn("105 Main Street", 5_000)]);
    expect(asked.commands.some((c) => c.type === "card")).toBe(false);
    expect(asked.said.at(-1)).toBe(READ_BACK_AT("105 Main Street"));
  });

  it.each(["12 Main Street 4242 4242", "my card is 4242 4242", "12 Main Street, the visa is 4242", "12 Main Street 4242-4242"])(
    "fix 1 M1: %j (a card word with a digit, or two 4-digit groups) is asked again, never read back", (where) => {
      const call = run([...homeTimes(), turn(where, 4_000)]);
      expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
      expect(call.state.address).toBeNull();
    });

  it("fix 1 M1: a ZIP+4, a phone and a house number with a short number are still read back", () => {
    for (const where of ["12 Main Street, Chicago 60601-1234", "12 Main Street, 555 1234", "1200 Oak Avenue, Suite 4"])
      expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1), where).toBe(READ_BACK_AT(where));
  });

  it.each(["12 Main Street 60601 3782 822463 10006", "12 Main Street 3782 822463 10006 60601", "12 Main Street 312 555 0100 3782 822463 10006"])(
    "fix 1 M2: %j (a card-shaped stretch beside a ZIP or phone) is asked again", (where) => {
      const call = run([...homeTimes(), turn(where, 4_000)]);
      expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
      expect(call.state.address).toBeNull();
    });

  // C357 fix round 2 (EN605; review task-c357-review.md, re-check 1): the re-check's probe turns
  it.each(["1234 1500 Road", "2210 1800 Rd", "1234 Credit River Road", "100 Credit Union Way", "100 Credit Union Way, Apt 5"])(
    "fix 2 R1-1: %j (a road number, a street named Credit) is read back", (where) => {
      expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1)).toBe(READ_BACK_AT(where));
    });

  it.each(["Let me check, what happens if I don't book it?", "One sec, so you don't book it?"])("fix 2 R1-2: %j (a question) is a stall", (said) => {
    expect(READ(said)).toBe("stall");
  });

  it("fix 2 R1-3: an address read back ending on a phone number or a ZIP code carries no run into the next turn", () => {
    for (const where of ["my cell is 415 555 1234", "12 Main Street, call 415 555 1234", "12 Main Street, (415) 555-1234", "12 Main Street, Chicago 60601",
      "12 Main Street 1 415 555 1234", "12 Main Street, 4155551234", "12 Main Street, Chicago 60601-1234"]) {
      expect(run([...homeTimes(), turn(where, 4_000)]).state.cardRun, where).toBe("");
      const call = run([...homeTimes(), turn(where, 4_000), heard(4_500), turn("105 Main Street", 6_000)]);
      expect(call.commands.some((c) => c.type === "card"), where).toBe(false);
    }
    // a card's first part still carries (N-j, the let-go rule)
    expect(run([...homeTimes(), turn("12 Main Street 4242", 4_000)]).state.cardRun).toBe("4242");
    expect(run([...homeTimes(), turn("4242 4242", 4_000)]).state.cardRun).toMatch(/42424242$/); // after the "9" carried in from "Tuesday at 9"
  });

  // C384 (EN611; task-c357-review.md M2-M5, N1-N3, N5, re-check 1 R1-4), under the same bar (a), (b), (c)
  const SHOP: Slot = { ...HOME, address: false };
  const readBack = (slot: Slot) => run([...homeTimes([slot]), ...(slot.address ? [turn("12 Main Street", 4_000)] : []), heard(4_500)]);

  it.each(["Yes, can you move it to Wednesday?", "Yes, but can you move it to Wednesday?", "Yes, but can you text me and move it to Wednesday?",
    "Yes, but can you send someone on Wednesday?", "Yes, but can you email me and make it the afternoon?", "Yes, 2 PM works", "Sure, Wednesday at 10 works",
    "Yes, 9:30 works", "Yes, could we reschedule?", "Yeah, can you push it back?", "Yes, can we change the time?", "Yes, but can we do another day?"])(
    "C384 item 1: %j (a yes asking for a change) books nothing on either calendar; the model answers it", (yes) => {
      for (const slot of [HOME, SHOP]) {
        const call = run([turn(yes, 6_000)], context(), readBack(slot).state);
        expect(tools(call.commands), `address ${slot.address}`).toEqual([]);
        expect(asks(call.commands), `address ${slot.address}`).toHaveLength(1);
      }
    });

  it("C384 item 1 and N1: the read-back's own day and time are a plain yes, and keep the held address", () => {
    for (const yes of ["Yes, Tuesday at 9 is fine", "Yes, 9 works", "Yes, 9 AM works", "Yes, Tuesday works", "yes, nine o'clock is good"]) {
      expect(tools(run([turn(yes, 6_000)], context(), readBack(HOME).state).commands), yes).toEqual(BOOKED("12 Main Street"));
      expect(tools(run([turn(yes, 6_000)], context(), readBack(SHOP).state).commands), yes).toEqual([{ name: "book", input: { choice: 1 }, slot: SHOP }]);
    }
  });

  it.each(["12 Main Street, my social is one two three four five six seven eight nine", "12 Main Street, my social is 123 45 six seven eight nine",
    "my number is 123456789"])("C384 item 2: %j (an SSN in number words, or nine digits a label misses) is never read back or held", (where) => {
    const call = run([...homeTimes(), turn(where, 4_000)]);
    expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
    expect(call.state.address).toBeNull();
    expect(JSON.stringify([call.state.turns, call.state.unplayed])).not.toMatch(/6789|seven eight/);
  });

  it("C384 item 2: a phone number in words or digits is still read back, never taken for an SSN", () => {
    for (const where of ["12 Main Street, my number is three one two five five five zero one zero zero", "12 Main Street, my number is 312 555 0100"])
      expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1), where).toBe(READ_BACK_AT(where));
  });

  it("C384 item 3: 'wrong' drops only its own clause; a turn that is only 'wrong' is asked once more", () => {
    expect(run([...homeTimes(), turn("No, 12 Main Street is wrong, it's 14 Main Street", 4_000)]).said.at(-1)).toBe(READ_BACK_AT("14 Main Street"));
    expect(run([...homeTimes(), turn("12 Main Street, the GPS gets it wrong", 4_000)]).said.at(-1)).toBe(READ_BACK_AT("12 Main Street"));
    for (const only of ["That's wrong", "No, that's wrong", "No, 12 Main Street is wrong"]) {
      const call = run([...homeTimes(), turn(only, 4_000)]);
      expect(call.said.slice(1), only).toEqual([LINES.address, LINES.address]);
      expect(call.state.address, only).toBeNull();
    }
  });

  it("C384 N1: a time range is no address", () => {
    expect(READ("I'm home from 9 to 5")).toBe("ask again");
  });

  it("C384 N2: 'call me back St. Louis' is a call back", () => {
    expect(sent(run([...homeTimes(), turn("call me back St. Louis", 4_000)]))).toEqual([{ name: "take_message", input: {} }]);
  });

  it("C384 N3: a card read in two parts at the address question does not spend the caller's one re-ask", () => {
    const call = run([...homeTimes(), turn("4242 4242", 4_000), turn("4242 4242 12 27", 5_000)]);
    expect(sent(call)).toEqual([]);
    expect(call.said.slice(-2)).toEqual([LINES.card(false), LINES.address]);
    // the two parts count as one card (fix round 1, EN613 M4: a second card ends the booking): the address said next is read back
    const then = run([turn("12 Main Street", 7_000)], context(), call.state);
    expect(sent(then)).toEqual([]);
    expect(then.said).toEqual([LINES.thanks, LINES.fee, READ_BACK_AT("12 Main Street")]);
  });

  it("C384 N5: a street named Social is an address; 'my social is' stays sensitive", () => {
    expect(run([...homeTimes(), turn("123 Social Street, 60601 1234", 4_000)]).said.at(-1)).toBe(READ_BACK_AT("123 Social Street, 60601 1234"));
    expect(READ("12 Main Street, my social is 123 45 6789")).toBe("ask again");
  });

  it("C384 R1-4: a yes repeating the unit read back is a plain yes; a bare unit such as 4B joins the held address", () => {
    for (const [where, yes] of [["12 Main Street, Apt 4", "Yes, apartment 4"], ["12 Main Street, Suite 4", "Yes, suite 4"]] as const)
      expect(sent(afterYes(where, yes)), yes).toEqual(BOOKED(where));
    const unit = afterYes("12 Main Street", "Yes, 4B");
    expect(sent(unit)).toEqual([]);
    expect(unit.said.at(-1)).toBe(READ_BACK_AT("12 Main Street, 4B"));
  });

  // C384 fix round 1 (EN613; review task-c384-review.md): the reviewer's probe turns
  it.each([
    ["12 Main Street, Apt 4", "Yes, apartment 4, 14 Oak Drive"],
    ["12 Main Street, Apt 4", "Yes, apartment 4 at 14 Oak Drive"],
    ["12 Main Street, Apt 4", "Yes, but it's apartment 4 at 14 Oak Drive"],
    ["12 Main Street, Apt 4", "Yeah apartment 4, number 14 Pine Way"],
    ["12 Main Street, Apt 4", "Yes, apartment 4, 14 Elm"],
    ["12 Main Street, Suite 4", "Yes, suite 4 at 200 Market Square"],
    ["12 Main Street, Unit 4", "Yes, unit 4 in the Oak Court building"],
  ])("fix 1 C1: to %j, %j (the held unit and another street) never books the held address", (where, yes) => {
    const call = afterYes(where, yes);
    expect(sent(call)).toEqual([]);
    expect(call.said.at(-1)).not.toBe(READ_BACK_AT(where));
  });

  it("fix 1 C1: the held unit after a correction word is no plain yes: the address is read back again, the unit said once", () => {
    const call = afterYes("12 Main Street, Apt 4", "Yes, but apartment 4");
    expect(sent(call)).toEqual([]);
    expect(call.said.filter((line) => line === READ_BACK_AT("12 Main Street, Apt 4"))).toHaveLength(2);
  });

  it("fix 1 C1: the unit with Drive, Way, Court, Place or Square is a new address, read back as said", () => {
    for (const yes of ["Yes, apartment 4 at 14 Oak Drive", "Yes, apartment 4, 9 Elm Way", "Yes, apartment 4, 3 Oak Court", "Yes, apartment 4, 5 Kent Place", "Yes, apartment 4, 1 Town Square"])
      expect(afterYes("12 Main Street, Apt 4", yes).said.at(-1), yes).toBe(READ_BACK_AT(yes.replace(/^Yes, /, "")));
  });

  it.each(["12 Main Street, Chicago 606011234", "12 Main Street 606011234", "12 Main Street, Chicago, six oh six oh one one two three four",
    "12 Main Street, Chicago, IL six oh six one four one two three four", "12 Main Street, Chicago, six oh six oh one, one two three four"])(
    "fix 1 I1: %j (a ZIP+4 as nine digits, with no label) is read back", (where) => {
      expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1)).toBe(READ_BACK_AT(where));
    });

  it.each(["my social is oh seven eight oh five one one two oh", "my social is oh seven eight, oh five, one one two oh", "my social is 1 2 3 4 5 6 7 8 9",
    "my social is 123 456 789", "my social is 123 45 67 89", "my social is 1-2-3-4-5-6-7-8-9", "ssn: one 2 3 4 5 6 7 8 9", "my id is 123 456 789"])(
    "fix 1 I2: %j after an address, or in a yes, is never read back or held", (ssn) => {
      const asked = run([...homeTimes(), turn(`12 Main Street, ${ssn}`, 4_000)]);
      expect(asked.said.slice(1)).toEqual([LINES.address, LINES.address]);
      expect(asked.state.address).toBeNull();
      expect(JSON.stringify([asked.state.turns, asked.state.unplayed])).not.toContain(ssn);
      const yes = afterYes("12 Main Street", `Yes, but it's 14 Main Street, ${ssn}`);
      expect(sent(yes)).toEqual([]);
      expect(yes.said.some((line) => line.includes(ssn))).toBe(false);
      expect(yes.state.address).toBeNull();
    });

  it("fix 1 I2: a phone number and a ZIP+4 after a label word are still read back", () => {
    for (const where of ["12 Main Street, my number is 312 555 0100", "12 Main Street, my number is 1 312 555 0100", "12 Main Street, my number is three one two, five five five, zero one zero zero",
      "12 Main Street, Chicago, zip 60601 1234"])
      expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1), where).toBe(READ_BACK_AT(where));
  });

  it.each(["Yes, can we do later?", "Yes, next week", "Yes, next week instead", "Yes, half past nine", "Yes but make it 10", "how about 10?", "10 instead",
    "Yes, but make it ten", "Yes, can someone come sooner?", "Yes, unless you have something earlier", "Yes, quarter past nine", "Yes, but could it be 10?",
    "Yes, how about 10?", "Yes, at 10 instead", "Yes, but 10 would be better", "Yes, the 15th instead", "Yes, but the week after", "Yes. Actually, can we do 10?",
    "Yes, 9 PM works"])("fix 1 M1: %j books nothing on either calendar, and nothing in it is read back as the address", (yes) => {
    for (const slot of [HOME, SHOP]) {
      const call = run([turn(yes, 6_000)], context(), readBack(slot).state);
      expect(tools(call.commands), `address ${slot.address}`).toEqual([]);
      expect(call.said.some((line) => line.includes("Should I book it?")), `address ${slot.address}`).toBe(false);
      expect(asks(call.commands), `address ${slot.address}`).toHaveLength(1); // fix round 2 (EN614 R3): the model answers every one
    }
  });

  it("fix 1 M2: a yes repeating the read-back's own date or time books, at the caller's address or not", () => {
    const FAR: Slot = { ...HOME, start: "2026-11-14T15:00:00.000Z" }; // Saturday, November 14 at 9 AM in Chicago
    for (const yes of ["Yes, the 14th", "Yes, Saturday, November 14 at 9 AM", "Yes, Saturday the 14th at 9", "Yes, November 14th works", "Yes, on the 14th at 9 AM"]) {
      expect(tools(run([turn(yes, 6_000)], context(), readBack(FAR).state).commands), yes).toEqual([{ name: "book", input: { choice: 1 }, slot: FAR, address: "12 Main Street" },
        { name: "set_field", input: { key: "contact.service_address", value: "12 Main Street" } }]);
      const shop = { ...FAR, address: false };
      expect(tools(run([turn(yes, 6_000)], context(), readBack(shop).state).commands), yes).toEqual([{ name: "book", input: { choice: 1 }, slot: shop }]);
    }
    expect(tools(run([turn("Yes, the 3rd", 6_000)], context(), readBack(HOME).state).commands)).toEqual(BOOKED("12 Main Street"));
    expect(tools(run([turn("Yes, the 15th", 6_000)], context(), readBack(FAR).state).commands)).toEqual([]);
  });

  it("fix 1 M3: after a 'wrong' clause, only what follows the last one is read back", () => {
    for (const [said, where] of [["12 Main Street, sorry that's wrong, 14 Main Street", "14 Main Street"], ["12 Main Street. Wait, that's wrong. It's 14 Main Street.", "14 Main Street"],
      ["14 Main Street, no wait, 12 is wrong, 16 Main Street", "16 Main Street"]] as const)
      expect(run([...homeTimes(), turn(said, 4_000)]).said.at(-1), said).toBe(READ_BACK_AT(where));
  });

  it("fix 1 M4: a second card at the address question ends the booking in a message; nothing is stored, no loop", () => {
    for (const cards of [["4242 4242 4242 4242", "4242 4242 4242 4242"], ["4242 4242", "4242 4242 12 27", "4242 4242 4242 4242"]]) {
      const call = run([...homeTimes(), ...cards.map((card, i) => turn(card, 4_000 + i * 1_000))]);
      expect(call.commands.filter((c) => c.type === "card"), cards[0]).toHaveLength(2);
      expect(call.said.at(-1), cards[0]).toBe(LINES.card(false)); // the message line plays on take_message's result
      expect(sent(call), cards[0]).toEqual([{ name: "take_message", input: {} }]);
      expect(call.state.collecting, cards[0]).toBeNull();
      expect(JSON.stringify([call.state, tools(call.commands)]), cards[0]).not.toMatch(/4242/);
    }
  });

  it("fix 1 nits: no stray words in a joined read-back", () => {
    expect(afterYes("12 Main Street", "Yes, 9 works, apartment 4").said.at(-1)).toBe(READ_BACK_AT("12 Main Street, apartment 4"));
    expect(afterYes("12 Main Street", "Yes, Tuesday at 9 is fine, but it's 14 Main Street").said.at(-1)).toBe(READ_BACK_AT("14 Main Street"));
  });

  // C384 fix round 2 (EN614; review task-c384-review.md, re-check 1): the re-check's probe turns
  it.each(["12 Main Street #B, Chicago, IL 60601-1234", "12 Main Street, Apt #B, Chicago 60601 1234", "12 Main Street, unit number C, 60601-1234",
    "12 Main Street, Apt. No. B, Chicago, IL 60601-1234", "12 Main Street, # B, 60601-1234", "12 Main Street, suite number twelve, Chicago 60601-1234",
    "12 Main Street, apt number, uh, B, Chicago 60601 1234", "12 Main Street, suite number 1234, 60601"])("fix 2 R1: %j (a ZIP+4 after a unit label) is read back", (where) => {
    expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1)).toBe(READ_BACK_AT(where));
  });

  it("fix 2 R1: in a yes too; nine digits right after a label are still refused", () => {
    expect(afterYes("12 Main Street", "Yes, but it's 12 Main Street #B, Chicago 60601-1234").said.at(-1)).toBe(READ_BACK_AT("12 Main Street #B, Chicago 60601-1234"));
    for (const where of ["12 Main Street, suite number 123456789", "12 Main Street, unit # 123456789", "number 123456789 Main Street", "12 Main Street, my number's 123 45 6789"]) {
      const call = run([...homeTimes(), turn(where, 4_000)]);
      expect(call.said.slice(1), where).toEqual([LINES.address, LINES.address]);
      expect(call.state.address, where).toBeNull();
    }
  });

  it.each(["my social security number is one two three dash four five dash six seven eight nine", "social one twenty three forty five sixty seven eighty nine",
    "my social is one twenty three, forty five, sixty seven eighty nine", "ssn one two three hyphen four five hyphen six seven eight nine"])(
    "fix 2 K1: %j (dash said as a word, or tens words) is refused and never held", (ssn) => {
      const call = run([...homeTimes(), turn(`12 Main Street, ${ssn}`, 4_000)]);
      expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
      expect(call.state.address).toBeNull();
      expect(sent(afterYes("12 Main Street", `Yes, but it's 14 Main Street, ${ssn}`))).toEqual([]);
    });

  it("fix 2b K1 (EN615): an SSN said with tens words or a spoken dash is stored masked; a phone number or a time in words is stored as before", () => {
    const stored = (said: string) => run([...homeTimes(), turn(said, 4_000)]).state.turns.findLast((t) => t.who === "caller")!.text;
    expect(stored("12 Main Street, social one twenty three forty five sixty seven eighty nine")).toBe("12 Main Street, social [number]");
    expect(stored("12 Main Street, my social is one two three dash four five dash six seven eight nine")).toBe("12 Main Street, my social is [number]");
    expect(stored("12 Main Street, my number is four one five, five five five, twelve thirty four")).toBe("12 Main Street, my number is [number], twelve thirty four");
    expect(stored("12 Main Street, Chicago, six oh six oh one dash one two three four")).toBe("12 Main Street, Chicago, [number] dash [number]");
    expect(run([turn("Can you come at eleven forty five?", 0)]).state.turns.at(-1)!.text).toBe("Can you come at eleven forty five?");
  });

  it.each(["my social is 123 dash 45 dash 6789", "ssn 123 hyphen 45 hyphen 6789", "social one two three dash 45 dash 6789"])(
    "fix 2c (EN616): %j (a spoken dash between digit groups) is refused, never held, and stored masked", (ssn) => {
      const call = run([...homeTimes(), turn(`12 Main Street, ${ssn}`, 4_000)]);
      expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
      expect(call.state.address).toBeNull();
      expect(call.state.turns.findLast((t) => t.who === "caller")!.text).toBe(`12 Main Street, ${ssn.split(/ (?=\d|one)/)[0]} [number]`);
      expect(sent(afterYes("12 Main Street", `Yes, but it's 14 Main Street, ${ssn}`))).toEqual([]);
    });

  it("fix 2c (EN616): a ZIP+4 or a phone number with a spoken dash and no SSN label is read back", () => {
    for (const where of ["12 Main Street, Chicago 60601 dash 1234", "12 Main Street, call 312 dash 555 dash 0100", "12 Main Street, my number is 312 dash 555 dash 0100"])
      expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1), where).toBe(READ_BACK_AT(where));
  });

  it("fix 2 K1: a phone number or a ZIP+4 said in words, with dash or tens words, is still read back", () => {
    for (const where of ["12 Main Street, my number is four one five, five five five, twelve thirty four", "12 Main Street, my number is three one two dash five five five dash zero one zero zero",
      "12 Main Street, Chicago, six oh six oh one dash one two three four", "12 Main Street, my number is three one two five five five zero one zero zero"])
      expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1), where).toBe(READ_BACK_AT(where));
  });

  it.each(["Yes, but can we do the following week?", "Yes, but can we do this weekend?", "Yes, but can you come at noon?", "Yes, but closer to noon", "Yes, but after lunch",
    "Yes, but a different week", "Yes, but in two weeks", "Yes, but a week from now", "Yes, but can we do the next day?", "Yes, but next month", "Yes, or the end of the week",
    "Yes, the week after next", "Yes, next weekend", "Yes, around midday", "Yes, two weeks from now", "Yes, in a couple of weeks", "Yes, the day after tomorrow",
    "Yes, the following Tuesday", "Yes, at lunchtime", "Yes, a different month"])(
    "fix 2 R2: %j books nothing on either calendar; the model answers it", (yes) => {
      for (const slot of [HOME, SHOP]) {
        const call = run([turn(yes, 6_000)], context(), readBack(slot).state);
        expect(tools(call.commands), `address ${slot.address}`).toEqual([]);
        expect(asks(call.commands), `address ${slot.address}`).toHaveLength(1);
      }
    });

  it("fix 2 R3: genuine yeses book on either calendar", () => {
    for (const yes of ["Yes, see you later", "Sure, talk to you later", "Yes, I'll call you later if anything changes", "Yes, I'd prefer that", "Yes, the sooner the better",
      "Yes, how about that", "Yes, I can make it at 9", "Yes, I'll make it on Tuesday", "Yes, I'd rather that time", "Yes, I prefer mornings", "Yes, unless something comes up",
      "Yes, that's earlier than I expected, great", "Yes, I can make it", "Yes, I'll make it work"]) {
      expect(tools(run([turn(yes, 6_000)], context(), readBack(HOME).state).commands), yes).toEqual(BOOKED("12 Main Street"));
      expect(tools(run([turn(yes, 6_000)], context(), readBack(SHOP).state).commands), yes).toEqual([{ name: "book", input: { choice: 1 }, slot: SHOP }]);
    }
    const NOON: Slot = { ...SHOP, start: "2026-11-03T18:00:00.000Z" }; // Tuesday at 12 PM in Chicago
    for (const yes of ["Yes, noon works", "Yes, at noon"])
      expect(tools(run([turn(yes, 6_000)], context(), readBack(NOON).state).commands), yes).toEqual([{ name: "book", input: { choice: 1 }, slot: NOON }]);
    for (const yes of ["Yes, can we do later?", "Yes, make it 10", "Yes, I'd prefer the afternoon", "Yes, I'd rather do 10"]) {
      for (const slot of [HOME, SHOP]) {
        const call = run([turn(yes, 6_000)], context(), readBack(slot).state);
        expect(tools(call.commands), `${yes} (address ${slot.address})`).toEqual([]);
        expect(asks(call.commands), `${yes} (address ${slot.address})`).toHaveLength(1);
      }
    }
  });

  it("fix 2 R4: after a 'wrong' clause, a part with no road word is never read back alone", () => {
    expect(run([...homeTimes(), turn("14 Main Street, wrong number, my number is 312 555 0100", 4_000)]).said.at(-1)).toBe(READ_BACK_AT("14 Main Street"));
    expect(run([...homeTimes(), turn("14 Main Street, the 12 is wrong, apartment 4", 4_000)]).said.at(-1)).toBe(READ_BACK_AT("14 Main Street, apartment 4"));
    for (const only of ["the 12 is wrong, apartment 4", "wrong number, my number is 312 555 0100"]) {
      const call = run([...homeTimes(), turn(only, 4_000)]);
      expect(call.said.slice(1), only).toEqual([LINES.address, LINES.address]);
      expect(call.state.address, only).toBeNull();
    }
  });
  // C384 fix round 3 (EN617; review task-c384-review.md, re-check 2): the re-check's probe turns
  it.each(["123 dash 45 dash 6789", "one two three dash four five dash six seven eight nine", "123 hyphen 45 hyphen 6789"])(
    "fix 3 S1: %j (an SSN with no label, said with dashes) is refused, never held, booked or written, and stored masked", (ssn) => {
      const call = run([...homeTimes(), turn(`12 Main Street, ${ssn}`, 4_000)]);
      expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
      expect(call.state.address).toBeNull();
      expect(call.state.turns.findLast((t) => t.who === "caller")!.text).toBe("12 Main Street, [number]");
      expect(sent(afterYes("12 Main Street", `Yes, but it's 14 Main Street, ${ssn}`))).toEqual([]);
      expect(sent(run([...homeTimes(), turn(`call me back at 12 Main Street, ${ssn}`, 4_000)]))).toEqual([{ name: "take_message", input: {} }]);
    });

  it("fix 3 S1: a phone number or a ZIP+4 with spoken dashes and no label, in digits or words, is still read back", () => {
    for (const where of ["12 Main Street, call 312 dash 555 dash 0100", "12 Main Street, call three one two dash five five five dash zero one zero zero",
      "12 Main Street, Chicago 60601 dash 1234", "12 Main Street, Chicago, six oh six oh one dash one two three four"])
      expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1), where).toBe(READ_BACK_AT(where));
  });

  it("fix 3 S2: a ZIP+4 after the state ID is read back; an id label still refuses nine digits", () => {
    for (const where of ["12 Main Street, Boise, ID 83702-1234", "12 Main Street, Boise ID 837021234", "12 Main Street, Moscow ID 83843 1234"])
      expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1), where).toBe(READ_BACK_AT(where));
    for (const where of ["12 Main Street, my id is 123 45 6789", "12 Main Street, My member ID is 123456789", "12 Main Street, id number 123456789"]) {
      const call = run([...homeTimes(), turn(where, 4_000)]);
      expect(call.said.slice(1), where).toEqual([LINES.address, LINES.address]);
      expect(call.state.address, where).toBeNull();
    }
  });

  it.each(["Yes, can you do it later than that?", "Yes, anything earlier than that?", "Yes, is there anything sooner than Tuesday?", "Yes, sooner than that would be better",
    "Yes, later than that", "Yes, can we do a bit later than that?"])("fix 3 S3: %j books nothing on either calendar; the model answers it", (yes) => {
    for (const slot of [HOME, SHOP]) {
      const call = run([turn(yes, 6_000)], context(), readBack(slot).state);
      expect(tools(call.commands), `address ${slot.address}`).toEqual([]);
      expect(asks(call.commands), `address ${slot.address}`).toHaveLength(1);
    }
  });

  it("fix 3 S3: 'than I expected' and the like are a yes", () => {
    for (const yes of ["Yes, sooner than I expected, great", "Yes, that's earlier than I thought, perfect", "Yes, that's earlier than I expected, great"]) {
      expect(tools(run([turn(yes, 6_000)], context(), readBack(HOME).state).commands), yes).toEqual(BOOKED("12 Main Street"));
      expect(tools(run([turn(yes, 6_000)], context(), readBack(SHOP).state).commands), yes).toEqual([{ name: "book", input: { choice: 1 }, slot: SHOP }]);
    }
  });

  it("fix 3 S4: in a refused turn only the SSN is masked; the time the caller gave reaches the model", () => {
    const model = (said: string) => run([turn(said, 0)]).state.turns.at(-1)!.text;
    expect(model("my social is one two three four five six seven eight nine, and Tuesday at nine thirty works")).toBe("my social is [number], and Tuesday at nine thirty works");
    expect(model("My member ID is 123456789, can you come at two?")).toBe("My member ID is [number], can you come at two?");
    expect(model("social one twenty three forty five sixty seven eighty nine, and can you come at eleven forty five?")).toBe("social [number], and can you come at eleven forty five?");
    expect(model("12 Main Street, 123 dash 45 dash 6789, and can you come at eleven forty five?")).toBe("12 Main Street, [number], and can you come at eleven forty five?");
  });

  // Task C392 (EN625; task-c392-brief.md): the C384 leftovers K2, S5 and K9
  it.each(["my social is O 7 8 0 5 1 1 2 0", "my social is oh 78051120", "my social is 7 8 0 oh 5 1 1 2 0", "my social is O78051120"])(
    "C392 K2: %j ('oh' or the letter O as a zero in an SSN) is refused, never held, and stored masked", (ssn) => {
      const call = run([...homeTimes(), turn(`12 Main Street, ${ssn}`, 4_000)]);
      expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
      expect(call.state.address).toBeNull();
      expect(call.state.turns.findLast((t) => t.who === "caller")!.text).toBe("12 Main Street, my social is [number]");
      const yes = afterYes("12 Main Street", `Yes, but it's 14 Main Street, ${ssn}`);
      expect(sent(yes)).toEqual([]);
      expect(yes.state.address).toBeNull();
    });

  it.each([["oh 78-05-1120", "[number]"], ["078 05 112 oh", "[number]"], ["my social is 0 7 8 0 5 1 1 2 oh", "my social is [number]"]])(
    "C392 K2: %j (an SSN with no label, or 'oh' ending it) is refused, never held, and stored masked", (ssn, stored) => {
      const call = run([...homeTimes(), turn(`12 Main Street, ${ssn}`, 4_000)]);
      expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
      expect(call.state.address).toBeNull();
      expect(call.state.turns.findLast((t) => t.who === "caller")!.text).toBe(`12 Main Street, ${stored}`);
    });

  it("C392 K2: 'oh' or O with no digits after it, a name such as O'Hare, and a phone number said with 'oh' are as before", () => {
    for (const where of ["Oh, 12 Main Street", "O'Hare Drive 12", "12 Main Street, my number is three one two five five five oh one oh oh"])
      expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1), where).toBe(READ_BACK_AT(where));
    expect(run([turn("oh okay", 0)]).state.turns.at(-1)!.text).toBe("oh okay");
  });

  const TWO: Slot = { ...HOME, start: "2026-11-03T20:00:00.000Z" }; // Tuesday at 2 PM in Chicago
  const SAT: Slot = { ...HOME, start: "2026-11-07T15:00:00.000Z" }; // Saturday, November 7 at 9 AM in Chicago
  // C392 fix round 2 (EN629 R1): only the goodbyes book; every lunch or noon word goes to the model, as on 8a7536ee (below), the brief's
  // "Yes, I'll be home after lunch" and "Yes, I'll be there, I'm at work until noon" among them
  it.each([["Yes, have a nice weekend", HOME], ["Yes, have a nice weekend", SAT], ["Yes, thanks, have a good weekend", HOME], ["Yes, see ya later", HOME],
    ["Yes, enjoy your weekend", SAT]] as const)("C392 S5: %j (a goodbye) books the time read back on either calendar", (yes, slot) => {
    expect(tools(run([turn(yes, 6_000)], context(), readBack(slot).state).commands)).toEqual([{ name: "book", input: { choice: 1 }, slot, address: "12 Main Street" },
      { name: "set_field", input: { key: "contact.service_address", value: "12 Main Street" } }]);
    const shop = { ...slot, address: false };
    expect(tools(run([turn(yes, 6_000)], context(), readBack(shop).state).commands)).toEqual([{ name: "book", input: { choice: 1 }, slot: shop }]);
  });

  it("C392 S5: 'Yes, but can we do this weekend instead?' and the weekend or lunch in a question still go to the model on either calendar", () => {
    for (const yes of ["Yes, but can we do this weekend instead?", "Yes, is anything open this weekend?", "Yes, anything after lunch?"])
      for (const slot of [HOME, SHOP]) {
        const call = run([turn(yes, 6_000)], context(), readBack(slot).state);
        expect(tools(call.commands), `${yes} (address ${slot.address})`).toEqual([]);
        expect(asks(call.commands), `${yes} (address ${slot.address})`).toHaveLength(1);
      }
  });

  it("C392 K9: 'later than I hoped but fine' books at the held address; 'Yes, but it's 14 Elm' still asks for the address", () => {
    expect(tools(run([turn("Yes, that's later than I hoped but fine", 6_000)], context(), readBack(HOME).state).commands)).toEqual(BOOKED("12 Main Street"));
    for (const yes of ["Yes, but it's 14 Elm", "Yes, that's later than I hoped but fine, I moved", "Yes, that's later than I hoped but fine, we're on Elm now"]) {
      const asked = afterYes("12 Main Street", yes);
      expect(sent(asked), yes).toEqual([]);
      expect(asked.said.at(-1), yes).toBe(LINES.address);
    }
  });

  // C392 fix round 1 (EN626; review task-c392-review.md): the reviewer's turns
  it.each(["my social is oh 123456789", "my social is, oh, 123456789", "my social security number is, oh, 123456789", "my social is 123456789, oh",
    "my social is 123456789. Oh, and use the back door", "my social is 078051120. Oh, and the dog is friendly", "my social is, oh, 123 456 789",
    "my social is 123 456 789, oh", "my social is 1-2-3-4-5-6-7-8-9, oh", "my member ID is 123456789, oh", "my social is, oh, 123 dash 45 dash 6789",
    "123 dash 45 dash 6789, oh", "oh, 123 dash 45 dash 6789"])(
    "C392 fix 1 C1: %j (an 'oh' filler next to an SSN) is refused, never held, booked or written, and stored masked", (ssn) => {
      const call = run([...homeTimes(), turn(`12 Main Street, ${ssn}`, 4_000)]);
      expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
      expect(call.state.address).toBeNull();
      expect(call.state.turns.findLast((t) => t.who === "caller")!.text.replace("12 Main Street", "")).not.toMatch(/\d|dash/);
      const yes = afterYes("12 Main Street", `Yes, but it's 14 Main Street, ${ssn}`);
      expect(sent(yes)).toEqual([]);
      expect(yes.state.address).toBeNull();
      expect(sent(run([...homeTimes(), turn(`call me back at 12 Main Street, ${ssn}`, 4_000)]))).toEqual([{ name: "take_message", input: {} }]);
    });

  // fix round 1 (EN626 I1): the review's 24; fix round 2 (EN629 R1): re-check 1's 17, a busy weekend and a weekend shift, at every read-back (9 AM, 2 PM,
  // Saturday 9 AM)
  it.each(["Yes, I'll be home after lunch", "Yes, I'm busy until noon", "Yes, I'm at work until noon", "Yes, I work till noon", "Yes, I'm out until noon",
    "Yes, I'm out till lunch", "Yes, anytime after lunch", "Yes, as long as it's after lunch", "Yes, preferably after lunch", "Yes, if it's after lunch",
    "Yes, I'm free after lunch", "Yes, I get home at lunch", "Yes, I'm free this weekend", "Yes, I'm only free on weekends", "Yes, I'm only home on the weekend",
    "Yes, I'll be there, I'm at work until noon", "Yes, but I'm busy until noon", "Yes, but only after lunch", "Yes, ideally before lunch",
    "Yes, I'll be home before lunch", "Yes, I'll be home until noon", "Yes, I'm home till noon", "Yes, I'm away this weekend", "Yes, see you after the weekend",
    "Yes, I won't be home until noon", "Yes, I can't be home till noon", "Yes, nobody's home until noon", "Yes, my wife won't be home until noon",
    "Yes, I won't be available until lunch", "Yes, I'm busy before lunch", "Yes, I'm at work before lunch", "Yes, I have class before lunch",
    "Yes, I won't be free until noon", "Yes, I'm busy after lunch", "Yes, I have a meeting after lunch", "Yes, I'm out after lunch", "Yes, I work after lunch",
    "Yes, I leave after lunch", "Yes, I'm gone after lunch", "Yes, I'm picking up the kids after lunch", "Yes, I won't be at work until noon",
    "Yes, I have a busy weekend", "Yes, I have a good weekend shift"])(
    "C392 fix 1 I1, fix 2 R1: %j (a lunch, noon or weekend word) books nothing on either calendar at any read-back; the model answers it", (yes) => {
      for (const s of [HOME, TWO, SAT].flatMap((slot) => [slot, { ...slot, address: false }])) {
        const call = run([turn(yes, 6_000)], context(), readBack(s).state);
        expect(tools(call.commands), `${s.start} address ${s.address}`).toEqual([]);
        // "free" is a price to the money rule (moneyQuestion), as on 8a7536ee: code passes the call to a person, never the model
        if (/\bfree\b/.test(yes)) expect(call.said.at(-1), `${s.start} address ${s.address}`).toBe(LINES.transfer);
        else expect(asks(call.commands), `${s.start} address ${s.address}`).toHaveLength(1);
      }
    });

  it("C392 fix 1 I2: a yes that says the caller moved asks for the address; the held one is never booked", () => {
    for (const yes of ["Yes, I moved, that's later than I hoped but fine", "Yes, it's my new place now, later than I hoped but fine", "Yes, I moved"]) {
      const asked = afterYes("12 Main Street", yes);
      expect(sent(asked), yes).toEqual([]);
      expect(asked.said.at(-1), yes).toBe(LINES.address);
    }
  });

  it("C392 fix 1 minors: a lead-in or a question about lunch, and 'see ya later' or 'see you later' in the week, go to the model on either calendar", () => {
    for (const [yes, slot] of [["Yes, how about after lunch", TWO], ["Yes, anything after lunch?", TWO], ["Yes, or can I see ya later in the week?", HOME],
      ["Yes, or could I see you later in the week?", HOME]] as const)
      for (const s of [slot, { ...slot, address: false }]) {
        const call = run([turn(yes, 6_000)], context(), readBack(s).state);
        expect(tools(call.commands), `${yes} (address ${s.address})`).toEqual([]);
        expect(asks(call.commands), `${yes} (address ${s.address})`).toHaveLength(1);
      }
  });

  // C392 fix round 1b (EN627; review I3): an SSN in words with an "oh" filler at its edge
  it.each([["my social is one two three four five six seven eight nine, oh", "my social is [number]"],
    ["my social is, oh, one two three four five six seven eight nine", "my social is, [number]"],
    ["my social is one twenty three dash forty five dash sixty seven eighty nine, oh", "my social is [number]"],
    ["my social is, oh, one twenty three dash forty five dash sixty seven eighty nine", "my social is, [number]"]])(
    "C392 fix 1b I3: %j (an SSN in words with an 'oh' filler) is refused, never held, booked or written, and stored masked", (ssn, stored) => {
      const call = run([...homeTimes(), turn(`12 Main Street, ${ssn}`, 4_000)]);
      expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
      expect(call.state.address).toBeNull();
      expect(call.state.turns.findLast((t) => t.who === "caller")!.text).toBe(`12 Main Street, ${stored}`);
      const yes = afterYes("12 Main Street", `Yes, but it's 14 Main Street, ${ssn}`);
      expect(sent(yes)).toEqual([]);
      expect(yes.state.address).toBeNull();
      expect(sent(run([...homeTimes(), turn(`call me back at 12 Main Street, ${ssn}`, 4_000)]))).toEqual([{ name: "take_message", input: {} }]);
    });

  // C392 fix round 2 (EN629 R2; re-check 1): "oh" filler shapes the filler reading missed, and a zero said before a filler
  it.each(["my social is oh, one two three four five six seven eight nine", "my social is one two three, oh, four five, six seven eight nine",
    "my social is 123, oh, 45 6789", "my social is O 7 8 0 5 1 1 2 0, oh", "my social is oh seven eight oh five one one two oh, oh"])(
    "C392 fix 2 R2: %j (an SSN with an 'oh' filler) is refused, never held, booked or written, and stored masked", (ssn) => {
      const call = run([...homeTimes(), turn(`12 Main Street, ${ssn}`, 4_000)]);
      expect(call.said.slice(1)).toEqual([LINES.address, LINES.address]);
      expect(call.state.address).toBeNull();
      expect(call.state.turns.findLast((t) => t.who === "caller")!.text).toBe("12 Main Street, my social is [number]");
      const yes = afterYes("12 Main Street", `Yes, but it's 14 Main Street, ${ssn}`);
      expect(sent(yes)).toEqual([]);
      expect(yes.state.address).toBeNull();
      expect(sent(run([...homeTimes(), turn(`call me back at 12 Main Street, ${ssn}`, 4_000)]))).toEqual([{ name: "take_message", input: {} }]);
    });

  it("C392 fix 2 R3: a yes that calls the address old, or says the caller relocated or lives somewhere else, asks for the address", () => {
    for (const yes of ["Yes, that's my old address", "Yes, we relocated", "Yes, I live somewhere else now", "Yes, I live elsewhere now"]) {
      const asked = afterYes("12 Main Street", yes);
      expect(sent(asked), yes).toEqual([]);
      expect(asked.said.at(-1), yes).toBe(LINES.address);
    }
  });

  it("C392 fix 1b I3: a phone number with a pause before its last 'oh', after a generic label, is still read back", () => {
    for (const where of ["12 Main Street, my number is three one two five five five one two three, oh", "12 Main Street, my cell is 312 555 0100, oh, and the gate code is 1234"])
      expect(run([...homeTimes(), turn(where, 4_000)]).said.at(-1), where).toBe(READ_BACK_AT(where));
  });
});
