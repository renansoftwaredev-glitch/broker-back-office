// Grant writer Phase 4 Task 11 (spec §11): what each guided edit may change. Improve clarity keeps every cite, every number, date, amount
// and name, every qualifier next to a number and every gap, read by the check's own number reader, and adds none; strengthen evidence
// keeps every sentence of the current version with its cites and adds only fact sentences citing a source the section did not use;
// align with criteria loses no fact as clarity does, may add checked sentences and gaps (ruling T11-a), and maps every criterion of the
// section to a paragraph. checkAnswer keeps a sentence an edit repeats word for word, with its flags (ruling T11-d).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { grantSafe } from "@/lib/ai/funding-input";
import { parseWriterInput } from "@/lib/grants/writer/contract/packet-v1";
import type { Ref } from "@/lib/grants/writer/contract/refs";
import type { SectionBody, Sentence } from "@/lib/grants/writer/draft/body";
import { asStored, checkAnswer, editAllowed } from "@/lib/grants/writer/draft/edits";
import { ALIGN_PROMPT_VERSION, ALIGN_SYSTEM, alignAnswerSchema, answersIn } from "@/lib/grants/writer/draft/prompts/align";
import { CLARITY_PROMPT_VERSION, CLARITY_SYSTEM } from "@/lib/grants/writer/draft/prompts/clarity";
import { EVIDENCE_PROMPT_VERSION, EVIDENCE_SYSTEM } from "@/lib/grants/writer/draft/prompts/evidence";
import { bodyOf, buildWriteInput, type SectionRow, WRITE_SYSTEM } from "@/lib/grants/writer/draft/prompts/write";

let next = 0;
const s = (text: string, cites: string[] = ["fact:-1"], kind: Sentence["kind"] = "fact", gap?: Sentence["gap"]): Sentence =>
  ({ id: ++next, text, kind, cites, ...(gap ? { gap } : {}) });
const body = (...paragraphs: Sentence[][]): SectionBody => ({ paragraphs: paragraphs.map((sentences) => ({ sentences })) });
const with_ = (b: SectionBody, at: number, text: string, cites?: string[]): SectionBody => {
  const all = b.paragraphs.flatMap((p) => p.sentences);
  return body(all.map((x, i) => (i === at ? { ...x, text, ...(cites ? { cites } : {}) } : x)));
};

const served = s("Springfield Food Bank served about 1,020 clients.", ["fact:-1"]);
const pantries = s("It runs 3 pantries in Greene County.", ["fact:-2"]);
const staffGap = s("Information needed: the number of staff.", [], "gap", { factKey: "employees" });
const before = body([served, pantries, staffGap]);

describe("editAllowed: improve clarity", () => {
  const clarity = (after: SectionBody) => editAllowed("improve_clarity", before, after);

  it("turning about 1,020 into 1,000 changes a fact", () => {
    expect(clarity(with_(before, 0, "Springfield Food Bank served 1,000 clients."))).toEqual({ ok: false, reason: "fact_changed" });
  });

  it("dropping the about before 1,020 changes a fact: qualifiers are in the multiset", () => {
    expect(clarity(with_(before, 0, "Springfield Food Bank served 1,020 clients."))).toEqual({ ok: false, reason: "fact_changed" });
    expect(clarity(with_(before, 0, "Springfield Food Bank served nearly 1,020 clients."))).toEqual({ ok: false, reason: "fact_changed" });
  });

  it("adding in 2024 adds a fact", () => {
    expect(clarity(with_(before, 0, "Springfield Food Bank served about 1,020 clients in 2024."))).toEqual({ ok: false, reason: "fact_added" });
  });

  it("reordering sentences, reordering words, an article added, a reworded gap and a new framing sentence are allowed", () => {
    expect(clarity(body([pantries, served, staffGap]))).toEqual({ ok: true });
    expect(clarity(body([s("The Springfield Food Bank served about 1,020 clients.", ["fact:-1"]), s("In Greene County it runs 3 pantries.", ["fact:-2"])],
      [s("Information needed: the staff count.", [], "gap", { factKey: "employees" }), s("This part covers the people it serves.", [], "framing")]))).toEqual({ ok: true });
    // ruling T11-f: a content word changed is a change ("served" made "helped"), and so is a relation word added ("served by")
    expect(clarity(with_(before, 0, "Springfield Food Bank helped about 1,020 clients."))).toEqual({ ok: false, reason: "fact_changed" });
    expect(clarity(with_(before, 0, "About 1,020 clients were served by Springfield Food Bank."))).toEqual({ ok: false, reason: "fact_changed" });
    // a capital at a sentence's start is no name of its own
    const families = body([s("Families in Greene County use 3 pantries.", ["fact:-2"])]);
    expect(editAllowed("improve_clarity", families, body([s("In Greene County, families use 3 pantries.", ["fact:-2"])]))).toEqual({ ok: true });
  });

  it("a name changed or dropped changes a fact; a name added adds one", () => {
    expect(clarity(with_(before, 1, "It runs 3 pantries in Greene Valley."))).toEqual({ ok: false, reason: "fact_changed" });
    expect(clarity(with_(before, 1, "It runs 3 pantries in the county."))).toEqual({ ok: false, reason: "fact_changed" });
    expect(clarity(with_(before, 1, "It runs 3 pantries in Greene County with Hope Church."))).toEqual({ ok: false, reason: "fact_added" });
  });

  it("every cite is kept and none added; every gap is kept and none added", () => {
    expect(clarity(with_(before, 1, "It runs 3 pantries in Greene County.", []))).toEqual({ ok: false, reason: "cite_lost" });
    expect(clarity(with_(before, 1, "It runs 3 pantries in Greene County.", ["fact:-2", "fact:-3"]))).toEqual({ ok: false, reason: "fact_added" });
    expect(clarity(body([served, pantries]))).toEqual({ ok: false, reason: "gap_lost" });
    expect(clarity(body([served, pantries, staffGap, s("Information needed: the budget.", [], "gap", { docKind: "budget" })]))).toEqual({ ok: false, reason: "fact_added" });
  });
});

describe("editAllowed: strengthen evidence", () => {
  const evidence = (after: SectionBody) => editAllowed("strengthen_evidence", before, after);
  const added = s("The food bank opened in 2015.", ["fact:-4"]);

  it("dropping an old sentence, or changing a word of it, loses it (ruling T11-f: word for word)", () => {
    expect(evidence(body([served, added], [staffGap]))).toEqual({ ok: false, reason: "sentence_lost" });
    expect(evidence(with_(before, 1, "It runs 4 pantries in Greene County."))).toEqual({ ok: false, reason: "sentence_lost" });
    expect(evidence(with_(before, 1, "It runs three pantries in Greene County."))).toEqual({ ok: false, reason: "sentence_lost" });
    expect(evidence(body([served, pantries, added]))).toEqual({ ok: false, reason: "gap_lost" });
  });

  it("keeps every old sentence word for word (spaces aside) and its cites, adding fact sentences that cite a source the section did not use", () => {
    expect(evidence(body([served, added, { ...pantries, text: "It runs  3 pantries in Greene County. " }], [staffGap]))).toEqual({ ok: true });
    expect(evidence(body([served, { ...pantries, cites: [] }, staffGap]))).toEqual({ ok: false, reason: "cite_lost" });
    expect(evidence(body([served, { ...pantries, cites: ["fact:-2", "fact:-4"] }, staffGap]))).toEqual({ ok: false, reason: "fact_added" }); // a cite set is kept as it is
    expect(evidence(body([served, pantries, staffGap, s("This part shows the evidence.", [], "framing")]))).toEqual({ ok: false, reason: "fact_added" }); // only facts are added
  });

  it("adds no sentence that is not a fact citing an unused source", () => {
    expect(evidence(body([served, pantries, staffGap, s("The food bank opened in 2015.", ["fact:-1"])]))).toEqual({ ok: false, reason: "fact_added" });
    expect(evidence(body([served, pantries, staffGap, s("The pantries will open on Saturdays.", ["claim:-5"], "plan")]))).toEqual({ ok: false, reason: "fact_added" });
  });
});

describe("editAllowed: align with criteria", () => {
  const criteria = ["item:-11", "item:-12"];
  const need = s("Information needed: how the pantries are evaluated.", [], "gap", { other: "how the pantries are evaluated" });
  const aligned = body([s("This part answers the need.", [], "framing"), served, pantries], [staffGap, need]);

  it("every criterion answered by a paragraph, one of them only by an added gap, is allowed", () => {
    expect(editAllowed("align_criteria", before, aligned, { criterionRefKeys: criteria,
      answers: [{ paragraph: 0, criterionRefKeys: ["item:-11"] }, { paragraph: 1, criterionRefKeys: ["item:-12"] }] })).toEqual({ ok: true });
  });

  it("leaving a criterion out with no gap is criterion_unanswered", () => {
    expect(editAllowed("align_criteria", before, aligned, { criterionRefKeys: criteria, answers: [{ paragraph: 0, criterionRefKeys: ["item:-11"] }] }))
      .toEqual({ ok: false, reason: "criterion_unanswered" });
    // a paragraph the body does not have, or one holding only framing, answers nothing
    expect(editAllowed("align_criteria", before, aligned, { criterionRefKeys: criteria,
      answers: [{ paragraph: 0, criterionRefKeys: ["item:-11"] }, { paragraph: 5, criterionRefKeys: ["item:-12"] }] }))
      .toEqual({ ok: false, reason: "criterion_unanswered" });
    const framed = body([s("This part answers the need.", [], "framing")], [served, pantries, staffGap]);
    expect(editAllowed("align_criteria", before, framed, { criterionRefKeys: ["item:-11"], answers: [{ paragraph: 0, criterionRefKeys: ["item:-11"] }] }))
      .toEqual({ ok: false, reason: "criterion_unanswered" });
  });

  it("may add sentences the check passed, new cites, numbers and names included (ruling T11-a)", () => {
    const added = body([served, pantries, s("Springfield Food Bank opened its first pantry in 2015.", ["fact:-4"])], [staffGap]);
    expect(editAllowed("align_criteria", before, added, { criterionRefKeys: ["item:-11"], answers: [{ paragraph: 0, criterionRefKeys: ["item:-11"] }] }))
      .toEqual({ ok: true });
  });

  it("changes no fact and loses no gap", () => {
    const answers = [{ paragraph: 0, criterionRefKeys: criteria }];
    expect(editAllowed("align_criteria", before, with_(before, 0, "Springfield Food Bank served 1,020 clients."), { criterionRefKeys: criteria, answers }))
      .toEqual({ ok: false, reason: "fact_changed" });
    expect(editAllowed("align_criteria", before, body([served, pantries]), { criterionRefKeys: criteria, answers })).toEqual({ ok: false, reason: "gap_lost" });
  });

  it("answersIn: an answer's paragraph number becomes the saved body's paragraph, or none once the check emptied it", () => {
    const answer = {
      paragraphs: [
        { sentences: [{ text: "Untraced 40 percent.", kind: "fact" as const, cites: ["fact:-1"], gap: null }] },
        { sentences: [{ text: "Kept.", kind: "framing" as const, cites: [], gap: null }] },
      ],
      answers: [{ paragraph: 1, criterionRefKeys: ["item:-11"] }, { paragraph: 2, criterionRefKeys: ["item:-12"] }, { paragraph: 9, criterionRefKeys: ["item:-13"] }],
    };
    const { paragraphIds } = bodyOf(answer);
    const kept = body([{ id: 2, text: "Kept.", kind: "framing", cites: [] }]); // the first paragraph's one sentence dropped
    expect(answersIn(answer.answers, paragraphIds, kept).map((a) => a.paragraph)).toEqual([-1, 0, -1]);
  });
});

describe("checkAnswer (ruling T11-d)", () => {
  const refs = [{ key: "fact:-1", kind: "fact", claimType: "verified_fact", label: "Clients", text: "Springfield Food Bank served about 1,020 clients.", textHash: "h",
                  usableFor: "fact" }] as Ref[];
  const ctx = { names: [], budgetLines: [], budgetTotals: [], maxQuoteWords: {} };
  const intro = s("This section describes the need.", [], "framing");
  const flagged = s("Springfield Food Bank served 2,000 clients.", ["fact:-1"]); // staff text its cite does not hold: kept and flagged
  const current = body([intro, flagged]);

  it("a sentence the edit repeats word for word is kept with its number flag; a new one goes through the model check", () => {
    const answer = body([s("This section sets out the need.", [], "framing"), { ...flagged, id: 99, text: ` ${flagged.text}` }]);
    expect(checkAnswer(answer, current, refs, ctx)).toEqual({
      kept: answer, dropped: 0, trace: [{ sentenceId: 99, rule: "number_untraced", detail: expect.stringContaining("2,000") }],
    });
  });

  it("a changed sentence, a second copy of an old one, and every failing sentence of a draft are dropped", () => {
    expect(checkAnswer(body([intro, s("Springfield Food Bank served 3,000 clients.", ["fact:-1"])]), current, refs, ctx))
      .toEqual({ kept: body([intro]), dropped: 1, trace: [] });
    expect(checkAnswer(body([intro, flagged, { ...flagged, id: 98 }]), current, refs, ctx)).toMatchObject({ dropped: 1, trace: [{ sentenceId: flagged.id }] });
    expect(checkAnswer(current, null, refs, ctx)).toEqual({ kept: body([intro]), dropped: 1, trace: [] });
  });

  // final merge (FR-5): the model saw the grant strip's "[removed]"; a new or changed sentence (or a gap's words) that writes it back is
  // dropped, never saved
  it("drops a new or changed sentence, and a gap, that write the strip's [removed]", () => {
    const marked = s("This section names [ Removed ] as the lead.", [], "framing");
    const gap = { ...s("Information needed: the owner's record.", [], "gap"), gap: { other: "the [removed] record" } };
    expect(checkAnswer(body([intro, marked, gap]), current, refs, ctx)).toEqual({ kept: body([intro]), dropped: 2, trace: [] });
    expect(checkAnswer(body([intro, { ...marked, text: "This section describes the need [removed]." }]), null, refs, ctx)).toMatchObject({ kept: body([intro]), dropped: 1 });
  });

  // ruling T14-a: the job passes the proposal's current budget, so a staff sentence citing a line survives a clarity edit's model check
  it("a clarity edit of a staff sentence citing a budget line is allowed, not refused as sentence_lost", () => {
    const request = s("We request $50,000 for the outreach staff.", ["budget:71"]);
    const was = body([intro, request]);
    const answer = body([intro, { ...request, id: 97, text: "We request $50,000 for outreach staff." }]);
    const budget = { budgetLines: [{ id: 71, amountCents: 5_000_000 }, { id: 72, amountCents: null }], budgetTotals: [5_000_000] };
    const checked = checkAnswer(answer, was, refs, { ...ctx, ...budget });
    expect(checked).toEqual({ kept: answer, dropped: 0, trace: [] });
    expect(editAllowed("improve_clarity", was, checked.kept)).toEqual({ ok: true });
    // without the budget the line is an unknown cite: the reworded sentence is dropped and the edit refused
    expect(editAllowed("improve_clarity", was, checkAnswer(answer, was, refs, ctx).kept)).toEqual({ ok: false, reason: "sentence_lost" });
  });
});

// Final merge fix round 1 (ruling M-f): the model reads the stored text through the grant strip, which folds dashes, ellipses and fractions and
// hides numbers. asStored puts the stored text back for a sentence the answer repeats as it was shown, and keeps each sentence the strip hid.
describe("asStored (ruling M-f)", () => {
  const ctx = { names: [], budgetLines: [], budgetTotals: [], maxQuoteWords: {} };
  const ref = (key: string, text: string) => ({ key, kind: "fact", claimType: "verified_fact", label: key, text, textHash: "h", usableFor: "fact" }) as Ref;
  const refs = [ref("fact:-1", "It runs 3 pantries."), ref("fact:-4", "The food bank opened in 2015.")];
  const open = s("It runs 3 pantries.", ["fact:-1"]);
  const close = s("This part ends here.", [], "framing");
  const added = s("The food bank opened in 2015.", ["fact:-4"]);
  // what the model is shown of a sentence, with an id of its own
  const shown = (x: Sentence): Sentence => ({ ...x, id: ++next, text: grantSafe(x.text) });
  const texts = (b: SectionBody) => b.paragraphs.map((p) => p.sentences.map((x) => x.text));
  const job = (action: "improve_clarity" | "strengthen_evidence" | "align_criteria", stored: SectionBody, answer: SectionBody) => {
    const checked = checkAnswer(asStored(answer, stored), stored, refs, ctx);
    return { texts: texts(checked.kept), dropped: checked.dropped, trace: checked.trace, allowed: editAllowed(action, stored, checked.kept, { criterionRefKeys: [], answers: [] }) };
  };

  it.each([
    ["an em dash", "The shop — open all week — serves families."], ["an en dash", "Families come Monday–Friday."], ["an ellipsis", "Costs rose… and rose again."],
    ["a fraction", "It sits on 1½ acres."], ["a power", "It covers 10² plots."],
  ])("every edit keeps a sentence with %s as it is stored", (_what, text) => {
    const staff = s(text, ["fact:-1"]);
    const stored = body([open, staff], [close]);
    expect(shown(staff).text).not.toBe(text); // the strip changes it
    for (const action of ["improve_clarity", "align_criteria"] as const)
      expect(job(action, stored, body([shown(open), shown(staff)], [shown(close)])), action).toMatchObject({ texts: [[open.text, text], [close.text]], dropped: 0, allowed: { ok: true } });
    expect(job("strengthen_evidence", stored, body([shown(open), added, shown(staff)], [shown(close)])))
      .toMatchObject({ texts: [[open.text, added.text, text], [close.text]], dropped: 0, allowed: { ok: true } });
  });

  const hidden = [["a ZIP+4", "Write to the office in Springfield 62701-1234."], ["a hidden number", "The line 217-555-0199 is open all week."], ["a hidden line", "The ACH deposit was $3,200."]] as const;
  it.each(hidden)("a sentence with %s stays in its place when the answer leaves it out, or writes the marker there", (_what, text) => {
    const staff = s(text, ["fact:-1"]);
    expect(grantSafe(text)).toContain("[removed]");
    const stored = body([open, staff], [close]);
    for (const answer of [body([shown(open), added], [shown(close)]), body([shown(open), shown(staff), added], [shown(close)])])
      expect(job("strengthen_evidence", stored, answer)).toMatchObject({ texts: [[open.text, text, added.text], [close.text]], dropped: 0, allowed: { ok: true } });
    for (const action of ["improve_clarity", "align_criteria"] as const)
      expect(job(action, stored, body([shown(open)], [shown(close)])), action).toMatchObject({ texts: [[open.text, text], [close.text]], dropped: 0, allowed: { ok: true } });
  });

  it("keeps a hidden sentence's place: first of its paragraph, a paragraph of its own, two in a row, and beside reworded sentences", () => {
    const [a, b] = [s("Call 217-555-0199 first.", ["fact:-1"]), s("Then write to 62701-1234.", ["fact:-1"])];
    const edit = (stored: SectionBody, answer: SectionBody) => texts(asStored(answer, stored));
    expect(edit(body([a, open], [close]), body([shown(open)], [shown(close)]))).toEqual([[a.text, open.text], [close.text]]);
    expect(edit(body([open], [a, b], [close]), body([shown(open)], [shown(close)]))).toEqual([[open.text], [a.text, b.text], [close.text]]);
    expect(edit(body([open, a, b]), body([shown(open)]))).toEqual([[open.text, a.text, b.text]]);
    const reworded = { ...open, text: "The 3 pantries it runs." };
    expect(edit(body([close], [open, a]), body([shown(close)], [reworded]))).toEqual([[close.text], [reworded.text, a.text]]); // the same paragraph and place
    expect(edit(body([a]), body())).toEqual([[a.text]]); // everything was hidden, and the answer held nothing
  });

  it("a stored number and the marker are never the same sentence: another number, and a marker with other cites, are the model's own", () => {
    const staff = s("The line 217-555-0199 is open all week.", ["fact:-1"]);
    const stored = body([open, staff]);
    const other = { ...staff, id: ++next, text: "The line 217-555-0100 is open all week." };
    expect(job("strengthen_evidence", stored, body([shown(open), other]))).toMatchObject({ texts: [[open.text, staff.text]], dropped: 1, allowed: { ok: true } });
    const marked = { ...shown(staff), cites: ["fact:-4"] };
    expect(job("strengthen_evidence", stored, body([shown(open), marked]))).toMatchObject({ texts: [[open.text, staff.text]], dropped: 1, allowed: { ok: true } });
  });

  it("a hidden gap, and a hidden sentence's flag, come back too; a sentence the strip leaves alone is still lost when the answer drops it", () => {
    const gap = s("Information needed: who answers 217-555-0199.", [], "gap", { other: "who answers the line" });
    expect(job("strengthen_evidence", body([open, gap]), body([shown(open)]))).toMatchObject({ texts: [[open.text, gap.text]], allowed: { ok: true } });
    const dashGap = s("Information needed: who answers.", [], "gap", { other: "who answers — by name" });
    expect(job("improve_clarity", body([open, dashGap]), body([shown(open), { ...dashGap, id: ++next, gap: { other: "who answers - by name" } }]))).toMatchObject({ dropped: 0, allowed: { ok: true } });
    const flagged = s("The line 217-555-0199 serves 2,000 clients.", ["fact:-1"]);
    const out = job("improve_clarity", body([open, flagged]), body([shown(open)]));
    expect(out.trace.map((f) => f.rule)).toContain("number_untraced"); // still blocks approval
    expect(job("strengthen_evidence", body([open, close]), body([shown(open)])).allowed).toEqual({ ok: false, reason: "sentence_lost" });
  });

  it("checkAnswer itself compares word for word: a suggestion the fold reads as the stored sentence goes through the model check", () => {
    const stored = body([s("It covers 102 plots.", ["fact:-1"])]);
    expect(checkAnswer(body([{ ...stored.paragraphs[0]!.sentences[0]!, text: "It covers 10² plots." }]), stored, refs, ctx).dropped).toBe(1);
  });
});

// Task 11 review and re-review probes (rulings T11-e, T11-f), each as the job runs it: checkAnswer (the model check, T11-d), then
// editAllowed, which is asked before the empty-answer end (review M3). "direct" probes skip the model check. A sentence the model check
// dropped leaves its old sentence with no new one to have become: sentence_lost.
describe("the review probes (rulings T11-e, T11-f)", () => {
  type Act = "improve_clarity" | "strengthen_evidence" | "align_criteria";
  const ref = (key: string, text: string) => ({ key, kind: "fact", claimType: "verified_fact", label: key, text, textHash: "h", usableFor: "fact" }) as Ref;
  const ctx = { names: ["Springfield Food Bank"], budgetLines: [], budgetTotals: [], maxQuoteWords: {} };
  const run = (action: Act, refs: Ref[], current: SectionBody, answer: SectionBody, criteria?: { criterionRefKeys: string[]; answers: { paragraph: number; criterionRefKeys: string[] }[] }) =>
    editAllowed(action, current, checkAnswer(answer, current, refs, ctx).kept, criteria ?? (action === "align_criteria" ? { criterionRefKeys: [], answers: [] } : undefined));
  const direct = (action: Act, current: SectionBody, after: SectionBody) => editAllowed(action, current, after, action === "align_criteria" ? { criterionRefKeys: [], answers: [] } : undefined);
  const changed = { ok: false, reason: "fact_changed" };
  const lost = { ok: false, reason: "sentence_lost" };

  it("P1 to P3: numbers or names swapped between two sentences, with the same cite or not, are refused", () => {
    const one = [ref("fact:-1", "Springfield Food Bank served about 1,020 clients and runs 3 pantries.")];
    expect(run("improve_clarity", one, body([s("Springfield Food Bank served about 1,020 clients.", ["fact:-1"]), s("It runs 3 pantries.", ["fact:-1"])]),
      body([s("Springfield Food Bank served 3 clients.", ["fact:-1"]), s("It runs about 1,020 pantries.", ["fact:-1"])]))).toEqual(changed);
    const two = [ref("fact:-1", "Springfield Food Bank served about 1,020 clients."), ref("fact:-2", "It runs 3 pantries.")];
    expect(run("improve_clarity", two, body([s("Springfield Food Bank served about 1,020 clients.", ["fact:-1"]), s("It runs 3 pantries.", ["fact:-2"])]),
      body([s("Springfield Food Bank served 3 clients.", ["fact:-1"]), s("It runs about 1,020 pantries.", ["fact:-2"])]))).toEqual(lost); // the check drops both
    const churches = [ref("fact:-3", "Hope Church runs the pantry and Grace Church runs the kitchen.")];
    expect(run("improve_clarity", churches, body([s("Hope Church runs the pantry.", ["fact:-3"]), s("Grace Church runs the kitchen.", ["fact:-3"])]),
      body([s("Grace Church runs the pantry.", ["fact:-3"]), s("Hope Church runs the kitchen.", ["fact:-3"])]))).toEqual(changed);
  });

  it("P4, P5: a qualifier moved to another number, or 'not more than' made 'more than', is refused", () => {
    const current = body([s("Springfield Food Bank served about 1,020 clients.", ["fact:-1"]), s("It runs 3 pantries.", ["fact:-1"])]);
    const after = body([s("Springfield Food Bank served 1,020 clients.", ["fact:-1"]), s("It runs about 3 pantries.", ["fact:-1"])]);
    expect(run("improve_clarity", [ref("fact:-1", "Springfield Food Bank served about 1,020 clients and runs about 3 pantries and 1,020 meals.")], current, after)).toEqual(changed);
    expect(direct("improve_clarity", current, after)).toEqual(changed);
    const award = body([s("The award is not more than $50,000 a year.", ["fact:-9"])]);
    const more = body([s("The award is more than $50,000 a year.", ["fact:-9"])]);
    expect(run("improve_clarity", [ref("fact:-9", "The award is not more than $50,000 a year.")], award, more)).toEqual(lost); // the check drops it
    expect(direct("improve_clarity", award, more)).toEqual(changed);
  });

  it("P6, P7: a negation or a date relation changed is refused", () => {
    expect(run("improve_clarity", [ref("fact:-4", "Springfield Food Bank did not receive state funding in 2023.")],
      body([s("Springfield Food Bank did not receive state funding in 2023.", ["fact:-4"])]), body([s("Springfield Food Bank received state funding in 2023.", ["fact:-4"])])))
      .toEqual(changed);
    expect(run("improve_clarity", [ref("fact:-5", "Springfield Food Bank has operated since 2015. The pantry opened before 2020.")],
      body([s("Springfield Food Bank has operated since 2015.", ["fact:-5"]), s("The pantry opened before 2020.", ["fact:-5"])]),
      body([s("Springfield Food Bank operated until 2015.", ["fact:-5"]), s("The pantry opened after 2020.", ["fact:-5"])]))).toEqual(changed);
    // "didn't" is a negation as "did not" is
    expect(direct("improve_clarity", body([s("Springfield Food Bank didn't receive state funding.", ["fact:-4"])]),
      body([s("Springfield Food Bank received state funding.", ["fact:-4"])]))).toEqual(changed);
  });

  it("P8 to P10: a merge, a cite parked on a framing sentence, and cites swapped between sentences are refused", () => {
    expect(run("improve_clarity", [ref("fact:-1", "Springfield Food Bank served about 1,020 clients."), ref("fact:-2", "The food bank runs 3 pantries in Greene County.")],
      body([s("Springfield Food Bank served about 1,020 clients.", ["fact:-1"]), s("It runs 3 pantries in Greene County.", ["fact:-2"])]),
      body([s("Springfield Food Bank served about 1,020 clients at its 3 pantries in Greene County.", ["fact:-1", "fact:-2"])]))).toEqual(changed);
    expect(run("improve_clarity", [ref("fact:-1", "Springfield Food Bank served about 1,020 clients."), ref("fact:-6", "Springfield Food Bank served about 1,020 clients last year.")],
      body([s("Springfield Food Bank served about 1,020 clients.", ["fact:-1", "fact:-6"])]),
      body([s("Springfield Food Bank served about 1,020 clients.", ["fact:-1"]), s("That is a large share of the people it reaches.", ["fact:-6"], "framing")])))
      .toEqual({ ok: false, reason: "cite_lost" });
    expect(run("improve_clarity", [ref("fact:-6", "The project builds a soil sensor array."), ref("fact:-7", "The company designs field sensors.")],
      body([s("The project builds a soil sensor array.", ["fact:-6"]), s("The company designs field sensors.", ["fact:-7"])]),
      body([s("The project builds a soil sensor array.", ["fact:-7"]), s("The company designs field sensors.", ["fact:-6"])]))).toEqual(changed);
  });

  it("P11: the same number written another way is accepted; a year changed is refused", () => {
    const refs = [ref("fact:-1", "Springfield Food Bank served about 1,020 clients in 2024.")];
    const current = body([s("Springfield Food Bank served about 1,020 clients in 2024.", ["fact:-1"])]);
    expect(run("improve_clarity", refs, current, body([s("Springfield Food Bank served about 1020 clients in 2024.", ["fact:-1"])]))).toEqual({ ok: true });
    expect(run("improve_clarity", refs, current, body([s("Springfield Food Bank served about one thousand twenty clients in 2024.", ["fact:-1"])]))).toEqual({ ok: true });
    expect(direct("improve_clarity", current, body([s("Springfield Food Bank served about 1,020 clients in 2023.", ["fact:-1"])]))).toEqual(changed);
    expect(direct("improve_clarity", current, body([s("Springfield Food Bank served about 1.02 thousand clients in 2024.", ["fact:-1"])]))).toEqual({ ok: true });
  });

  it("P12: a flagged sentence reworded or relabelled is refused; repeated word for word it is kept, also beside a changed copy", () => {
    const refs = [ref("fact:-1105", "Quillfeather Robotics LLC has 14 employees.")];
    const flagged = s("Quillfeather Robotics LLC has 41 employees.", ["fact:-1105"]);
    const current = body([s("This section describes the company.", [], "framing"), flagged]);
    const intro = () => s("This section is about the company.", [], "framing");
    expect(run("improve_clarity", refs, current, body([intro(), s("Quillfeather Robotics LLC employs 41 people.", ["fact:-1105"])]))).toEqual(lost);
    expect(run("improve_clarity", refs, current, body([intro(), { ...flagged, id: ++next, kind: "plan" }]))).toEqual(lost);
    expect(run("improve_clarity", refs, current, body([intro(), { ...flagged, id: ++next }]))).toEqual({ ok: true });
    expect(run("align_criteria", refs, current, body([intro(), { ...flagged, id: ++next }, s("Quillfeather Robotics LLC has 41 staff.", ["fact:-1105"])]))).toEqual({ ok: true });
  });

  it("P13: align rewriting an old sentence while its tokens come back in an added one is refused (review I2)", () => {
    expect(run("align_criteria", [ref("fact:-8", "Springfield Food Bank served about 1,020 clients in 2023 and about 2,000 clients in 2024.")],
      body([s("Springfield Food Bank served about 1,020 clients in 2023.", ["fact:-8"])]),
      body([s("Springfield Food Bank served about 2,000 clients in 2023.", ["fact:-8"]), s("It served about 1,020 clients in 2024.", ["fact:-8"])]),
      { criterionRefKeys: ["item:-1"], answers: [{ paragraph: 0, criterionRefKeys: ["item:-1"] }] })).toEqual(changed);
  });

  it("P14: a gap's text gaining a number, and a fact relabelled plan, are refused", () => {
    const refs = [ref("fact:-1", "Springfield Food Bank served about 1,020 clients.")];
    const current = body([s("Springfield Food Bank served about 1,020 clients.", ["fact:-1"]), s("Information needed: the number of staff.", [], "gap", { factKey: "employees" })]);
    expect(run("improve_clarity", refs, current, body([s("Springfield Food Bank served about 1,020 clients.", ["fact:-1"]),
      s("Information needed: confirm the 41 staff.", [], "gap", { factKey: "employees" })]))).toEqual({ ok: false, reason: "fact_added" });
    expect(run("improve_clarity", refs, current, body([s("Springfield Food Bank served about 1,020 clients.", ["fact:-1"], "plan"),
      s("Information needed: the number of staff.", [], "gap", { factKey: "employees" })]))).toEqual(changed);
  });

  it("a sentence split in two is refused; reordered sentences with an article changed are not, new verbs are (rulings T11-f, T11-g)", () => {
    expect(direct("improve_clarity", before, body([s("Springfield Food Bank served clients.", ["fact:-1"]), s("They numbered about 1,020.", ["fact:-1"]), pantries, staffGap])))
      .toEqual({ ok: false, reason: "fact_added" });
    const churches = body([s("Hope Church runs the pantry.", ["fact:-3"]), s("Grace Church runs the kitchen.", ["fact:-3"])]);
    expect(direct("improve_clarity", churches, body([s("Grace Church runs a kitchen.", ["fact:-3"]), s("Hope Church runs the pantry of the church.", ["fact:-3"])])))
      .toEqual({ ok: false, reason: "fact_changed" }); // "church" is a content word: added, it changes the sentence
    expect(direct("improve_clarity", churches, body([s("Grace Church runs a kitchen.", ["fact:-3"]), s("Hope Church runs the pantry.", ["fact:-3"])])))
      .toEqual({ ok: true });
    // ruling T11-g: a pronoun, a form of be and "it is ... that" are content words now
    expect(direct("improve_clarity", churches, body([s("It is Grace Church that runs the kitchen.", ["fact:-3"]), s("Hope Church runs the pantry.", ["fact:-3"])])))
      .toEqual({ ok: false, reason: "fact_changed" });
    expect(direct("improve_clarity", churches, body([s("Grace Church manages the kitchen.", ["fact:-3"]), s("Hope Church handles the pantry.", ["fact:-3"])])))
      .toEqual(changed);
  });

  // re-review 1 (probe-t11-pairing.ts): padded swaps (N1), in-place word changes (O1), strengthen word for word (N2), relation words
  it("A, B, C: swaps of numbers, names or cites padded to steer a pairing are refused (N1)", () => {
    const one = [ref("fact:-1", "Springfield Food Bank served about 1,020 clients and runs 3 pantries.")];
    const served2 = body([s("Springfield Food Bank served about 1,020 clients.", ["fact:-1"]), s("It runs 3 pantries.", ["fact:-1"])]);
    expect(run("improve_clarity", one, served2, body([s("Springfield Food Bank runs about 1,020 pantries.", ["fact:-1"]), s("It served 3 clients.", ["fact:-1"])]))).toEqual(changed);
    expect(run("improve_clarity", one, served2, body([s("Springfield Food Bank runs about 1,020 pantries for its clients.", ["fact:-1"]), s("It served 3 clients.", ["fact:-1"])])))
      .toEqual(changed);
    expect(run("improve_clarity", [ref("fact:-3", "Hope Church runs the pantry and Grace Church runs the kitchen.")],
      body([s("Hope Church runs the pantry.", ["fact:-3"]), s("Grace Church runs the kitchen.", ["fact:-3"])]),
      body([s("Grace Church runs the pantry.", ["fact:-3"]), s("Hope Church runs the kitchen beside the pantry.", ["fact:-3"])]))).toEqual(changed);
    expect(run("improve_clarity", [ref("fact:-6", "The project builds a soil sensor array."), ref("fact:-7", "The company designs field sensors.")],
      body([s("The project builds a soil sensor array.", ["fact:-6"]), s("The company designs field sensors.", ["fact:-7"])]),
      body([s("The company designs field sensors for the project's soil sensor array.", ["fact:-6"]), s("The project builds an array.", ["fact:-7"])]))).toEqual(changed);
  });

  it("D: names traded between sentences: a reorder of identical sentences is accepted, every other trade refused", () => {
    expect(run("improve_clarity", [ref("fact:-1", "Hope Church runs a pantry. Grace Church runs a pantry.")],
      body([s("Hope Church runs a pantry.", ["fact:-1"]), s("Grace Church runs a pantry.", ["fact:-1"])]),
      body([s("Grace Church runs a pantry.", ["fact:-1"]), s("Hope Church runs a pantry.", ["fact:-1"])]))).toEqual({ ok: true });
    const diff = body([s("Hope Church runs a pantry.", ["fact:-1"]), s("Grace Church runs a pantry.", ["fact:-2"])]);
    const traded = body([s("Grace Church runs a pantry.", ["fact:-1"]), s("Hope Church runs a pantry.", ["fact:-2"])]);
    expect(run("improve_clarity", [ref("fact:-1", "Hope Church runs a pantry."), ref("fact:-2", "Grace Church runs a pantry.")], diff, traded)).toEqual(lost); // the check drops both
    expect(direct("improve_clarity", diff, traded)).toEqual(changed);
    expect(run("improve_clarity", [ref("fact:-1", "Hope Church runs a pantry and Grace Church runs a pantry."), ref("fact:-2", "Hope Church and Grace Church run pantries.")],
      diff, traded)).toEqual(changed);
    expect(run("improve_clarity", [ref("fact:-1", "Hope Church and Grace Church run pantries, one on weekdays and one on weekends.")],
      body([s("Hope Church runs a pantry on weekdays.", ["fact:-1"]), s("Grace Church runs a pantry on weekends.", ["fact:-1"])]),
      body([s("Grace Church runs a pantry on weekdays.", ["fact:-1"]), s("Hope Church runs a pantry on weekends.", ["fact:-1"])]))).toEqual(changed);
  });

  it("E: numbers rotated between three near-identical sentences, padded or not, are refused", () => {
    const refs = [ref("fact:-1", "The pantry served about 1,020 families in the spring, about 2,000 in the summer and about 3,000 in the fall.")];
    const seasons = body([s("The pantry served about 1,020 families in the spring.", ["fact:-1"]), s("The pantry served about 2,000 families in the summer.", ["fact:-1"]),
      s("The pantry served about 3,000 families in the fall.", ["fact:-1"])]);
    expect(run("improve_clarity", refs, seasons, body([s("The pantry served about 2,000 families in the spring.", ["fact:-1"]),
      s("The pantry served about 3,000 families in the summer.", ["fact:-1"]), s("The pantry served about 1,020 families in the fall.", ["fact:-1"])]))).toEqual(changed);
    expect(run("improve_clarity", refs, seasons, body([s("The pantry served about 1,020 families in the summer, after the spring.", ["fact:-1"]),
      s("The pantry served about 2,000 families in the fall and the summer.", ["fact:-1"]), s("The pantry served about 3,000 families in the spring and the fall.", ["fact:-1"])])))
      .toEqual(changed);
    expect(run("improve_clarity", refs, seasons, body([s("The pantry served about 1,020 families in the summer, a spring of growth.", ["fact:-1"]),
      s("The pantry served about 2,000 families in the fall, summer's end.", ["fact:-1"]), s("The pantry served about 3,000 families in the spring, the fall's opposite.", ["fact:-1"])])))
      .toEqual(changed);
  });

  it("F: a content word changed in place (clients to meals, a year to a month, increased to decreased) is refused (O1)", () => {
    const refs = [ref("fact:-1", "Springfield Food Bank served about 1,020 clients."), ref("fact:-9", "The award is $50,000 a year."), ref("fact:-5", "Enrollment increased by 20% in 2024.")];
    expect(run("improve_clarity", refs, body([s("Springfield Food Bank served about 1,020 clients.", ["fact:-1"])]), body([s("Springfield Food Bank served about 1,020 meals.", ["fact:-1"])])))
      .toEqual(changed);
    expect(run("improve_clarity", refs, body([s("The award is $50,000 a year.", ["fact:-9"])]), body([s("The award is $50,000 a month.", ["fact:-9"])]))).toEqual(changed);
    expect(run("improve_clarity", refs, body([s("Enrollment increased by 20% in 2024.", ["fact:-5"])]), body([s("Enrollment decreased by 20% in 2024.", ["fact:-5"])]))).toEqual(changed);
  });

  it("G: strengthen evidence refuses an old fact reworded in place, even with a new-source fact added (N2)", () => {
    expect(run("strengthen_evidence", [ref("fact:-1", "Springfield Food Bank served about 1,020 clients."), ref("fact:-4", "The food bank opened in 2015.")],
      body([s("Springfield Food Bank served about 1,020 clients.", ["fact:-1"])]),
      body([s("Springfield Food Bank served about 1,020 meals.", ["fact:-1"]), s("The food bank opened in 2015.", ["fact:-4"])]))).toEqual(lost);
    expect(run("strengthen_evidence", [ref("fact:-2", "It runs 3 pantries in Greene County."), ref("fact:-4", "The food bank opened in 2015.")],
      body([s("It runs 3 pantries in Greene County.", ["fact:-2"])]),
      body([s("It closed 3 pantries in Greene County.", ["fact:-2"]), s("The food bank opened in 2015.", ["fact:-4"])]))).toEqual(lost);
  });

  it("H: 'between' made 'in' and 'no longer offers' made 'offers' are refused; content words trading places inside a sentence is the LIMIT", () => {
    expect(run("improve_clarity", [ref("fact:-1", "The program ran between 2019 and 2021.")], body([s("The program ran between 2019 and 2021.", ["fact:-1"])]),
      body([s("The program ran in 2019 and 2021.", ["fact:-1"])]))).toEqual(changed);
    expect(run("improve_clarity", [ref("fact:-2", "The clinic no longer offers dental care.")], body([s("The clinic no longer offers dental care.", ["fact:-2"])]),
      body([s("The clinic offers dental care.", ["fact:-2"])]))).toEqual(changed);
    // word order inside a sentence is free (edits.ts LIMIT): the same content words in another order keep the key
    expect(run("improve_clarity", [ref("fact:-3", "The clinic offers dental care instead of eye care.")], body([s("The clinic offers dental care instead of eye care.", ["fact:-3"])]),
      body([s("The clinic offers eye care instead of dental care.", ["fact:-3"])]))).toEqual({ ok: true });
  });

  // re-review 2 (probe-t11-rr2.ts), ruling T11-g: only a, an, the, of, that, which, who, whom and whose may change in a fact sentence
  const oneSentence = (from: string, to: string, action: Act = "improve_clarity") => {
    const current = body([s(from, ["fact:-1"])]);
    const ctx2 = { names: ["Springfield Food Bank", "Greene County"], budgetLines: [], budgetTotals: [], maxQuoteWords: {} };
    return editAllowed(action, current, checkAnswer(body([s(to, ["fact:-1"])]), current, [ref("fact:-1", from)], ctx2).kept,
      action === "align_criteria" ? { criterionRefKeys: [], answers: [] } : undefined);
  };
  it.each([
    ["J1 for / against", "The county board voted for the shelter plan.", "The county board voted against the shelter plan."],
    ["J2 up / down", "Enrollment went up by 20% in 2024.", "Enrollment went down by 20% in 2024."],
    ["J3 under / over, no number next to it", "The pantry project came in under budget.", "The pantry project came in over budget."],
    ["J4 in / out", "The program serves in-state students.", "The program serves out-of-state students."],
    ["J5 within / beyond", "The clinic serves families within Greene County.", "The clinic serves families beyond Greene County."],
    ["J6 behind / on", "The building project is behind schedule.", "The building project is on schedule."],
    ["J7 above / below, no number next to it", "Wait times stayed above the state average.", "Wait times stayed below the state average."],
    ["J8 pronouns: who acts", "We train their volunteers.", "They train our volunteers."],
    ["J9 is / was", "The pantry is open on Saturdays.", "The pantry was open on Saturdays."],
    ["J10 has / had", "The clinic has a dental program.", "The clinic had a dental program."],
    ["J11 a cause added with so", "Enrollment rose 20% and the clinic hired 3 staff.", "Enrollment rose 20%, so the clinic hired 3 staff."],
    ["J12 than dropped", "The clinic served more clients than last year.", "The clinic served more clients last year."],
    ["J13 with / against", "Hope Church runs the pantry with Grace Church.", "Hope Church runs the pantry against Grace Church."],
  ])("%s is refused under improve clarity (ruling T11-g)", (_, from, to) => {
    expect(oneSentence(from, to)).toEqual(changed);
  });

  it("J14 under align, J15 under strengthen evidence, and the controls K1, K2, L1, L2 are refused", () => {
    expect(oneSentence("The county board voted for the shelter plan.", "The county board voted against the shelter plan.", "align_criteria")).toEqual(changed);
    expect(oneSentence("The county board voted for the shelter plan.", "The county board voted against the shelter plan.", "strengthen_evidence")).toEqual(lost);
    expect(oneSentence("The county board voted for the shelter plan.", "The county board rejected the shelter plan.")).toEqual(changed);
    expect(oneSentence("Wait times stayed above 50% of the state average.", "Wait times stayed below 50% of the state average.")).toEqual(lost); // a qualifier: the check drops it
    expect(oneSentence("Springfield Food Bank partners with Our House.", "Springfield Food Bank partners with Their House.")).toEqual(lost); // the check drops the untraced name
    expect(direct("improve_clarity", body([s("Springfield Food Bank partners with Our House.", ["fact:-1"])]),
      body([s("Springfield Food Bank partners with Their House.", ["fact:-1"])]))).toEqual(changed);
  });

  it("an article or 'of' added or dropped is still accepted", () => {
    expect(oneSentence("The county board voted for the shelter plan.", "County board voted for a shelter plan.")).toEqual({ ok: true });
    expect(oneSentence("Wait times stayed above 50% of the state average.", "Wait times stayed above 50% of state average.")).toEqual({ ok: true });
  });
});

describe("the edit prompts", () => {
  it("each holds the section writer's rules and its own, under a version, naming no vendor; align's answers are bounded", () => {
    expect([CLARITY_PROMPT_VERSION, EVIDENCE_PROMPT_VERSION, ALIGN_PROMPT_VERSION]).toEqual(["clarity-4", "evidence-3", "align-4"]); // fix round 1: a hidden sentence is left out
    for (const system of [CLARITY_SYSTEM, EVIDENCE_SYSTEM, ALIGN_SYSTEM]) {
      expect(system).toContain("Leave out each sentence of the current version that shows [removed]: it is kept as it is."); // asStored puts it back (ruling M-f)
      expect(system.startsWith(WRITE_SYSTEM)).toBe(true);
      expect(system).toMatch(/draft/);
      expect(system).not.toMatch(/claude|anthropic|openai|\bgpt/i);
    }
    expect(CLARITY_SYSTEM).toMatch(/about, approximately, up to, at least, nearly, over, under, more than, less than/);
    const json = z.toJSONSchema(alignAnswerSchema) as unknown as { properties: { answers: { maxItems?: number; items: { properties: { criterionRefKeys: { maxItems?: number } } } } } };
    expect([json.properties.answers.maxItems, json.properties.answers.items.properties.criterionRefKeys.maxItems].every((n) => (n ?? 0) > 0)).toBe(true);
  });

  it("an edit's input says the task and carries the current version in its draft block", () => {
    const parsed = parseWriterInput(JSON.parse(readFileSync("tests/fixtures/grants/writer/packets/nsf-rubric-full.json", "utf8")));
    if (!parsed.ok) throw new Error(parsed.issues.join("; "));
    const row: SectionRow = { title: "Project Description", required: true, source_ref_keys: [], criterion_ref_keys: [], limit_kind: null, limit_value: null, word_budget: null, plan_notes: null };
    const tasks = (["improve_clarity", "strengthen_evidence", "align_criteria"] as const).map((action) => {
      const built = buildWriteInput({ packet: parsed.input }, row, action, before);
      const data = JSON.parse(built) as { task: string; draft: unknown }; // final merge: JSON alone, the draft a key of it
      expect(data.draft).toEqual(before);
      return data.task;
    });
    expect(tasks).toEqual([expect.stringMatching(/clarity/i), expect.stringMatching(/evidence/i), expect.stringMatching(/criteria/i)]);
  });
});
