// Grant intelligence Task 23a (spec §7.1, §9.5; R2, R3, F4; ruling T23-a): Find grants' grouping. The pre-filtered records run through the
// same engine input as a stored check (check-service evaluate); each NEEDS VERIFICATION row is listed once, under its reason's group words;
// INELIGIBLE rows are counted and never listed; only open and upcoming grants are kept; test data shows as test data.
import { describe, expect, it } from "vitest";
import { BULK_MAX, codesFilter, GROUP_ORDER, groupChecked, REASON_WORDS } from "@/lib/grants/bulk";
import { applicantCodesFor } from "@/lib/grants/codes";
import { buildProfile } from "@/lib/grants/profile";
import { addDays } from "@/lib/time";

const now = new Date("2026-11-15T15:00:00Z");
const today = "2026-11-15";
const record = (id: number, o: Record<string, unknown> = {}) => ({
  id, source_key: "grants_gov", record_type: "opportunity", source_status: "posted", data_origin: "live", title: `Grant ${id}`, funder_name: "Department of Synthetic Things",
  official_url: `https://grants.gov/search-results-detail/${id}`, additional_info_url: null, eligibility_text: null, applicant_codes: [] as string[], attachments: [],
  content_hash: `h${id}`, close_date: addDays(today, 60), close_at: null, close_tz: null, close_time_basis: "unknown", rolling: false, archive_date: null,
  last_verified_at: "2026-11-15T14:00:00Z", review_state: null, recheck_due: null, award_floor_cents: null, award_ceiling_cents: 5_000_000, retrieved_at: "2026-11-15T14:00:00Z",
  ...o,
});
const fact = (id: number, key: string, value: unknown, state = "confirmed") =>
  ({ id, field_key: key, value, state, created_at: "2026-11-01T00:00:00Z", valid_until: null, supersedes_id: null }) as never;
const inTexas = { id: 70, kind: "location", rule: { states: ["TX"], basis: "state" }, requirement_text: "Applicants must be located in Texas.",
  citation_url: "https://grants.gov/nofo.pdf", citation_section: "Eligibility", severity: "hard", origin: "source_field", review_state: "approved", approved_hash: null };
const data = (o: Partial<Parameters<typeof groupChecked>[1]> = {}) => ({
  rules: new Map(), reviews: new Map(), profile: buildProfile([fact(1, "state", "CA")], today), applications: new Map(), judgements: new Map(), today, now, ...o,
});

describe("groupChecked", () => {
  it("reads a staff judgement of an other rule as a stored check does (ruling T23-e)", () => {
    const rural = { id: 80, kind: "other", rule: {}, requirement_text: "The project must be in a rural area.", citation_url: "https://example.org/nofo.pdf",
      citation_section: "Eligibility", severity: "hard", origin: "staff", review_state: "approved", approved_hash: "h5" };
    const review = { id: 3, content_hash: "h5", sources_read: [], missing_sources: [], eligibility_text_resolved: true, outcome: "complete", approved_at: "2026-11-14T10:00:00Z" };
    // who may apply, as an approved rule (fix wave A, F-A1), and the customer's type for it
    const forProfits = { ...inTexas, id: 79, kind: "applicant_type", rule: { codes: ["22", "23"] }, requirement_text: "Eligible applicant codes: 22, 23" };
    const on = { rules: new Map([[5, [forProfits, rural]]]), reviews: new Map([[5, [review]]]), profile: buildProfile([fact(1, "state", "CA"), fact(2, "entity_type", "llc")], today) } as never as Partial<Parameters<typeof groupChecked>[1]>;
    expect(groupChecked([record(5)] as never, data(on)).groups.text_unresolved.map((r) => r.id)).toEqual([5]);
    const judgements = new Map([[80, { factId: 9, outcome: "met" as const, note: "Lake County is rural", confirmed: true, confirmedBy: "owner@example.com", confirmNote: "Checked the map" }]]);
    expect(groupChecked([record(5)] as never, data({ ...on, judgements })).groups.eligible.map((r) => r.id)).toEqual([5]);
  });

  it("lists a row with no known disqualifier and no review under the first of the spec's group words", () => {
    const { groups } = groupChecked([record(1)] as never, data());
    // no rule says who may apply either (fix wave A, F-A1): agency work, listed after the review
    expect(groups.not_reviewed.map((r) => [r.id, r.reasons])).toEqual([[1, ["not_reviewed", "text_unresolved"]]]);
    expect(REASON_WORDS.not_reviewed).toBe("No known disqualifier; rules not reviewed yet");
    expect(Object.values(groups).flat()).toHaveLength(1); // listed once
  });

  it("counts INELIGIBLE rows without listing them in the groups, and keeps them with the rules they fail for Show ineligible (T23-b)", () => {
    const { groups, ineligible, ineligibleRows } = groupChecked([record(2), record(1)] as never, data({ rules: new Map([[2, [inTexas]]]) as never }));
    expect(ineligible).toBe(1);
    expect(Object.values(groups).flat().map((r) => r.id)).toEqual([1]);
    expect(ineligibleRows.map((r) => [r.id, r.failed.map((f) => f.requirement_text)])).toEqual([[2, ["Applicants must be located in Texas."]]]);
    expect(ineligibleRows[0]!.failed[0]).toMatchObject({ citation_url: "https://grants.gov/nofo.pdf", explanation: "Needs to be located in TX; this customer is in CA" });
  });

  it("lists a row once, under its customer or source work before the rules review (ruling T23-a)", () => {
    const missing = data({ profile: buildProfile([], today), rules: new Map([[3, [inTexas]]]) as never });
    const { groups } = groupChecked([record(3)] as never, missing);
    expect(groups.missing_facts.map((r) => [r.id, r.reasons])).toEqual([[3, ["not_reviewed", "text_unresolved", "missing_facts"]]]);
    expect(groups.not_reviewed).toEqual([]);
    expect(GROUP_ORDER).toEqual(["source_stale", "missing_facts", "facts_to_confirm", "not_reviewed", "missing_documents", "text_unresolved", "rule_pending"]);
    expect(REASON_WORDS.missing_facts).toBe("Missing customer facts");
    expect(REASON_WORDS.facts_to_confirm).toBe("Facts to confirm");
    expect(REASON_WORDS.source_stale).toBe("Source out of date");
  });

  it("keeps test data as test data, never Open (F4), and leaves out what is not open or upcoming", () => {
    const records = [
      record(4, { data_origin: "fixture", last_verified_at: null }),
      record(5, { close_date: addDays(today, -3) }), // its deadline passed: closed
      record(6, { source_status: "forecasted", close_date: null }),
    ];
    const { groups, ineligible } = groupChecked(records as never, data());
    expect(groups.source_stale.map((r) => [r.id, r.status.shown])).toEqual([[4, "test_data"]]);
    expect(groups.not_reviewed.map((r) => [r.id, r.status.shown])).toEqual([[6, "upcoming"]]);
    expect(Object.values(groups).flat().map((r) => r.id)).not.toContain(5);
    expect(ineligible).toBe(0);
  });

  it("marks a grant the customer already has an application on", () => {
    const { groups } = groupChecked([record(1)] as never, data({ applications: new Map([[1, { id: 41, stage: "client_information_needed" }]]) }));
    expect(groups.not_reviewed[0]).toMatchObject({ applicationId: 41, title: "Grant 1", funder: "Department of Synthetic Things" });
  });

  it("checks at most BULK_MAX records", () => expect(BULK_MAX).toBe(500));
});

describe("codesFilter (review 1: I-1, Minor 1)", () => {
  const typed = (value: string, state = "confirmed") => applicantCodesFor(buildProfile([fact(9, "entity_type", value, state)], today));
  it("narrows on codes only for a confirmed type that maps to real codes", () => {
    expect(codesFilter(typed("other"), now)).toBeNull(); // the engine sends `other` to the eligibility text: never INELIGIBLE by codes
    expect(codesFilter(typed("llc", "unconfirmed"), now)).toBeNull();
    expect(codesFilter(null, now)).toBeNull();
    expect(codesFilter(typed("llc"), now)).toContain("applicant_codes.ov.{22,23,25,99}");
    expect(codesFilter(typed("nonprofit_501c3"), now)).toContain("applicant_codes.ov.{12,25,99}");
  });
  it("keeps every record that may be unverified, which the engine never calls INELIGIBLE", () => {
    const clauses = codesFilter(typed("llc"), now)!.split(/,(?![^{]*\})/);
    expect(clauses).toEqual([
      "applicant_codes.ov.{22,23,25,99}", "applicant_codes.eq.{}", "source_key.eq.staff", "data_origin.neq.live", "last_verified_at.is.null",
      `last_verified_at.lt."${new Date(now.getTime() - 72 * 3_600_000).toISOString()}"`, "close_date.is.null", `close_date.lte.${addDays(today, 2)}`,
    ]);
  });
});
