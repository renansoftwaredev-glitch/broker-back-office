// How an inbound text is read (engine Task 28; task-28-verify.md rows 2, 3, 11-14, 35, 43-45; Rulings EN118, EN120): Twilio's eight
// keywords alone are opt_out_keyword (Twilio already replied), a keyword with only polite filler or a phrase is opt_out_phrase (Trifecta
// confirms once), START/YES/UNSTOP are opt_in, HELP/INFO are help, and everything else, keywords inside ordinary sentences included, is a
// reply. Case, punctuation and extra spaces never matter (CTIA 5.1.3).
import { describe, expect, test } from "vitest";
import { classifyInbound, OPT_OUT_KEYWORDS, OPT_OUT_PHRASES, REMINDER_READ_WITHIN_MS, reminderKeyword } from "@/lib/connectors/sms-inbound";

test("the keywords are Twilio's eight, and the phrases the build's own list", () => {
  expect(OPT_OUT_KEYWORDS).toEqual(["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "revoke", "optout"]);
  expect(OPT_OUT_PHRASES).toEqual([
    "stop texting",
    "stop messaging",
    "stop texts",
    "stop messages",
    "stop sending",
    "stop the texts",
    "stop all texts",
    "stop sending me texts",
    "remove me",
    "unsubscribe me",
    "do not text",
    "don't text",
    "take me off",
    "opt out",
    "no more texts",
  ]);
});

describe("classifyInbound", () => {
  test.each<[string, string]>([
    // each keyword alone, any case, with punctuation or spaces around it
    ...OPT_OUT_KEYWORDS.map((k) => [k.toUpperCase(), "opt_out_keyword"] as [string, string]),
    ["stop", "opt_out_keyword"],
    ["sToP", "opt_out_keyword"],
    ["  Stop.  ", "opt_out_keyword"],
    ["STOP!!!", "opt_out_keyword"],
    ["ＳＴＯＰ", "opt_out_keyword"], // full-width letters (NFKC)
    ["unsubscribe\n", "opt_out_keyword"],
    // a keyword with polite filler only (EN118, verify row 35 and note 3)
    ["STOP PLEASE", "opt_out_phrase"],
    ["please cancel", "opt_out_phrase"],
    ["Stop now, thank you", "opt_out_phrase"],
    ["stop thanks", "opt_out_phrase"],
    ["end it", "opt_out_phrase"],
    ["Stop it now!", "opt_out_phrase"],
    ["stop stop", "opt_out_phrase"],
    ["no more", "opt_out_phrase"],
    // punctuation between words is a space (review M4)
    ["stop,please", "opt_out_phrase"],
    ["STOP.Thanks", "opt_out_phrase"],
    // OPTOUT alone is Twilio's keyword (EN118); "Opt-out" and "opt out" are the FCC's two words, which Twilio does not catch
    ["OPTOUT", "opt_out_keyword"],
    ["Opt-out", "opt_out_phrase"],
    ["optout please", "opt_out_phrase"],
    // a keyword spelt out letter by letter, or broken by punctuation: Twilio's one-word matcher misses it, so Trifecta confirms (round 3)
    ["S.T.O.P", "opt_out_phrase"],
    ["s t o p", "opt_out_phrase"],
    ["un-subscribe", "opt_out_phrase"],
    ["Q-U-I-T!", "opt_out_phrase"],
    ["stop all", "opt_out_phrase"],
    ["s t o p please", "opt_out_phrase"],
    ["Stop all texts", "opt_out_phrase"],
    ["stop the texts", "opt_out_phrase"],
    ["stop sending me texts", "opt_out_phrase"],
    // short ordinary texts are not collapsed into a keyword
    ["see you", "reply"],
    ["the end", "reply"],
    ["cancel at 3", "reply"],
    ["stop by at 3", "reply"],
    // the exact words stay Twilio's keywords
    ["STOP", "opt_out_keyword"],
    ["OPTOUT", "opt_out_keyword"],
    // every phrase, alone and inside a sentence (Twilio catches none of them)
    ...OPT_OUT_PHRASES.map((p) => [p, "opt_out_phrase"] as [string, string]),
    ["OPT OUT", "opt_out_phrase"],
    ["Please stop texting me.", "opt_out_phrase"],
    ["can you stop messaging me", "opt_out_phrase"],
    ["Remove me from your list", "opt_out_phrase"],
    ["unsubscribe me please", "opt_out_phrase"],
    ["Do NOT text this number again", "opt_out_phrase"],
    ["Don’t text me", "opt_out_phrase"],
    ["take me off this list!", "opt_out_phrase"],
    ["I want to opt out", "opt_out_phrase"],
    ["no more texts please", "opt_out_phrase"],
    // opt-in keywords, exactly (EN120 decides later whether they act)
    ["START", "opt_in"],
    ["yes", "opt_in"],
    ["Unstop.", "opt_in"],
    // help (no event, no auto-reply: Twilio answers it)
    ["HELP", "help"],
    ["info?", "help"],
    // keywords inside ordinary sentences are replies
    ["Stop by at 3", "reply"],
    ["I need to cancel my appointment", "reply"],
    ["What time does it end?", "reply"],
    ["Yes please, see you Tuesday", "reply"],
    ["Start time is 9?", "reply"],
    ["help me find the address", "reply"],
    ["Thanks!", "reply"],
    ["", "reply"],
    ["   ", "reply"],
  ])("%j is %s", (body, expected) => expect(classifyInbound(body)).toBe(expected));

  test("Twilio's OptOutType is trusted when present (Advanced Opt-Out on)", () => {
    expect(classifyInbound("arrêter", "STOP")).toBe("opt_out_keyword");
    expect(classifyInbound("ok go", "START")).toBe("opt_in");
    expect(classifyInbound("aide", "HELP")).toBe("help");
    expect(classifyInbound("stop texting me", "SOMETHING")).toBe("opt_out_phrase"); // an unknown value is ignored
  });
});

// Task 30: the reminder's "Reply C to confirm or R to reschedule" [A]. Only one letter alone, read like every other text (case, punctuation
// and spaces never matter); anything longer is an ordinary reply. classifyInbound reads it first, so it is never an opt-out (a reply).
describe("reminder keywords", () => {
  test.each([
    ["C", "confirm"],
    ["c", "confirm"],
    [" C. ", "confirm"],
    ["Ｃ", "confirm"],
    ["R", "reschedule"],
    ["r!", "reschedule"],
    ["CC", null],
    ["C please", null],
    ["Confirm", null],
    ["R 3pm", null],
    ["Yes", null],
    ["", null],
    ["STOP", null],
  ] as const)("%j is %s", (body, expected) => expect(reminderKeyword(body)).toBe(expected));

  test("C and R read as replies, never as opt-outs, and a late read is a day [A]", () => {
    expect(classifyInbound("C")).toBe("reply");
    expect(classifyInbound("R")).toBe("reply");
    expect(REMINDER_READ_WITHIN_MS).toBe(24 * 60 * 60_000);
  });
});
