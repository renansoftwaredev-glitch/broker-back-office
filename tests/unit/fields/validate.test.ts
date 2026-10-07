import { describe, expect, test } from "vitest";
import { validateCustom, type FieldDefinition } from "@/lib/fields/validate";

const def = (key: string, type: string, extra: Partial<FieldDefinition> = {}): FieldDefinition => ({ key, type, ...extra });
const dd = (key: string, options: string[]) => def(key, "dropdown", { options });
const money = (key: string) => def(key, "money");

describe("dropdown", () => {
  const defs = [dd("property_type", ["Residential", "Commercial"])];
  test("rejects a value not in options", () =>
    expect(validateCustom(defs, { property_type: "Boat" })).toEqual({
      ok: false,
      errors: { property_type: "Must be one of: Residential, Commercial" },
    }));
  test("accepts a listed value", () =>
    expect(validateCustom(defs, { property_type: "Commercial" })).toEqual({ ok: true, value: { property_type: "Commercial" } }));
  test("a field with no options accepts nothing", () =>
    expect(validateCustom([def("x", "dropdown")], { x: "a" })).toMatchObject({ ok: false }));
});

describe("multi-select", () => {
  const defs = [def("tags", "multi-select", { options: ["a", "b", "c"] })];
  test("accepts a subset and drops repeats", () =>
    expect(validateCustom(defs, { tags: ["a", "c", "a"] })).toEqual({ ok: true, value: { tags: ["a", "c"] } }));
  test("rejects one value outside options", () =>
    expect(validateCustom(defs, { tags: ["a", "z"] })).toEqual({ ok: false, errors: { tags: "Must be one of: a, b, c" } }));
  test("rejects a non-array", () => expect(validateCustom(defs, { tags: "a" })).toMatchObject({ ok: false }));
});

describe("money", () => {
  test("converts dollars to integer cents", () =>
    expect(validateCustom([money("job_value")], { job_value: "7500.50" })).toEqual({ ok: true, value: { job_value: 750050 } }));
  test.each([
    [7500.5, 750050],
    ["0.1", 10],
    ["12", 1200],
    ["0.07", 7],
    [19.99, 1999], // 19.99 * 100 is 1998.9999999999998 in floating point
  ])("money %j is %i cents", (raw, cents) =>
    expect(validateCustom([money("m")], { m: raw })).toEqual({ ok: true, value: { m: cents } }));
  test.each(["7500.505", "-5", "abc", "1e3", "1,000", "$5", NaN, 0.1 + 0.2, true])("rejects %j", (raw) =>
    expect(validateCustom([money("m")], { m: raw })).toMatchObject({ ok: false, errors: { m: expect.any(String) } }));
  test("rejects an amount past the safe integer range", () =>
    expect(validateCustom([money("m")], { m: "99999999999999999999" })).toMatchObject({ ok: false }));
});

describe("number", () => {
  test.each([["42", 42], [3.5, 3.5], ["-2.25", -2.25], [" 7 ", 7]])("number %j", (raw, out) =>
    expect(validateCustom([def("n", "number")], { n: raw })).toEqual({ ok: true, value: { n: out } }));
  test.each(["N/A", "0x10", "1e3", Infinity, NaN, {}])("rejects %j", (raw) =>
    expect(validateCustom([def("n", "number")], { n: raw })).toMatchObject({ ok: false }));
});

describe("date", () => {
  test("accepts YYYY-MM-DD", () =>
    expect(validateCustom([def("d", "date")], { d: "2026-02-28" })).toEqual({ ok: true, value: { d: "2026-02-28" } }));
  test.each(["2026-2-8", "02/28/2026", "2026-02-30", "2026-13-01", "2026-02-28T10:00:00Z", 20260228])(
    "date must be YYYY-MM-DD: rejects %j",
    (raw) => expect(validateCustom([def("d", "date")], { d: raw })).toMatchObject({ ok: false, errors: { d: expect.any(String) } }),
  );
  test("accepts 29 February in a leap year only", () => {
    expect(validateCustom([def("d", "date")], { d: "2028-02-29" }).ok).toBe(true);
    expect(validateCustom([def("d", "date")], { d: "2027-02-29" }).ok).toBe(false);
  });
});

describe("boolean", () => {
  test.each([[true, true], [false, false], ["true", true], ["false", false]])("boolean %j", (raw, out) =>
    expect(validateCustom([def("b", "boolean")], { b: raw })).toEqual({ ok: true, value: { b: out } }));
  test.each(["yes", 1, 0])("rejects %j", (raw) => expect(validateCustom([def("b", "boolean")], { b: raw }).ok).toBe(false));
  test("false counts as a value for a required field", () =>
    expect(validateCustom([def("b", "boolean", { required: true })], { b: false })).toEqual({ ok: true, value: { b: false } }));
});

describe("phone, email, url, text", () => {
  test("phone becomes E.164", () =>
    expect(validateCustom([def("p", "phone")], { p: "(555) 123-4567" })).toEqual({ ok: true, value: { p: "+15551234567" } }));
  test("bad phone", () =>
    expect(validateCustom([def("p", "phone")], { p: "call me" })).toEqual({ ok: false, errors: { p: "Phone not valid" } }));
  test("email", () => {
    expect(validateCustom([def("e", "email")], { e: " a@b.co " })).toEqual({ ok: true, value: { e: "a@b.co" } });
    expect(validateCustom([def("e", "email")], { e: "a@b" })).toEqual({ ok: false, errors: { e: "Email not valid" } });
  });
  test("url accepts http and https only", () => {
    expect(validateCustom([def("u", "url")], { u: "https://acme.com/x" }).ok).toBe(true);
    expect(validateCustom([def("u", "url")], { u: "javascript:alert(1)" })).toEqual({ ok: false, errors: { u: "URL not valid" } });
    expect(validateCustom([def("u", "url")], { u: "acme.com" }).ok).toBe(false);
  });
  test("text is trimmed and must be a string", () => {
    expect(validateCustom([def("t", "text")], { t: "  hi " })).toEqual({ ok: true, value: { t: "hi" } });
    expect(validateCustom([def("t", "text")], { t: 5 }).ok).toBe(false);
  });
});

describe("required, optional and unknown keys", () => {
  const defs = [def("name", "text", { required: true }), def("note", "text")];
  test("missing required field", () =>
    expect(validateCustom(defs, {})).toEqual({ ok: false, errors: { name: "Required" } }));
  test.each([null, "", "   ", undefined])("required field set to %j counts as missing", (raw) =>
    expect(validateCustom(defs, { name: raw })).toEqual({ ok: false, errors: { name: "Required" } }));
  test("required multi-select with an empty list counts as missing", () =>
    expect(validateCustom([def("m", "multi-select", { options: ["a"], required: true })], { m: [] })).toEqual({
      ok: false,
      errors: { m: "Required" },
    }));
  test("optional blanks are left out of the result", () =>
    expect(validateCustom(defs, { name: "x", note: "" })).toEqual({ ok: true, value: { name: "x" } }));
  test("unknown key rejected", () =>
    expect(validateCustom(defs, { name: "x", shoe_size: 9 })).toEqual({ ok: false, errors: { shoe_size: "Unknown field" } }));
  test("inherited property names are unknown keys, not fields", () => {
    expect(validateCustom([], { toString: "x" })).toEqual({ ok: false, errors: { toString: "Unknown field" } });
    expect(validateCustom([def("toString", "text")], {})).toEqual({ ok: true, value: {} });
  });
  test("reports every bad field at once", () =>
    expect(validateCustom([...defs, money("m")], { m: "x", extra: 1 })).toEqual({
      ok: false,
      errors: { name: "Required", m: "Enter an amount like 1250.50", extra: "Unknown field" },
    }));
  test("an unsupported field type is an error, never a pass-through", () =>
    expect(validateCustom([def("z", "blob")], { z: "x" })).toMatchObject({ ok: false, errors: { z: expect.any(String) } }));
  test("a field named __proto__ lands as data, not as a prototype", () => {
    const result = validateCustom([def("__proto__", "text")], JSON.parse('{"__proto__": "x"}'));
    expect(result.ok && Object.getPrototypeOf(result.value)).toBe(Object.prototype);
    expect(result.ok && Object.keys(result.value)).toEqual(["__proto__"]);
  });
});
