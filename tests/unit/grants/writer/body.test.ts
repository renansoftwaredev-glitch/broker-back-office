// Grant writer Phase 4 Task 8 (spec §10.1, §10.6, §11): the section body's schema, its counts (on the shared count table, which
// private.grant_writer_counts must equal, Task 9), rebasing a body onto new research, and the sentence-level history compare.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Ref, textHash } from "@/lib/grants/writer/contract/refs";
import { BODY_SENTENCES_MAX, type SectionBody, SectionBodySchema, SENTENCE_MAX_CHARS, type Sentence } from "@/lib/grants/writer/draft/body";
import { counts } from "@/lib/grants/writer/draft/counts";
import { diffBodies } from "@/lib/grants/writer/draft/diff";
import { rebaseBody } from "@/lib/grants/writer/draft/rebase";

const table = JSON.parse(readFileSync("tests/fixtures/grants/writer/count-cases.json", "utf8")) as {
  cases: { name: string; paragraphs: string[][]; words: number; characters: number }[];
};
let nextId = 1;
const s = (text: string, cites: string[] = [], kind: Sentence["kind"] = "fact"): Sentence => ({ id: nextId++, text, kind, cites });
const body = (...paragraphs: Sentence[][]): SectionBody => ({ paragraphs: paragraphs.map((sentences) => ({ sentences })) });

describe("SectionBodySchema", () => {
  const ok = () => body([s("The food bank serves the county.", ["fact:-101", "budget:-5"])], [{ ...s("Information needed: staff.", [], "gap"), gap: { factKey: "employees" } }]);

  it("takes a body of cited sentences and gaps", () => {
    expect(SectionBodySchema.safeParse(ok()).success).toBe(true);
    expect(SectionBodySchema.safeParse({ paragraphs: [] }).success).toBe(true);
  });

  it("refuses an over-long, blank or NUL text, a repeated id or cite, an unknown kind or cite form, an empty paragraph and an extra field", () => {
    const bad = (edit: (b: SectionBody) => void) => {
      const b = ok();
      edit(b);
      return SectionBodySchema.safeParse(b).success;
    };
    const first = (b: SectionBody) => b.paragraphs[0]!.sentences[0]!;
    expect(bad((b) => { first(b).text = "a".repeat(SENTENCE_MAX_CHARS); })).toBe(true);
    expect(bad((b) => { first(b).text = "a".repeat(SENTENCE_MAX_CHARS + 1); })).toBe(false);
    expect(bad((b) => { first(b).text = "   "; })).toBe(false);
    expect(bad((b) => { first(b).text = "A\u0000B"; })).toBe(false);
    expect(bad((b) => { b.paragraphs[1]!.sentences[0]!.id = first(b).id; })).toBe(false);
    expect(bad((b) => { first(b).cites = ["fact:-101", "fact:-101"]; })).toBe(false);
    expect(bad((b) => { (first(b) as { kind: string }).kind = "claim"; })).toBe(false);
    expect(bad((b) => { first(b).cites = ["Fact -101"]; })).toBe(false);
    expect(bad((b) => { b.paragraphs.push({ sentences: [] }); })).toBe(false);
    expect(bad((b) => { (first(b) as Record<string, unknown>).note = "x"; })).toBe(false);
  });

  it("refuses more than BODY_SENTENCES_MAX sentences in all", () => {
    // paragraphs of 100 sentences, each paragraph within its own limit
    const paragraphs = (n: number) => Array.from({ length: n / 100 }, (_, p) => ({
      sentences: Array.from({ length: 100 }, (_, i) => ({ id: p * 100 + i + 1, text: "Text.", kind: "framing" as const, cites: [] })),
    }));
    expect(SectionBodySchema.safeParse({ paragraphs: paragraphs(BODY_SENTENCES_MAX) }).success).toBe(true);
    expect(SectionBodySchema.safeParse({ paragraphs: paragraphs(BODY_SENTENCES_MAX + 100) }).success).toBe(false);
  });
});

describe("counts on the count table", () => {
  it.each(table.cases)("$name", (c) => {
    const b = body(...c.paragraphs.map((texts) => texts.map((t) => s(t))));
    expect(counts(b)).toEqual({ words: c.words, characters: c.characters });
    // characters are the joined text's characters: one space between sentences, one newline between paragraphs
    expect(c.characters).toBe(Array.from(c.paragraphs.map((p) => p.join(" ")).join("\n")).length);
  });

  it("counts an empty body as nothing", () => {
    expect(counts({ paragraphs: [] })).toEqual({ words: 0, characters: 0 });
  });
});

describe("rebaseBody", () => {
  const ref = (key: string, text: string): Ref => ({ key, kind: "fact", claimType: "verified_fact", label: key, text, textHash: textHash(text), usableFor: "fact" });
  const oldRefs = [ref("fact:-1", "Old text one."), ref("fact:-2", "Old text two."), ref("fact:-3", "Old text three.")];
  const newRefs = [ref("fact:-1", "Old text one."), ref("fact:-2", "New text two."), ref("fact:-4", "Another source.")];

  it("carries a cite whose key and hash match, drops one whose text changed or whose key is gone, and flags their sentences", () => {
    const given = body([s("Kept.", ["fact:-1"]), s("Changed.", ["fact:-1", "fact:-2"])], [s("Gone.", ["fact:-3"]), s("Budget.", ["budget:-5"])]);
    const ids = given.paragraphs.flatMap((p) => p.sentences.map((x) => x.id));
    const { body: rebased, flags } = rebaseBody(given, oldRefs, newRefs);
    expect(rebased.paragraphs.map((p) => p.sentences.map((x) => x.cites))).toEqual([[["fact:-1"], ["fact:-1"]], [[], ["budget:-5"]]]);
    expect(rebased.paragraphs.flatMap((p) => p.sentences.map((x) => [x.id, x.text, x.kind]))).toEqual(given.paragraphs.flatMap((p) => p.sentences.map((x) => [x.id, x.text, x.kind])));
    expect(flags.map((f) => [f.sentenceId, f.rule])).toEqual([[ids[1], "source_changed"], [ids[2], "source_changed"]]);
    expect(flags[0]!.detail).toContain("fact:-2");
    expect(flags[1]!.detail).toContain("fact:-3");
  });

  it("drops a cite the old research did not hold, even when the new research has it", () => {
    const { body: rebased, flags } = rebaseBody(body([s("Odd.", ["fact:-4"])]), oldRefs, newRefs);
    expect(rebased.paragraphs[0]!.sentences[0]!.cites).toEqual([]);
    expect(flags.map((f) => f.rule)).toEqual(["source_changed"]);
  });
});

describe("diffBodies", () => {
  const texts = (...t: string[]) => body(t.map((x) => s(x, [], "framing")));

  it("gives one changed sentence for a one-sentence edit", () => {
    expect(diffBodies(texts("One.", "Two.", "Three."), texts("One.", "Two, edited.", "Three."))).toEqual([
      { op: "same", before: "One.", after: "One." },
      { op: "changed", before: "Two.", after: "Two, edited." },
      { op: "same", before: "Three.", after: "Three." },
    ]);
  });

  it("gives added and removed sentences, across paragraphs", () => {
    const a = body([s("One.", [], "framing")], [s("Two.", [], "framing"), s("Three.", [], "framing")]);
    expect(diffBodies(a, texts("One.", "New.", "Three."))).toEqual([
      { op: "same", before: "One.", after: "One." },
      { op: "changed", before: "Two.", after: "New." },
      { op: "same", before: "Three.", after: "Three." },
    ]);
    expect(diffBodies(texts("One.", "Two."), texts("One.", "Added.", "Two."))).toEqual([
      { op: "same", before: "One.", after: "One." },
      { op: "added", after: "Added." },
      { op: "same", before: "Two.", after: "Two." },
    ]);
    expect(diffBodies(texts("One.", "Two.", "Three."), texts("Three."))).toEqual([
      { op: "removed", before: "One." },
      { op: "removed", before: "Two." },
      { op: "same", before: "Three.", after: "Three." },
    ]);
    expect(diffBodies({ paragraphs: [] }, texts("One."))).toEqual([{ op: "added", after: "One." }]);
  });
});
