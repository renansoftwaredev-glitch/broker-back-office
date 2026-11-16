import { describe, expect, test } from "vitest";
import { heldAfterSave, recordAfterConfirm, recordAfterSave, step2Preferences } from "@/components/funding/apply/held";
import { answerNotes, heldGroups, moneyCents, preferencesToSave, routeStops, rowFocus, startStep } from "@/components/funding/apply/steps";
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
      { name: "Statements and your details", line: "Last 3 months and your address", state: "later" }, // F2-C1 (§6.2)
      { name: "Review and sign", line: "About 2 minutes", state: "later" },
    ]);
    expect(routeStops(2).map((s) => s.line)).toEqual(["Done", "About 5 minutes", "3 questions", "Last 3 months and your address", "About 2 minutes"]);
    expect(routeStops(1)[0]!.state).toBe("current");
  });
});

describe("the step a portal link opens on", () => {
  const none = { answers: {}, detailsDone: false, documents: [] as { status: string }[] };
  const two = { legal_name: "Brightline Plumbing LLC", entity_type: "LLC", industry: "Plumbing", state: "FL", started: "2023-08", monthly_sales_cents: 9_000_000, existing_advances: 1, credit_range: "700-749",
    business_street: "12 Harbor Way", business_city: "Tampa", business_zip: "33602", incorporation_state: "FL", annual_sales_cents: 108_000_000, property_type: "Rent", seasonal: false };
  const home = { home_street: "8 Palm Court", home_city: "Tampa", home_state: "FL", home_zip: "33606" };
  const three = { amount_cents: 6_000_000, use_of_funds: "A second van" };

  test("Your business until its answers are on the file", () => {
    expect(startStep(none)).toBe(2);
    expect(startStep({ ...none, answers: { ...two, credit_range: null } })).toBe(2);
    // F2-C1: a file from before v19 opens on Your business for the new questions
    for (const key of ["business_street", "business_city", "business_zip", "incorporation_state", "annual_sales_cents", "property_type", "seasonal"]) {
      expect(startStep({ ...none, answers: { ...two, [key]: null } }), key).toBe(2);
    }
  });
  test("then What you need, then Bank statements, then Review and sign once the numbers are in and every document reached us", () => {
    expect(startStep({ ...none, answers: two })).toBe(3);
    expect(startStep({ ...none, answers: { ...two, ...three } })).toBe(4);
    expect(startStep({ answers: { ...two, ...three }, detailsDone: true, documents: [{ status: "received" }, { status: "needed" }] })).toBe(4);
    expect(startStep({ answers: { ...two, ...three }, detailsDone: false, documents: [{ status: "received" }] })).toBe(4);
    expect(startStep({ answers: { ...two, ...three, ...home }, detailsDone: true, documents: [{ status: "received" }, { status: "accepted" }] })).toBe(5);
    // F2-C1: the home address is part of step 4
    expect(startStep({ answers: { ...two, ...three, ...home, home_zip: null }, detailsDone: true, documents: [{ status: "accepted" }] })).toBe(4);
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
      { key: "marketing", words: INTAKE_WORDS.marketing, since: "2026-11-08T10:00:00Z", channels: ["email", "voice"] },
      { key: "texts", words: INTAKE_WORDS.texts, since: "2026-11-08T10:00:01Z", channels: ["sms"] },
    ]);
    expect(groups[1]!.words).toContain("Message and data rates may apply. Reply STOP to stop. Not required to apply.");
  });
  test("a voice row left alone after an email answer is still the marketing box", () => {
    expect(heldGroups([{ channel: "voice", purpose: "marketing", since: "2026-11-08T10:00:00Z" }]).map((g) => g.key)).toEqual(["marketing"]);
    expect(heldGroups([])).toEqual([]);
  });
});

describe("what a preferences save sends while boxes are held (C452: null leaves a question as it is)", () => {
  const groups = heldGroups([
    { channel: "email", purpose: "marketing", since: "2026-11-08T10:00:00Z" },
    { channel: "sms", purpose: "transactional", since: "2026-11-08T10:00:00Z" },
  ]);
  test("a held box says yes while ticked and no once unticked; a question with no held box keeps its other answer", () => {
    expect(preferencesToSave(groups, new Set(["marketing"]), { emailMarketing: false, texts: true })).toEqual({ emailMarketing: true, texts: false });
    expect(preferencesToSave(groups.slice(0, 1), new Set<"marketing" | "texts">(), { emailMarketing: true, texts: true })).toEqual({ emailMarketing: false, texts: true });
    expect(preferencesToSave([], new Set<"marketing" | "texts">(), { emailMarketing: true, texts: false })).toEqual({ emailMarketing: true, texts: false });
  });
  // Task F1-10, C452 (EN710 N2): step 2 asks only its held boxes, so a question the applicant did not touch goes as null, and an opt-out
  // made elsewhere while the page was open (an unsubscribe link, staff on the consent card) stands
  test("step 2: a question with no held box goes as null, never as an answer from page load", () => {
    expect(step2Preferences(groups.slice(0, 1), new Set<"marketing" | "texts">())).toEqual({ emailMarketing: false, texts: null });
    expect(step2Preferences(groups.slice(1), new Set<"marketing" | "texts">(["texts"]))).toEqual({ emailMarketing: null, texts: true });
    expect(step2Preferences(groups, new Set<"marketing" | "texts">(["marketing"]))).toEqual({ emailMarketing: true, texts: false });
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

// Fix round 1 (EN707, review I1 and M3): what is on record moves with each save the applicant makes on the page, so step 2 never states an
// answer from page load again; and a box a save has written is no longer held
describe("what is on record, and what is still held, after each save on the page", () => {
  const both = heldGroups([
    { channel: "email", purpose: "marketing", since: "2026-11-08T10:00:00Z" },
    { channel: "voice", purpose: "marketing", since: "2026-11-08T10:00:00Z" },
    { channel: "sms", purpose: "transactional", since: "2026-11-08T10:00:00Z" },
  ]);

  test("a preferences save leaves on record exactly what it sent; a question sent as null stays as it was (C452)", () => {
    expect(recordAfterSave({ emailMarketing: true, texts: false }, { emailMarketing: null, texts: null })).toEqual({ emailMarketing: "granted", texts: "revoked" });
    expect(recordAfterSave({ emailMarketing: false, texts: true }, { emailMarketing: "granted", texts: null })).toEqual({ emailMarketing: "revoked", texts: "granted" });
    expect(recordAfterSave({ emailMarketing: false, texts: null }, { emailMarketing: "granted", texts: "revoked" })).toEqual({ emailMarketing: "revoked", texts: "revoked" });
    expect(recordAfterSave({ emailMarketing: null, texts: null }, { emailMarketing: "granted", texts: null })).toEqual({ emailMarketing: "granted", texts: null });
  });

  test("step 2 confirms the boxes still ticked: each is granted on record; the rest stay as they were", () => {
    expect(recordAfterConfirm({ emailMarketing: null, texts: "revoked" }, both.slice(0, 1))).toEqual({ emailMarketing: "granted", texts: "revoked" });
    expect(recordAfterConfirm({ emailMarketing: "revoked", texts: null }, both.slice(1))).toEqual({ emailMarketing: "revoked", texts: "granted" });
    expect(recordAfterConfirm({ emailMarketing: null, texts: null }, [])).toEqual({ emailMarketing: null, texts: null });
  });

  test("M3: a save writes the texts box and the marketing box's email row either way; only a ticked marketing box's voice row stays held", () => {
    expect(heldAfterSave(both, new Set(["marketing", "texts"]))).toEqual([{ ...both[0]!, channels: ["voice"] }]);
    expect(heldAfterSave(both, new Set(["texts"]))).toEqual([]);
    expect(heldAfterSave(both.slice(1), new Set(["texts"]))).toEqual([]);
    expect(heldAfterSave([{ ...both[0]!, channels: ["email"] }], new Set(["marketing"]))).toEqual([]);
  });

  test("I1, C452: after a footer No to texts, step 2 unticking the marketing box leaves texts as it is, never the Yes on record at page load", () => {
    const atLoad = { emailMarketing: null, texts: "granted" } as const; // an earlier choice: the texts box is no longer held
    const held = both.slice(0, 1);
    const footer = preferencesToSave(held, new Set(["marketing"]), { emailMarketing: false, texts: false }); // the footer: texts No
    const record = recordAfterSave(footer, atLoad);
    const step2 = step2Preferences(heldAfterSave(held, new Set(["marketing"])), new Set()); // marketing unticked
    expect(step2).toEqual({ emailMarketing: false, texts: null });
    expect(recordAfterSave(step2, record)).toEqual({ emailMarketing: "revoked", texts: "revoked" });
  });
});

// EN897 M5: the rows of loans or advances and of other owners: a new row takes focus on its first field; a removed row hands focus to the row
// before it, or to the Add button when it was the first
describe("EN897 M5: focus after a row is added or removed", () => {
  test("a new row: its own key", () => {
    expect(rowFocus([0], [0, 1])).toBe(1);
    expect(rowFocus([], [3])).toBe(3);
  });
  test("a removed row: the row before it, else the Add button", () => {
    expect(rowFocus([0, 1, 2], [0, 2])).toBe(0);
    expect(rowFocus([0, 1, 2], [0, 1])).toBe(1);
    expect(rowFocus([4, 5], [5])).toBe("add");
    expect(rowFocus([4], [])).toBe("add");
  });
  test("nothing changed (the first render, or the same rows): nothing moves", () => {
    expect(rowFocus([0, 1], [0, 1])).toBeNull();
  });
});
