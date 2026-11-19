// Phase 3 Task 15 (spec §4.4.1, §8.4): the AI-use rule names for display, and the fold the database uses to verify a rule's quote. The
// gate itself is SQL (grants_p3_ai_rules.test.sql); these helpers only show what it decides.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { AI_RULES, scopeOf, strictest } from "@/lib/grants/research/ai-rule";
import { fold } from "@/lib/grants/research/split";

describe("strictest and scopeOf", () => {
  test("the strictest rule wins, and no rule is not_stated", () => {
    expect(strictest(["allowed", "disclosure_required", "no_substantial_ai"])).toBe("no_substantial_ai");
    expect(strictest(["allowed", "prohibited"])).toBe("prohibited");
    expect(strictest(["allowed"])).toBe("allowed");
    expect(strictest([])).toBe("not_stated");
  });

  test("drafting is open only for allowed and the two disclosure rules", () => {
    expect(scopeOf("disclosure_encouraged")).toBe("full_drafting");
    expect(scopeOf("disclosure_required")).toBe("full_drafting");
    expect(scopeOf("allowed")).toBe("full_drafting");
    expect(scopeOf("prohibited")).toBe("strategy_outline_review_only");
    expect(scopeOf("no_substantial_ai")).toBe("strategy_outline_review_only");
    expect(scopeOf("not_stated")).toBe("strategy_outline_review_only");
  });

  test("the migration orders the rules as AI_RULES does", () => {
    // the gate's newest body: the last migration that carries the marker (Task 32 review M-7)
    const dir = "supabase/migrations";
    const newest = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()
      .filter((f) => readFileSync(`${dir}/${f}`, "utf8").includes("-- AI_RULES")).at(-1);
    expect(newest).toBeDefined();
    const sql = readFileSync(`${dir}/${newest}`, "utf8");
    const list = sql.match(/-- AI_RULES[^\n]*\r?\n\s*array\[([^\]]+)\]/)?.[1];
    expect(list?.split(",").map((r) => r.trim().replace(/^'|'$/g, ""))).toEqual([...AI_RULES]);
  });
});

// T15-a: the case table lives once, as JSON in the pgTAP file, which checks private.grant_fold against it; here fold is checked against
// the same rows, so the two folds agree on every case.
describe("fold agrees with private.grant_fold", () => {
  const sql = readFileSync("supabase/tests/grants_p3_ai_rules.test.sql", "utf8");
  const cases = JSON.parse(sql.match(/\$fold_cases\$([\s\S]*?)\$fold_cases\$/)?.[1] ?? "[]") as [string, string][];

  test("the shared case table is there", () => {
    expect(cases.length).toBeGreaterThanOrEqual(10);
  });

  test.each(cases.map(([input, expected]) => [JSON.stringify(input), input, expected]))("fold(%s)", (_, input, expected) => {
    expect(fold(input!)).toBe(expected);
  });
});
