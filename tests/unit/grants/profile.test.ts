// Grant intelligence Task 3 (spec §4.2): the profile is the newest confirmed fact per key, failing that the newest unconfirmed one, never a
// rejected, expired, lapsed or malformed one.
import { describe, expect, it } from "vitest";
import type { FactRow } from "@/lib/grants/facts";
import { buildProfile } from "@/lib/grants/profile";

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
