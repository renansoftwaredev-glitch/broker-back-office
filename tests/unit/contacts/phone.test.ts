import { expect, test } from "vitest";
import { normalizePhone } from "@/lib/contacts/phone";

test.each([
  ["(212) 555-1234", "+12125551234"],
  ["212.555.1234", "+12125551234"],
  ["212.555.1234 x9", "+12125551234"], // extension dropped: E.164 has none
  ["  1-212-555-1234 ", "+12125551234"],
  ["+44 20 7946 0958", "+442079460958"],
  ["+1 415 555 0123", "+14155550123"],
  ["call me", null],
  ["", null],
  ["   ", null],
  ["12345", null], // too short
  ["+999 123", null], // no such country code
])("normalizePhone(%j)", (raw, out) => expect(normalizePhone(raw)).toBe(out));

// A number is never pulled out of surrounding text.
test.each([
  "fax: (212) 555-1234, ask for Bob",
  "call me at 212-555-1234 tomorrow",
  "(212) 555-1234 or (212) 555-9999",
  "Call 2125551234",
])("free text is not a phone number: %j", (raw) => expect(normalizePhone(raw)).toBeNull());

// Numbers that look like a phone number but cannot exist (no such area code).
test.each(["000 000 0000", "123 456 7890", "(555) 123-4567"])("an impossible number is rejected: %j", (raw) =>
  expect(normalizePhone(raw)).toBeNull(),
);

test("a bare national number uses the default country", () => {
  expect(normalizePhone("2125551234", "US")).toBe("+12125551234");
});

test("every result satisfies the contacts.phone check", () => {
  for (const raw of ["(212) 555-1234", "+44 20 7946 0958", "+81 3-1234-5678"]) {
    expect(normalizePhone(raw)).toMatch(/^\+[1-9][0-9]{1,14}$/);
  }
});
