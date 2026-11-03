import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { GAP_QUESTION_MAX, gapQuestion, noteGap } from "@/lib/receptionist/gaps";
import { cardScan } from "@/lib/receptionist/numbers";
import type { ScopedDb } from "@/lib/sync/scoped-db";

// Task RXc-2 (spec rx-receptionist-spec.md §8.4 note_gap, §8.6, §8.7): the one gap writer every source uses. The words are masked before they
// are stored (no card or phone number in full, however it was said), one line, at most 300 characters; the writer never throws.

const MIGRATION = readFileSync("supabase/migrations/20261103010415_receptionist_gaps.sql", "utf8");
const DIGIT_RUN = /\d(?:[\s.-]*\d){2,}/; // the database's own check on a gap's words
const stored = (text: string) => {
  const q = gapQuestion(text);
  return { q, digits: q !== null && DIGIT_RUN.test(q), card: q !== null && cardScan("", q).card };
};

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
  it("whatever is said, what is stored passes the database's digit check and holds no card", () => {
    const parts = ["4", "42", "4242", "four", "two", "oh", "one", "-", ".", ",", " ", "and", "call", "zip", "10:30"];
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
