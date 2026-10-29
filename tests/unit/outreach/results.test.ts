import { expect, test } from "vitest";
import {
  costLines, costPerBookedCall, funnelSteps, googleCents, MIN_CONTACTED, personMinutes, rateWords, sourceRows, SOURCE_LABELS,
} from "@/lib/outreach/results";

// Task R6e-1 (plan Step 1; spec R6e, Screen decision 15, Ruling EN417; EN428 C21: everything in cents, exact values).

test("cost per booked call: money only, and money plus person time at the hourly rate, each rounded to the cent", () => {
  // (5400 + 770 × 2500 / 60) ÷ 3 = 12494.4
  expect(costPerBookedCall(5400, 770, 2500, 3)).toEqual({ moneyOnlyCents: 1800, withPeopleCents: 12494 });
  expect(costPerBookedCall(100, 0, 2500, 3)).toEqual({ moneyOnlyCents: 33, withPeopleCents: 33 });
  expect(costPerBookedCall(200, 0, 2500, 3)).toEqual({ moneyOnlyCents: 67, withPeopleCents: 67 }); // 66.7 rounds up
  expect(costPerBookedCall(0, 60, 2500, 1)).toEqual({ moneyOnlyCents: 0, withPeopleCents: 2500 });
});

test("no booked call: no cost per booked call", () => {
  expect(costPerBookedCall(5400, 770, 2500, 0)).toEqual({ moneyOnlyCents: null, withPeopleCents: null });
});

test("a rate shows only from 100 contacted in the row", () => {
  expect(MIN_CONTACTED).toBe(100);
  expect(rateWords(3, 99)).toBe("Too few to judge (99 of 100)");
  expect(rateWords(0, 0)).toBe("Too few to judge (0 of 100)");
  expect(rateWords(4, 100)).toBe("4.0%");
  expect(rateWords(26, 586)).toBe("4.4%");
});

test("the by-source rows are exactly Open map data, Uploads, Paid contact data, Site found by a person", () => {
  const row = { contacted: 0, licensed: 0, replied: 0, positive: 0, booked: 0 };
  expect(SOURCE_LABELS).toEqual(["Open map data", "Uploads", "Paid contact data", "Site found by a person"]);
  expect(sourceRows({}, true).map((r) => r.label)).toEqual(["Open map data", "Uploads", "Paid contact data", "Site found by a person"]);
  // Screen decision 15: paid contact data has its row only while it is on
  expect(sourceRows({}, false).map((r) => r.label)).toEqual(["Open map data", "Uploads", "Site found by a person"]);
  const rows = sourceRows({ open_map: { ...row, contacted: 586, licensed: 548, replied: 26, booked: 6 }, person_site: { ...row, contacted: 12, replied: 1 } }, false);
  expect(rows[0]).toMatchObject({ label: "Open map data", contacted: 586, licensed: 548, replied: 26, booked: 6, rate: "4.4%" });
  expect(rows[1]).toMatchObject({ label: "Uploads", contacted: 0, rate: "Too few to judge (0 of 100)" });
  expect(rows[2]).toMatchObject({ label: "Site found by a person", contacted: 12, replied: 1, rate: "Too few to judge (12 of 100)" });
});

test("the funnel: each step's share of the step before, only once that step has 100", () => {
  expect(funnelSteps([{ label: "Pulled", count: 4410 }, { label: "Confirmed", count: 2430 }, { label: "Finished", count: 640 }, { label: "Odd", count: 0 }])).toEqual([
    { label: "Pulled", count: 4410, share: null },
    { label: "Confirmed", count: 2430, share: "55%" },
    { label: "Finished", count: 640, share: "26%" },
    { label: "Odd", count: 0, share: "0.0%" },
  ]);
  expect(funnelSteps([{ label: "Contacted", count: 598 }, { label: "Replied", count: 27 }, { label: "Positive", count: 11 }]).map((s) => s.share)).toEqual([null, "4.5%", null]);
  expect(funnelSteps([{ label: "Contacted", count: 99 }, { label: "Replied", count: 9 }])[1]!.share).toBeNull();
});

test("person time: 20 seconds an approval, 30 seconds a checked site, 5 minutes an answer, 20 minutes a test call", () => {
  expect(personMinutes({ approvals: 3, checks: 2, answers: 1, testCalls: 1 })).toBe(27);
  expect(personMinutes({ approvals: 0, checks: 0, answers: 0, testCalls: 0 })).toBe(0);
});

test("Google data costs nothing inside each SKU's free amount, then its price per 1,000", () => {
  expect(googleCents({ places_details_enterprise: 1000, places_text_search_pro: 5000 })).toBe(0);
  expect(googleCents({ places_details_enterprise: 1500 })).toBe(1000); // 500 × $20 / 1,000
  expect(googleCents({ places_text_search_enterprise: 1001, unknown_sku: 9_999 })).toBe(4); // 1 × $35 / 1,000 = 3.5 cents
});

test("costs: entered, measured, not entered and off, with the total of what is known", () => {
  const lines = costLines({ seatsCents: 2800, domainsCents: null, seedsCents: 900, aiMicrocents: 26_500_000 + 1_500_000, googleCents: 0, lightChecks: 980 });
  expect(lines.lines.map((l) => [l.item, l.how, l.cents])).toEqual([
    ["Outreach workspace seats", "Entered", 2800],
    ["Outreach domains", "Not entered", null],
    ["Seed inboxes", "Entered", 900],
    ["AI writing and checks (all of this account's AI use)", "Measured", 28],
    ["Light site checks (980)", "Measured", 0],
    ["Google data (the agency's site checks)", "Measured", 0],
    ["Paid contact data", "Off", 0],
  ]);
  expect(lines.totalCents).toBe(3728);
  expect(lines.missing).toEqual(["Outreach domains"]);
});
