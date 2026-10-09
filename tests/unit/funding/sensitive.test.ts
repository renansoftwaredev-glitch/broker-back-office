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
