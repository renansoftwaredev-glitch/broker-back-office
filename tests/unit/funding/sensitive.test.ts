import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { findSensitive, luhn, SENSITIVE_REMOVED, stripSensitive } from "@/lib/funding/sensitive";

test.each(["123-45-6789", "123 45 6789", "SSN 123-45-6789 on file"])("finds the SSN in %j", (t) => expect(findSensitive(t)).toBe("ssn"));
test.each(["4111 1111 1111 1111", "4111-1111-1111-1111", "4111111111111111"])("finds the card in %j", (t) => expect(findSensitive(t)).toBe("card"));
test.each(["(312) 555-1234", "+13125551234", "+49 1512 3456789", "EIN 12-3456789", "2026-10-09", "60601-1234", "123456789", "4111 1111 1111 1112", "order 1234-5678",
  "9400 1000 0000 0000 0000 00", "tracking 9407 1118 9876 5432 1012 34"])
  ("no false hit on %j", (t) => expect(findSensitive(t)).toBeNull());
test("stripSensitive replaces every hit and counts them", () =>
  expect(stripSensitive("a 123-45-6789 b 4111 1111 1111 1111")).toEqual({ text: "a [removed] b [removed]", removed: 2 }));
test("stripSensitive leaves a value without a hit as it is", () => expect(stripSensitive("call 312-555-1234")).toEqual({ text: "call 312-555-1234", removed: 0 }));

// Task 92-3 (C119): other scripts' decimal digits are the same number to whoever reads it. A digit beyond U+FFFF (two UTF-16 units) is
// read as one, and what is stripped is the original text's own span.
const inScript = (digits: string, zero: number) => digits.replace(/[0-9]/g, (d) => String.fromCodePoint(zero + Number(d)));
const ARABIC = inScript("0123456789", 0x0660);
test.each([
  ["Arabic-Indic", 0x0660],
  ["Extended Arabic-Indic", 0x06f0],
  ["Devanagari", 0x0966],
  ["Bengali", 0x09e6],
  ["Thai", 0x0e50],
  ["Myanmar", 0x1040],
  ["fullwidth", 0xff10],
  ["Osmanya (beyond U+FFFF)", 0x104a0],
  ["mathematical bold (beyond U+FFFF)", 0x1d7ce],
  ["mathematical monospace, the last run of five", 0x1d7f6],
])("finds and strips a card and an SSN in %s digits", (_, zero) => {
  const card = inScript("4111 1111 1111 1111", zero);
  const ssn = inScript("123-45-6789", zero);
  expect(findSensitive(`card ${card} ok`)).toBe("card");
  expect(findSensitive(`SSN ${ssn}`)).toBe("ssn");
  expect(stripSensitive(`a ${ssn} b ${card} c ${inScript("42", zero)}`)).toEqual({ text: `a [removed] b [removed] c ${inScript("42", zero)}`, removed: 2 });
  expect(findSensitive(`order ${inScript("1234-5678", zero)}`)).toBeNull();
});
test("digits of two scripts in one number still make the number; other digits around stay as they were", () => {
  expect(findSensitive(`4111 ${ARABIC[1]!.repeat(4)} 1111 ${inScript("1111", 0x0966)}`)).toBe("card");
  expect(stripSensitive(`ref ${ARABIC.slice(1, 4)} card ${inScript("4111111111111111", 0x0660)}`)).toEqual({ text: `ref ${ARABIC.slice(1, 4)} card [removed]`, removed: 1 });
});

test("luhn: digits only, the standard check", () => {
  expect([luhn("79927398713"), luhn("79927398710"), luhn(""), luhn("12a4")]).toEqual([true, false, false, false]);
});

test("the messages name no number, and the database's message is CR020's", () => {
  expect(CODE_MESSAGES.CR020).toBe("Sensitive number: store it in the vault");
  expect(SENSITIVE_REMOVED).toBe("A sensitive number was removed; store it in the vault.");
});

// The shared case table lives in the pgTAP file, which runs every case through private.sensitive_kind; here every case runs through
// findSensitive and stripSensitive. One table, two checks: the TypeScript and SQL patterns cannot drift apart.
type Case = { text: string; kind: "ssn" | "card" | null; stripped?: string; why?: string };
const sql = readFileSync(join("supabase", "tests", "sensitive_guard.test.sql"), "utf8");
const cases: Case[] = JSON.parse(sql.split("$cases$")[1]!);

test("the shared table holds hits of both kinds and values that must pass", () => {
  expect(cases.length).toBeGreaterThanOrEqual(100);
  expect(new Set(cases.map((c) => c.kind))).toEqual(new Set(["ssn", "card", null]));
});

test.each(cases.map((c) => [c.text, c] as const))("shared case %j", (_, c) => {
  expect(findSensitive(c.text)).toBe(c.kind);
  const stripped = stripSensitive(c.text);
  expect(stripped.text).toBe(c.stripped ?? c.text);
  expect(stripped.removed > 0).toBe(c.kind !== null);
  expect(findSensitive(stripped.text)).toBeNull(); // what an import keeps passes the check
});
