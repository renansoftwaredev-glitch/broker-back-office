// Phase 3 Task 42a fix round 1 (task-42a-review.md M-2, M-6): the shared case tables of tests/fixtures/grants/twin-cases.json. The same rows
// are copied into supabase/tests/grants_p3_twin_cases.test.sql (by grants_p3_twin_cases.cases.mjs), where private.grant_names_customer,
// private.grant_dates_of and private.grant_without_dates answer them; here namesCustomer, datesIn and withoutDates do. Task 42c (Gate 3C M-2):
// private.grant_pattern_value and patternValue answer the pattern table. Task 42d: needDiffers and private.grant_need_differs (eval gap 6),
// heldEvidence and private.grant_evidence_held (ruling T42c-b), knownFacts and private.grant_known_fact_ids (Minor 8), SHOWN_BY_FACT, and the
// fact key each rule kind reads (private.grant_rule_need_key), proved here with the engine itself. Final review M-2: bannedWords and
// private.grant_banned_words on award wording. Pure.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { patternValue, type PatternNumbers } from "@/lib/grants/awards/patterns";
import type { FactRecord } from "@/lib/grants/data";
import { compare, type Requirement } from "@/lib/grants/eligibility";
import { RULE_SCHEMAS } from "@/lib/grants/eligibility/comparators";
import { knownFacts } from "@/lib/grants/evidence";
import { datesIn, withoutDates } from "@/lib/grants/extract/quote-check";
import { FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import { heldEvidence, needDiffers } from "@/lib/grants/research/check-brief";
import { bannedWords } from "@/lib/grants/research/claims";
import { namesCustomer } from "@/lib/grants/research/quote-rule";
import { SHOWN_BY_FACT } from "@/lib/grants/strategy-state";

type NameCase = { name: string; text: string; quote: string; quote_found: boolean; names: string[]; refused: boolean };
type DateCase = { name: string; text: string; dates: string[]; rest: string };
type PatternCase = { name: string; kind: string; filters: Record<string, string>; value: unknown };
type RuleNeedCase = { name: string; kind: string; rule: unknown; needs_fact_key: string | null };
type NeedCase = {
  name: string; claim: { needed_fact_key: string | null; needed_doc_kind: string | null }; row: { needs_fact_key: string | null; needs_doc_kind: string | null }; differs: boolean;
};
type HeldCase = {
  name: string; claim: { needed_fact_key: string | null; needed_doc_kind: string | null; needed_other: string | null }; usable_keys: string[]; held_kinds: string[];
  reason: string | null;
};
type KnownCase = {
  name: string; today: string; known: number[];
  facts: Pick<FactRecord, "id" | "field_key" | "value" | "state" | "created_at" | "valid_until" | "supersedes_id" | "document_id" | "quote">[];
};
const tables = JSON.parse(readFileSync("tests/fixtures/grants/twin-cases.json", "utf8")) as {
  names: NameCase[]; dates: DateCase[]; pattern_numbers: PatternNumbers; patterns: PatternCase[]; shown_by_fact: Record<string, string>;
  rule_needs: RuleNeedCase[]; need_differs: NeedCase[]; held: HeldCase[]; known_facts: KnownCase[]; banned_words: { name: string; text: string; banned: boolean }[];
};
const sql = readFileSync("supabase/tests/grants_p3_twin_cases.test.sql", "utf8");
const copied = (mark: string) => JSON.parse(sql.match(new RegExp(`\\$${mark}\\$([\\s\\S]*?)\\$${mark}\\$`))?.[1] ?? "null");

describe("the shared twin tables", () => {
  it("are the copies the pgTAP file carries (node supabase/tests/grants_p3_twin_cases.cases.mjs writes them)", () => {
    expect(copied("name_cases")).toEqual(tables.names);
    expect(copied("date_cases")).toEqual(tables.dates);
    expect(copied("pattern_numbers")).toEqual(tables.pattern_numbers);
    expect(copied("pattern_cases")).toEqual(tables.patterns);
    expect(copied("shown_by_fact")).toEqual(tables.shown_by_fact);
    expect(copied("rule_need_cases")).toEqual(tables.rule_needs);
    expect(copied("need_cases")).toEqual(tables.need_differs);
    expect(copied("held_cases")).toEqual(tables.held);
    expect(copied("known_cases")).toEqual(tables.known_facts);
    expect(copied("award_word_cases")).toEqual(tables.banned_words);
    expect(tables.names.some((c) => c.refused) && tables.names.some((c) => !c.refused)).toBe(true);
  });

  it.each(tables.names.map((c) => [c.name, c] as const))("namesCustomer: %s", (_, c) => {
    expect(namesCustomer({ text: c.text, quote: c.quote, quoteFound: c.quote_found }, c.names)).toBe(c.refused);
  });

  it.each(tables.dates.map((c) => [c.name, c] as const))("datesIn and withoutDates: %s", (_, c) => {
    expect([...datesIn(c.text)].sort()).toEqual(c.dates);
    expect(withoutDates(c.text)).toBe(c.rest);
  });

  it.each(tables.patterns.map((c) => [c.name, c] as const))("patternValue: %s", (_, c) => {
    expect(patternValue(tables.pattern_numbers, c.kind, c.filters)).toEqual(c.value);
  });

  it("SHOWN_BY_FACT is the table's pair (SQL's two helpers answer the need and held cases that use it)", () => {
    expect(SHOWN_BY_FACT).toEqual(tables.shown_by_fact);
  });

  // never a guess: a rule kind's need is the fact key the engine itself names missing when the customer has no facts at all (a rule it can
  // read; a rule it cannot read, and a kind with no need, are answered by SQL alone)
  it.each(tables.rule_needs.map((c) => [c.name, c] as const))("the fact a rule reads: %s", (_, c) => {
    const schema = Object.hasOwn(RULE_SCHEMAS, c.kind) ? RULE_SCHEMAS[c.kind as keyof typeof RULE_SCHEMAS] : null;
    if (c.needs_fact_key === null || !schema?.safeParse(c.rule).success) return;
    const rule: Requirement = {
      id: 1, kind: c.kind as Requirement["kind"], rule: c.rule, requirement_text: c.name, citation_url: "https://example.org", citation_section: null, severity: "hard", approved: true,
    };
    const got = compare(rule, { profile: new Map(), today: "2026-11-20", requirements: [rule], textResolved: true, recordCodes: [] });
    expect(got).toMatchObject({ outcome: "unknown", cause: "missing_facts", missing: FACT_CATALOGUE[c.needs_fact_key as FactKey].label });
  });

  it.each(tables.need_differs.map((c) => [c.name, c] as const))("needDiffers: %s", (_, c) => {
    expect(needDiffers(c.claim, { needsFactKey: c.row.needs_fact_key, needsDocKind: c.row.needs_doc_kind })).toBe(c.differs);
  });

  it.each(tables.held.map((c) => [c.name, c] as const))("heldEvidence: %s", (_, c) => {
    expect(heldEvidence(c.claim, new Set(c.usable_keys), new Set(c.held_kinds))).toBe(c.reason);
  });

  it.each(tables.known_facts.map((c) => [c.name, c] as const))("knownFacts: %s", (_, c) => {
    expect([...knownFacts(c.facts, c.today).values()].map((e) => e.factId).sort((a, b) => a - b)).toEqual(c.known);
  });

  // final review M-2: the award wording, as private.grant_banned_words answers it
  it.each(tables.banned_words.map((c) => [c.name, c] as const))("bannedWords: %s", (_, c) => {
    expect(bannedWords(c.text) !== null).toBe(c.banned);
  });
});
