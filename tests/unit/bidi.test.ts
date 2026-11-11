import { expect, test } from "vitest";
import { blankText, optionalText } from "@/lib/actions/common";
import { stripBidi } from "@/lib/bidi";
import { bookSchema, leadSchema } from "@/lib/booking/server";
import { prepareImportRows } from "@/lib/contacts/prepare-import";
import { step1Schema, step2Schema } from "@/lib/funding/intake";

// QF-3 SI2 (QA-2 findings-input.md): the hidden characters that flip the direction text is drawn in (U+202A to U+202E, U+2066 to
// U+2069, U+200E, U+200F and U+061C) are taken out where untrusted text comes in, so "qa2" + RLO + "fdp.exe" can never be shown as
// "qa2exe.pdf" in a contact, a thread, an export or an email.
const RLO = "‮";
const ALL = "‪‫‬‭‮⁦⁧⁨⁩‎‏؜";
const SPOOF = `qa2${RLO}fdp.exe`;

test("stripBidi takes out every direction control and nothing else", () => {
  expect(stripBidi(`a${ALL}b`)).toBe("ab");
  expect(stripBidi(SPOOF)).toBe("qa2fdp.exe");
  expect(stripBidi("שלום مرحبا Zoë – ok")).toBe("שלום مرحبا Zoë – ok"); // right-to-left letters and other characters stay
});

test("the CSV import, webhooks and the GHL import (clean in prepare-import)", () => {
  const { rows } = prepareImportRows([{ first_name: SPOOF, last_name: ` ${RLO} `, email: "a@x.test", source: `web${ALL}site` }], []);
  expect(rows[0]).toMatchObject({ first_name: "qa2fdp.exe", last_name: null, source: "website" });
});

test("the app's forms (blankText and optionalText in common.ts)", () => {
  expect(blankText(100).parse(SPOOF)).toBe("qa2fdp.exe");
  expect(optionalText(100).parse(` ${ALL} `)).toBeNull(); // only controls: blank, so the column clears
  expect(blankText(5).safeParse(`ab${ALL}cde`).success).toBe(true); // counted after they are taken out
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
    existing_advances: "0", credit_range: "650-699", owners: [{ name: `Bo${RLO}b`, email: "b@x.test", ownership_percent: "40" }],
  });
  expect(two.success && two.data).toMatchObject({ legal_name: "Acme LLC", industry: "Retail", owners: [{ name: "Bob" }] });
});
