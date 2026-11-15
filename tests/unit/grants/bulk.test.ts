// Grant intelligence Task 23a (spec §7.1, §9.5; R2, R3, F4; ruling T23-a): Find grants' grouping. The pre-filtered records run through the
// same engine input as a stored check (check-service evaluate); each NEEDS VERIFICATION row is listed once, under its reason's group words;
// INELIGIBLE rows are counted and never listed; only open and upcoming grants are kept; test data shows as test data.
import { describe, expect, it } from "vitest";
import { BULK_MAX, GROUP_ORDER, groupChecked, REASON_WORDS } from "@/lib/grants/bulk";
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
  rules: new Map(), reviews: new Map(), profile: buildProfile([fact(1, "state", "CA")], today), applications: new Map(), today, now, ...o,
});

describe("groupChecked", () => {
  it("lists a row whose only reason is not_reviewed under the first of the spec's group words", () => {
    const { groups } = groupChecked([record(1)] as never, data());
    expect(groups.not_reviewed.map((r) => [r.id, r.reasons])).toEqual([[1, ["not_reviewed"]]]);
    expect(REASON_WORDS.not_reviewed).toBe("No known disqualifier; rules not reviewed yet");
    expect(Object.values(groups).flat()).toHaveLength(1); // listed once
  });

  it("counts INELIGIBLE rows without listing them", () => {
    const { groups, ineligible } = groupChecked([record(2), record(1)] as never, data({ rules: new Map([[2, [inTexas]]]) as never }));
    expect(ineligible).toBe(1);
    expect(Object.values(groups).flat().map((r) => r.id)).toEqual([1]);
  });

  it("lists a row once, under its customer or source work before the rules review (ruling T23-a)", () => {
    const missing = data({ profile: buildProfile([], today), rules: new Map([[3, [inTexas]]]) as never });
    const { groups } = groupChecked([record(3)] as never, missing);
    expect(groups.missing_facts.map((r) => [r.id, r.reasons])).toEqual([[3, ["not_reviewed", "missing_facts"]]]);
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
