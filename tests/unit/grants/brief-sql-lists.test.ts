// Phase 3 Task 29 (spec §4.7; task-29-carries.md notes 3 and 4): the strategy brief tables check closed lists, and private.grant_banned_words
// is bannedWords' SQL twin. The lists in 20261115002900_grants_briefs.sql must equal the TypeScript ones, and both banned-word rules answer the
// shared case table that supabase/tests/grants_p3_briefs.test.sql carries inline. Pure.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GRANT_DOC_KINDS } from "@/lib/grants/documents";
import { NV_REASONS } from "@/lib/grants/eligibility";
import { FACT_CATALOGUE, STATES } from "@/lib/grants/facts";
import { bannedWords, BRIEF_SECTIONS, CLAIM_TYPES, CODE_REF_KINDS, REF_KINDS } from "@/lib/grants/research/claims";
import { SHOWN_BY_FACT } from "@/lib/grants/strategy-state";

const sql = readFileSync("supabase/migrations/20261115002900_grants_briefs.sql", "utf8");
// fix round 1 (ruling T29-a (a)): needed_fact_key's list is re-made here, with every fact key
const fix = readFileSync("supabase/migrations/20261115002910_grants_briefs_fix.sql", "utf8");
// Task 39: reviewer_feedback joins the document kinds, and its migration re-makes the three checks that list them
const consents = readFileSync("supabase/migrations/20261115003900_grants_consents.sql", "utf8");
// every list a migration marks `-- <NAME> (<file>.ts)`: the values of the first `in (...)` after the marker, in order
const listsAfter = (name: string, source = sql) =>
  [...source.matchAll(new RegExp(`-- ${name} \\([a-z]+\\.ts\\)\\n[\\s\\S]*? in \\(([^)]*)\\)`, "g"))].map((m) =>
    (m[1] ?? "").split(",").map((v) => v.trim().replace(/^'|'$/g, "")));

describe("the brief tables' closed lists equal the TypeScript ones", () => {
  // Task 43a fix round 1 (M-7): a lead's jurisdiction and the agency's coverage_states take only the STATES list (facts.ts), in both checks
  it("the states a lead and the covered states take (20261115004310)", () => {
    const fix43 = readFileSync("supabase/migrations/20261115004310_grants_programs_fix.sql", "utf8");
    const lists = [...fix43.matchAll(/-- STATES \(facts\.ts\)\r?\n[^\n]*?(?: in \(|array\[)([^)\]]*)/g)]
      .map((m) => (m[1] ?? "").split(",").map((v) => v.trim().replace(/^'|'$/g, "")));
    expect(lists).toEqual([[...STATES], [...STATES]]);
  });

  // Task 43a (ruling G3C-c): grant_brief_claim_refs.kind gains program, which code's own claims alone cite
  it("the reference kinds code may cite (20261115004300)", () => {
    const programs = readFileSync("supabase/migrations/20261115004300_grants_programs.sql", "utf8");
    expect(listsAfter("CODE_REF_KINDS", programs)).toEqual([[...CODE_REF_KINDS]]);
    expect(CODE_REF_KINDS).toEqual([...REF_KINDS, "program"]);
  });

  it("sections (the claims' check and the save's notes), labels, reference kinds, document kinds and fact keys (the fix's list)", () => {
    expect(listsAfter("BRIEF_SECTIONS")).toEqual([[...BRIEF_SECTIONS], [...BRIEF_SECTIONS]]);
    expect(listsAfter("CLAIM_TYPES")).toEqual([[...CLAIM_TYPES]]);
    expect(listsAfter("REF_KINDS")).toEqual([[...REF_KINDS]]);
    // grant_documents.kind, grant_retention_policies.applies_kind and grant_brief_claims.needed_doc_kind
    expect(listsAfter("GRANT_DOC_KINDS", consents)).toEqual([[...GRANT_DOC_KINDS], [...GRANT_DOC_KINDS], [...GRANT_DOC_KINDS]]);
    expect(listsAfter("FACT_CATALOGUE", fix)).toEqual([Object.keys(FACT_CATALOGUE)]);
  });

  // Task 42d: a finding's cause (NV_REASONS), the needs stored on rules and statements, and the two literal tables the SQL twins carry
  const five = readFileSync("supabase/migrations/20261115004230_grants_gate_fix_five.sql", "utf8");
  const jsonAfter = (name: string) => [...five.matchAll(new RegExp(`-- ${name} \\([a-z-]+\\.ts\\)\\n[^']*'(\\{.*?\\})'::jsonb`, "g"))]
    .map((m) => JSON.parse((m[1] ?? "").replaceAll("''", "'")) as unknown);
  it("the cause, the stored needs, SHOWN_BY_FACT and the fact names (20261115004230)", () => {
    expect(listsAfter("NV_REASONS", five)).toEqual([[...NV_REASONS]]);
    expect(listsAfter("FACT_CATALOGUE", five)).toEqual([Object.keys(FACT_CATALOGUE), Object.keys(FACT_CATALOGUE)]);
    expect(listsAfter("GRANT_DOC_KINDS", five)).toEqual([[...GRANT_DOC_KINDS], [...GRANT_DOC_KINDS]]);
    expect(jsonAfter("SHOWN_BY_FACT")).toEqual([SHOWN_BY_FACT, SHOWN_BY_FACT]);
    expect(jsonAfter("FACT_LABELS")).toEqual([Object.fromEntries(Object.entries(FACT_CATALOGUE).map(([key, spec]) => [spec.label.toLowerCase(), key]))]);
  });
});

// JavaScript reads \b as an ASCII word boundary and . as any character but a line break; the SQL spells both out, so a word next to an accented
// letter, or a span over a line break, gets the same answer in both
const asSql = (source: string) =>
  source.replace(/\\b(?=[a-z])/g, "(?<![A-Za-z0-9_])").replace(/\\b/g, "(?![A-Za-z0-9_])").replaceAll(".{", "[^\\n\\r\\u2028\\u2029]{");
const tsSource = readFileSync("src/lib/grants/research/claims.ts", "utf8");
const tsPattern = (name: string) => tsSource.match(new RegExp(`const ${name} = /(.+)/i;`))?.[1];

// Task 34 fix rounds 1 and 2 (rulings T34-a M-3, T34-b): the twin is re-created whole, with the funding-rate words only; final review M-2:
// and again with the award wording widened
const rates = readFileSync("supabase/migrations/20261115005200_grants_final_fixes.sql", "utf8");

describe("private.grant_banned_words is bannedWords in SQL", () => {
  it("has the same words as PROMISE and AWARD_WORDING", () => {
    const patterns = [...rates.matchAll(/t ~\* '([^']+)'/g)].map((m) => m[1]);
    expect(patterns).toHaveLength(2);
    expect(patterns).toEqual([tsPattern("PROMISE"), tsPattern("AWARD_WORDING")].map((p) => asSql(p ?? "missing")));
  });

  type BannedCase = { text: string; banned: boolean };
  const cases = JSON.parse(
    readFileSync("supabase/tests/grants_p3_briefs.test.sql", "utf8").match(/\$banned_cases\$([\s\S]*?)\$banned_cases\$/)?.[1] ?? "[]",
  ) as BannedCase[];

  it("answers the shared case table as the pgTAP file expects", () => {
    expect(cases.length).toBeGreaterThanOrEqual(25);
    expect(cases.filter((c) => !c.banned).length).toBeGreaterThanOrEqual(8);
    for (const c of cases) expect(bannedWords(c.text) !== null, JSON.stringify(c.text)).toBe(c.banned);
  });
});
