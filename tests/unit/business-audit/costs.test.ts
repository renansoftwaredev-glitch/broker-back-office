import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test } from "vitest";
import { CostPanel } from "@/components/business-audit/cost-panel";
import { auditCosts, GOOGLE_PRICES, loadAuditCosts } from "@/lib/business-audit/costs";
import { AUDIT_MONTHLY_CAP } from "@/lib/business-audit/thresholds";
import { fake, textOf } from "../actions/fake-supabase";

// Audit Task 15 (spec §12; refresh §2 V1): the cost panel's figures, from this month's counts.
const counts = (over: Partial<Parameters<typeof auditCosts>[0]> = {}) =>
  ({ started: 0, deleted: 0, answers: [], ai_used_microcents: 0, ai_cap_cents: 5000, usage: {}, ...over });

test("audits count as the monthly limit counts them, deleted ones too, against the cap", () => {
  expect(auditCosts(counts({ started: 12, deleted: 3 })).audits).toEqual({ started: 15, cap: AUDIT_MONTHLY_CAP });
});

test("the answer sample's cost is the measured average of the samples that spent", () => {
  expect(auditCosts(counts({ answers: [6_000_000, 0, 7_000_001] })).answers).toEqual({ samples: 2, average_microcents: 6_500_001 });
  expect(auditCosts(counts()).answers).toEqual({ samples: 0, average_microcents: null });
});

test("Google calls by kind against Google's free amounts, read on its pricing page; a view is billed once a kind it uses is past its free amount", () => {
  expect(GOOGLE_PRICES.skus.map((s) => [s.sku, s.free, s.cents_per_1000])).toEqual([
    ["places_text_search_pro", 5_000, 3_200], ["places_details_enterprise", 1_000, 2_000], ["places_text_search_enterprise", 1_000, 3_500],
  ]);
  expect(GOOGLE_PRICES).toMatchObject({ url: "https://developers.google.com/maps/billing-and-pricing/pricing", checked: "2026-10-22" });
  const inside = auditCosts(counts({ usage: { places_text_search_pro: 4_999, places_details_enterprise: 999, places_text_search_enterprise: 10 } }));
  expect(inside.google.map((g) => [g.calls, g.over])).toEqual([[4_999, false], [999, false], [10, false]]);
  expect(inside.view_cost_centicents).toBeNull();
  // finding the listing is not part of a view; the details are 2 cents a call, the nearby places 3.5
  expect(auditCosts(counts({ usage: { places_text_search_pro: 6_000 } })).view_cost_centicents).toBeNull();
  expect(auditCosts(counts({ usage: { places_details_enterprise: 1_000 } })).view_cost_centicents).toBe(200);
  expect(auditCosts(counts({ usage: { places_details_enterprise: 1_200, places_text_search_enterprise: 1_000 } })).view_cost_centicents).toBe(550);
});

test("the panel says each figure in words with its source", () => {
  const html = textOf(renderToStaticMarkup(createElement(CostPanel, {
    costs: auditCosts(counts({ started: 15, answers: [6_120_000], ai_used_microcents: 1_234_000_000, usage: { places_details_enterprise: 1_040, places_text_search_enterprise: 1_000 } })),
  })));
  expect(html).toContain("Audits started 15 of 200");
  expect(html).toContain("About $0.06");
  expect(html).toContain("Measured on 1 sample");
  expect(html).toContain("$12.34 of the $50.00 monthly limit");
  expect(html).toContain("Listing details (Place Details Enterprise) 1,040 of 1,000 free calls; then $20.00 per 1,000. Billed now: about $0.02 a call.");
  expect(html).toContain("Finding the listing (Text Search Pro) 0 of 5,000 free calls; then $32.00 per 1,000. Free so far.");
  expect(html).toContain("Google data is now billed at about $0.06 per view");
  expect(html).toContain("Free amounts and prices from Google's Maps pricing page , read Oct 22, 2026.");
});

beforeEach(() => fake.reset());

test("the loader reads this calendar month (UTC) with the member's session: the agency's audits and deletions, this account's AI and the meter", async () => {
  fake.count("business_audits.select", 4);
  fake.ok("audit_log.select", [{ before: { started_at: "2026-10-02T10:00:00Z" } }, { before: { started_at: "2026-09-30T23:00:00Z" } }, { before: null }]);
  fake.ok("business_audit_checks.select", [{ cost_microcents: 6_000_000 }]);
  fake.ok("ai_usage.select", { cost_microcents: 9_000_000 });
  fake.ok("messaging_settings.select", { ai_monthly_cap_cents: 5000 });
  fake.ok("business_audit_usage.select", [{ sku: "places_details_enterprise", calls: 3 }]);
  const costs = await loadAuditCosts(fake.client() as never, 7, 1, new Date("2026-10-24T12:00:00Z"));
  expect(costs.audits.started).toBe(5); // 4 standing and the one deleted that started this month
  expect(costs.google.find((g) => g.sku === "places_details_enterprise")!.calls).toBe(3);
  expect(costs.ai).toEqual({ used_microcents: 9_000_000, cap_cents: 5000 });
  expect(fake.one("business_audits.select").filters).toEqual(expect.arrayContaining([["eq", "clients.agency_id", 1], ["gte", "started_at", "2026-10-01T00:00:00.000Z"]]));
  expect(fake.one("audit_log.select").filters).toEqual(expect.arrayContaining([["eq", "agency_id", 1], ["eq", "action", "business_audit.deleted"]]));
  expect(fake.one("ai_usage.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "month", "2026-10-01"]]));
  expect(fake.one("business_audit_usage.select").filters).toEqual(expect.arrayContaining([["eq", "agency_id", 1], ["eq", "month", "2026-10-01"]]));
  expect(fake.one("business_audit_checks.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "check_key", "answers"]]));
});

// Task R6a-3 (EN414 point 6): light audits count against their own cap (BA008), never the 200 full audits this panel shows.
test("the panel counts full audits only", async () => {
  fake.count("business_audits.select", 0);
  for (const read of ["audit_log.select", "business_audit_checks.select", "business_audit_usage.select"]) fake.ok(read, []);
  for (const read of ["ai_usage.select", "messaging_settings.select"]) fake.ok(read, null);
  await loadAuditCosts(fake.client() as never, 7, 1, new Date("2026-10-24T12:00:00Z"));
  expect(fake.one("business_audits.select").filters).toEqual(expect.arrayContaining([["eq", "mode", "full"]]));
});

// Task R6a-3 fix round 1 (review m4): the deletion log names the audit's mode; a deleted light audit is not one of the 200 (BA003 agrees)
test("a deleted light audit is not counted; a deleted full one, or one logged before the mode was recorded, is", async () => {
  fake.count("business_audits.select", 0);
  fake.ok("audit_log.select", [
    { before: { started_at: "2026-10-02T10:00:00Z", mode: "light" } }, { before: { started_at: "2026-10-03T10:00:00Z", mode: "full" } },
    { before: { started_at: "2026-10-04T10:00:00Z" } },
  ]);
  for (const read of ["business_audit_checks.select", "business_audit_usage.select"]) fake.ok(read, []);
  for (const read of ["ai_usage.select", "messaging_settings.select"]) fake.ok(read, null);
  expect((await loadAuditCosts(fake.client() as never, 7, 1, new Date("2026-10-24T12:00:00Z"))).audits.started).toBe(2);
});
