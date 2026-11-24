// Task AIO-1 Part B (EN1000, EN1013): the pure parts of the AI quality guardrails. B5 the second check's answer and its 0.7 threshold
// (judged, heldReason) and its call (judgeReply: its own door, the checklist and the rules first); B2 a standing rule's checks (ruleProblem)
// and the one-line rule drafted from a person's edit (draftRule); B11 the after-call fields, checked against their lists (callFields) and
// returned by the call summary; B16 a quote is shown only when its source holds it word for word (quoteFound, verifiedQuotes).
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { quoteFound, verifiedQuotes, wordsInOrder } from "@/lib/ai/quotes";
import { draftRule, RULE_MAX, RULES_MAX, ruleProblem } from "@/lib/ai/rule-words";
import { AI_MODELS, runAiStep } from "@/lib/ai/step";
import { CALL_INTENTS, CALL_URGENCIES, callFields } from "@/lib/calls/after-call";
import { heldReason, JUDGE_MIN_CONFIDENCE, judged, judgeReply } from "@/lib/conversations/judge";
import { claimProblems } from "@/lib/funding/claims";
import { payeeWords, verifyPayees } from "@/lib/funding/statements";
import { answerExcerpt } from "@/lib/business-audit/answers";
import { type MonthResults, resultsEmail } from "@/lib/results/month";
import { testRun, TEST_RUN } from "./run-fixture";

function fake(answer: unknown) {
  const create = vi.fn(async (params: { model: string }) => ({
    model: params.model,
    stop_reason: "end_turn",
    content: [{ type: "text", text: JSON.stringify(answer) }],
    usage: { input_tokens: 500, output_tokens: 40 },
  }));
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}
const sent = (create: ReturnType<typeof fake>["create"]) => create.mock.calls[0]![0] as unknown as { model: string; system: string; messages: { content: string }[] };

describe("B5 the second check", () => {
  it("sends only a pass at 0.7 or more", () => {
    expect(JUDGE_MIN_CONFIDENCE).toBe(0.7);
    const at = (verdict: string, confidence: number) => judged({ verdict, reason: "It answers the question.", confidence }, false).send;
    expect([at("pass", 0.95), at("pass", 0.7), at("pass", 0.69), at("fail", 0.99), at("fail", 0.1)]).toEqual([true, true, false, false, false]);
    // a confidence that is not a number from 0 to 1 is no confidence (fail closed)
    expect([at("pass", Number.NaN), at("pass", -0.2), at("pass", 1.5), at("maybe", 0.9)]).toEqual([false, false, false, false]);
    expect(judged({ verdict: "pass", reason: "Fine.", confidence: 1.5 }, false).confidence).toBe(0);
  });
  it("keeps the reason short and plain, never an amount on funding", () => {
    expect(judged({ verdict: "fail", reason: "  It\u0007 promises\n a result.  ", confidence: 0.9 }, false).reason).toBe("It promises a result.");
    expect(judged({ verdict: "fail", reason: "x".repeat(500), confidence: 0.9 }, false).reason).toHaveLength(200);
    expect(judged({ verdict: "fail", reason: "   ", confidence: 0.9 }, false).reason).toBe("No reason was given.");
    expect(judged({ verdict: "fail", reason: "It names $500 for the loan.", confidence: 0.9 }, true).reason).toBe("It may break a sending rule.");
    expect(judged({ verdict: "fail", reason: "It names $500.", confidence: 0.9 }, false).reason).toBe("It names $500.");
  });
  it("tells staff why it was held, in plain words with no tool names", () => {
    const fail = heldReason(judged({ verdict: "fail", reason: "It does not answer the question.", confidence: 0.9 }, false));
    const unsure = heldReason(judged({ verdict: "pass", reason: "It may not answer the question.", confidence: 0.55 }, false));
    const down = heldReason("failed");
    expect(fail).toBe("A second check stopped it: It does not answer the question.");
    expect(unsure).toBe("A second check was not sure enough to send it (55% sure): It may not answer the question.");
    expect(down).toBe("The second check could not run, so nothing was sent.");
    for (const words of [fail, unsure, down]) {
      expect(words.length).toBeLessThanOrEqual(300);
      expect(claimProblems(words)).toEqual([]);
    }
  });
  it("is its own call on the cheap model, under its own run, with the checklist and the business's rules first", async () => {
    const { client, create } = fake({ verdict: "pass", reason: "It answers the question and breaks no rule.", confidence: 0.92 });
    const { run, begun, ends } = testRun();
    const out = await judgeReply({
      reply: "Yes, Thursday works.",
      thread: "Contact: Can you come Thursday?",
      texts: "allowed",
      rules: ["Call it a visit, never an appointment."],
      funding: false,
      run,
      client,
    });
    expect(AI_MODELS.judge).toBe("claude-haiku-5-5");
    expect(begun).toEqual(["claude-haiku-5-5"]);
    expect(ends.map((e) => e.status)).toEqual(["ok"]);
    expect(out.judged).toEqual({ send: true, reason: "It answers the question and breaks no rule.", confidence: 0.92 });
    const { model, system, messages } = sent(create);
    expect(model).toBe("claude-haiku-5-5");
    for (const line of ["names AI", "promises", "amount", "Do not disturb", "does not answer", "standing rules"]) expect(system).toContain(line);
    expect(system.indexOf("Call it a visit, never an appointment.")).toBeGreaterThan(system.indexOf("Fail the message")); // fix round 1 (security L1): after the checklist
    expect(system).not.toMatch(/offer of funding/); // the funding line only on funding
    expect(messages[0]!.content).toContain('"reply":"Yes, Thursday works."');
    expect(messages[0]!.content).toContain('"contact.texts":"allowed"');
    const funding = fake({ verdict: "pass", reason: "Fine.", confidence: 0.9 });
    await judgeReply({ reply: "We are on it.", thread: "Contact: News?", texts: "allowed", rules: [], funding: true, run: TEST_RUN, client: funding.client });
    expect(sent(funding.create).system).toMatch(/offer of funding/);
  });
  it("an answer it cannot read is a failure (the caller holds the reply back)", async () => {
    const { client } = fake({ verdict: "pass" });
    await expect(judgeReply({ reply: "Yes.", thread: "Contact: Hi", texts: "allowed", rules: [], funding: false, run: TEST_RUN, client })).rejects.toMatchObject({ code: "AI_BAD_OUTPUT" });
  });
});

describe("B2 standing rules", () => {
  it("a rule is one line of at most 200 characters, 30 a client", () => {
    expect([RULE_MAX, RULES_MAX]).toEqual([200, 30]);
    expect(ruleProblem("Call it a visit, never an appointment.")).toBeNull();
    expect(ruleProblem("   ")).toBe("Write the rule.");
    expect(ruleProblem("a".repeat(201))).toBe("Use 200 characters or fewer.");
    expect(ruleProblem("Line one\nline two")).toBe("Keep the rule on one line.");
  });
  it("passes the claim-word and tool-word checks before it can be saved", () => {
    expect(ruleProblem("Say the AI wrote it.")).toBe("A rule cannot name AI or a tool, or promise a result. Reword it.");
    expect(ruleProblem("Promise them guaranteed results.")).toBe("A rule cannot name AI or a tool, or promise a result. Reword it.");
    expect(ruleProblem("Tell them we use ChatGPT.")).toBe("A rule cannot name AI or a tool, or promise a result. Reword it.");
    expect(ruleProblem("Mention we switched from HubSpot.")).toBe("A rule cannot name a software vendor. Reword it.");
    expect(ruleProblem("Say our visit is $89.")).toBe("A rule cannot hold an amount of money. Reword it.");
    expect(ruleProblem("Send them to example.com.")).toBe("A rule cannot hold a link, an email address or a phone number.");
    // the business's own name is not a tool word
    expect(ruleProblem("Always sign as Gemini Hair Studio.", "Gemini Hair Studio")).toBeNull();
  });
  it("drafts one line from a person's edit, which they can change", () => {
    expect(draftRule("We can come Thursday.", "We can come Thursday morning.")).toBe('Write "Thursday morning." instead of "Thursday."');
    expect(draftRule("Thanks!", "Thanks! Please have the gate open.")).toBe('Also say "Please have the gate open."');
    expect(draftRule("Sure, we can do that. Our techs are the best!", "Sure, we can do that.")).toBe('Do not say "Our techs are the best!"');
    expect(draftRule("Same words.", "  Same   words. ")).toBeNull();
    // fix round 1 (correctness I2): more than 6 words on a side is a rewrite, never copied: an empty box
    expect(draftRule("Hi.", `Hi. ${"Please keep the dog inside while the technician works on the unit. ".repeat(6)}`)).toBe("");
    const long = draftRule("Hi.", `Hi. ${Array.from({ length: 6 }, (_, i) => `Pleasekeepthedoginsidewhileweworkonit${i}`).join(" ")}`);
    expect(long!.length).toBeLessThanOrEqual(RULE_MAX);
    expect(long).toMatch(/^Also say "Pleasekeepthedoginside.*\.\.\."$/);
    expect(draftRule('He said "hi".', 'He said "hello".')).toBe(`Write "'hello'." instead of "'hi'."`);
  });
});

describe("B11 after-call fields", () => {
  it("each is checked against its list; anything else is dropped, never guessed", () => {
    expect(Object.keys(CALL_INTENTS)).toEqual(["book", "change_booking", "quote", "apply", "question", "problem", "billing", "sales", "other"]);
    expect(CALL_URGENCIES).toEqual(["low", "normal", "urgent"]);
    expect(callFields({ intent: "book", urgency: "urgent", follow_up: true })).toEqual({ intent: "book", urgency: "urgent", follow_up: true });
    expect(callFields({ intent: "Book", urgency: "URGENT", follow_up: "yes" })).toEqual({ intent: null, urgency: null, follow_up: null });
    expect(callFields({ intent: "emergency", urgency: "high", follow_up: 1 })).toEqual({ intent: null, urgency: null, follow_up: null });
    expect(callFields(null)).toEqual({ intent: null, urgency: null, follow_up: null });
  });
  it("the call summary asks for them and returns them checked, beside its three lines", async () => {
    const lines = { wanted: "A visit for the AC.", agreed: "Nothing agreed.", next_step: "Call back today." };
    const good = fake({ ...lines, intent: "book", urgency: "urgent", follow_up: true });
    const out = await runAiStep({ kind: "call", input: { "call.transcript": "Contact: My AC is out." }, guardrails: [], funding: false, timeZone: "UTC", run: TEST_RUN, client: good.client });
    expect(out.output).toBe("A visit for the AC.\nNothing agreed.\nCall back today.");
    expect(out.call).toEqual({ intent: "book", urgency: "urgent", follow_up: true });
    expect(sent(good.create).system).toMatch(/intent/);
    const bad = fake({ ...lines, intent: "gossip", urgency: "now", follow_up: "maybe" });
    const kept = await runAiStep({ kind: "call", input: { "call.transcript": "Contact: Hi." }, guardrails: [], funding: false, timeZone: "UTC", run: TEST_RUN, client: bad.client });
    expect(kept.output).toBe("A visit for the AC.\nNothing agreed.\nCall back today.");
    expect(kept.call).toEqual({ intent: null, urgency: null, follow_up: null });
  });
});

describe("B11 the monthly results email counts calls by reason and the urgent ones", () => {
  const month = (calls: MonthResults["calls"]): MonthResults => ({
    month: "2026-10-01",
    money: true,
    leads: { total: 0, sources: [] },
    revenue: null,
    recovered: null,
    installments: null,
    done: { messages: 0, messages_one_to_one: 0, texts: 0, text_back: 0, review_replies: 0, review_replies_auto: 0, approvals: 0, appointments: 0 },
    funding: null,
    calls,
  });
  const email = (now: MonthResults["calls"], before: MonthResults["calls"]) =>
    resultsEmail({ clientName: "Harbor Air", agencyName: "Trifecta", packKey: "hvac", month: "2026-10", results: month(now), previous: month(before), link: "https://app.example/r" }).body;
  it("lists each reason the month or the one before has, in the list's order, then the urgent calls", () => {
    const body = email({ intents: { question: 2, book: 5 }, urgent: 3 }, { intents: { billing: 1 }, urgent: 1 });
    expect(body).toContain(["Calls by reason:", "- Book a visit: 5 (0)", "- A question: 2 (0)", "- A bill or payment: 0 (1)", "Urgent calls: 3 (1)", ""].join("\n"));
    expect(claimProblems(body)).toEqual([]);
  });
  it("says nothing about calls in a month without any", () => {
    expect(email({ intents: {}, urgent: 0 }, { intents: {}, urgent: 0 })).not.toContain("Calls by reason");
  });
});

describe("B16 quotes checked against their source", () => {
  it("a quote is found only word for word (case, spacing, curly marks and the ends' punctuation aside)", () => {
    const source = "Contact: Hi, my AC is leaking again and it's warm upstairs.";
    expect(quoteFound("my AC is leaking", source)).toBe(true);
    expect(quoteFound("My  AC is leaking.", source)).toBe(true);
    expect(quoteFound("it’s warm upstairs", source)).toBe(true);
    expect(quoteFound("AC is leak", source)).toBe(false); // part of a word is not the word
    expect(quoteFound("my AC is broken", source)).toBe(false);
    expect(quoteFound("...", source)).toBe(false);
  });
  it("an unverified quote is dropped, never shown", () => {
    const source = "Contact: my AC is leaking";
    expect(verifiedQuotes('Said "my AC is leaking". Asked "can you come today".', source)).toBe('Said "my AC is leaking". Asked.');
    expect(verifiedQuotes("Wants “a visit soon” for the AC.", source)).toBe("Wants for the AC.");
    expect(verifiedQuotes("No quote here.", source)).toBe("No quote here.");
  });
  it("the call summary's lines keep only quotes the transcript holds", async () => {
    const { client } = fake({ wanted: 'Said "my AC is leaking".', agreed: 'They said "we come Friday".', next_step: "No next step.", intent: "problem", urgency: "normal", follow_up: false });
    const out = await runAiStep({ kind: "call", input: { "call.transcript": "Contact: my AC is leaking\nTeam: We can look." }, guardrails: [], funding: false, timeZone: "UTC", run: TEST_RUN, client });
    expect(out.output).toBe('Said "my AC is leaking".\nThey said.\nNo next step.');
  });
});

describe("B16 in the statement reader and the business audit", () => {
  const period = (payees: { payee: string; page: number }[]) => ({
    account_last4: "1234", period_start: "2026-10-01", period_end: "2026-10-31", beginning: null, ending: null, deposits: null, withdrawals: null,
    daily_balances: [], non_sales: [], nsf: [],
    lender_payments: payees.map((p, i) => ({ date: `2026-10-${String(i + 1).padStart(2, "0")}`, cents: 50_000, ...p })),
  });
  it("a payee is read off one printed line: its words in order, a reference or ID number left out between them, never reworded", () => {
    const line = "08/03 ACH DEBIT NORTHWIND MERCHANT CASH ADVANCE ID 4455667788 -450.00 -857.36\n08/04 ACH DEBIT CONTOSO LENDING LOAN PMT -610.00";
    expect(wordsInOrder("NORTHWIND MERCHANT CASH ADVANCE 4455667788", line)).toBe(true);
    expect(wordsInOrder("Northwind Merchant Cash Advance", line)).toBe(true);
    expect(wordsInOrder("NORTHWIND CASH MERCHANT ADVANCE", line)).toBe(false); // out of order
    expect(wordsInOrder("NORTHWIND LENDING", line)).toBe(false); // from two lines
    expect(wordsInOrder("NORTHWIND FUNDING", line)).toBe(false); // a word not printed
    expect(wordsInOrder("  ", line)).toBe(false);
  });
  it("a payee its page holds word for word is kept; one it does not (or a page with no text layer) is dropped, never shown, and flagged", () => {
    const answer = { is_bank_statement: true, unreadable_pages: [], periods: [period([{ payee: "Summit Ridge Capital", page: 1 }, { payee: "Fast Fund Partners", page: 2 }, { payee: "Kapital Now", page: 3 }])] };
    const texts = ["10/01 ACH DEBIT SUMMIT RIDGE CAPITAL 500.00", "10/02 ACH DEBIT FFP LLC 500.00", ""];
    const { answer: kept, flag } = verifyPayees(answer, texts);
    // fix round 1 (correctness I1): a dropped name keeps a hidden key of its own, shown as unnamed
    expect(kept.periods[0]!.lender_payments.map((l) => payeeWords(l.payee))).toEqual(["Summit Ridge Capital", "a lender not named on its page", "a lender not named on its page"]);
    expect(flag).toEqual({
      kind: "payee_unconfirmed",
      page: 2,
      detail:
        "Lender names not found on their page (page 2), so they are not shown. Check the statement. Lender names on page 3 cannot be checked: the page has no text layer (a scan), so the names are not shown. Read them off the statement.",
    });
    expect(verifyPayees({ ...answer, periods: [period([{ payee: "Summit Ridge Capital", page: 1 }])] }, texts).flag).toBeNull();
    expect([payeeWords("Summit Ridge Capital"), payeeWords("")]).toEqual(["Summit Ridge Capital", "a lender not named on its page"]);
  });
  it("an audit answer's quote is its own words, cut at a word", () => {
    const text = `Harbor Air in Allentown is a well reviewed choice for furnace repair. ${"They answer fast and fix most furnaces the same day. ".repeat(4)}`;
    const excerpt = answerExcerpt(text);
    expect(excerpt.length).toBeLessThanOrEqual(200);
    expect(text.startsWith(excerpt)).toBe(true);
    expect(excerpt).toMatch(/\w$/);
    expect(answerExcerpt("Short answer.")).toBe("Short answer.");
  });
});
