// Grant writer Phase 4 Task 15 (spec §7.1, §12.1): the budget proposal's prompt. The answer schema has no amount field (an amount is copied
// only by SQL, from a cited fact's typed value), the input holds one application's own research and sections, escaped, and the post-check
// drops a line whose words hold a money amount, a promise or an ID number, turns a source that is not a client fact into "for the client
// to provide", and keeps only links to sentences the sections' current text holds.
import { readFileSync } from "node:fs";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fundingSafeJson, grantSafe } from "@/lib/ai/funding-input";
import { BUDGET_CATEGORIES } from "@/lib/grants/writer/budget/lines";
import {
  type BudgetAnswer, budgetAnswerSchema, BUDGET_PROMPT_VERSION, BUDGET_SYSTEM, buildBudgetInput, checkProposal, LINE_LINKS_MAX, PROPOSAL_LINES_MAX,
} from "@/lib/grants/writer/budget/prompt";
import { parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import { refsOf } from "@/lib/grants/writer/contract/refs";
import type { SectionBody } from "@/lib/grants/writer/draft/body";

const load = (name: string): WriterInputV1 => {
  const parsed = parseWriterInput(JSON.parse(readFileSync(`tests/fixtures/grants/writer/packets/${name}.json`, "utf8")));
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  return parsed.input;
};
const input = load("cost-share-indirect");
const RECORDED = JSON.parse(readFileSync("tests/fixtures/grants/writer/model/budget-cost-share.json", "utf8")) as { recorded: string; answer: unknown };
const body = (...texts: string[]): SectionBody => ({ paragraphs: [{ sentences: texts.map((text, i) => ({ id: i + 1, text, kind: "framing" as const, cites: [] })) }] });
const sections = [
  { id: 501, title: "Project Narrative", body: body("The engineer installs the skids.", "The skids run for a year.", "The company pays its share.") },
  { id: 502, title: "Management Plan", body: { paragraphs: [] } },
];
type Line = BudgetAnswer["lines"][number];
const line = (over: Partial<Line> = {}): Line => ({
  category: "personnel", period: 1, description: "Project engineer", quantityUnit: "months of effort",
  justification: "The engineer installs and runs the skids.", amountFrom: "client_to_provide", links: [], ...over,
});
const check = (lines: Line[], periods = 1) => checkProposal({ lines }, { refs: refsOf(input), sections, periods });

// every property name anywhere in the answer's JSON schema
function keysOf(schema: unknown): string[] {
  if (Array.isArray(schema)) return schema.flatMap(keysOf);
  if (schema === null || typeof schema !== "object") return [];
  const o = schema as Record<string, unknown>;
  const own = o.properties && typeof o.properties === "object" ? Object.keys(o.properties) : [];
  return [...own, ...Object.values(o).flatMap(keysOf)];
}

describe("the answer schema", () => {
  it("has no amount field: no key ends in amount or amount_cents, and the only key naming an amount is amountFrom", () => {
    const keys = keysOf(z.toJSONSchema(budgetAnswerSchema));
    expect(keys).toContain("amountFrom");
    expect(keys.filter((k) => /amount(_cents)?$/i.test(k))).toEqual([]);
    expect([...new Set(keys.filter((k) => /amount/i.test(k)))]).toEqual(["amountFrom"]);
    expect(keys.filter((k) => /cost|price|cents|dollar|rate|total/i.test(k))).toEqual([]);
  });

  it("ruling T15-a: the model proposes no quantity or amount number; its only numbers are a period and the ids of a link", () => {
    const keys = keysOf(z.toJSONSchema(budgetAnswerSchema));
    expect(keys.filter((k) => /quantity|amount|hundredths|count|number/i.test(k)).sort()).toEqual(["amountFrom", "quantityUnit"]);
    const numeric: string[] = [];
    const walk = (s: unknown): void => {
      if (Array.isArray(s)) return s.forEach(walk);
      if (s === null || typeof s !== "object") return;
      const props = (s as { properties?: Record<string, { type?: string; anyOf?: { type?: string }[] }> }).properties ?? {};
      for (const [k, v] of Object.entries(props)) if ([v.type, ...(v.anyOf ?? []).map((a) => a.type)].some((t) => t === "integer" || t === "number")) numeric.push(k);
      Object.values(s).forEach(walk);
    };
    walk(z.toJSONSchema(budgetAnswerSchema));
    expect([...new Set(numeric)].sort()).toEqual(["period", "sectionId", "sentenceId"]);
    expect(budgetAnswerSchema.safeParse({ lines: [{ ...line(), quantityHundredths: 1200 }] }).success).toBe(false);
    expect(BUDGET_SYSTEM).not.toMatch(/quantityHundredths/);
  });

  it("is a flat strict object with a bound on every array, sendable as a structured answer", () => {
    expect(budgetAnswerSchema.shape.lines.def.checks?.length).toBeGreaterThan(0);
    expect(() => betaZodOutputFormat(budgetAnswerSchema)).not.toThrow();
    expect(budgetAnswerSchema.safeParse({ lines: [line({ amountFrom: { factKey: "fact:-4108" } })] }).success).toBe(true);
    expect(budgetAnswerSchema.safeParse({ lines: [{ ...line(), amountCents: 100 }] }).success).toBe(false);
    expect(budgetAnswerSchema.safeParse({ lines: [line({ amountFrom: { factKey: "fact:-4108", amountCents: 5 } as never })] }).success).toBe(false);
    expect(budgetAnswerSchema.safeParse({ lines: Array.from({ length: PROPOSAL_LINES_MAX + 1 }, () => line()) }).success).toBe(false);
    expect(budgetAnswerSchema.safeParse({ lines: [line({ links: Array.from({ length: LINE_LINKS_MAX + 1 }, (_, i) => ({ sectionId: 1, sentenceId: i + 1 })) })] }).success).toBe(false);
  });

  it("parses the recorded answer (hand-written test data)", () => {
    expect(RECORDED.recorded).toBe("hand-written");
    expect(budgetAnswerSchema.safeParse(RECORDED.answer).success).toBe(true);
  });
});

describe("the prompt and its input", () => {
  it("has a version, says the data is untrusted, forbids amounts, promises, odds and tool names", () => {
    expect(BUDGET_PROMPT_VERSION).toBe("budget-3"); // final merge: the grant strip's [removed]
    expect(BUDGET_SYSTEM).toMatch(/untrusted/i);
    expect(BUDGET_SYSTEM).toMatch(/never write an amount/i);
    expect(BUDGET_SYSTEM).toMatch(/never promise/i);
    expect(BUDGET_SYSTEM).toMatch(/never name an AI tool/i);
  });

  // final merge fix round 1 (review M-1): a rule's typed amount in dollars too, never cents
  it("gives a budget rule's amount in dollars, which the grant strip keeps, or null", () => {
    const rules = (name: string) => (JSON.parse(buildBudgetInput(load(name), 1, [])) as { budgetRules: { value: unknown }[] }).budgetRules.map((r) => r.value);
    expect(fundingSafeJson(rules("nsf-rubric-full"), grantSafe)).toEqual([{ kind: "cap", amount: "$305,000.00", pct: null }]);
    expect(rules("cost-share-indirect")).toEqual([{ kind: "cost_share", amount: null, pct: 25 }, { kind: "indirect_rate", amount: null, pct: 10 }]);
    expect(buildBudgetInput(load("nsf-rubric-full"), 1, [])).not.toContain("cents");
  });

  it("holds this application's research and its sections numbered from 1 with their sentences, escaped, and no record ids", () => {
    const text = buildBudgetInput(input, 2, [...sections, { id: 503, title: "Budget <Justification>", body: body("A <b> sentence.") }]);
    const inner = text; // final merge: JSON alone, no packet tags
    expect(inner).not.toContain("<");
    const data = JSON.parse(inner) as {
      periods: number; categories: string[]; awardRange: { floor: string | null; ceiling: string | null }; costSharing: boolean | null;
      facts: { key: string }[]; budgetRules: { key: string }[]; sections: { id: number; title: string; sentences: { id: number; text: string }[] }[];
    };
    expect(data.periods).toBe(2);
    expect(data.categories).toEqual([...BUDGET_CATEGORIES]);
    expect(data.awardRange).toEqual({ floor: "$100,000.00", ceiling: "$500,000.00" }); // final merge: dollars after "$", which the grant strip keeps
    expect(data.costSharing).toBe(true);
    expect(data.facts.map((f) => f.key)).toContain("fact:-4108");
    expect(data.budgetRules.map((r) => r.key)).toEqual(["item:-4407", "item:-4420"]);
    expect(data.sections.map((s) => [s.id, s.title])).toEqual([[1, "Project Narrative"], [2, "Management Plan"], [3, "Budget <Justification>"]]);
    expect(data.sections[0]!.sentences).toEqual([{ id: 1, text: "The engineer installs the skids." }, { id: 2, text: "The skids run for a year." }, { id: 3, text: "The company pays its share." }]);
    for (const id of ["501", "502", "503", "-4001", "-4002"]) expect(inner).not.toContain(`"id":${id}`);
  });
});

describe("checkProposal", () => {
  it("keeps a clean line, maps a section's number to its id and keeps only links to sentences of its current text, once each", () => {
    const links = [{ sectionId: 1, sentenceId: 1 }, { sectionId: 1, sentenceId: 1 }, { sectionId: 1, sentenceId: 9 }, { sectionId: 2, sentenceId: 1 }, { sectionId: 7, sentenceId: 1 }];
    expect(check([line({ links })])).toEqual({ lines: [{ ...line(), links: [{ sectionId: 501, sentenceId: 1 }] }], dropped: 0 });
  });

  it("keeps a client fact as where the amount comes from; any other key becomes for the client to provide", () => {
    const { lines } = check([
      line({ amountFrom: { factKey: "fact:-4108" } }),
      line({ amountFrom: { factKey: "fact:-9999" } }), // not in this research
      line({ amountFrom: { factKey: "item:-4407" } }), // a rule, not a client fact
    ]);
    expect(lines.map((l) => l.amountFrom)).toEqual([{ factKey: "fact:-4108" }, "client_to_provide", "client_to_provide"]);
  });

  // final merge (FR-5, as Phase 3's checks): the grant strip's "[removed]" written back is never saved in a budget line
  it("drops and counts a line whose description, unit or justification writes the strip's [removed]", () => {
    const { lines, dropped } = check([
      line(), line({ description: "Engineer [removed]" }), line({ quantityUnit: "[ Removed ] months" }), line({ justification: "The [REMOVED] account pays it." }),
    ]);
    expect({ lines, dropped }).toEqual({ lines: [line()], dropped: 3 });
  });

  it("drops and counts a line whose words hold a money amount, a promise or odds, an ID number, or that is out of bounds", () => {
    const { lines, dropped } = check([
      line({ justification: "Each set costs $2,500." }),
      line({ description: "Engineer at 85,000 dollars a year" }),
      line({ quantityUnit: "trips at $40" }),
      line({ justification: "This line guarantees the award." }),
      line({ description: "Contractor with EIN 12-3456789" }),
      line({ period: 2 }), // the budget has 1 period
      line({ period: 0 }),
      line({ description: "  " }),
      line({ description: "x".repeat(301) }),
      line({ justification: "x".repeat(1001) }),
      // fix round 1 (M2): the SQL money pattern too, so SQL never refuses an answer this check passed
      line({ justification: "Each set costs €500." }),
      line({ description: "Mileage at £40 a trip" }),
      line({ quantityUnit: "trips at $ 5" }),
      line({ justification: "A fee of 5usd per test." }),
      line({ description: "Kept: two trips to each site" }),
    ]);
    expect(lines.map((l) => l.description)).toEqual(["Kept: two trips to each site"]);
    expect(dropped).toBe(14);
  });

  it("trims words and keeps a blank justification or unit as none", () => {
    const { lines } = check([line({ description: "  Engineer  ", justification: "  ", quantityUnit: " " })]);
    expect(lines[0]).toMatchObject({ description: "Engineer", justification: null, quantityUnit: null });
  });
});
