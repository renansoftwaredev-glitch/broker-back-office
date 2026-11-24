import { describe, expect, test } from "vitest";
import { mergeCustom, validateCustom, type FieldDefinition } from "@/lib/fields/validate";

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
    expect(validateCustom([def("p", "phone")], { p: "(212) 555-1234" })).toEqual({ ok: true, value: { p: "+12125551234" } }));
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

// C576 (EN899): the server holds every text value to a bound, and a ZIP to its shape, whatever the browser form sent
describe("server bounds and shapes", () => {
  const text = def("notes", "text", { label: "Guest notes" });
  test("text takes 5000 characters, counted after trimming", () => {
    expect(validateCustom([text], { notes: "x".repeat(5000) })).toEqual({ ok: true, value: { notes: "x".repeat(5000) } });
    expect(validateCustom([text], { notes: `  ${"x".repeat(5000)}  ` }).ok).toBe(true);
  });
  test("text past 5000 characters is refused, naming the field", () =>
    expect(validateCustom([text], { notes: "x".repeat(5001) })).toEqual({
      ok: false,
      errors: { notes: "Guest notes can be at most 5000 characters" },
    }));
  // EN900 item 5: code points, as Postgres length counts; a family emoji is 5 code points and 8 UTF-16 units
  test("characters are code points, as Postgres length counts: 1000 family emoji are 5000, one more code point is too many", () => {
    expect(validateCustom([text], { notes: "👨‍👩‍👧".repeat(1000) }).ok).toBe(true);
    expect(validateCustom([text], { notes: `${"👨‍👩‍👧".repeat(1000)}a` })).toEqual({ ok: false, errors: { notes: "Guest notes can be at most 5000 characters" } });
  });
  test("a field read without its label is named plainly", () =>
    expect(validateCustom([def("t", "text")], { t: "x".repeat(5001) })).toEqual({ ok: false, errors: { t: "This field can be at most 5000 characters" } }));

  test("email takes 254 characters, not 255", () => {
    const email = def("e", "email", { label: "Billing email" });
    expect(validateCustom([email], { e: `${"a".repeat(248)}@b.com` }).ok).toBe(true);
    expect(validateCustom([email], { e: `${"a".repeat(249)}@b.com` })).toEqual({ ok: false, errors: { e: "Billing email can be at most 254 characters" } });
  });
  test("url takes 5000 characters, not 5001", () => {
    const url = def("u", "url", { label: "Website" });
    const base = "https://acme.com/";
    expect(validateCustom([url], { u: base + "a".repeat(5000 - base.length) }).ok).toBe(true);
    expect(validateCustom([url], { u: base + "a".repeat(5001 - base.length) })).toEqual({ ok: false, errors: { u: "Website can be at most 5000 characters" } });
  });

  const zip = def("home_zip", "text", { label: "Home ZIP code" });
  test.each([["30309", "30309"], ["30309-1234", "30309-1234"], [" 02134 ", "02134"]])("ZIP %j is taken as %j", (raw, out) =>
    expect(validateCustom([zip], { home_zip: raw })).toEqual({ ok: true, value: { home_zip: out } }));
  test.each(["3030", "303091", "30309-123", "30309-12345", "30309 1234", "303O9", "ABCDE", "１２３４５", "30309-"])("ZIP %j is refused", (raw) =>
    expect(validateCustom([zip], { home_zip: raw })).toEqual({ ok: false, errors: { home_zip: "Home ZIP code must be 5 digits, or ZIP+4 like 30309-1234" } }));
  test.each(["zip", "business_zip", "zip_code", "zipcode", "mailing_zip_code"])("a text field keyed %j is a ZIP", (key) =>
    expect(validateCustom([def(key, "text")], { [key]: "nope" })).toEqual({ ok: false, errors: { [key]: "This field must be 5 digits, or ZIP+4 like 30309-1234" } }));
  test.each(["zip_codes_served", "zipper", "unzip_note"])("a text field keyed %j is plain text", (key) =>
    expect(validateCustom([def(key, "text")], { [key]: "30309, 30310 and 30311" }).ok).toBe(true));

  test("an edit is not blocked by a long value already stored; a long value sent is refused", () => {
    const defs = [text, dd("kind", ["a", "b"])];
    const stored = { notes: "x".repeat(6000) };
    expect(mergeCustom(defs, stored, { kind: "a" })).toEqual({ ok: true, value: { notes: "x".repeat(6000), kind: "a" } });
    expect(mergeCustom(defs, stored, { notes: "y".repeat(5001) })).toEqual({ ok: false, errors: { notes: "Guest notes can be at most 5000 characters" } });
  });
  // EN900 item 1: an edit form sends every field back; what comes back unchanged is the stored value, kept and not checked again
  test("the full form shape with unchanged over-bound and non-ZIP stored values and a changed phone saves", () => {
    const defs = [text, zip, def("cell", "phone", { label: "Cell" })];
    const stored = { notes: `first line\r\nsecond ${"x".repeat(6000)}`, home_zip: "3030", cell: "+12125551234" };
    // a single-line input drops the line breaks of an imported value, so it comes back without them
    const sent = { notes: `first linesecond ${"x".repeat(6000)}`, home_zip: "3030", cell: "(212) 555-9999" };
    expect(mergeCustom(defs, stored, sent)).toEqual({ ok: true, value: { ...stored, cell: "+12125559999" } });
  });
  // EN902 A: only what a single-line input makes of the stored value counts as unchanged; a change that adds line breaks is a change
  test("a value that only adds line breaks is a change, and is saved", () =>
    expect(mergeCustom([text], { notes: "ab" }, { notes: "a\nb" })).toEqual({ ok: true, value: { notes: "a\nb" } }));
  test("a value that only removes some of the line breaks is a change too", () =>
    expect(mergeCustom([text], { notes: "a\nb\nc" }, { notes: "a\nbc" })).toEqual({ ok: true, value: { notes: "a\nbc" } }));
  // EN902 B: plain equality counts for strings only; a number sent for money is dollars, never the stored cents
  test("a money number equal to the stored cents is converted, not kept", () =>
    expect(mergeCustom([money("job_value")], { job_value: 750050 }, { job_value: 750050 })).toEqual({ ok: true, value: { job_value: 75005000 } }));
  test("a stored value that is changed is checked again", () => {
    const defs = [text, zip];
    const stored = { notes: "x".repeat(6000), home_zip: "3030" };
    expect(mergeCustom(defs, stored, { notes: "x".repeat(6000), home_zip: "3031" })).toEqual({
      ok: false,
      errors: { home_zip: "Home ZIP code must be 5 digits, or ZIP+4 like 30309-1234" },
    });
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

describe("mergeCustom (an update's partial custom values over the stored ones)", () => {
  const defs = [def("name", "text", { required: true }), money("job_value"), dd("kind", ["a", "b"]), def("note", "text")];
  const stored = { name: "Ann", job_value: 750050, kind: "a" }; // job_value is stored as cents

  test("unsent keys stay as stored, sent keys are converted", () =>
    expect(mergeCustom(defs, stored, { note: " hi " })).toEqual({
      ok: true,
      value: { name: "Ann", job_value: 750050, kind: "a", note: "hi" },
    }));
  test("stored money is not converted again, a sent money value is", () => {
    expect(mergeCustom(defs, stored, { kind: "b" })).toMatchObject({ ok: true, value: { job_value: 750050 } });
    expect(mergeCustom(defs, stored, { job_value: "12.50" })).toMatchObject({ ok: true, value: { job_value: 1250 } });
  });
  test.each([null, "", "  "])("%j removes a key", (blank) =>
    expect(mergeCustom(defs, stored, { kind: blank })).toEqual({ ok: true, value: { name: "Ann", job_value: 750050 } }));
  test("undefined means not sent", () =>
    expect(mergeCustom(defs, stored, { kind: undefined })).toEqual({ ok: true, value: stored }));
  test("removing a required key is rejected", () =>
    expect(mergeCustom(defs, stored, { name: null })).toEqual({ ok: false, errors: { name: "Required" } }));
  test("a required key missing from the stored values is rejected even when it was not sent", () =>
    expect(mergeCustom(defs, { kind: "a" }, { note: "x" })).toEqual({ ok: false, errors: { name: "Required" } }));
  test("sending the missing required key fixes it", () =>
    expect(mergeCustom(defs, { kind: "a" }, { name: "Bo" })).toEqual({ ok: true, value: { kind: "a", name: "Bo" } }));
  test("a bad sent value and an unknown sent key are reported; a valid sibling is not blamed", () =>
    expect(mergeCustom(defs, stored, { kind: "z", shoe: 9, name: "Bo" })).toEqual({
      ok: false,
      errors: { kind: "Must be one of: a, b", shoe: "Unknown field" },
    }));
  test("stored values that no longer match the definitions do not block an edit of other keys", () =>
    expect(mergeCustom(defs, { name: "Ann", old_field: 1, kind: "gone" }, { note: "x" })).toEqual({
      ok: true,
      value: { name: "Ann", old_field: 1, kind: "gone", note: "x" },
    }));
  test("a stale stored key can be removed by sending null, but not set", () => {
    expect(mergeCustom(defs, { name: "Ann", old_field: 1 }, { old_field: null })).toEqual({ ok: true, value: { name: "Ann" } });
    expect(mergeCustom(defs, { name: "Ann" }, { old_field: 2 })).toEqual({ ok: false, errors: { old_field: "Unknown field" } });
  });
});
