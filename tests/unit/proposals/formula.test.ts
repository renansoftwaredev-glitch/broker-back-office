import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { evaluateFormula, FormulaError, parseFormula, renderFormula, type Formula } from "@/lib/proposals/formula";

const run = (src: string, values: Record<string, number | null>) => evaluateFormula(parseFormula(src), values);
const parseMessage = (src: string) => {
  try {
    parseFormula(src);
  } catch (e) {
    expect(e).toBeInstanceOf(FormulaError);
    return (e as FormulaError).message;
  }
  return "no error";
};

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
// Names are lowercase in the grammar, so only "constructor" can be parsed; the evaluator's own-key check is exercised for the
// camelCase prototype members with a hand-built formula, as a caller that skips the parser could pass.
test.each(["constructor", "toString", "hasOwnProperty", "valueOf"])("the evaluator reads %s as an own key only", (name) => {
  const hand: Formula = { source: name, names: [name], root: { kind: "name", name } };
  expect(evaluateFormula(hand, {})).toEqual({ ok: false, reason: "missing", key: name });
  expect(evaluateFormula(hand, { [name]: 4 })).toEqual({ ok: true, value: 4 });
});
test.each(["toString", "hasOwnProperty", "valueOf"])("the parser refuses %s: names are lowercase", (name) =>
  expect(() => parseFormula(name)).toThrow(FormulaError));
test("an inherited key is not an input", () =>
  expect(evaluateFormula(parseFormula("a * 2"), Object.create({ a: 1 }))).toEqual({ ok: false, reason: "missing", key: "a" }));
test("a null or undefined values object is missing, never a throw", () => {
  expect(evaluateFormula(parseFormula("a * b"), null as unknown as Record<string, number>)).toEqual({ ok: false, reason: "missing", key: "a" });
  expect(evaluateFormula(parseFormula("a * b"), undefined as unknown as Record<string, number>)).toEqual({ ok: false, reason: "missing", key: "a" });
  expect(evaluateFormula(parseFormula("1 + 2"), null as unknown as Record<string, number>)).toEqual({ ok: true, value: 3 }); // no inputs needed
});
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
test("unexpected characters are shown as code points unless they are printable ASCII", () => {
  expect(parseMessage("a + b")).toBe("Unexpected character U+00A0 at position 1");
  expect(parseMessage("a +​ b")).toBe("Unexpected character U+200B at position 3");
  expect(parseMessage("a + b")).toBe("Unexpected character U+2028 at position 1");
  expect(parseMessage("a\u0000")).toBe("Unexpected character U+0000 at position 1");
  expect(parseMessage("a\u007f")).toBe("Unexpected character U+007F at position 1");
  expect(parseMessage("a ﻿")).toBe("Unexpected character U+FEFF at position 2");
  expect(parseMessage("a é")).toBe("Unexpected character U+00E9 at position 2");
  expect(parseMessage("a + \u{1F600}")).toBe("Unexpected character U+1F600 at position 4");
  expect(parseMessage("a; b")).toBe('Unexpected character ";" at position 1');
});

// Valid formulas always have an odd token count (n operands, n - 1 operators, parentheses in pairs), so exactly 100 tokens is
// pinned with a string that tokenizes but does not parse: it must reach the parser instead of stopping at the token cap.
const flat = (operands: number) => Array.from({ length: operands }, () => "a").join("+");
test("source length: 500 characters pass, 501 and more are refused before tokenizing", () => {
  const padded = (n: number) => "a + b".padEnd(n);
  expect(padded(500)).toHaveLength(500);
  expect(parseFormula(padded(500)).names).toEqual(["a", "b"]);
  expect(parseMessage(padded(501))).toMatch(/too long/);
  expect(parseMessage("a + ".repeat(300) + "a")).toMatch(/too long/);
  expect(parseMessage("a".repeat(100000))).toMatch(/too long/);
  expect(parseMessage("(".repeat(100000))).toMatch(/too long/);
});
test("token count: 99 pass, 100 reach the parser, 101 are refused", () => {
  expect(parseFormula(flat(50)).names).toEqual(["a"]); // 99 tokens
  expect(parseMessage(Array(50).fill("a").join(" "))).toMatch(/^Unexpected "a" at position 2/); // 100 tokens: a syntax error, not the cap
  expect(parseMessage(flat(51))).toMatch(/too many tokens/); // 101 tokens
});
test("nesting: 10 levels pass, 11 are refused", () => {
  expect(parseFormula("(".repeat(10) + "a" + ")".repeat(10)).names).toEqual(["a"]);
  expect(parseMessage("(".repeat(11) + "a" + ")".repeat(11))).toMatch(/nested too deeply/);
});
test("near-cap strings that pass the length guard reach the tokenizer and fail cleanly", () => {
  const checks: [string, RegExp][] = [
    ["1".repeat(499) + ".", /^Unexpected character "\." at position 499/],
    ["1".repeat(500), /number at position 0 is too large/],
    ["1 ".repeat(250), /too many tokens/],
    ["(".repeat(500), /too many tokens/],
    [")".repeat(500), /too many tokens/],
    ["1.".repeat(250), /^Unexpected character "\." at position 3/],
    ["a ".repeat(250), /too many tokens/],
    ["a+".repeat(249) + "a ", /too many tokens/],
  ];
  for (const [src, message] of checks) {
    expect(src.length).toBeLessThanOrEqual(500);
    expect(parseMessage(src)).toMatch(message);
  }
});
test("a name of 500 characters is a valid name", () => {
  const name = "a".repeat(500);
  expect(parseFormula(name).names).toEqual([name]);
  expect(evaluateFormula(parseFormula(name), { [name]: 7 })).toEqual({ ok: true, value: 7 });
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
