import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiFacts } from "@/lib/ai/step";
import { REPLY_INPUT_KEYS } from "@/lib/automation/catalog";
import { assistOf, replyBlocked, replyInput, suggestionProof, THREAD_MESSAGES, threadIds } from "@/lib/conversations/suggest";

// Task R4c-1: what "Suggest reply" sends the AI (masked, whitelisted, the newest 20 messages), when the button shows, and how a sent message
// records that it came from a suggestion.

afterEach(() => vi.unstubAllEnvs());

const msg = (direction: "in" | "out", body: string | null) => ({ direction, body });
const base = { firstName: "Terrence", stage: "New Lead", business: "Northside Heating & Air" };

describe("replyInput", () => {
  it("is the thread oldest first as Contact and Team lines, the first name, the stage name and the business name only", () => {
    // read newest first, as the action reads them
    const input = replyInput({ ...base, messages: [msg("in", "Thursday works.\nShould I clear space?"), msg("out", "Your visit is booked."), msg("in", "Is Thursday open?")] });
    expect(input).toEqual({
      "thread.messages": "Contact: Is Thursday open?\nTeam: Your visit is booked.\nContact: Thursday works. Should I clear space?",
      "contact.first_name": "Terrence",
      "stage.name": "New Lead",
      "business.name": "Northside Heating & Air",
    });
    expect(Object.keys(input).every((key) => (REPLY_INPUT_KEYS as readonly string[]).includes(key))).toBe(true);
  });

  it("masks card numbers, SSNs and long runs of digits as transcripts are masked", () => {
    const input = replyInput({ ...base, messages: [msg("in", "My card is 4111 1111 1111 1111 and SSN 123-45-6789, account 12345678901")] });
    expect(input["thread.messages"]).not.toMatch(/4111|6789|12345678901/);
    expect(input["thread.messages"]).toMatch(/^Contact: My card is /);
  });

  // fix round 1, I1: phone numbers and email addresses in a body never reach the AI
  it("removes phone numbers and email addresses written in a message", () => {
    const thread = (body: string) => replyInput({ ...base, messages: [msg("in", body)] })["thread.messages"];
    expect(thread("My new cell is (312) 555-0199, call me")).toBe("Contact: My new cell is [removed], call me");
    expect(thread("Call +1 (312) 555-0199 today")).toBe("Contact: Call [removed] today");
    expect(thread("Ring 555-0199 after 5")).toBe("Contact: Ring [removed] after 5");
    expect(thread("Office 312–555–0199 or 312‑555‑0199")).toBe("Contact: Office [removed] or [removed]");
    expect(thread("Or 312.555.0199 or +13125550199")).toBe("Contact: Or [removed] or [removed]");
    expect(thread("Email ana.silva+jobs@example.co.uk please")).toBe("Contact: Email [removed] please");
    // what is not a phone number stays: times, dates, short numbers, an amount's digits
    expect(thread("Thursday between 8 and 10 am, on 10/18/2026, unit 4B, 2 units")).toBe("Contact: Thursday between 8 and 10 am, on 10/18/2026, unit 4B, 2 units");
  });

  it("reads at most the newest 20 messages and skips ones with no words", () => {
    expect(THREAD_MESSAGES).toBe(20);
    const messages = Array.from({ length: 30 }, (_, n) => msg(n % 2 ? "out" : "in", `m${30 - n}`)); // newest first: m30 … m1
    const lines = replyInput({ ...base, messages: [msg("in", "  "), msg("out", null), ...messages] })["thread.messages"]!.split("\n");
    expect(lines).toHaveLength(20);
    expect(lines.at(-1)).toBe("Contact: m30");
    expect(lines[0]).toBe("Team: m11");
  });

  // Task R4c-2 review m1: "What it used" names the messages the AI read, not every one read from the database
  it("names the ids of exactly the lines it kept: the newest that fit, none with no words", () => {
    const long = "word ".repeat(400); // 2,000 characters, cut to 1,000 a line: 3 fit beside the first in 4,000
    const messages = [
      { id: 9, direction: "in" as const, body: "Should I clear space?" },
      { id: 8, direction: "out" as const, body: "  " },
      ...[7, 6, 5, 4, 3, 2, 1].map((id) => ({ id, direction: (id % 2 ? "in" : "out") as "in" | "out", body: long })),
    ];
    const kept = replyInput({ ...base, messages })["thread.messages"]!.split("\n");
    expect(threadIds(messages)).toEqual([9, 7, 6, 5]);
    expect(kept).toHaveLength(4);
  });

  it("keeps the newest lines when the thread is longer than the AI step's 4,000 characters per value, each line at most 1,000", () => {
    const long = "word ".repeat(400); // 2,000 characters
    const input = replyInput({ ...base, messages: [msg("in", "newest"), msg("out", long), msg("in", long), msg("out", long), msg("in", long), msg("in", "oldest")] });
    const text = input["thread.messages"]!;
    expect(text.length).toBeLessThanOrEqual(4_000);
    expect(text.endsWith("Contact: newest")).toBe(true);
    expect(text).not.toContain("oldest");
    for (const line of text.split("\n")) expect(line.length).toBeLessThanOrEqual(1_000 + "Contact: ".length);
  });

  it("leaves out what is not known: no deal, no first name", () => {
    expect(replyInput({ messages: [msg("in", "Hi")], firstName: null, stage: null, business: "Northside" })).toEqual({ "thread.messages": "Contact: Hi", "business.name": "Northside" });
  });
});

describe("replyBlocked", () => {
  const facts = (over: Partial<AiFacts> = {}): AiFacts => ({ addon: true, tier: "ai_plus", plan_counts: true, hipaa: false, never: [], jobs: [], used_microcents: 0, cap_cents: 2000, ...over });
  it("shows the button for a client with AI, and says used up past the cap", () => {
    expect(replyBlocked(false, facts())).toBeNull();
    expect(replyBlocked(false, facts({ used_microcents: 2000 * 1_000_000 }))).toBe("used_up");
  });
  it("never for a funding or credit client, a healthcare pack, or a client without AI", () => {
    expect(replyBlocked(true, facts())).toBe("off");
    expect(replyBlocked(false, facts({ hipaa: true }))).toBe("off");
    expect(replyBlocked(false, facts({ addon: false }))).toBe("off");
    expect(replyBlocked(false, null)).toBe("off");
  });
});

describe("the suggestion's proof", () => {
  const secret = "s".repeat(32);
  const who = { userId: "u-1", contactId: 7, channel: "sms" as const };
  const nonce = "0b6f3c2e-8f4a-4a51-9d3e-2c1b7a6f5e4d";
  // Task R4c-2 (EN339): the proof carries the suggestion's single-use nonce, so one suggestion marks at most one sent message
  it("a message sent as suggested is suggested; changed words are edited; both carry the nonce", () => {
    vi.stubEnv("LINK_TOKEN_SECRET", secret);
    const text = "Yes, see you Thursday.";
    const proof = suggestionProof({ ...who, text, nonce })!;
    expect(proof).toMatch(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    expect(proof.startsWith(`${nonce}.`)).toBe(true);
    expect(assistOf({ ...who, suggestion: { text, proof }, body: text })).toEqual({ assist: "suggested", nonce });
    expect(assistOf({ ...who, suggestion: { text, proof }, body: ` ${text}\n` })).toEqual({ assist: "suggested", nonce }); // the send trims
    expect(assistOf({ ...who, suggestion: { text, proof }, body: "Yes, see you Friday." })).toEqual({ assist: "edited", nonce });
    // a fresh nonce for each suggestion when none is given
    const a = suggestionProof({ ...who, text })!;
    const b = suggestionProof({ ...who, text })!;
    expect(a.slice(0, 36)).not.toBe(b.slice(0, 36));
  });
  it("records nothing for no suggestion, a forged or other person's proof, another nonce, contact or channel, or no secret", () => {
    vi.stubEnv("LINK_TOKEN_SECRET", secret);
    const text = "Yes.";
    const proof = suggestionProof({ ...who, text, nonce })!;
    expect(assistOf({ ...who, suggestion: null, body: text })).toBeNull();
    expect(assistOf({ ...who, suggestion: { text: "Other words.", proof }, body: "Other words." })).toBeNull();
    expect(assistOf({ ...who, userId: "u-2", suggestion: { text, proof }, body: text })).toBeNull();
    expect(assistOf({ ...who, contactId: 8, suggestion: { text, proof }, body: text })).toBeNull();
    expect(assistOf({ ...who, channel: "email", suggestion: { text, proof }, body: text })).toBeNull();
    expect(assistOf({ ...who, suggestion: { text, proof: `${nonce}.${"x".repeat(43)}` }, body: text })).toBeNull();
    expect(assistOf({ ...who, suggestion: { text, proof: proof.replace(nonce, "1b6f3c2e-8f4a-4a51-9d3e-2c1b7a6f5e4d") }, body: text })).toBeNull();
    expect(assistOf({ ...who, suggestion: { text, proof: proof.slice(37) }, body: text })).toBeNull();
    vi.stubEnv("LINK_TOKEN_SECRET", "short");
    expect(suggestionProof({ ...who, text })).toBeNull();
    expect(assistOf({ ...who, suggestion: { text, proof }, body: text })).toBeNull();
  });
});

describe("business hours in the reply's input", () => {
  it("adds business.hours when given, and leaves it out without hours", () => {
    expect(replyInput({ ...base, messages: [msg("in", "Open Saturday?")], hours: "Closed now, opens Monday at 8:00 AM." })["business.hours"]).toBe("Closed now, opens Monday at 8:00 AM.");
    expect(Object.keys(replyInput({ ...base, messages: [msg("in", "Open Saturday?")] }))).not.toContain("business.hours");
  });
});
