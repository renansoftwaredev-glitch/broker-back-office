// Grant intelligence Task 3 (spec §4.2): the profile is the newest confirmed fact per key, failing that the newest unconfirmed one, never a
// rejected, expired, lapsed or malformed one.
import { describe, expect, it } from "vitest";
import { ELIGIBILITY_KEYS, type FactRow } from "@/lib/grants/facts";
import { buildProfile, completeness, factsToReview } from "@/lib/grants/profile";

const f = (id: number, field_key: FactRow["field_key"], value: unknown, state: FactRow["state"], created_at: string, valid_until: string | null = null,
           supersedes_id: number | null = null): FactRow => ({ id, field_key, value, state, created_at, valid_until, supersedes_id });

describe("buildProfile", () => {
  it("prefers the newest confirmed fact and ignores rejected and expired", () => {
    const p = buildProfile([f(1, "state", "CA", "confirmed", "2026-01-01"), f(2, "state", "TX", "unconfirmed", "2026-02-01"), f(3, "state", "NV", "rejected", "2026-03-01")], "2026-11-13");
    expect(p.get("state")).toEqual({ key: "state", factId: 1, value: "CA", confirmed: true });
    expect(buildProfile([f(4, "state", "NV", "expired", "2026-03-01")], "2026-11-13").has("state")).toBe(false);
  });

  it("treats a fact past valid_until as missing, and keeps it on its last day", () => {
    const revenue = { cents: 50_000_000, fiscal_year: 2024 };
    expect(buildProfile([f(1, "annual_revenue", revenue, "confirmed", "2025-02-01", "2026-01-01")], "2026-11-13").has("annual_revenue")).toBe(false);
    expect(buildProfile([f(1, "annual_revenue", revenue, "confirmed", "2025-02-01", "2026-11-13")], "2026-11-13").get("annual_revenue")?.factId).toBe(1);
  });

  it("falls back to the newest unconfirmed fact when none is confirmed", () => {
    const p = buildProfile([f(1, "state", "CA", "unconfirmed", "2026-01-01"), f(2, "state", "TX", "unconfirmed", "2026-02-01")], "2026-11-13");
    expect(p.get("state")).toEqual({ key: "state", factId: 2, value: "TX", confirmed: false });
  });

  it("breaks a tie in time by the newer id", () => {
    const p = buildProfile([f(7, "state", "TX", "confirmed", "2026-02-01T10:00:00+00:00"), f(8, "state", "OK", "confirmed", "2026-02-01T10:00:00+00:00")], "2026-11-13");
    expect(p.get("state")?.factId).toBe(8);
  });

  it("never brings back a row an edit superseded, even when the edit is rejected", () => {
    // confirmed A ("TX") edited into A2 ("OK"), then A2 rejected: no state, not A's
    const edited = [f(1, "state", "TX", "confirmed", "2026-01-01"), f(2, "state", "OK", "rejected", "2026-02-01", null, 1)];
    expect(buildProfile(edited, "2026-11-13").has("state")).toBe(false);
    // an older row nobody superseded still counts
    const p = buildProfile([f(5, "state", "NV", "unconfirmed", "2025-12-01"), ...edited], "2026-11-13");
    expect(p.get("state")).toEqual({ key: "state", factId: 5, value: "NV", confirmed: false });
  });

  it("skips a value its key's schema refuses, as if it were missing", () => {
    // a direct call could store any jsonb: the newer malformed values never reach the profile
    const p = buildProfile([
      f(1, "state", "CA", "confirmed", "2026-01-01"),
      f(2, "state", "Texas", "confirmed", "2026-02-01"),
      f(3, "employees", { count: "many", basis: "guess" }, "confirmed", "2026-02-01"),
    ], "2026-11-13");
    expect(p.get("state")?.factId).toBe(1);
    expect(p.has("employees")).toBe(false);
  });

  it("leaves out free claims and keys outside the catalogue", () => {
    const p = buildProfile([f(1, null, null, "confirmed", "2026-01-01"), f(2, "favourite_colour" as FactRow["field_key"], "blue", "confirmed", "2026-01-01")], "2026-11-13");
    expect(p.size).toBe(0);
  });
});

// Grant intelligence Task 9 (spec §9.2, §10): the overview's "Needed for eligibility checks" and the list's completeness.
describe("completeness", () => {
  it("sorts each key into confirmed, unconfirmed or missing, in the keys' own order", () => {
    const p = buildProfile([
      f(1, "state", "TX", "confirmed", "2026-01-01"),
      f(2, "entity_type", "llc", "unconfirmed", "2026-01-01"),
      f(3, "employees", { count: 12, basis: "payroll, Oct 2026" }, "confirmed", "2026-01-01"),
    ], "2026-11-13");
    expect(completeness(p, ELIGIBILITY_KEYS)).toEqual({
      have: ["state", "employees"],
      missing: ["annual_revenue", "founded_on", "desired_amount"],
      unconfirmed: ["entity_type"],
    });
  });

  it("counts a rejected, superseded, lapsed or malformed fact as missing, and an empty profile as all missing", () => {
    const p = buildProfile([
      f(1, "state", "TX", "rejected", "2026-01-01"),
      f(2, "entity_type", "llc", "confirmed", "2026-01-01"),
      f(3, "entity_type", "llc", "rejected", "2026-02-01", null, 2),
      f(4, "annual_revenue", { cents: 100, fiscal_year: 2024 }, "confirmed", "2025-01-01", "2026-01-01"),
      f(5, "desired_amount", "lots", "confirmed", "2026-01-01"),
    ], "2026-11-13");
    expect(completeness(p, ELIGIBILITY_KEYS)).toEqual({ have: [], missing: [...ELIGIBILITY_KEYS], unconfirmed: [] });
    expect(completeness(new Map(), ["state"])).toEqual({ have: [], missing: ["state"], unconfirmed: [] });
  });
});

describe("factsToReview", () => {
  it("counts the unconfirmed facts no edit replaced", () => {
    const facts = [
      f(1, "state", "TX", "unconfirmed", "2026-01-01"),
      f(2, "state", "OK", "unconfirmed", "2026-02-01", null, 1), // replaces 1
      f(3, null, null, "unconfirmed", "2026-01-01"), // a free claim still needs a look
      f(4, "city", "Austin", "confirmed", "2026-01-01"),
      f(5, "website", "https://example.com", "rejected", "2026-01-01"),
    ];
    expect(factsToReview(facts)).toBe(2);
    expect(factsToReview([])).toBe(0);
  });
});
