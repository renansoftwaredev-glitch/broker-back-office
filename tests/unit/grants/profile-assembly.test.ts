// Phase 3 Task 24 (spec §4.4, §6.4, §8, §9.5; task-24-carries.md): a profile assembled from the kept extract items, the computed award
// patterns and the checked analysis. Pure: no database, no model.
import { describe, expect, it } from "vitest";
import { type ComputedPattern, type PatternValue, patternSentence } from "@/lib/grants/awards/patterns";
import type { ExtractedItem } from "@/lib/grants/jobs/extract-section";
import { bannedWords, type InferItem } from "@/lib/grants/research/claims";
import { analysisRefs, assembleProfile, checkAnalysis, criteriaPoints, keepWording, mergeDuplicates, publishedMissing } from "@/lib/grants/research/profile";

const item = (over: Partial<ExtractedItem>): ExtractedItem => ({
  section_id: 10, part: "eligibility", text: "Counties, cities and tribes may apply.", quote: "Counties, cities and tribes may apply.", value: null,
  char_start: 100, char_end: 138, page: 1, occurrences: 1, support: "code_model", ...over,
});
const ELIGIBILITY = item({});
const BUDGET = item({ part: "budget_rule", text: "Awards run up to $500,000 for two years.", quote: "Awards run up to $500,000 for a period of two years.", char_start: 200, char_end: 252, support: "code_model" });
const MISSION = item({ part: "mission", text: "The agency supports rural communities.", quote: "The agency supports rural communities across the nation.", char_start: 300, char_end: 356, support: "code" });
const PRIORITY = item({ part: "priority", text: "Water systems are a priority this year.", quote: "Water systems are a priority for the program this year.", char_start: 400, char_end: 455, support: "code" });

const amounts: PatternValue = {
  pattern_kind: "amount_range", query: { listings: ["47.084"], fiscal_years: [2024, 2025], filters: {} }, m: 3, n: 3,
  numbers: { p10_cents: 1_000_000, median_cents: 2_000_000, p90_cents: 3_000_000 }, capped: false,
};
const classes: PatternValue = {
  pattern_kind: "recipient_class_share", query: { listings: ["47.084"], fiscal_years: [2024, 2025], filters: { recipient_class: "small_business" } }, m: 3, n: 2,
  numbers: { no_class: 0, with_class: 3 }, capped: false,
};
const pattern = (value: PatternValue): ComputedPattern => ({ value, award_ids: [7, 8, 9], text: patternSentence(value) });
const PATTERNS = [pattern(amounts), pattern(classes)];
const analysis = (over: Partial<InferItem>): InferItem => ({ claim_type: "reasonable_analysis", part: "eligibility", text: "Only public bodies can apply.", builds_on: [1], confidence: "medium", ...over });

describe("checkAnalysis", () => {
  // ids 1 and 2: published items (official requirements); 3: a pattern; 4: analysis
  const ctx = {
    ids: new Set([1, 2, 3, 4]),
    analysisIds: new Set([4]),
    patternIds: new Set([3]),
    requirementIds: new Set([1, 2]),
    numbers: new Map<number, ReadonlySet<string>>([[1, new Set()], [2, new Set(["500000", "two"])], [3, new Set(["3", "2"])], [4, new Set()]]),
  };
  const kept = (i: InferItem) => checkAnalysis([i], ctx).kept.length === 1;

  it("drops an item that builds on no existing id, or only on analysis", () => {
    expect(kept(analysis({ builds_on: [99] }))).toBe(false);
    expect(kept(analysis({ builds_on: [1, 99] }))).toBe(false);
    expect(kept(analysis({ builds_on: [4] }))).toBe(false);
    expect(kept(analysis({ builds_on: [1, 4] }))).toBe(true);
  });

  it("drops one that builds on a pattern and holds a number or a number word", () => {
    expect(kept(analysis({ text: "Most recipients were small firms.", builds_on: [3] }))).toBe(false);
    expect(kept(analysis({ text: "Recipients were small firms in 3 of the records.", builds_on: [3] }))).toBe(false);
    expect(kept(analysis({ text: "Recipients were often small firms.", builds_on: [3] }))).toBe(true);
  });

  it("drops a preference put in the funder's mouth unless it cites an official requirement", () => {
    expect(kept(analysis({ text: "The funder prefers small firms.", builds_on: [3] }))).toBe(false);
    expect(kept(analysis({ text: "The funder prefers small firms.", builds_on: [1] }))).toBe(true);
    expect(kept(analysis({ text: "The funder looks for public bodies.", builds_on: [3, 1] }))).toBe(true);
  });

  // Task 28b (the 27a carry, E10): favor, favour, prefer and preferred are preference words too
  // fix round 2 (review M-3): favored and favoured too
  it.each(["Reviewers favor small firms.", "Reviewers favour small firms.", "Reviewers prefer small firms.", "Small firms are preferred.", "Small firms are favored.",
    "Small firms are favoured."])(
    "drops %s when it cites only a pattern, and keeps it with an official requirement cited", (text) => {
      expect(kept(analysis({ text, builds_on: [3] }))).toBe(false);
      expect(kept(analysis({ text, builds_on: [1] }))).toBe(true);
    });
  it("a longer word holding one is not a preference word", () => {
    expect(kept(analysis({ text: "Recipients were often small firms, a favorite of rural towns.", builds_on: [3] }))).toBe(true);
  });

  it("drops a number that is in none of the items it cites", () => {
    expect(kept(analysis({ text: "Awards reach $750,000.", builds_on: [2] }))).toBe(false);
    expect(kept(analysis({ text: "Awards reach $500,000.", builds_on: [1] }))).toBe(false); // in item 2, which it does not cite
    expect(kept(analysis({ text: "Awards reach $500,000 over two years.", builds_on: [2] }))).toBe(true);
  });

  it("drops promise and odds words and award wording", () => {
    expect(kept(analysis({ text: "Public bodies have a fair chance.", builds_on: [1] }))).toBe(false);
    expect(kept(analysis({ text: "Public bodies are the usual winners.", builds_on: [1] }))).toBe(false);
  });

  it("drops a blank sentence, which the save would refuse (review M-3)", () => {
    expect(kept(analysis({ text: "   ", builds_on: [1] }))).toBe(false);
  });

  it("counts what it drops and relabels nothing it keeps", () => {
    const missing = analysis({ claim_type: "missing_evidence", text: "The documents read do not define a public body.", builds_on: [1] });
    const good = analysis({ text: "Only public bodies can apply.", builds_on: [1] });
    const bad = analysis({ text: "Public bodies will win.", builds_on: [1] });
    const out = checkAnalysis([missing, bad, good], ctx);
    expect(out.dropped).toBe(1);
    expect(out.kept).toEqual([missing, good]);
    expect(out.kept[0]).toBe(missing); // the same object: never relabelled
  });
});

describe("analysisRefs (carry 3: item ids and pattern ids never collide)", () => {
  it("numbers items and patterns apart, the same for the same inputs in any order", () => {
    const refs = analysisRefs([ELIGIBILITY, BUDGET, MISSION], PATTERNS);
    const itemIds = refs.items.map((r) => r.id);
    const patternIds = refs.patterns.map((r) => r.id);
    expect(new Set([...itemIds, ...patternIds]).size).toBe(5);
    expect(itemIds.some((id) => patternIds.includes(id))).toBe(false);
    expect([...refs.context.patternIds].sort()).toEqual([...patternIds].sort());
    expect([...refs.context.requirementIds].sort()).toEqual([...itemIds].sort());
    const again = analysisRefs([MISSION, BUDGET, ELIGIBILITY], [...PATTERNS].reverse());
    const idOf = (r: { items: { id: number; text: string }[] }, text: string) => r.items.find((i) => i.text === text)!.id;
    expect(idOf(again, BUDGET.text)).toBe(idOf(refs, BUDGET.text));
    expect(again.patterns.find((p) => p.text === PATTERNS[0]!.text)!.id).toBe(refs.patterns.find((p) => p.text === PATTERNS[0]!.text)!.id);
  });

  it("reads a pattern's id as a pattern and an item's id as an item", () => {
    const refs = analysisRefs([ELIGIBILITY], PATTERNS);
    const p = refs.patterns[0]!.id;
    const i = refs.items[0]!.id;
    const text = "Recipients were often small firms, as the funder prefers.";
    expect(checkAnalysis([analysis({ text, builds_on: [p] })], refs.context).kept).toHaveLength(0);
    expect(checkAnalysis([analysis({ text, builds_on: [p, i] })], refs.context).kept).toHaveLength(1);
    expect(checkAnalysis([analysis({ text: "Most public bodies apply.", builds_on: [i] })], refs.context).kept).toHaveLength(0); // "most" is in no item
  });
});

describe("publishedMissing", () => {
  it("writes one code missing-evidence item for each part with nothing published", () => {
    const drafts = publishedMissing([ELIGIBILITY], ["NOFO 24-580", "Program guide"]);
    expect(drafts.find((d) => d.part === "criterion")).toMatchObject({
      origin: "code", claim_type: "missing_evidence", text: "This funder publishes no scoring criteria in the documents read (NOFO 24-580, Program guide).",
      section_id: null, quote: null, support: null, builds_on_positions: [], award_ids: [], confidence: null, value: null,
    });
    const parts = drafts.map((d) => d.part);
    expect(parts).not.toContain("eligibility");
    expect(parts).not.toContain("historical_award"); // patterns are computed, never published
    expect(parts).not.toContain("ai_use_rule"); // its own approved record
    expect(new Set(parts).size).toBe(parts.length);
    for (const d of drafts) {
      expect(d.text.length).toBeLessThanOrEqual(600);
      expect(bannedWords(d.text)).toBeNull(); // carry 4: our own sentences are checked
    }
  });

  it("keeps a sentence within 600 characters however many documents were read", () => {
    const titles = Array.from({ length: 40 }, (_, i) => `A long official document title number ${i} for this funder`);
    for (const d of publishedMissing([], titles)) {
      expect(d.text.length).toBeLessThanOrEqual(600);
      expect(d.text.endsWith(").")).toBe(true);
    }
  });

  it("says a part is unpublished only once every section has been read; before that, not found so far (fix round 1, I-5)", () => {
    const partial = publishedMissing([ELIGIBILITY], ["NOFO 24-580"], { read: 6, total: 8 });
    expect(partial.find((d) => d.part === "criterion")).toMatchObject({ origin: "code", claim_type: "missing_evidence", text: "No scoring criteria found in the sections read so far (6 of 8)." });
    // Task 26 carry 3: each sentence names its part
    expect(partial.find((d) => d.part === "mission")!.text).toBe("No mission statement found in the sections read so far (6 of 8).");
    expect(partial.find((d) => d.part === "budget_rule")!.text).toBe("No budget rules found in the sections read so far (6 of 8).");
    expect(partial.every((d) => !d.text.includes("publishes no"))).toBe(true);
    const whole = publishedMissing([ELIGIBILITY], ["NOFO 24-580"], { read: 8, total: 8 });
    expect(whole.find((d) => d.part === "criterion")!.text).toBe("This funder publishes no scoring criteria in the documents read (NOFO 24-580).");
    const built = assembleProfile({ extracted: [ELIGIBILITY], unclear: [], patterns: [], analysis: [], documents: ["NOFO"], sections: { read: 6, total: 8 } });
    expect(built.items.find((d) => d.part === "criterion")!.text).toBe("No scoring criteria found in the sections read so far (6 of 8).");
  });

  // Task 28b (the 27a carry, E10 P2): a part the model did extract, whose every item the checks dropped, is not called unpublished
  it("says Could not confirm for a part whose every extracted item the checks dropped, and publishes no only for one the model left empty", () => {
    const drafts = publishedMissing([ELIGIBILITY], ["NOFO 24-580"], { read: 8, total: 8 }, { criterion: 2 });
    expect(drafts.find((d) => d.part === "criterion")).toMatchObject({
      origin: "code", claim_type: "missing_evidence", text: "Could not confirm scoring criteria from the documents read. Check the official documents.",
    });
    expect(drafts.find((d) => d.part === "budget_rule")!.text).toBe("This funder publishes no budget rules in the documents read (NOFO 24-580).");
    // before every section is read too: something was found and could not be confirmed
    expect(publishedMissing([], ["NOFO 24-580"], { read: 6, total: 8 }, { mission: 1 }).find((d) => d.part === "mission")!.text)
      .toBe("Could not confirm mission statement from the documents read. Check the official documents.");
    // a part with an item kept has no missing line, whatever else of it was dropped
    expect(publishedMissing([ELIGIBILITY], ["NOFO 24-580"], undefined, { eligibility: 3 }).some((d) => d.part === "eligibility")).toBe(false);
    // assembleProfile passes the section results' counts on
    const built = assembleProfile({ extracted: [ELIGIBILITY], unclear: [], patterns: [], analysis: [], documents: ["NOFO 24-580"], dropped: { criterion: 1 } });
    expect(built.items.find((d) => d.part === "criterion")!.text).toBe("Could not confirm scoring criteria from the documents read. Check the official documents.");
  });
});

describe("mergeDuplicates", () => {
  it("makes one item of a quote found in both windows of a split section (Review Focus 1)", () => {
    const inFirst = item({ section_id: 21, char_start: 29_000, char_end: 29_038 });
    const inSecond = item({ section_id: 22, char_start: 29_000, char_end: 29_038 });
    expect(mergeDuplicates([inFirst, inSecond])).toEqual([inFirst]);
    // another part, or other offsets, is another item
    expect(mergeDuplicates([inFirst, { ...inSecond, part: "restriction" }])).toHaveLength(2);
    expect(mergeDuplicates([inFirst, { ...inSecond, char_end: 29_039 }])).toHaveLength(2);
  });

  it("never folds two items of one answer that quote the same sentence (fix round 1, I-3)", () => {
    const quote = "Nonprofits and for-profit firms with fewer than 500 employees may apply.";
    const kind = item({ section_id: 21, text: "Nonprofits and for-profit firms may apply.", quote, char_start: 500, char_end: 500 + quote.length });
    const size = { ...kind, text: "Applicants have fewer than 500 employees." };
    expect(mergeDuplicates([kind, size])).toEqual([kind, size]);
    // the same two read again in the next window are its overlap copies
    expect(mergeDuplicates([kind, size, { ...kind, section_id: 22 }, { ...size, section_id: 22 }])).toEqual([kind, size]);
  });
});

describe("assembleProfile", () => {
  const refs = analysisRefs([ELIGIBILITY, BUDGET, MISSION, PRIORITY], PATTERNS);
  const idOf = (text: string) => refs.items.find((r) => r.text === text)!.id;
  const built = assembleProfile({
    extracted: [ELIGIBILITY, BUDGET, MISSION, PRIORITY],
    unclear: [],
    patterns: PATTERNS,
    analysis: [
      analysis({ text: "Only public bodies can apply.", builds_on: [idOf(ELIGIBILITY.text)] }),
      analysis({ claim_type: "missing_evidence", part: "budget_rule", text: "The documents read do not say which costs count.", builds_on: [idOf(BUDGET.text), refs.patterns[0]!.id] }),
    ],
    documents: ["NOFO 24-580"],
  });

  it("keeps published and inferred apart: each draft has one origin and its label", () => {
    const labels = built.items.map((d) => `${d.origin}:${d.claim_type}`);
    for (const l of labels) expect(["extract:official_requirement", "code:missing_evidence", "code:historical_pattern", "infer:reasonable_analysis", "infer:missing_evidence"]).toContain(l);
    expect(built.published_count).toBe(4);
    expect(built.inferred_count).toBe(2);
    expect(built.items.filter((d) => d.origin === "extract")).toHaveLength(4);
    expect(built.items.filter((d) => d.origin === "infer")).toHaveLength(2);
    expect(built.items.map((d) => d.position)).toEqual(built.items.map((_, i) => i));
    for (const d of built.items.filter((x) => x.origin === "extract")) expect(d).toMatchObject({ builds_on_positions: [], confidence: null });
    for (const d of built.items.filter((x) => x.origin === "infer")) expect(d).toMatchObject({ section_id: null, quote: null, award_ids: [], support: null });
  });

  it("writes every pattern as code, labelled historical_pattern, with its template sentence and its whole award set", () => {
    const patterns = built.items.filter((d) => d.claim_type === "historical_pattern");
    expect(patterns).toHaveLength(2);
    for (const [i, d] of patterns.entries()) {
      expect(d).toMatchObject({ origin: "code", part: "historical_award", text: patternSentence(PATTERNS[i]!.value), award_ids: [7, 8, 9], n: PATTERNS[i]!.value.n, value: PATTERNS[i]!.value });
    }
  });

  it("points each analysis at the positions of what it builds on", () => {
    const [first, second] = built.items.filter((d) => d.origin === "infer");
    const at = (pred: (d: (typeof built.items)[number]) => boolean) => built.items.find(pred)!.position;
    expect(first!.builds_on_positions).toEqual([at((d) => d.text === ELIGIBILITY.text)]);
    expect(second!.builds_on_positions).toEqual([at((d) => d.text === BUDGET.text), at((d) => d.text === refs.patterns[0]!.text)]);
    expect(first).toMatchObject({ confidence: "medium", claim_type: "reasonable_analysis" });
  });

  it("says the funder publishes no scoring criteria when no criterion was read", () => {
    expect(built.items.find((d) => d.part === "criterion")!.text).toBe("This funder publishes no scoring criteria in the documents read (NOFO 24-580).");
  });

  it("does not say a part is unpublished when its items were found but not confirmed", () => {
    const out = assembleProfile({
      extracted: [ELIGIBILITY], patterns: [], analysis: [], documents: ["NOFO"],
      unclear: [{ part: "criterion", text: "Merit is 40 points.", quote: "Merit review is scored out of 40 points by a panel.", section_id: 10, answer: "unclear" }],
    });
    expect(out.items.some((d) => d.part === "criterion")).toBe(false);
  });

  it("puts mission and priority items on the grant's profile", () => {
    expect(built.items.find((d) => d.part === "mission")).toMatchObject({ origin: "extract", text: MISSION.text, quote: MISSION.quote, support: "code" });
    expect(built.items.find((d) => d.part === "priority")).toMatchObject({ origin: "extract", text: PRIORITY.text });
  });

  it("makes one draft of two items from overlapping windows with the same offsets (Review Focus 1)", () => {
    const out = assembleProfile({ extracted: [item({ section_id: 21 }), item({ section_id: 22 })], unclear: [], patterns: [], analysis: [], documents: ["NOFO"] });
    expect(out.items.filter((d) => d.origin === "extract")).toHaveLength(1);
    expect(out.published_count).toBe(1);
  });

  it("never drops a published item for a promise word in the funder's own text (carry 4)", () => {
    const loan = item({ part: "program_purpose", text: "The program offers a loan guarantee.", quote: "The program offers a loan guarantee to rural lenders.", support: "code" });
    const out = assembleProfile({ extracted: [loan], unclear: [], patterns: [], analysis: [], documents: ["NOFO"] });
    expect(out.items.find((d) => d.origin === "extract")).toMatchObject({ text: loan.text, quote: loan.quote });
  });
});

describe("criteria linked to their parents (carry 2)", () => {
  const criterion = (quote: string, points: number | null, start: number, end: number, section_id = 30) =>
    item({ part: "criterion", text: quote, quote, section_id, char_start: start, char_end: end, value: { points, weight_pct: null, parent_item_id: null, scored: true } });
  const parent = criterion("2. Project design is worth 30 points in total.", 30, 1000, 1047);
  const subA = criterion("2.a The approach is worth 15 points of these.", 15, 1100, 1146);
  const subB = criterion("2.b The team is worth 15 points of these here.", 15, 1150, 1197);
  const other = criterion("3. The budget is worth 20 points in the review.", 20, 1200, 1248);
  const linked = (extracted: ExtractedItem[]) => assembleProfile({ extracted, unclear: [], patterns: [], analysis: [], documents: ["NOFO"] }).items;

  it("a parent of 30 points with two sub-criteria of 15 each totals 30, not 60", () => {
    const drafts = linked([parent, subA, subB]);
    const at = (q: string) => drafts.find((d) => d.quote === q)!;
    expect((at(subA.quote).value as { parent_item_id: number }).parent_item_id).toBe(at(parent.quote).position);
    expect((at(subB.quote).value as { parent_item_id: number }).parent_item_id).toBe(at(parent.quote).position);
    expect((at(parent.quote).value as { parent_item_id: number | null }).parent_item_id).toBeNull();
    expect(criteriaPoints(drafts)).toBe(30);
    expect(criteriaPoints(linked([parent, subA, subB, other]))).toBe(50); // 30 + 20: each top-level criterion once
  });

  it("reads 2 / 2a / 2b, 2 / a. / b. and 2 / (i) / (ii) as a parent and its sub-items: 30, not 60 (fix round 1, I-4)", () => {
    const top = criterion("2 Project design is worth 30 points in total.", 30, 1000, 1046);
    const styles = [
      ["2a The approach is worth 15 points of these.", "2b The team is worth 15 points of these here."],
      ["a. The approach is worth 15 points of these.", "b. The team is worth 15 points of these here."],
      ["(i) The approach is worth 15 points of these.", "(ii) The team is worth 15 points of these here."],
    ];
    for (const [a, b] of styles) {
      const drafts = linked([top, criterion(a!, 15, 1100, 1100 + a!.length), criterion(b!, 15, 1200, 1200 + b!.length)]);
      expect([a, (drafts[1]!.value as { parent_item_id: number }).parent_item_id, (drafts[2]!.value as { parent_item_id: number }).parent_item_id]).toEqual([a, 0, 0]);
      expect([a, criteriaPoints(drafts)]).toEqual([a, 30]);
    }
    // a lettered sub-item belongs to the nearest numbered criterion before it
    const next = criterion("3. The budget is worth 20 points in the review.", 20, 1300, 1348);
    const c = criterion("c. The plan is worth 10 points of the budget's.", 10, 1400, 1447);
    const drafts = linked([top, criterion(styles[1]![0]!, 15, 1100, 1146), next, c]);
    expect((drafts[3]!.value as { parent_item_id: number }).parent_item_id).toBe(2);
    expect(criteriaPoints(drafts)).toBe(50);
  });

  it("does not sum when the structure is unclear (fix round 1, I-4)", () => {
    // a lettered sub-item with no numbered criterion before it
    expect(criteriaPoints(linked([criterion("a. The approach is worth 15 points of these.", 15, 1100, 1146), other]))).toBeNull();
    // two criteria with points, one of them with no number to place it
    expect(criteriaPoints(linked([criterion("Merit review is worth 40 points in this program.", 40, 900, 948), other]))).toBeNull();
    // a parent with no points of its own whose sub-items state some
    const bare = item({ ...parent, value: { points: null, weight_pct: null, parent_item_id: null, scored: true } });
    expect(criteriaPoints(linked([bare, subA, subB]))).toBeNull();
  });

  it("strips a link the model wrote: only code sets one (fix round 1, I-1)", () => {
    const modelLinked = item({ ...subA, quote: "The approach is worth 15 points of these.", value: { points: 15, weight_pct: null, parent_item_id: 2, scored: true } });
    const guidance = item({ part: "reviewer_guidance", text: "Reviewers read the plan.", quote: "Reviewers will read the design plan closely here.", section_id: 30, char_start: 3000, char_end: 3049, value: { criterion_item_id: 0 }, support: "code" });
    const drafts = linked([parent, modelLinked, guidance]);
    expect(drafts[1]!.value).toEqual({ points: 15, weight_pct: null, parent_item_id: null, scored: true });
    expect(drafts[2]!.value).toEqual({ criterion_item_id: null });
  });

  it("links a sub-criterion whose quote sits inside its parent's quote", () => {
    const outer = criterion("Merit review is worth 40 points: the approach is worth 25 points; the team is worth 15 points.", 40, 2000, 2093);
    const inner = criterion("the approach is worth 25 points", 25, 2033, 2064);
    const drafts = linked([outer, inner]);
    expect((drafts[1]!.value as { parent_item_id: number }).parent_item_id).toBe(drafts[0]!.position);
    expect(criteriaPoints(drafts)).toBe(40);
  });

  it("never links two criteria to each other", () => {
    const outer = criterion("2.a The approach covers this: 2. Design is worth 30 points overall.", 30, 4000, 4067);
    const inner = criterion("2. Design is worth 30 points overall", 30, 4030, 4066);
    const drafts = linked([outer, inner]);
    expect((drafts[1]!.value as { parent_item_id: number }).parent_item_id).toBe(drafts[0]!.position); // inside its quote
    expect((drafts[0]!.value as { parent_item_id: number | null }).parent_item_id).toBeNull(); // "2" is inside "2.a" here, so not its parent
  });

  it("leaves the link null and sums nothing when code cannot tell the parent", () => {
    const drafts = linked([subA, other]); // "2.a" with no "2" read
    expect((drafts[0]!.value as { parent_item_id: number | null }).parent_item_id).toBeNull();
    expect(criteriaPoints(drafts)).toBeNull();
    // a parent in another section is not linked either
    const apart = linked([parent, criterion(subA.quote, 15, 1100, 1146, 31)]);
    expect((apart[1]!.value as { parent_item_id: number | null }).parent_item_id).toBeNull();
    expect(criteriaPoints(apart)).toBeNull();
  });

  // FR-7 (WL2, EPA-OLEM-OBLR-26-02): the notice's windows 677 to 679 are sections of one document; its rubric came out flat
  describe("across the windows of one document (WL2)", () => {
    const at = (quote: string, points: number, start: number, section_id: number) => criterion(quote, points, start, start + quote.length, section_id);
    const two = at("2. COMMUNITY NEED AND COMMUNITY ENGAGEMENT 35 Points", 35, 89_391, 677);
    const twoD = at("2.d. Disaster Preparedness (5 points)", 5, 93_244, 677);
    const twoDLong = at("2.d. Disaster Preparedness (5 points) Applicants should: The extent to which the proposed project will improve local resilience.", 5, 93_244, 678);
    const twoE = at("2.e. Project Involvement (5 points) Applicants should: Identify the local organizations.", 5, 95_315, 678);
    const four = at("4. PROGRAMMATIC CAPABILITY AND PAST PERFORMANCE 35 Points", 35, 109_231, 678);
    const fourE = at("4.e. Currently Has or Previously Received an EPA Brownfields Grant That Closed in 2016 or Later (15 points)", 15, 114_075, 679);
    const compliance = at("(2) Compliance with Grant Requirements (10 points)", 10, 115_819, 679);
    const fourF = at("4.f. Has Not Received an EPA Brownfields Grant but has Received Other Federal or Non-Federal Financial Assistance (15 points)", 15, 118_470, 679);
    const sectionDocs = new Map([[677, 505], [678, 505], [679, 505], [31, 506]]);
    const nested = (extracted: ExtractedItem[]) => assembleProfile({ extracted, unclear: [], patterns: [], analysis: [], documents: ["NOFO"], sectionDocs }).items;
    const parentOf = (drafts: ReturnType<typeof nested>, quote: string) => {
      const p = (drafts.find((d) => d.quote === quote)!.value as { parent_item_id: number | null }).parent_item_id;
      return p === null ? null : drafts[p]!.quote;
    };

    it("nests each sub-criterion under the parent its number names, read in another window", () => {
      const drafts = nested([two, twoDLong, twoE, four, fourE, compliance, fourF]);
      expect([twoDLong, twoE, fourE, fourF].map((c) => parentOf(drafts, c.quote))).toEqual([two.quote, two.quote, four.quote, four.quote]);
      expect([parentOf(drafts, two.quote), parentOf(drafts, four.quote)]).toEqual([null, null]);
      expect(criteriaPoints(drafts)).toBe(70);
    });

    it("nests a sub-item numbered (2) under the criterion it is listed under", () => {
      expect(parentOf(nested([four, fourE, compliance]), compliance.quote)).toBe(fourE.quote);
    });

    it("folds the same criterion read in two windows, one quote cut shorter, into the longer", () => {
      const drafts = nested([two, twoD, twoDLong, twoE]);
      expect(drafts.filter((d) => d.part === "criterion").map((d) => d.quote)).toEqual([two.quote, twoDLong.quote, twoE.quote]);
      expect(parentOf(drafts, twoDLong.quote)).toBe(two.quote);
      // another criterion that starts elsewhere, or a statement of another part, is not folded
      expect(mergeDuplicates([twoD, { ...twoDLong, char_start: 93_245 }])).toHaveLength(2);
      expect(mergeDuplicates([twoD, { ...twoDLong, part: "reviewer_guidance" }])).toHaveLength(2);
    });

    it("never nests across documents, and without the documents a window stands alone as before", () => {
      expect(parentOf(nested([two, at(twoE.quote, 5, 95_315, 31)]), twoE.quote)).toBeNull();
      const alone = assembleProfile({ extracted: [two, twoE], unclear: [], patterns: [], analysis: [], documents: ["NOFO"] }).items;
      expect((alone[1]!.value as { parent_item_id: number | null }).parent_item_id).toBeNull();
    });

    // FR-7 fix round 1 (fr7-review.md F7): "(1)" after "3." in another window is a criterion of its own, and a child never outscores its parent
    it("nests a (n) sub-item only in its own window, and only under a parent with more points", () => {
      const three = at("3. Budget and cost reasonableness (10 points)", 10, 114_000, 678);
      const geo = at("(1) Geographic diversity of the applicants (5 points)", 5, 115_000, 679);
      expect(parentOf(nested([three, geo]), geo.quote)).toBeNull();
      const big = at("(2) Compliance with Grant Requirements (20 points)", 20, 115_819, 679);
      expect(parentOf(nested([fourE, big]), big.quote)).toBeNull();
      expect(parentOf(nested([fourE, compliance]), compliance.quote)).toBe(fourE.quote);
    });

    // F10: the fold needs the two windows to be one document, and the analysis numbering folds the same way
    it("folds a shorter criterion only into one of the same document, and the analysis points at the same statements", () => {
      expect(nested([twoD, { ...twoDLong, section_id: 31 }]).filter((d) => d.part === "criterion")).toHaveLength(2);
      expect(mergeDuplicates([twoD, twoDLong])).toHaveLength(2);
      expect(mergeDuplicates([twoD, twoDLong], sectionDocs)).toEqual([twoDLong]);
      const extracted = [two, twoD, twoDLong, twoE];
      const refs = analysisRefs(extracted, [], sectionDocs);
      const idOf = (quote: string) => refs.items.find((r) => r.text === quote)!.id;
      const built = assembleProfile({ extracted, unclear: [], patterns: [], analysis: [analysis({ part: "criterion", text: "Engagement weighs on need.", builds_on: [idOf(twoE.quote)] })],
        documents: ["NOFO"], sectionDocs }).items;
      expect(built.find((d) => d.origin === "infer")!.builds_on_positions).toEqual([built.findIndex((d) => d.quote === twoE.quote)]);
    });

    it("takes the nearest parent before it when a number repeats", () => {
      const twoAgain = at("2. A SECOND TRACK'S COMMUNITY NEED 20 Points", 20, 100_000, 678);
      const twoA = at("2.a. Need in the second track (10 points)", 10, 100_100, 678);
      expect(parentOf(nested([two, twoAgain, twoA]), twoA.quote)).toBe(twoAgain.quote);
    });
  });

  it("links reviewer guidance to the criterion its numbering names", () => {
    const guidance = item({ part: "reviewer_guidance", text: "Reviewers read the plan.", quote: "2. Reviewers will read the design plan closely.", section_id: 30, char_start: 3000, char_end: 3047, value: { criterion_item_id: null }, support: "code" });
    const drafts = linked([parent, guidance]);
    expect((drafts[1]!.value as { criterion_item_id: number }).criterion_item_id).toBe(drafts[0]!.position);
  });
});

// Task 28a (ruling G3B-a I-3, spec §8.3.5: the approval covers one inputs_hash, which changes only when an item, its quote or its value
// changes): a statement read again whose part, quote and value are those of a published statement of the current version keeps that
// statement's sentence, the one the approver saw, so a model rewording it voids nothing.
describe("keepWording", () => {
  const stored = (i: ExtractedItem, over: { origin?: string; text?: string; value?: unknown } = {}) => ({ origin: "extract", part: i.part, text: i.text, quote: i.quote, value: i.value, ...over });
  const draftText = (extracted: ExtractedItem[]) => assembleProfile({ extracted, unclear: [], patterns: [], analysis: [], documents: ["NOFO"] }).items[0]!.text;

  it("gives a reworded statement with the same quote and value the current version's sentence, so the draft says the same", () => {
    const reworded = item({ text: "Only counties, cities and tribes are eligible." });
    expect(draftText(keepWording([reworded], [stored(ELIGIBILITY)]))).toBe(ELIGIBILITY.text);
    expect(draftText([reworded])).not.toBe(ELIGIBILITY.text); // without it, the model's new words would change inputs_hash
  });

  it("keeps the new sentence when the quote or the value changed, or the stored one is not the worker's", () => {
    const reworded = item({ text: "Only counties, cities and tribes are eligible." });
    expect(keepWording([reworded], [stored(ELIGIBILITY, { value: { kind: "applicant_type", rule: { codes: ["01"] } } })])[0]!.text).toBe(reworded.text);
    expect(keepWording([item({ text: reworded.text, quote: "Counties and cities may apply for this award." })], [stored(ELIGIBILITY)])[0]!.text).toBe(reworded.text);
    expect(keepWording([reworded], [stored(ELIGIBILITY, { origin: "staff" })])[0]!.text).toBe(reworded.text);
  });

  it("compares a value without the links code sets (a stored link is an id, the model's a number of its own)", () => {
    const sub = item({ part: "criterion", text: "Design is worth 10 points.", quote: "2.a The design plan is worth 10 points.", value: { points: 10, weight_pct: null, parent_item_id: 3, scored: true } });
    const was = stored(sub, { text: "The design plan scores 10 points.", value: { points: 10, weight_pct: null, parent_item_id: 98765, scored: true } });
    expect(keepWording([sub], [was])[0]!.text).toBe("The design plan scores 10 points.");
    const guidance = item({ part: "reviewer_guidance", text: "Reviewers read the plan.", quote: "Reviewers will read the design plan closely.", value: { criterion_item_id: null } });
    expect(keepWording([guidance], [stored(guidance, { text: "The plan is read closely.", value: null })])[0]!.text).toBe("The plan is read closely.");
  });

  it("gives two statements of one quote each a sentence of their own: the one worded as before keeps its own", () => {
    const a = item({ text: "Counties may apply." });
    const b = item({ text: "Cities and tribes may apply." });
    const out = keepWording([item({ text: "Cities or tribes can apply." }), a], [stored(a), stored(b)]);
    expect(out.map((i) => i.text)).toEqual(["Cities and tribes may apply.", "Counties may apply."]);
  });
});
