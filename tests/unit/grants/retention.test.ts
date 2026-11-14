// Grant intelligence Task 4 (spec §4.3.2, R4): a document's keep-until is the latest date of every rule that applies, unknown while any
// event date is unknown, and never before the vault's own date. supabase/tests/grants_retention.test.sql pins the same cases against
// private.grant_keep_until, the SQL mirror.
import { describe, expect, it } from "vitest";
import { effectiveKeepUntil } from "@/lib/grants/retention";

describe("effectiveKeepUntil", () => {
  it("takes the latest date of all rules", () =>
    expect(effectiveKeepUntil([{ policyId: 1, periodMonths: 36, startsOn: "2026-01-01" }, { policyId: 2, periodMonths: 84, startsOn: "2026-06-01" }], null).until).toBe("2033-06-01"));
  it("is unknown while any event date is unknown", () =>
    expect(effectiveKeepUntil([{ policyId: 1, periodMonths: 36, startsOn: null }], "2027-01-01")).toEqual({ until: null, unknown: true, reasons: [1] }));
  it("never shortens the vault's own date", () =>
    expect(effectiveKeepUntil([{ policyId: 1, periodMonths: 1, startsOn: "2026-01-01" }], "2030-01-01").until).toBe("2030-01-01"));

  // the reasons and the month end, as Postgres's date + interval: also pinned in pgTAP
  it("names the rules that set the date, once each, and clamps to the month's last day", () => {
    expect(effectiveKeepUntil([{ policyId: 3, periodMonths: 1, startsOn: "2026-01-31" }, { policyId: 2, periodMonths: 1, startsOn: "2026-01-31" },
                               { policyId: 3, periodMonths: 1, startsOn: "2026-01-31" }], "2026-02-01"))
      .toEqual({ until: "2026-02-28", unknown: false, reasons: [2, 3] });
    expect(effectiveKeepUntil([{ policyId: 1, periodMonths: 12, startsOn: "2024-02-29" }], null)).toEqual({ until: "2025-02-28", unknown: false, reasons: [1] });
  });
  it("has no date and no reason with no rule and no vault date, and only the vault's when it is later", () => {
    expect(effectiveKeepUntil([], null)).toEqual({ until: null, unknown: false, reasons: [] });
    expect(effectiveKeepUntil([{ policyId: 1, periodMonths: 1, startsOn: "2026-01-01" }], "2030-01-01")).toEqual({ until: "2030-01-01", unknown: false, reasons: [] });
  });
});
