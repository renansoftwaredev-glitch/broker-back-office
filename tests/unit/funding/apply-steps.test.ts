import { describe, expect, test } from "vitest";
import { answerNotes, heldGroups, moneyCents, preferencesToSave, routeStops, startStep } from "@/components/funding/apply/steps";
import { INTAKE_WORDS, type IntakeSummary } from "@/lib/funding/intake";

// The online application's pure pieces (Task F1-4, funding spec §11.3, §11.4, §17.4, C419, EN673 (4)): the side route's states, the step a
// portal link opens on, the notes under the answers they concern, the boxes held from step 1, what a preferences save sends while boxes
// are held, and money typed in dollars.

const SUMMARY: IntakeSummary = {
  lenders: 3,
  minMonths: 6,
  maxMinMonths: 24,
  minMonthlyRevenueCents: 1_000_000,
  minScore: 550,
  minMaxPositions: 0,
  excludedStates: ["ND"],
  excludedIndustries: ["Cannabis"],
};
const TODAY = new Date("2026-11-08T12:00:00Z");

describe("the side route (§17.4): About you · Your business · What you need · Bank statements · Review and sign", () => {
  test("steps behind the current one are done, the current one is current, the rest are later; each with §17.4's hint", () => {
    expect(routeStops(3)).toEqual([
      { name: "About you", line: "Done", state: "done" },
      { name: "Your business", line: "Done", state: "done" },
      { name: "What you need", line: "3 questions", state: "current" },
      { name: "Bank statements", line: "Last 3 months", state: "later" },
      { name: "Review and sign", line: "About 2 minutes", state: "later" },
    ]);
    expect(routeStops(2).map((s) => s.line)).toEqual(["Done", "6 questions", "3 questions", "Last 3 months", "About 2 minutes"]);
    expect(routeStops(1)[0]!.state).toBe("current");
  });
});

describe("the step a portal link opens on", () => {
  const none = { answers: {}, detailsDone: false, documents: [] as { status: string }[] };
  const two = { legal_name: "Brightline Plumbing LLC", entity_type: "LLC", industry: "Plumbing", state: "FL", started: "2023-08", monthly_sales_cents: 9_000_000, existing_advances: 1, credit_range: "700-749" };
  const three = { amount_cents: 6_000_000, use_of_funds: "A second van" };

  test("Your business until its answers are on the file", () => {
    expect(startStep(none)).toBe(2);
    expect(startStep({ ...none, answers: { ...two, credit_range: null } })).toBe(2);
  });
  test("then What you need, then Bank statements, then Review and sign once the numbers are in and every document reached us", () => {
    expect(startStep({ ...none, answers: two })).toBe(3);
    expect(startStep({ ...none, answers: { ...two, ...three } })).toBe(4);
    expect(startStep({ answers: { ...two, ...three }, detailsDone: true, documents: [{ status: "received" }, { status: "needed" }] })).toBe(4);
    expect(startStep({ answers: { ...two, ...three }, detailsDone: false, documents: [{ status: "received" }] })).toBe(4);
    expect(startStep({ answers: { ...two, ...three }, detailsDone: true, documents: [{ status: "received" }, { status: "accepted" }] })).toBe(5);
  });
});

describe("§11.3: the notes, each under the answer it concerns", () => {
  test("a young business gets the months warning under Started in; an older one the positive note", () => {
    expect(answerNotes(SUMMARY, { started: "2026-09" }, TODAY)).toEqual({
      started: [{ kind: "warning", text: "The lenders we work with ask for at least 6 months in business. You can still apply, and we will tell you what you can do next." }],
    });
    expect(answerNotes(SUMMARY, { started: "2023-09" }, TODAY)).toEqual({ started: [{ kind: "note", text: "3 years 2 months. Every lender we work with takes businesses this age." }] });
  });
  test("sales, open advances and the credit range each get their own note, and nothing else", () => {
    const notes = answerNotes(SUMMARY, { started: "2020-01", monthly_sales_cents: 500_000, existing_advances: 1, credit_range: "Under 550", state: "FL", industry: "Plumbing" }, TODAY);
    expect(Object.keys(notes).sort()).toEqual(["credit_range", "existing_advances", "monthly_sales_cents", "started"]);
    expect(notes.monthly_sales_cents).toEqual([{ kind: "warning", text: "The lenders we work with ask for at least $10,000 a month in sales. You can still apply, and we will tell you what you can do next." }]);
    expect(notes.existing_advances).toEqual([{ kind: "warning", text: "That is common. Some lenders only take businesses with none, so we leave them out." }]);
    expect(notes.credit_range).toEqual([{ kind: "warning", text: "The lenders we work with ask for a score of at least 550." }]);
  });
  test("a state or industry every lender leaves out is noted under that answer only", () => {
    const words = "We may not be able to place funding for this kind of business right now. You can still apply.";
    expect(answerNotes(SUMMARY, { state: "ND", industry: "Plumbing" }, TODAY)).toEqual({ state: [{ kind: "warning", text: words }] });
    expect(answerNotes(SUMMARY, { state: "FL", industry: "cannabis" }, TODAY)).toEqual({ industry: [{ kind: "warning", text: words }] });
  });
  test("no summary (no lender with an agreement, or the lender hub off): no notes", () => {
    expect(answerNotes(null, { started: "2026-09", monthly_sales_cents: 1 }, TODAY)).toEqual({});
  });
});

describe("C419, EN673 (4): the boxes held from step 1", () => {
  test("the email and voice marketing rows are step 1's one box; the text row its own, in §10's opt-in words", () => {
    const groups = heldGroups([
      { channel: "email", purpose: "marketing", since: "2026-11-08T10:00:00Z" },
      { channel: "voice", purpose: "marketing", since: "2026-11-08T10:00:00Z" },
      { channel: "sms", purpose: "transactional", since: "2026-11-08T10:00:01Z" },
    ]);
    expect(groups).toEqual([
      { key: "marketing", words: INTAKE_WORDS.marketing, since: "2026-11-08T10:00:00Z" },
      { key: "texts", words: INTAKE_WORDS.texts, since: "2026-11-08T10:00:01Z" },
    ]);
    expect(groups[1]!.words).toContain("Message and data rates may apply. Reply STOP to stop. Not required to apply.");
  });
  test("a voice row left alone after an email answer is still the marketing box", () => {
    expect(heldGroups([{ channel: "voice", purpose: "marketing", since: "2026-11-08T10:00:00Z" }]).map((g) => g.key)).toEqual(["marketing"]);
    expect(heldGroups([])).toEqual([]);
  });
});

describe("what a preferences save sends while boxes are held (link_preferences_set takes both answers)", () => {
  const groups = heldGroups([
    { channel: "email", purpose: "marketing", since: "2026-11-08T10:00:00Z" },
    { channel: "sms", purpose: "transactional", since: "2026-11-08T10:00:00Z" },
  ]);
  test("a held box says yes while ticked and no once unticked; a question with no held box keeps its other answer", () => {
    expect(preferencesToSave(groups, new Set(["marketing"]), { emailMarketing: false, texts: true })).toEqual({ emailMarketing: true, texts: false });
    expect(preferencesToSave(groups.slice(0, 1), new Set<"marketing" | "texts">(), { emailMarketing: true, texts: true })).toEqual({ emailMarketing: false, texts: true });
    expect(preferencesToSave([], new Set<"marketing" | "texts">(), { emailMarketing: true, texts: false })).toEqual({ emailMarketing: true, texts: false });
  });
});

describe("money typed in dollars", () => {
  test("dollar signs, commas and cents are read; anything else is not an amount", () => {
    expect(moneyCents("$90,000")).toBe(9_000_000);
    expect(moneyCents(" 1,250.5 ")).toBe(125_050);
    expect(moneyCents("60000")).toBe(6_000_000);
    for (const bad of ["", "abc", "1.234", "-5", "$"]) expect(moneyCents(bad), bad).toBeNull();
  });
});
