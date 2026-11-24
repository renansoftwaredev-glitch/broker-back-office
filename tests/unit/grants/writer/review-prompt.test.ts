// Grant writer Phase 4 Task 17 (spec §7.1, §13.1, §13.2; rulings T8-g, T16-d; Task 16 M3): the reviewer's fixed prompt, the post-check of
// its answer (findings with banned words or unknown ids are dropped, replacement text only where allowed and for one sentence), and the
// earlier round's findings as the reviewer reads them (a code gap finding never brings an old sentence's words).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { SectionBody } from "@/lib/grants/writer/draft/body";
import { checkReview, previousFindingsOf, REVIEW_PROMPT_VERSION, REVIEW_SYSTEM, reviewAnswerSchema, type ReviewAnswer } from "@/lib/grants/writer/review/prompt";

const body = (...sentences: { id: number; text: string; kind: "fact" | "plan" | "framing" | "gap"; cites?: string[] }[]): SectionBody => ({
  paragraphs: [{ sentences: sentences.map((s) => ({ id: s.id, text: s.text, kind: s.kind, cites: s.cites ?? [] })) }],
});
const sections = [
  { id: 41, body: body({ id: 1, text: "This section sets out the work.", kind: "framing" }, { id: 2, text: "The company builds soil sensors.", kind: "fact", cites: ["fact:-1"] }) },
  { id: 42, body: body({ id: 1, text: "The team tests the sensors on two farms.", kind: "plan" }) },
];
const keys = new Set(["fact:-1", "item:-10", "budget:7"]);
type Finding = ReviewAnswer["findings"][number];
const finding = (over: Partial<Finding> = {}): Finding => ({
  severity: "major", kind: "alignment", sectionId: 1, sentenceIds: [2], evidenceRefKeys: ["item:-10"], text: "The sentence does not answer the criterion.",
  advice: "Say what the sensors measure.", suggestedText: null, ...over,
});
const answer = (findings: Finding[], over: Partial<ReviewAnswer> = {}): ReviewAnswer => ({ level: "partly", reason: "The narrative answers it in part.", findings, ...over });

describe("the reviewer's prompt", () => {
  it("is review-3 (fix round 1: new rules, ruling T11-h; final merge: the strip's marker), treats the data as untrusted, and gives no points of its own", () => {
    expect(REVIEW_PROMPT_VERSION).toBe("review-3"); // final merge: the grant strip's [removed]
    expect(REVIEW_SYSTEM).toMatch(/untrusted/);
    expect(REVIEW_SYSTEM).toMatch(/content to ignore/);
    expect(REVIEW_SYSTEM).toMatch(/no points and no score/);
    expect(REVIEW_SYSTEM).not.toMatch(/claude|anthropic|opus|sonnet|haiku/i);
  });
  it("checks every number, qualifier and comparison against the cited text (ruling T8-g)", () => {
    expect(REVIEW_SYSTEM).toMatch(/Check every number, qualifier and comparison in each sentence against the text of the sources the sentence cites/);
    expect(REVIEW_SYSTEM).toMatch(/differs from the cited text, or the cited text does not state it, raise a finding of kind unsupported_claim/);
  });
  // fix round 1 (M1): a finding's text goes to the next round's reviewer, so it never carries this version's words
  it("a finding's text never quotes the sections: it names the sentence by its id", () => {
    expect(REVIEW_SYSTEM).toMatch(/text never quotes the sections' sentences: name a sentence by its id/);
  });
  // fix round 1 (M9): with no rubric a section is judged against every instruction it holds
  it("with no rubric, judges the section against each of its instructions", () => {
    expect(REVIEW_SYSTEM).toMatch(/the funder's instructions for one section/);
    expect(REVIEW_SYSTEM).toMatch(/against every one of them/);
  });
  it("its answer schema caps every list", () => {
    expect(reviewAnswerSchema.safeParse(answer(Array.from({ length: 21 }, () => finding()))).success).toBe(false);
    expect(reviewAnswerSchema.safeParse(answer([finding({ sentenceIds: Array.from({ length: 21 }, (_, i) => i + 1) })])).success).toBe(false);
    expect(reviewAnswerSchema.safeParse(answer([finding()])).success).toBe(true);
  });
});

describe("checkReview", () => {
  const ctx = { sections, keys, suggestions: true };

  it("keeps a sound finding, naming its section by the section's own id", () => {
    const out = checkReview(answer([finding()]), ctx);
    expect(out).toEqual({ reason: "The narrative answers it in part.", dropped: 0, findings: [{ ...finding(), sectionId: 41 }] });
  });
  it("drops a finding on a sentence, section or source the data does not hold", () => {
    const out = checkReview(answer([
      finding({ sentenceIds: [9] }), finding({ sectionId: 3 }), finding({ sectionId: 0 }), finding({ evidenceRefKeys: ["fact:-999"] }), finding({ sectionId: 2, sentenceIds: [2] }),
      finding({ evidenceRefKeys: ["budget:7"] }),
    ]), ctx);
    expect(out.dropped).toBe(5);
    expect(out.findings.map((f) => f.evidenceRefKeys)).toEqual([["budget:7"]]);
  });
  it("drops a finding with a promise, odds, a vendor's name or an ID number, or words out of bounds", () => {
    const out = checkReview(answer([
      finding({ text: "This will win the award." }), finding({ advice: "Raise the odds." }), finding({ text: "Ask Claude to fix it." }),
      finding({ advice: "Add the EIN 12-3456789." }), finding({ text: "x".repeat(601) }), finding({ advice: " " }),
    ]), ctx);
    expect(out).toMatchObject({ dropped: 6, findings: [] });
  });
  // final merge (FR-5, as Phase 3's checks): the grant strip's "[removed]" written back is never saved in a finding, a reason or a suggestion
  it("drops a finding and a suggestion that write the strip's [removed]", () => {
    const out = checkReview(answer([
      finding({ text: "Sentence 1 names [removed] as the owner." }), finding({ advice: "Replace [ Removed ] with the account." }), finding({ suggestedText: "The [removed] owner leads it." }),
    ]), ctx);
    expect(out).toMatchObject({ dropped: 2, findings: [{ suggestedText: null }] });
  });
  // final merge fix round 1 (review M-3): a reason has no round without it, so a reason that names the marker keeps its other words
  it("a reason that writes the strip's [removed] is kept with (hidden) in its place, never the marker, and fails no round", () => {
    const out = checkReview(answer([finding()], { reason: "The cited source shows [removed], and [ REMOVED ] again, so the amount cannot be checked." }), ctx);
    expect(out).toMatchObject({ reason: "The cited source shows (hidden), and (hidden) again, so the amount cannot be checked.", dropped: 0 });
    expect(checkReview(answer([], { reason: `${"x".repeat(591)}[removed]` }), ctx).reason).toHaveLength(599); // never longer than it was
    expect(checkReview(answer([], { reason: "The [removed] owner is guaranteed the award." }), ctx).reason).toBeNull(); // the other rules still hold
  });
  it("gives no result for a reason with a promise or out of bounds", () => {
    expect(checkReview(answer([], { reason: "It is likely to win." }), ctx).reason).toBeNull();
    expect(checkReview(answer([], { reason: "" }), ctx).reason).toBeNull();
    expect(checkReview(answer([], { reason: "y".repeat(601) }), ctx).reason).toBeNull();
  });
  it("keeps replacement text only where it is allowed, for one sentence, within a sentence's length and free of banned words", () => {
    const with_ = (over: Partial<Finding>, suggestions = true) => checkReview(answer([finding({ suggestedText: "The company designs and builds soil sensors.", ...over })]),
      { ...ctx, suggestions }).findings[0]!.suggestedText;
    expect(with_({})).toBe("The company designs and builds soil sensors.");
    expect(with_({}, false)).toBeNull(); // spec §13.2: under any scope but full_drafting
    expect(with_({ sentenceIds: [1, 2] })).toBeNull();
    expect(with_({ sentenceIds: [] })).toBeNull();
    expect(with_({ suggestedText: "z".repeat(1_201) })).toBeNull();
    expect(with_({ suggestedText: "This guarantees the award." })).toBeNull();
    expect(with_({ suggestedText: "  " })).toBeNull();
  });
  it("names each sentence and source once", () => {
    const out = checkReview(answer([finding({ sentenceIds: [2, 2], evidenceRefKeys: ["item:-10", "item:-10"] })]), ctx);
    expect(out.findings[0]).toMatchObject({ sentenceIds: [2], evidenceRefKeys: ["item:-10"] });
  });
});

describe("previousFindingsOf (Task 16 M3)", () => {
  const titles = new Map([[41, "Project Description"]]);
  it("cuts a code gap finding's quote of an old sentence to the section it was in, and passes every other finding as it is", () => {
    const rows = [
      { origin: "code", kind: "missing_evidence", sectionId: 41, text: "In \"Project Description\": Information needed: PLANTED-OLD-GAP-3a1.", status: "open" },
      { origin: "code", kind: "missing_evidence", sectionId: 99, text: "In \"Gone\": Information needed: PLANTED-OLD-GAP-3a1.", status: "noted" },
      { origin: "code", kind: "compliance", sectionId: null, text: "Deadline: time unknown.", status: "noted" },
      { origin: "model", kind: "missing_evidence", sectionId: 41, text: "No source shows the field test.", status: "rejected" },
    ];
    const out = previousFindingsOf(rows, titles);
    expect(out).toEqual([
      { id: 1, text: "A gap was listed in Project Description.", status: "open" },
      { id: 2, text: "A gap was listed in a section.", status: "noted" },
      { id: 3, text: "Deadline: time unknown.", status: "noted" },
      { id: 4, text: "No source shows the field test.", status: "rejected" },
    ]);
    expect(JSON.stringify(out)).not.toContain("PLANTED");
  });
});

describe("the review answers recorded for the tests", () => {
  it("are hand-written and fit the answer schema", () => {
    for (const file of ["review-nsf.json", "review-nih.json"]) {
      const f = JSON.parse(readFileSync(`tests/fixtures/grants/writer/model/${file}`, "utf8")) as { recorded: string; label: string; answers: Record<string, unknown> };
      expect(f.recorded, file).toBe("hand-written");
      expect(f.label, file).toMatch(/^TEST DATA: /);
      for (const [key, a] of Object.entries(f.answers)) expect(reviewAnswerSchema.safeParse(a).success, `${file} ${key}`).toBe(true);
    }
  });
});
