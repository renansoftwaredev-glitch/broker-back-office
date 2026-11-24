// Grant writer Phase 4 Task 9 (spec §10.1, §10.3; ruling T6-M9): the shared case tables of supabase/tests/grants_p4_versions.test.sql,
// which runs them through private.grant_writer_counts, private.grant_writer_body_valid and private.grant_writer_banned. Here each copy is
// checked against its TypeScript source, so the SQL twins are tested on exactly the cases the TypeScript halves are.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bannedWords } from "@/lib/grants/research/claims";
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
    // the versions test's proposal has no budget (budget cites are tested in grants_p4_budget.test.sql, ruling T14-a) and SQL takes its
    // quote limits from the input, so a structural case never names a budget line of the ctx and never sets a ctx of its own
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

  // Fix round 1: the SQL twins take JavaScript's \s and \p{N} as written-out code-point ranges (private.grant_js_space and
  // private.grant_js_number), not the database's locale classes; each must be exactly what this Node's regexes match.
  it("private.grant_js_space and private.grant_js_number are \\s and \\p{N}, range for range", () => {
    const esc = (cp: number) => (cp > 0xffff ? `\\U${cp.toString(16).toUpperCase().padStart(8, "0")}` : `\\u${cp.toString(16).toUpperCase().padStart(4, "0")}`);
    const ranges = (re: RegExp) => {
      const out: string[] = [];
      let start = -1;
      for (let cp = 0; cp <= 0x110000; cp++) {
        const hit = cp <= 0x10ffff && re.test(String.fromCodePoint(cp));
        if (hit && start < 0) start = cp;
        if (!hit && start >= 0) {
          out.push(start === cp - 1 ? esc(start) : `${esc(start)}-${esc(cp - 1)}`);
          start = -1;
        }
      }
      return out.join("");
    };
    const body = (file: string, fn: string) =>
      new RegExp(`create function private\\.${fn}\\(\\) returns text[\\s\\S]*?select '([^']*)'::text`).exec(readFileSync(`supabase/migrations/${file}`, "utf8"))?.[1];
    expect(body("20261124100330_grants_writer_plan.sql", "grant_js_space")).toBe(ranges(/^\s$/u));
    expect(body("20261124100340_grants_writer_versions.sql", "grant_js_number")).toBe(ranges(/^\p{N}$/u));
  });

  it("$words$: bannedIn gives each sample's hit, and every pattern of BANNED_WORDS is the first match of a sample", () => {
    const samples = literal("words") as { text: string; hit: string | null }[];
    for (const w of samples) expect(bannedIn(w.text), w.text).toBe(w.hit);
    // sync S2 (rulings S2-a, S2-f, S2-g): one list. Phase 3's bannedWords refuses its own words, and the hit is a stretch it refuses;
    // BANNED_WORDS holds only Phase 4's additions, which decide the rest
    for (const w of samples.filter((x) => bannedWords(x.text) !== null)) expect(bannedWords(w.hit ?? ""), w.text).not.toBeNull();
    const own = samples.filter((w) => bannedWords(w.text) === null);
    for (const w of own) expect(w.hit !== null, w.text).toBe(BANNED_WORDS.some((re) => re.test(w.text)));
    const first = new Set(own.map((w) => BANNED_WORDS.findIndex((re) => re.test(w.text))));
    expect([...BANNED_WORDS.keys()].filter((i) => !first.has(i))).toEqual([]);
    expect(BANNED_WORDS.filter((re) => ["We guarantee it.", "The odds are good.", "Past winners."].some((t) => re.test(t)))).toEqual([]);
  });
});
