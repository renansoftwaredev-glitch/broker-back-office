import { expect, test } from "vitest";
import { normalizePhone } from "@/lib/contacts/phone";

test.each([
  ["(555) 123-4567", "+15551234567"],
  ["555.123.4567", "+15551234567"],
  ["555.123.4567 x9", "+15551234567"], // extension dropped: E.164 has none
  ["+44 20 7946 0958", "+442079460958"],
  ["+1 415 555 0123", "+14155550123"],
  ["call me", null],
  ["", null],
  ["   ", null],
  ["12345", null], // too short
  ["+999 123", null], // no such country code
])("normalizePhone(%j)", (raw, out) => expect(normalizePhone(raw)).toBe(out));

test("a bare national number uses the default country", () => {
  expect(normalizePhone("2125551234", "US")).toBe("+12125551234");
});

test("every result satisfies the contacts.phone check", () => {
  for (const raw of ["(555) 123-4567", "+44 20 7946 0958", "+81 3-1234-5678"]) {
    expect(normalizePhone(raw)).toMatch(/^\+[1-9][0-9]{1,14}$/);
  }
});
