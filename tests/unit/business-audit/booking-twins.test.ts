// Task AU-1 (spec §5.6, §13; R-M1): the signals met by booking ("twins" of book online) are one list in TypeScript (BOOKING_TWINS, read from
// the packs' met_by) and one in SQL (private.business_audit_booking_twins()), held equal through one JSON fixture, as
// tests/unit/outreach/parity.test.ts does it: pgTAP checks the SQL list against the literal in its file, this test the literal and the TS list.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { BOOKING_TWINS } from "@/lib/business-audit/industries";

const fixture = JSON.parse(readFileSync("tests/fixtures/business-audit/booking-twins.json", "utf8")) as unknown;

test("BOOKING_TWINS is booking-twins.json's list, in order", () => {
  expect(BOOKING_TWINS).toEqual(fixture);
});

test("the pgTAP file checks private.business_audit_booking_twins() against the same list", () => {
  const sql = readFileSync("supabase/tests/business_audit_three_states.test.sql", "utf8");
  const found = sql.match(/\$booking_twins\$([\s\S]*?)\$booking_twins\$/);
  expect(found, "no $booking_twins$ literal in business_audit_three_states.test.sql").not.toBeNull();
  expect(JSON.parse(found![1]!)).toEqual(fixture);
});
