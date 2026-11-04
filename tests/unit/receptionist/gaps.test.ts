import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { GAP_QUESTION_MAX, gapQuestion, noteGap } from "@/lib/receptionist/gaps";
import { findSensitive } from "@/lib/funding/sensitive";
import { cardScan } from "@/lib/receptionist/numbers";
import type { ScopedDb } from "@/lib/sync/scoped-db";

// Task RXc-2 (spec rx-receptionist-spec.md §8.4 note_gap, §8.6, §8.7): the one gap writer every source uses. The words are masked before they
// are stored (no card or phone number in full, however it was said), one line, at most 300 characters; the writer never throws.

const MIGRATION = readFileSync("supabase/migrations/20261103010415_receptionist_gaps.sql", "utf8");
// the database's own check on a gap's words, which reads every script's digits as 0-9 (private.ascii_digits; fix round 1, EN542 I1)
const DIGIT_RUN = /\p{Nd}(?:[\s.-]*\p{Nd}){2,}/u;
const stored = (text: string) => {
  const q = gapQuestion(text);
  return { q, digits: q !== null && DIGIT_RUN.test(q), card: q !== null && (cardScan("", q).card || findSensitive(q) !== null) };
};
const codePoints = (text: string) => Array.from(text).length;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe("gapQuestion: masked before it is stored (§8.7)", () => {
  it("masks a phone number however it is said", () => {
    expect(gapQuestion("Can you call me at 415 555 1234?")).toBe("Can you call me at [number]?");
    expect(gapQuestion("my number is four one five, five five five, one two three four")).toBe("my number is [number]");
    // digits and number words mixed, which maskVoice alone leaves whole
    expect(gapQuestion("call 4 one 5 5 five 5 1 two 3 4 please")).toBe("call [number] please");
    expect(gapQuestion("It's 5 five 5, one 2 three, 4 five 6 seven")).toBe("It's [number]");
    // three of them mixed are a run, as three digits are (the database's rule)
    expect(gapQuestion("unit 4 one 5 please")).toBe("unit [number] please");
    // maskVoice first, as the call's turns are masked, then the mixed runs it leaves
    expect(gapQuestion("it's 415 four one five")).toBe("it's [number] [number]");
  });
  it("never keeps a card number, in digits, in words or both", () => {
    for (const text of [
      "my card is 4242 4242 4242 4242",
      "4242-4242-4242-4242 exp 12 27",
      "four two four two four two four two four two four two four two four two",
      "4 two 4 two 4 two 4 two 4 two 4 two 4 two 4 two",
      "amex 3782 822463 10005",
      "four 2 four 2, 4 two 4 two, 4242, four two four two",
    ]) {
      const { q, digits, card } = stored(text);
      expect({ text, digits, card }).toEqual({ text, digits: false, card: false });
      expect(q).toContain("[number]");
    }
  });
  // Fix round 1 (EN542 I1): texts can hold any script's digits (copy-paste, a full-width keyboard), and the codebase reads them all as 0-9
  // (C119): a card or a phone number written in them is masked like any other
  it("masks a number in any script's digits: a full-width card, an Arabic-Indic phone, mixed with number words", () => {
    expect(gapQuestion("my card is ４２４２ ４２４２ ４２４２ ４２４２")).toBe("my card is [number]");
    expect(gapQuestion("call me on ٤١٥ ٥٥٥ ١٢٣٤ please")).toBe("call me on [number] please");
    expect(gapQuestion("call me on ٤١٥٥٥٥١٢٣٤")).toBe("call me on [number]");
    // two of another script's digits and a number word are a run of three
    expect(gapQuestion("unit ٤ one ٥ please")).toBe("unit [number] please");
    // a card the sensitive-number check finds reads as any hidden number
    expect(gapQuestion("card 4242-4242-4242-4242")).toBe("card [number]");
  });
  it("keeps times, short numbers and ordinary words", () => {
    expect(gapQuestion("Can you come at 2:30 or 10:30 for 2 units?")).toBe("Can you come at 2:30 or 10:30 for 2 units?");
    expect(gapQuestion("Is someone free at one or two?")).toBe("Is someone free at one or two?");
    expect(gapQuestion("Do you do one, two or three bedroom homes?")).toBe("Do you do one, two or three bedroom homes?");
  });
  it("is one line, trimmed, at most 300 characters: the database's limit", () => {
    expect(gapQuestion("  Do you\nwork\t Sundays?\u0007 ")).toBe("Do you work Sundays?");
    const long = gapQuestion(`Do you ${"really ".repeat(60)}work Sundays?`)!;
    expect(long.length).toBeLessThanOrEqual(300);
    expect(long.endsWith("…")).toBe(true);
    expect([gapQuestion(""), gapQuestion(" \n ")]).toEqual([null, null]);
    expect(GAP_QUESTION_MAX).toBe(300);
    expect(MIGRATION).toContain("char_length(question) between 1 and 300");
  });
  // Fix round 1 (EN542 m1): the cut counts characters as the database does (code points) and never splits one: half an emoji is not text
  // the database takes, and the gap was lost
  it("cuts by whole characters, as the database counts them: an emoji at the cut stays whole", () => {
    const cut = gapQuestion(`${"a".repeat(298)}\u{1F600} more words`)!;
    expect(cut).toBe(`${"a".repeat(298)}\u{1F600}…`);
    expect([codePoints(cut), LONE_SURROGATE.test(cut)]).toEqual([300, false]);
    expect(() => encodeURIComponent(cut)).not.toThrow();
    // 200 emoji are 200 characters: kept whole
    expect(gapQuestion("\u{1F600}".repeat(200))).toBe("\u{1F600}".repeat(200));
    const end = gapQuestion(`more words \u{1F600}${"b".repeat(298)}`, "end")!;
    expect(end).toBe(`…\u{1F600}${"b".repeat(298)}`);
    expect([codePoints(end), LONE_SURROGATE.test(end)]).toEqual([300, false]);
  });
  it("whatever is said, what is stored passes the database's digit check and holds no card", () => {
    const parts = ["4", "42", "4242", "four", "two", "oh", "one", "-", ".", ",", " ", "and", "call", "zip", "10:30", "４", "４２４２", "٤٢", "०"];
    let seed = 7;
    const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648);
    for (let i = 0; i < 3_000; i++) {
      const text = Array.from({ length: 4 + (next() % 30) }, () => parts[next() % parts.length]).join(next() % 2 ? " " : "");
      const { digits, card } = stored(text);
      expect({ text, digits, card }).toEqual({ text, digits: false, card: false });
    }
  });
});

describe("noteGap: the one writer", () => {
  const db = (result: { error: { code?: string } | null } | Error = { error: null }) => {
    const rpc = vi.fn(async () => {
      if (result instanceof Error) throw result;
      return { data: 1, ...result };
    });
    return { rpc, db: { rpc } as unknown as ScopedDb };
  };

  it("notes a call's gap through the session's scopedDb, masked, with the session and its socket's generation", async () => {
    const { rpc, db: scoped } = db();
    expect(await noteGap(scoped, "Do you fix boilers? Call 415 555 1234", { source: "voice", sessionId: "s-1", gen: 2 })).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("receptionist_gap_add", { p_source: "voice", p_question: "Do you fix boilers? Call [number]", p_session: "s-1", p_gen: 2, p_message_id: null });
  });
  it("notes a text's gap with its message", async () => {
    const { rpc, db: scoped } = db();
    expect(await noteGap(scoped, "Hi, do you clean gutters?", { source: "autopilot", messageId: 9 })).toEqual({ ok: true });
    expect(await noteGap(scoped, "Do you clean gutters?", { source: "chat", messageId: 10 })).toEqual({ ok: true });
    expect(rpc.mock.calls).toEqual([
      ["receptionist_gap_add", { p_source: "autopilot", p_question: "Hi, do you clean gutters?", p_session: null, p_gen: null, p_message_id: 9 }],
      ["receptionist_gap_add", { p_source: "chat", p_question: "Do you clean gutters?", p_session: null, p_gen: null, p_message_id: 10 }],
    ]);
  });
  // Fix round 1 (EN542 m2): a text's words are the burst, oldest first; cut, they keep their end, the newest (the question is usually the
  // last text). A call's words are one question: cut, they keep their start.
  it("a text's words keep their newest end when they are cut; a call's keep their start", async () => {
    const { rpc, db: scoped } = db();
    const older = "I emailed you last week about the noise from the heater in the basement. ".repeat(5);
    await noteGap(scoped, `${older}Do you service boilers?`, { source: "autopilot", messageId: 9 });
    await noteGap(scoped, `${older}Do you service boilers?`, { source: "chat", messageId: 10 });
    await noteGap(scoped, `Do you service boilers? ${older}`, { source: "voice", sessionId: "s-1", gen: 0 });
    const [text, chat, call] = rpc.mock.calls.map((c) => (c as unknown as [string, { p_question: string }])[1].p_question);
    expect([text!.startsWith("…"), text!.endsWith("Do you service boilers?"), codePoints(text!)]).toEqual([true, true, 300]);
    expect(chat).toBe(text);
    expect([call!.startsWith("Do you service boilers?"), call!.endsWith("…"), codePoints(call!) <= 300]).toEqual([true, true, true]);
  });
  it("writes nothing for no words", async () => {
    const { rpc, db: scoped } = db();
    expect(await noteGap(scoped, " \n", { source: "autopilot", messageId: 9 })).toEqual({ ok: true });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("never throws: a refusal comes back as its code, anything else as db_error", async () => {
    expect(await noteGap(db({ error: { code: "RC023" } }).db, "Q?", { source: "voice", sessionId: "s", gen: 0 })).toEqual({ ok: false, code: "RC023" });
    expect(await noteGap(db({ error: { code: "RC001" } }).db, "Q?", { source: "autopilot", messageId: 1 })).toEqual({ ok: false, code: "RC001" });
    expect(await noteGap(db({ error: { code: "23514" } }).db, "Q?", { source: "autopilot", messageId: 1 })).toEqual({ ok: false, code: "db_error" });
    expect(await noteGap(db(new Error("socket hang up")).db, "Q?", { source: "autopilot", messageId: 1 })).toEqual({ ok: false, code: "db_error" });
  });
});
