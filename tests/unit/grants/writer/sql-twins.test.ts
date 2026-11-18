// Grant writer Phase 4 Task 9 (spec §10.1, §10.3; ruling T6-M9): the shared case tables of supabase/tests/grants_p4_versions.test.sql,
// which runs them through private.grant_writer_counts, private.grant_writer_body_valid and private.grant_writer_banned. Here each copy is
// checked against its TypeScript source, so the SQL twins are tested on exactly the cases the TypeScript halves are.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BANNED_WORDS, bannedIn } from "@/lib/grants/writer/draft/words";

const sql = readFileSync("supabase/tests/grants_p4_versions.test.sql", "utf8");
const literal = (tag: string): unknown => {
  const parts = sql.split(`$${tag}$`);
  expect(parts.length, tag).toBe(3); // one literal of each tag
  return JSON.parse(parts[1]!);
};
const STRUCTURAL = ["cite_unknown", "basis_only_cited", "cite_missing", "banned_word", "quote_too_long", "link_only_quoted", "gap_shape"];

describe("the pgTAP copies of the case tables", () => {
  it("$counts$ is count-cases.json's cases", () => {
    expect(literal("counts")).toEqual(JSON.parse(readFileSync("tests/fixtures/grants/writer/count-cases.json", "utf8")).cases);
  });

  it("$check$ is check-cases.json's structural cases, their structural fails, the refs they cite and the quote limits", () => {
    type Case = { name: string; structural: boolean; sentences: { cites: string[] }[]; fails: { sentenceId: number; rules: string[] }[]; ctx?: unknown };
    const t = JSON.parse(readFileSync("tests/fixtures/grants/writer/check-cases.json", "utf8")) as {
      refs: Record<string, unknown>[]; ctx: { budgetLines: { id: number }[]; maxQuoteWords: Record<string, number> }; cases: Case[];
    };
    const cases = t.cases.filter((c) => c.structural);
    // SQL has no budget until Task 14 and takes its quote limits from the input, so a structural case never names a budget line of the
    // ctx and never sets a ctx of its own
    const lines = new Set(t.ctx.budgetLines.map((l) => `budget:${l.id}`));
    for (const c of cases) {
      expect(c.ctx, c.name).toBeUndefined();
      expect(c.sentences.flatMap((s) => s.cites).filter((k) => lines.has(k)), c.name).toEqual([]);
    }
    const used = new Set(cases.flatMap((c) => c.sentences.flatMap((s) => s.cites)));
    expect(literal("check")).toEqual({
      refs: t.refs.filter((r) => used.has(r.key as string)).map(({ key, kind, claimType, label, usableFor, text }) => ({ key, kind, claimType, label, usableFor, text })),
      maxQuoteWords: t.ctx.maxQuoteWords,
      cases: cases.map((c) => ({
        name: c.name,
        sentences: c.sentences,
        fails: c.fails.map((f) => ({ sentenceId: f.sentenceId, rules: f.rules.filter((r) => STRUCTURAL.includes(r)) })).filter((f) => f.rules.length > 0),
      })),
    });
  });

  it("$words$: bannedIn gives each sample's hit, and every pattern of BANNED_WORDS is the first match of a sample", () => {
    const samples = literal("words") as { text: string; hit: string | null }[];
    for (const w of samples) expect(bannedIn(w.text), w.text).toBe(w.hit);
    const first = new Set(samples.map((w) => BANNED_WORDS.findIndex((re) => re.test(w.text))));
    expect([...BANNED_WORDS.keys()].filter((i) => !first.has(i))).toEqual([]);
    // the share rule: a percent next to success or approval, which no pattern of the list matches
    expect(samples.some((w) => w.hit !== null && BANNED_WORDS.every((re) => !re.test(w.text)))).toBe(true);
  });
});
