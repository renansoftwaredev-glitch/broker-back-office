import { expect, test } from "vitest";
import { askWords, CALL_MODES, callRefusal, callStateWords, cellE164, MY_CALLS_WORDS, OUTCOMES, outcomeLocked, outcomeOffered, placedWords, takesBrowserCalls, typedDemo } from "@/lib/calls/words";
import { maskPhone } from "@/lib/contacts/phone";
import { DEMO_WORDS } from "@/lib/demo/words";
import { claimProblems } from "@/lib/funding/claims";

// Task R4b-1: the rules and words of calls out (ring-my-phone), their outcomes and each person's My calls settings. The outcome rules are
// call_outcome_set's (calls_outbound.test.sql): five outcomes, offered on a call made or answered, changeable for 15 minutes after the first.

test("six outcomes, in the order the buttons show them (Task R6a-6: Do not call, which writes a phone block)", () => {
  expect(OUTCOMES.map((o) => [o.key, o.words])).toEqual([
    ["connected", "Connected"],
    ["left_voicemail", "Left voicemail"],
    ["no_answer", "No answer"],
    ["wrong_number", "Wrong number"],
    ["booked", "Booked"],
    ["do_not_call", "Do not call"],
  ]);
});

test("an outcome is offered once a call made, or one in that was answered, has ended, for a day after; never on a missed call (M-3)", () => {
  const now = new Date("2026-10-17T15:00:00Z");
  const at = "2026-10-17T14:00:00Z";
  const call = (c: Partial<Parameters<typeof outcomeOffered>[0]>) =>
    outcomeOffered({ direction: "out", answered: null, status: "ended", duration_seconds: 60, created_at: at, outcome_at: null, ...c }, now);
  expect(call({ status: "ended", answered: true })).toBe(true);
  expect(call({ status: "not_connected", answered: false, duration_seconds: null })).toBe(true);
  expect(call({ status: "demo", duration_seconds: null })).toBe(true);
  expect(call({ status: "ringing_agent", duration_seconds: null })).toBe(false); // not ended yet
  expect(call({ status: "connecting" })).toBe(false);
  expect(call({ direction: "in", status: null, answered: true })).toBe(true);
  expect(call({ direction: "in", status: null, answered: true, duration_seconds: null })).toBe(false); // its end has not come
  expect(call({ direction: "in", status: null, answered: false })).toBe(false); // missed
  // a day after the end (its start plus its length): no first outcome; one chosen before stays shown (as a line once locked)
  expect(call({ created_at: "2026-10-16T14:59:00Z", duration_seconds: 60 })).toBe(true);
  expect(call({ created_at: "2026-10-16T14:58:59Z", duration_seconds: 60 })).toBe(false);
  expect(call({ created_at: "2026-10-10T14:00:00Z", outcome_at: "2026-10-10T14:05:00Z" })).toBe(true);
});

test("an outcome can change for 15 minutes after it was first chosen, then it stays", () => {
  const now = new Date("2026-10-17T15:00:00Z");
  expect(outcomeLocked(null, now)).toBe(false);
  expect(outcomeLocked("2026-10-17T14:45:01Z", now)).toBe(false);
  expect(outcomeLocked("2026-10-17T14:45:00Z", now)).toBe(false);
  expect(outcomeLocked("2026-10-17T14:44:59Z", now)).toBe(true);
});

test("a cell is a US or Canada number, stored as E.164", () => {
  expect(cellE164("(312) 555-0190")).toBe("+13125550190");
  expect(cellE164("312.555.0190")).toBe("+13125550190");
  expect(cellE164("+1 416 555 0190")).toBe("+14165550190"); // Toronto
  expect(cellE164("+44 20 7946 0958")).toBeNull(); // another country
  expect(cellE164("555-0190")).toBeNull();
  expect(cellE164("call me")).toBeNull();
});

test("a number in a log keeps its country code and last four digits only", () => {
  expect(maskPhone("+13125550190")).toBe("+1******0190");
  expect(maskPhone("+442079460958")).toBe("+4*******0958");
  expect(maskPhone("12")).toBe("****");
  expect(maskPhone(null)).toBe("none");
});

test("who made a call, in words", () => {
  expect(placedWords({ direction: "out", placedBy: "u1" }, "u1", new Map())).toBe("Outgoing call by you");
  expect(placedWords({ direction: "out", placedBy: "u2" }, "u1", new Map([["u2", "sam@example.com"]]))).toBe("Outgoing call by sam@example.com");
  expect(placedWords({ direction: "out", placedBy: "u3" }, "u1", new Map())).toBe("Outgoing call by someone no longer on this client");
  expect(placedWords({ direction: "out", placedBy: null }, "u1", new Map())).toBe("Outgoing call");
  expect(placedWords({ direction: "in", placedBy: null }, "u1", new Map())).toBe("Incoming call");
  // Task DS-3 (demo spec §8): a typed demo chat says so; a demo agency's outgoing demo call (provider demo, out) does not
  expect(placedWords({ direction: "in", placedBy: null, provider: "demo" }, "u1", new Map())).toBe("Typed demo");
  expect(placedWords({ direction: "in", placedBy: null, provider: "twilio" }, "u1", new Map())).toBe("Incoming call");
  expect(placedWords({ direction: "out", placedBy: "u1", provider: "demo" }, "u1", new Map())).toBe("Outgoing call by you");
  expect([typedDemo({ provider: "demo", direction: "in" }), typedDemo({ provider: "demo", direction: "out" }), typedDemo({ direction: "in" })]).toEqual([true, false, false]);
});

test("where a call stands, in words", () => {
  const out = (status: string, answered: boolean | null = null) => callStateWords({ direction: "out", status, answered });
  expect([out("demo"), out("ringing_agent"), out("connecting"), out("connecting", true), out("ended", true), out("ended", false), out("not_connected", false)]).toEqual([
    "demo: not called",
    "starting",
    "connecting",
    "answered",
    "answered",
    "not answered",
    "not connected",
  ]);
  expect([true, false, null].map((answered) => callStateWords({ direction: "in", status: null, answered }))).toEqual(["answered", "not answered", "in progress"]);
});

test("a closed day or the contact's quiet hours ask first, with their own time and why, or that their zone is not known (EN312, EN313, M-6)", () => {
  type Why = Parameters<typeof askWords>[0]["why"];
  const ask = (closed: boolean, quiet: boolean, local: string | null, why: Why, first: string | null = "Ann") => askWords({ business: "Northside Heating", first, closed, quiet, local, why });
  expect(ask(true, false, null, null)).toBe("Northside Heating is closed today. Call anyway?");
  expect(ask(false, true, "8:30 AM", "before")).toBe("It's 8:30 AM for Ann, before calling hours. Call anyway?");
  expect(ask(false, true, "9:15 PM", "after")).toBe("It's 9:15 PM for Ann, after calling hours. Call anyway?");
  expect(ask(false, true, "10:00 AM", "sunday")).toBe("It's 10:00 AM for Ann, on a Sunday morning. Call anyway?");
  expect(ask(true, true, "9:15 PM", "after")).toBe("Northside Heating is closed today, and it's 9:15 PM for Ann, after calling hours. Call anyway?");
  expect(ask(false, true, null, null)).toBe("We don't know Ann's time zone. Call anyway?");
  expect(ask(true, true, null, null)).toBe("Northside Heating is closed today, and we don't know Ann's time zone. Call anyway?");
  expect(ask(false, true, "6:05 AM", "before", null)).toBe("It's 6:05 AM for this contact, before calling hours. Call anyway?");
  expect(ask(false, true, null, null, null)).toBe("We don't know this contact's time zone. Call anyway?");
});

test("a call the voice gate does not let go says why, in words", () => {
  expect(callRefusal("DND", undefined, "America/Chicago")).toBe("Do not disturb is on for calls to this contact.");
  expect(callRefusal("OPTED_OUT", undefined, "America/Chicago")).toBe("This contact asked not to be called.");
  expect(callRefusal("COUNSEL_HOLD", undefined, "America/Chicago")).toBe("Messages and calls for this business are paused by the owner.");
  expect(callRefusal("CLOSED_DAY", "2026-10-19 05:00:00+00", "America/Chicago")).toBe("Today is a closed day for this business. Calls can start again Mon, Oct 19, 12:00 AM.");
  expect(callRefusal("GATE_ERROR", undefined, "America/Chicago")).toBe("This call cannot start right now. Try again in a few minutes.");
  // DS-9 (C541): a demo client's call, refused by the gate, says why in the typed demo's words
  expect(callRefusal("DEMO_CLIENT", undefined, "America/Chicago")).toBe(DEMO_WORDS.refused);
});

test("the words name no provider, promise nothing and pass the claims check", () => {
  const all = [
    ...Object.values(MY_CALLS_WORDS),
    ...OUTCOMES.map((o) => o.words),
    ...CALL_MODES.flatMap((m) => [m.label, m.how]), // Task R4b-2: Browser, My phone, Both
    ...["DND", "OPTED_OUT", "COUNSEL_HOLD", "CLOSED_DAY", "GATE_ERROR"].map((code) => callRefusal(code, "2026-10-19 05:00:00+00", "America/Chicago")),
    askWords({ business: "Northside Heating", first: "Ann", closed: true, quiet: true, local: "9:15 PM", why: "after" }),
    askWords({ business: "Northside Heating", first: "Ann", closed: false, quiet: true, local: "10:00 AM", why: "sunday" }),
    askWords({ business: "Northside Heating", first: "Ann", closed: false, quiet: true, local: null, why: null }),
  ];
  expect(MY_CALLS_WORDS.how).toBe("When you press Call, we ring your cell first. Answer and press 1, and we connect you to the contact from the business number.");
  for (const words of all) {
    expect(words).not.toMatch(/twilio|\bAI\b|openai|claude/i);
    expect(claimProblems(words), words).toEqual([]);
  }
});

test("calls in this browser are taken in Browser and Both only (R4b-2)", () => {
  expect(CALL_MODES.map((m) => m.key)).toEqual(["browser", "phone", "both"]);
  expect(["browser", "both", "phone", null, undefined, "pager"].map(takesBrowserCalls)).toEqual([true, true, false, false, false, false]);
});

// R4b-2 fix round 1, M-5: a call in rings only where that business's pages are open (the Device is registered per client), and leaving
// them ends a live call (M-2); the words say exactly that, never "while the app is open".
test("calls in ring where this business is open in the app, and the words say so", () => {
  const ringing = [CALL_MODES[0].how, CALL_MODES[2].how, MY_CALLS_WORDS.savedBrowser];
  for (const words of ringing) {
    expect(words).toContain("while this business is open in the app");
    expect(words).not.toContain("while the app is open");
  }
  expect(MY_CALLS_WORDS.leaveEnds).toBe("Leaving this business's pages ends the call.");
  expect(MY_CALLS_WORDS.declined).toBe("Call declined here. Anyone else it rings can still answer.");
});
