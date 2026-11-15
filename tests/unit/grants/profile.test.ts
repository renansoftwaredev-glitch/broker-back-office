// Grant intelligence Task 3 (spec §4.2): the profile is the newest confirmed fact per key, failing that the newest unconfirmed one, never a
// rejected, expired, lapsed or malformed one.
import { describe, expect, it } from "vitest";
import { ELIGIBILITY_KEYS, type FactRow } from "@/lib/grants/facts";
import { buildJudgements, buildProfile, completeness, factsToReview, type JudgementRow, reviewWords } from "@/lib/grants/profile";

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
    // a direct call could store any jsonb: the newer malformed values never reach the profile, and (fix wave A, Minor 9) a key whose newest
    // confirmed value is refused is left out, never read from an older one
    const p = buildProfile([
      f(1, "state", "CA", "confirmed", "2026-01-01"),
      f(2, "state", "Texas", "confirmed", "2026-02-01"),
      f(3, "employees", { count: "many", basis: "guess" }, "confirmed", "2026-02-01"),
      f(4, "city", "Austin", "confirmed", "2026-01-01"),
      f(5, "city", "", "unconfirmed", "2026-02-01"),
    ], "2026-11-13");
    expect(p.has("state")).toBe(false);
    expect(p.has("employees")).toBe(false);
    expect(p.get("city")?.factId).toBe(4); // a refused unconfirmed value leaves the confirmed one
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

  it("leaves staff judgements out: they wait on the application page, not in Evidence (T23-e)", () => {
    expect(factsToReview([f(1, null, { outcome: "met" }, "unconfirmed", "2026-01-01"), f(2, null, null, "unconfirmed", "2026-01-01")])).toBe(1);
  });
});

// Ruling T23-e: a staff judgement of an `other` rule is a grant fact with no key, linked to the requirement; the engine reads, per
// requirement, the newest confirmed one, failing that the newest unconfirmed one, as the profile reads facts.
describe("buildJudgements", () => {
  const TODAY = "2026-11-13";
  const j = (id: number, requirement_id: number | null, outcome: unknown, state: FactRow["state"], created_at: string, o: Partial<JudgementRow> = {}): JudgementRow => ({
    ...f(id, null, { outcome }, state, created_at), requirement_id, claim: `Judgement ${id}`, confirmed_by: state === "confirmed" ? "u-owner" : null,
    confirm_note: state === "confirmed" ? "Checked the map" : null, confirmed_at: state === "confirmed" ? created_at : null, rejected_at: null, ...o,
  });
  const names = (id: string) => (id === "u-owner" ? "owner@example.com" : null);

  it("keys each by its requirement, with the note, the outcome and who confirmed it in words", () => {
    expect(buildJudgements([j(1, 7, "met", "confirmed", "2026-01-01")], names, TODAY).get(7)).toEqual({
      factId: 1, outcome: "met", note: "Judgement 1", confirmed: true, confirmedBy: "owner@example.com", confirmNote: "Checked the map", stale: false,
    });
    expect(buildJudgements([j(1, 7, "met", "confirmed", "2026-01-01", { confirmed_by: "u-gone" })], names, TODAY).get(7)?.confirmedBy).toBeNull();
  });

  it("prefers the newest confirmed one, falls back to the newest unconfirmed, and never reads a rejected or expired one", () => {
    const list = [j(1, 7, "met", "confirmed", "2026-01-01"), j(2, 7, "not_met", "unconfirmed", "2026-02-01"), j(3, 8, "met", "unconfirmed", "2026-01-01"),
      j(4, 8, "not_met", "unconfirmed", "2026-03-01"), j(5, 9, "met", "rejected", "2026-01-01"), j(6, 9, "not_met", "expired", "2026-01-02")];
    const out = buildJudgements(list, names, TODAY);
    expect([...out].map(([id, x]) => [id, x.factId, x.outcome, x.confirmed])).toEqual([[7, 1, "met", true], [8, 4, "not_met", false]]);
  });

  it("ignores a fact with a key, one with no requirement (its rule was deleted), one an edit replaced and a value that is not a judgement", () => {
    const keyed = { ...j(1, 7, "met", "confirmed", "2026-01-01"), field_key: "state" as const, value: "TX" };
    const list = [keyed, j(2, null, "met", "confirmed", "2026-01-01"), j(3, 7, "maybe", "confirmed", "2026-01-01"), j(4, 8, "met", "confirmed", "2026-01-01"),
      { ...j(5, 9, "met", "confirmed", "2026-01-02"), supersedes_id: 4 }];
    expect([...buildJudgements(list, names, TODAY).keys()]).toEqual([9]);
  });
});

// Fix round 1 (review 1, M-1): "Facts to review" on the overview and the customers list counts the judgements waiting too
describe("reviewWords", () => {
  it("says the facts and the judgements waiting, or that nothing waits", () => {
    expect(reviewWords(0, 0)).toBe("Nothing to review");
    expect(reviewWords(2, 0)).toBe("2 facts to review");
    expect(reviewWords(0, 1)).toBe("1 judgement to review");
    expect(reviewWords(1, 2)).toBe("1 fact and 2 judgements to review");
  });
});

