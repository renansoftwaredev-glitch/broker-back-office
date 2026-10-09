import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { evaluateFormula, FormulaError, parseFormula, renderFormula } from "@/lib/proposals/formula";

const run = (src: string, values: Record<string, number | null>) => evaluateFormula(parseFormula(src), values);

test("evaluates left to right with precedence and parentheses", () => {
  expect(run("a + b * c", { a: 1, b: 2, c: 3 })).toEqual({ ok: true, value: 7 });
  expect(run("(a + b) * c", { a: 1, b: 2, c: 3 })).toEqual({ ok: true, value: 9 });
  expect(run("a - b - c", { a: 10, b: 3, c: 2 })).toEqual({ ok: true, value: 5 });
  expect(run("a / b / c", { a: 12, b: 3, c: 2 })).toEqual({ ok: true, value: 2 });
  expect(run("maintenance_members * extra_annual_renewal_rate / 12 * annual_plan_value", { maintenance_members: 300, extra_annual_renewal_rate: 0.05, annual_plan_value: 175 })).toEqual({ ok: true, value: 218.75 });
});
test("lists the input names once, in first-use order", () => expect(parseFormula("b * a / 12 * b").names).toEqual(["b", "a"]));
test("a missing input names it; a division by zero says so", () => {
  expect(run("a * b", { a: 1, b: null })).toEqual({ ok: false, reason: "missing", key: "b" });
  expect(run("a / b", { a: 1, b: 0 })).toEqual({ ok: false, reason: "zero_division" });
});
test("names are read as own keys only", () => expect(run("constructor * 2", {})).toEqual({ ok: false, reason: "missing", key: "constructor" }));
test.each(["", "a ** b", "a; b", "a(b)", "-a", "a +", "(a", "a b", "1e3", "A * b", "a.b", "process.exit()", "a = b"])("rejects %j", (src) =>
  expect(() => parseFormula(src)).toThrow(FormulaError));
test("renders × and ÷ with the shown values and keeps parentheses", () =>
  expect(renderFormula(parseFormula("c * m / 12 * (v + 1)"), (k) => ({ c: "500", m: "14%", v: "$250" })[k]!)).toBe("500 × 14% ÷ 12 × ($250 + 1)"));
test("never calls eval or Function", () =>
  expect(readFileSync("src/lib/proposals/formula.ts", "utf8")).not.toMatch(/\beval\s*\(|\bFunction\s*\(/));

// Beyond the brief: hostile input, error text and number edges.
test("errors name the token and its position", () => {
  expect(() => parseFormula("a ** b")).toThrow(/"\*" at position 3/);
  expect(() => parseFormula("a; b")).toThrow(/";" at position 1/);
  expect(() => parseFormula("a b")).toThrow(/"b" at position 2/);
  expect(() => parseFormula("a +")).toThrow(/ends at position 3/);
  expect(() => parseFormula("(a")).toThrow(/ends at position 2/);
  expect(() => parseFormula("a)")).toThrow(/"\)" at position 1/);
  expect(() => parseFormula("   ")).toThrow(/empty/);
});
test("only plain spaces, tabs and line breaks are whitespace", () => {
  expect(run(" a\t+\n b\r", { a: 1, b: 2 })).toEqual({ ok: true, value: 3 });
  expect(() => parseFormula("a\u00a0+ b")).toThrow(FormulaError);
  expect(() => parseFormula("a\u2212 b")).toThrow(FormulaError);
});
test("rejects names that start with an underscore or a digit", () => {
  for (const src of ["_a", "__proto__ * 2", "2a"]) expect(() => parseFormula(src)).toThrow(FormulaError);
});
test("rejects a non-string source", () => {
  expect(() => parseFormula(null as unknown as string)).toThrow(FormulaError);
  expect(() => parseFormula(42 as unknown as string)).toThrow(FormulaError);
});
test("bounds the source length, the token count and the nesting", () => {
  expect(() => parseFormula("a + ".repeat(300) + "a")).toThrow(/too long/);
  expect(() => parseFormula(Array.from({ length: 60 }, () => "a").join("+"))).toThrow(/too many tokens/);
  expect(() => parseFormula("(".repeat(11) + "a" + ")".repeat(11))).toThrow(/nested/);
  expect(() => parseFormula("(".repeat(10) + "a" + ")".repeat(10))).not.toThrow();
  expect(() => parseFormula("(".repeat(100000))).toThrow(FormulaError);
  expect(() => parseFormula("a".repeat(100000))).toThrow(FormulaError);
});
test("accepts a long but ordinary formula", () => {
  const src = Array.from({ length: 30 }, (_, i) => `n${i}`).join(" + ");
  expect(parseFormula(src).names).toHaveLength(30);
});
test("rejects a number literal too large to be a finite number", () =>
  expect(() => parseFormula("9".repeat(400))).toThrow(FormulaError));
test("a non-finite or non-number input is missing", () => {
  expect(run("a + b", { a: 1, b: Number.NaN })).toEqual({ ok: false, reason: "missing", key: "b" });
  expect(run("a + b", { a: Number.POSITIVE_INFINITY, b: 1 })).toEqual({ ok: false, reason: "missing", key: "a" });
  expect(evaluateFormula(parseFormula("a + b"), { a: 1, b: "2" as unknown as number })).toEqual({ ok: false, reason: "missing", key: "b" });
  expect(evaluateFormula(parseFormula("a + b"), { a: 1, b: undefined })).toEqual({ ok: false, reason: "missing", key: "b" });
});
test("a missing input is reported before a division by zero, whatever the order", () =>
  expect(run("a / b * c", { a: 1, b: 0, c: null })).toEqual({ ok: false, reason: "missing", key: "c" }));
test("division by zero is found inside a sub-expression", () =>
  expect(run("a * (b - b) / (c - c)", { a: 1, b: 2, c: 3 })).toEqual({ ok: false, reason: "zero_division" }));
test("a result too large to be a finite number is reported, never returned", () => {
  expect(run("a * a", { a: 1e200 })).toEqual({ ok: false, reason: "overflow" });
  expect(run("a / b", { a: 1e300, b: 1e-300 })).toEqual({ ok: false, reason: "overflow" });
});
test("a zero result is never negative zero", () => {
  const result = run("a * b", { a: 0, b: -5 });
  expect(result).toEqual({ ok: true, value: 0 });
  expect(Object.is((result as { value: number }).value, 0)).toBe(true);
});
test("negative inputs and results are allowed", () =>
  expect(run("a - b", { a: 1, b: 4 })).toEqual({ ok: true, value: -3 }));
test("renders numbers as written, each operator with spaces, and nested groups", () =>
  expect(renderFormula(parseFormula("1.50*(a-(b+0.25))/c"), (k) => k.toUpperCase())).toBe("1.50 × (A − (B + 0.25)) ÷ C"));
test("a parsed formula keeps its source and does not change when values change", () => {
  const f = parseFormula("a * 2");
  expect(f.source).toBe("a * 2");
  expect(evaluateFormula(f, { a: 1 })).toEqual({ ok: true, value: 2 });
  expect(evaluateFormula(f, { a: 5 })).toEqual({ ok: true, value: 10 });
});
