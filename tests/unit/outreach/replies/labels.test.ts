// Task R6d-1 (spec R6d "Reading": stop words first, then the model into the closed list; EN428 C29): a reply's new text above the quoted
// thread; the stop words (never a model call) and spam or abuse among them; labelReply through the AI caps (ai_step_facts, the plan's written
// replies, the month's cost).
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, test, vi } from "vitest";
import { LABEL_DOES, LABEL_WORDS, labelReply, POSITIVE, REPLY_LABELS, replyText, stopRule } from "@/lib/outreach/replies/labels";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const FACTS = { addon: true, tier: "pro", plan_counts: false, hipaa: false, never: ["Never name a price."], jobs: ["Sort replies."], used_microcents: 0, cap_cents: 5_000 };
function fakeDb(facts: Record<string, unknown> | null = FACTS, take = "ok") {
  const rpc = vi.fn(async (name: string) => {
    if (name === "ai_step_facts") return { data: facts, error: null };
    if (name === "usage_take") return { data: take, error: null };
    if (name === "ai_usage_add") return { data: null, error: null };
    if (name === "ai_run_begin") return { data: 1, error: null }; // AIO-1: the run ledger
    if (name === "ai_run_finish") return { data: true, error: null };
    throw new Error(`unexpected rpc ${name}`);
  });
  return { db: { rpc } as unknown as ScopedDb, rpc };
}
function fakeAi(answer: { label?: string; throws?: unknown }) {
  const create = vi.fn(async () => {
    if (answer.throws) throw answer.throws;
    return { model: "claude-haiku-5-5", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ label: answer.label }) }], usage: { input_tokens: 300, output_tokens: 10 } };
  });
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}

describe("the closed list", () => {
  test("the spec's ten labels, each with its words and what it does", () => {
    expect(REPLY_LABELS).toEqual(["interested", "wants_time", "question", "not_now", "not_interested", "wrong_person", "out_of_office", "auto_reply", "spam", "stop"]);
    for (const label of REPLY_LABELS) {
      expect(LABEL_WORDS[label]).toMatch(/^[A-Z]/);
      expect(LABEL_DOES[label]).toMatch(/\.$/);
    }
    expect([...POSITIVE]).toEqual(["interested", "wants_time", "question"]);
  });
});

describe("replyText", () => {
  test("Gmail's quote: only the new text", () => {
    expect(replyText("Sure, what did you find?\r\n\r\nOn Wed, Dec 9, 2026 at 10:14 AM Priya Nand <priya@t1.example>\r\nwrote:\r\n> Hi Dee,\r\n> I'm Priya at Trifecta.")).toBe("Sure, what did you find?");
    expect(replyText("Yes please.\n\nOn Wed, Dec 9, 2026 at 10:14 AM Priya Nand <priya@t1.example> wrote:\n> Hi")).toBe("Yes please.");
  });
  test("Outlook's quote, an original-message line, and lines quoted with >", () => {
    expect(replyText("Call me Thursday.\n\n________________________________\nFrom: Priya Nand <priya@t1.example>\nSent: Wednesday\nSubject: x")).toBe("Call me Thursday.");
    expect(replyText("Not now.\nFrom: Priya Nand\nDate: Dec 9\nTo: me\n\nHi")).toBe("Not now.");
    expect(replyText("ok\n-----Original Message-----\nHi Dee")).toBe("ok");
    expect(replyText("> quoted first\nmine\n> quoted\n>> deeper")).toBe("mine");
  });
  test("our own footer, quoted without marks, is cut", () => {
    expect(replyText(`Thanks, not for us.\n\nPriya Nand, Trifecta, PO Box 1, Tampa. This is a sales email from Trifecta. Why you got it: ... Not interested? Reply "stop".`)).toBe("Thanks, not for us.");
  });
  test("an empty or quote-only body is empty", () => {
    expect(replyText("")).toBe("");
    expect(replyText("> only the quote")).toBe("");
  });
});

describe("stopRule: stop words before any model call", () => {
  // fix round 1 (EN468 Y4): spam only from an explicit complaint about our mail (or the model); fix round 2 (EN470 Z2): an explicit complaint
  // beats a stop phrase (spam's blocks include stop's client block); stop words alone stay stop
  test.each([
    ["remove me", "stop"],
    ["Please remove me from your list.", "stop"],
    ["STOP", "stop"],
    ["Unsubscribe", "stop"],
    ["stop please", "stop"],
    ["Do not email us again.", "stop"],
    ["Don't contact me.", "stop"],
    ["Take us off your list", "stop"],
    ["Stop emailing me", "stop"],
    ["no more emails", "stop"],
    ["This is spam. Remove us and don't email again.", "spam"],
    ["Reported as spam. Unsubscribe me now.", "spam"],
    ["Stop emailing us or we're marking you as spam.", "spam"],
    ["Stop emailing me, this is harassment.", "stop"],
    ["remove me or I will report you for abuse", "stop"],
    ["Please remove me, I already get enough spam.", "stop"],
    ["Remove me. We reported our numbers last quarter and are all set.", "stop"],
    ["This is spam.", "spam"],
    ["I'm marking you as spam.", "spam"],
    ["Reported as spam.", "spam"],
    ["Marked as spam", "spam"],
  ])("%s → %s", (text, label) => expect(stopRule(text)).toBe(label));
  test.each([
    "Can you stop by Thursday morning?",
    "Sure, what did you find?",
    "Is this spam? Who are you?",
    "We remove old water heaters, can you help with that?",
    "We reported the outage to the city.",
    "",
  ])("%s → no stop", (text) => expect(stopRule(text)).toBeNull());
  // EN468 Y6 + Q2: a prospect's own signature and footer lines never make a stop
  test.each([
    "Sure, send it over.\n\nJohn Smith\nSmith HVAC\nTo opt out of marketing emails from Smith HVAC, reply to this message.",
    "Interested!\n-- \nJohn Smith\nSmith HVAC | No more emails to sort: we file them for you.",
    "Yes please.\n--\nDee\nTo unsubscribe from our newsletter, click here.",
    "Sounds good.\nIf you no longer wish to receive these emails, unsubscribe here.",
    "Call me Thursday.\nYou are receiving this email because you opted in at our site. Opt out anytime.",
    "Call me Thursday.\nYou're receiving this because you signed up. Unsubscribe",
    "Sure.\nTo unsubscribe, click here.",
  ])("a signature or list-footer line: %s → no stop", (text) => expect(stopRule(text)).toBeNull());
  test("a stop above the signature still stops", () => {
    expect(stopRule("Please remove me.\n-- \nJohn Smith")).toBe("stop");
  });
  // fix round 2 (EN470 Z3): a first-person request is a stop on any line of the reply, a footer's or the signature's included; the footer rule
  // drops list-footer lines only
  test.each([
    "I'd like to opt out of these emails.",
    "Please unsubscribe from this list.",
    "I want to unsubscribe from your emails, thanks.",
    "We would like to opt out.",
    "Please unsubscribe us.",
    "Opt me out please",
    "Thanks.\n-- \nJohn\nPlease unsubscribe me.",
    "Got it.\nTo unsubscribe me from this, I'd like to opt out.",
    "Do not email us. We asked to unsubscribe last month.", // a line that only mentions unsubscribing is no list footer
  ])("a first-person request: %s → stop", (text) => expect(stopRule(text)).toBe("stop"));
  // EN472 W1: a complaint phrase in a negated clause is no complaint; a negation in another clause does not count
  test.each([
    "Not spam, I'm interested! Not marked as spam.",
    "This isn't spam, I hope. Never reported as spam either. Send the details.",
    "I don't think this is spam, tell me more.",
    "No, I haven't marked you as spam. Call me Thursday.",
  ])("a negated complaint: %s → no label", (text) => expect(stopRule(text)).toBeNull());
  test.each([
    ["This is not good. This is spam.", "spam"],
    ["No thanks; this is spam.", "spam"],
  ])("a negation in another clause: %s → %s", (text, label) => expect(stopRule(text)).toBe(label));
  test("lines are read one by one: words that only meet across a line break are no request", () => {
    expect(stopRule("Yes please\n--\nUnsubscribe link below")).toBeNull();
  });
});

describe("labelReply", () => {
  test('"remove me" is stop without any model call or AI count', async () => {
    const { db, rpc } = fakeDb();
    const { client, create } = fakeAi({ label: "interested" });
    expect(await labelReply(db, "Please remove me", client)).toBe("stop");
    expect(create).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
  test("the model sorts the rest into the closed list, on the classify model, and its cost is counted", async () => {
    const { db, rpc } = fakeDb();
    const { client, create } = fakeAi({ label: "Has a question" });
    expect(await labelReply(db, "Sure, what did you find?", client)).toBe("question");
    const sent = (create.mock.calls[0] as unknown as [{ model: string; system: string; messages: { content: string }[] }])[0];
    expect(sent.model).toBe("claude-haiku-5-5");
    expect(sent.system).toContain("interested, wants a time, has a question, not now, not interested, wrong person, out of office, automatic reply, spam or abuse, stop");
    expect(sent.system).toContain("Never name a price."); // the account's guardrails
    expect(sent.messages[0]!.content).toContain("Sure, what did you find?");
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["ai_step_facts", "ai_run_begin", "ai_run_finish", "ai_usage_add"]); // AIO-1: the run ledger around the call
  });
  test.each([
    ["wants a time", "wants_time"],
    ["not now", "not_now"],
    ["not interested", "not_interested"],
    ["wrong person", "wrong_person"],
    ["out of office", "out_of_office"],
    ["automatic reply", "auto_reply"],
    ["spam or abuse", "spam"],
    ["stop", "stop"],
    ["interested", "interested"],
  ])("the model's %s is %s", async (word, label) => {
    expect(await labelReply(fakeDb().db, "Some reply.", fakeAi({ label: word }).client)).toBe(label);
  });
  test("the model's none, or a word off the list: no label (a person labels it)", async () => {
    expect(await labelReply(fakeDb().db, "Some reply.", fakeAi({ label: "none" }).client)).toBeNull();
    expect(await labelReply(fakeDb().db, "Some reply.", fakeAi({ label: "maybe later" }).client)).toBeNull();
  });
  test("an empty reply calls nothing", async () => {
    const { db, rpc } = fakeDb();
    const { client, create } = fakeAi({ label: "interested" });
    expect(await labelReply(db, "  ", client)).toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
  test("the AI caps: no AI for the account, the dollar cap, the plan's written replies used up: no call, no label", async () => {
    for (const facts of [null, { ...FACTS, addon: false }, { ...FACTS, hipaa: true }, { ...FACTS, used_microcents: 5_000_000_000 }]) {
      const { client, create } = fakeAi({ label: "interested" });
      expect(await labelReply(fakeDb(facts).db, "Some reply.", client)).toBeNull();
      expect(create).not.toHaveBeenCalled();
    }
    const { db, rpc } = fakeDb({ ...FACTS, plan_counts: true }, "limit");
    const { client, create } = fakeAi({ label: "interested" });
    expect(await labelReply(db, "Some reply.", client)).toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["ai_step_facts", "usage_take"]);
  });
  test("a plan that counts takes one written reply before the call", async () => {
    const { db, rpc } = fakeDb({ ...FACTS, plan_counts: true });
    expect(await labelReply(db, "Some reply.", fakeAi({ label: "interested" }).client)).toBe("interested");
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["ai_step_facts", "usage_take", "ai_run_begin", "ai_run_finish", "ai_usage_add"]);
  });
  test("a failed call: no label, nothing thrown", async () => {
    const { client } = fakeAi({ throws: new Error("socket hang up") });
    expect(await labelReply(fakeDb().db, "Some reply.", client)).toBeNull();
  });
});
