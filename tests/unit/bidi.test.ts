import { expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { blankText, optionalText, requiredText } from "@/lib/actions/common";
import { stripBidi } from "@/lib/bidi";
import { bookSchema, leadSchema } from "@/lib/booking/server";
import { prepareImportRows } from "@/lib/contacts/prepare-import";
import { step1Schema, step2Schema } from "@/lib/funding/intake";
import MORE from "../fixtures/funding/step2-more.json";

// QF-3 SI2 (QA-2 findings-input.md): the hidden characters that flip the direction text is drawn in (U+202A to U+202E, U+2066 to
// U+2069, U+200E, U+200F and U+061C) are taken out where untrusted text comes in, so "qa2" + RLO + "fdp.exe" can never be shown as
// "qa2exe.pdf" in a contact, a thread, an export or an email.
const RLO = "\u202E";
const ALL = "\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069\u200E\u200F\u061C";
const SPOOF = `qa2${RLO}fdp.exe`;

test("stripBidi takes out every direction control and nothing else", () => {
  expect(stripBidi(`a${ALL}b`)).toBe("ab");
  expect(stripBidi(SPOOF)).toBe("qa2fdp.exe");
  expect(stripBidi("שלום مرحبا Zoë – ok")).toBe("שלום مرحبا Zoë – ok"); // right-to-left letters and other characters stay
});

// fix round 1 (Minor 8): the controls are written as escapes, so a reader and a formatter see them
test("src/lib/bidi.ts holds no direction control as a literal character", () => {
  expect(readFileSync("src/lib/bidi.ts", "utf8")).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/);
});

test("the CSV import, webhooks and the GHL import (clean in prepare-import)", () => {
  const { rows } = prepareImportRows([{ first_name: SPOOF, last_name: ` ${RLO} `, email: "a@x.test", source: `web${ALL}site` }], []);
  expect(rows[0]).toMatchObject({ first_name: "qa2fdp.exe", last_name: null, source: "website" });
});

test("the app's forms (blankText and optionalText in common.ts)", () => {
  expect(blankText(100).parse(SPOOF)).toBe("qa2fdp.exe");
  expect(optionalText(100).parse(` ${ALL} `)).toBeNull(); // only controls: blank, so the column clears
  expect(blankText(5).safeParse(`ab${ALL}cde`).success).toBe(true); // counted after they are taken out
  // fix round 1 (Minor 8): requiredText too (deal, company and partner names), and only controls is blank
  expect(requiredText("Enter a name").parse(SPOOF)).toBe("qa2fdp.exe");
  expect(requiredText("Enter a name").safeParse(ALL).success).toBe(false);
});

test("the booking page: the booking and the partial lead", () => {
  const booking = bookSchema.parse({
    client: "acme", calendar: "visit", startsAt: "2026-12-01T15:00:00Z", timeZone: "America/Chicago", name: SPOOF, phone: "(312) 555-0100",
    email: "a@x.test", address: `1 Main${RLO} St`, notes: `call${RLO} me`, answers: { q1: `yes${RLO}`, q2: [`a${RLO}`] }, stamp: "s",
  });
  expect(booking).toMatchObject({ name: "qa2fdp.exe", address: "1 Main St", notes: "call me", answers: { q1: "yes", q2: ["a"] } });
  expect(leadSchema.parse({ client: "acme", calendar: "visit", stamp: "s", name: SPOOF }).name).toBe("qa2fdp.exe");
});

test("the online application: step 1 and the business's names in step 2", () => {
  const one = step1Schema.parse({ first_name: SPOOF, last_name: `Lee${ALL}`, email: "a@x.test", phone: "(212) 555-0142", ownership_percent: "60", utm_source: `ad${RLO}` });
  expect(one).toMatchObject({ first_name: "qa2fdp.exe", last_name: "Lee", utm_source: "ad" });
  expect(step1Schema.safeParse({ first_name: RLO, last_name: "Lee", email: "a@x.test", phone: "(212) 555-0142", ownership_percent: "60" }).success).toBe(false);
  const two = step2Schema(new Date("2026-11-11T12:00:00Z")).safeParse({
    legal_name: `Acme${RLO} LLC`, entity_type: "LLC", industry: `Retail${RLO}`, state: "IL", started: "2020-01", monthly_sales_cents: "100",
    credit_range: "650-699", owners: [{ name: `Bo${RLO}b`, email: "b@x.test", ownership_percent: "40" }], ...MORE,
    business_street: `1 Main${RLO} St`, landlord_name: `Bay${RLO} Realty`, has_advances: true, advances: [{ lender: `Ced${RLO}ar`, balance_cents: 1 }],
  });
  expect(two.success && two.data).toMatchObject({ legal_name: "Acme LLC", industry: "Retail", owners: [{ name: "Bob" }] });
  // Task F2-C1: the new text answers too
  expect(two.success && two.data).toMatchObject({ business_street: "1 Main St", landlord_name: "Bay Realty", advances: [{ lender: "Cedar" }] });
});
