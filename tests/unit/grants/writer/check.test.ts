// Grant writer Phase 4 Task 8 (spec §10.3): checkDraft on the shared case table, in both modes. Model mode drops a failing sentence and
// records its first rule; staff mode keeps it and flags every rule it fails. Task 9's pgTAP reads the same table for the structural rules.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Ref, textHash } from "@/lib/grants/writer/contract/refs";
import type { SectionBody, Sentence } from "@/lib/grants/writer/draft/body";
import { checkDraft, type Flag, US_STATES } from "@/lib/grants/writer/draft/check";
import { bannedIn } from "@/lib/grants/writer/draft/words";

type Ctx = Omit<Parameters<typeof checkDraft>[2], "mode">;
type Case = { name: string; structural: boolean; sentences: Sentence[]; fails: { sentenceId: number; rules: Flag["rule"][] }[]; ctx?: Partial<Ctx> };
const table = JSON.parse(readFileSync("tests/fixtures/grants/writer/check-cases.json", "utf8")) as { refs: Omit<Ref, "textHash">[]; ctx: Ctx; cases: Case[] };
const refs: Ref[] = table.refs.map((r) => ({ ...r, textHash: textHash(r.text) }));
const bodyOf = (sentences: Sentence[]): SectionBody => ({ paragraphs: [{ sentences }] });
const STRUCTURAL: readonly Flag["rule"][] = ["cite_unknown", "basis_only_cited", "cite_missing", "banned_word", "quote_too_long", "link_only_quoted", "gap_shape"];

describe("checkDraft on the case table", () => {
  it.each(table.cases)("$name", (c) => {
    const ctx = { ...table.ctx, ...c.ctx };
    const body = bodyOf(c.sentences);
    const failing = new Set(c.fails.map((f) => f.sentenceId));

    const model = checkDraft(body, refs, { ...ctx, mode: "model" });
    expect(model.dropped).toEqual(c.fails.map((f) => ({ sentenceId: f.sentenceId, rule: f.rules[0] })));
    expect(model.flags).toEqual([]);
    // the sentences kept are the ones given, kind and cites unchanged
    expect(model.kept.paragraphs.flatMap((p) => p.sentences)).toEqual(c.sentences.filter((s) => !failing.has(s.id)));

    const staff = checkDraft(body, refs, { ...ctx, mode: "staff" });
    expect(staff.kept).toEqual(body);
    expect(staff.dropped).toEqual([]);
    expect(staff.flags.map(({ sentenceId, rule }) => ({ sentenceId, rule }))).toEqual(c.fails.flatMap((f) => f.rules.map((rule) => ({ sentenceId: f.sentenceId, rule }))));
    for (const flag of staff.flags) expect(flag.detail.length).toBeGreaterThan(0);
  });

  it("marks a case structural only when it tests a structural rule (review probes are all marked false)", () => {
    for (const c of table.cases.filter((x) => x.structural))
      expect(c.fails.length === 0 || c.fails.some((f) => f.rules.some((r) => STRUCTURAL.includes(r))), c.name).toBe(true);
  });
});

describe("checkDraft", () => {
  const ctx = (mode: "model" | "staff") => ({ ...table.ctx, mode });
  const fact = (id: number, text: string, cites: string[]): Sentence => ({ id, text, kind: "fact", cites });

  it("never relabels a model sentence: a fact sentence with no source is dropped, not kept as framing", () => {
    const { kept, dropped } = checkDraft(bodyOf([fact(1, "The food bank serves the county.", [])]), refs, ctx("model"));
    expect(kept.paragraphs).toEqual([]);
    expect(dropped).toEqual([{ sentenceId: 1, rule: "cite_missing" }]);
  });

  it("removes a paragraph whose sentences were all dropped, and leaves the given body as it was", () => {
    const body: SectionBody = {
      paragraphs: [
        { sentences: [fact(1, "Acme Food Bank served 1,020 clients.", ["fact:-101"])] },
        { sentences: [fact(2, "Springfield Food Bank served 1,020 clients.", ["fact:-101"])] },
      ],
    };
    const copy = structuredClone(body);
    expect(checkDraft(body, refs, ctx("model")).kept).toEqual({ paragraphs: [body.paragraphs[1]] });
    expect(body).toEqual(copy);
  });

  it("names the untraced tokens in one flag per rule", () => {
    const { flags } = checkDraft(bodyOf([fact(1, "Springfield Food Bank served 1,200 clients in 2021.", ["fact:-101"])]), refs, ctx("staff"));
    expect(flags).toHaveLength(1);
    expect(flags[0]!.detail).toContain("1,200");
    expect(flags[0]!.detail).toContain("2021");
  });

  it("reads a word that is an object key (constructor) as a plain word", () => {
    const { flags } = checkDraft(bodyOf([fact(1, "The constructor built 3 sites for Springfield Food Bank.", ["fact:-101"])]), refs, ctx("staff"));
    expect(flags.map((f) => f.rule)).toEqual(["number_untraced"]);
  });

  it("reads a budget total only when the sentence cites a budget line", () => {
    const { flags } = checkDraft(bodyOf([fact(1, "The total request is $75,000.", ["fact:-102"])]), refs, ctx("staff"));
    expect(flags.map((f) => f.rule)).toEqual(["number_untraced"]);
  });

  it("ruling WL1-e: the state table is the 50 states and DC, each pair as the postal service writes it", () => {
    // fix round 1 (M4): every pair, checked against this list written out apart from the table
    const pairs = [["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"], ["CO", "Colorado"],
      ["CT", "Connecticut"], ["DE", "Delaware"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"],
      ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"], ["MD", "Maryland"],
      ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"],
      ["NE", "Nebraska"], ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"],
      ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"],
      ["RI", "Rhode Island"], ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"],
      ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"], ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
      ["DC", "District of Columbia"]];
    expect(pairs.length).toBe(51);
    expect([...US_STATES].sort()).toEqual(pairs.sort());
  });
});

describe("bannedIn", () => {
  it("names AI tools, vendors and models", () => {
    for (const text of ["Drafted with Claude.", "Anthropic reviewed it.", "An OpenAI model.", "ChatGPT wrote this.", "GPT-4 helped.", "Gemini helped.",
                        "Copilot helped.", "This text is AI-generated.", "It was written by AI."])
      expect(bannedIn(text), text).not.toBeNull();
    for (const text of ["The clinic trains farm workers in AI literacy.", "The team will pilot the program in two towns."])
      expect(bannedIn(text), text).toBeNull();
  });
});
