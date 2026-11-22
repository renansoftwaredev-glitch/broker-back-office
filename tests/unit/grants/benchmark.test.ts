// Grant intelligence Task 19 (spec §13): eligibility benchmark v1. Hand-set expected decisions and reasons over the Task 15 live records and
// staff-style records; the engine must agree on every case. Prints precision and recall per decision.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mapDetail, mapSearchHit } from "@/lib/grants/connectors/grants-gov-legacy";
import type { NormalizedOpportunity } from "@/lib/grants/connectors/normalized";
import { mapListing } from "@/lib/grants/connectors/sam-listings";
import { findingCauses, ruleComparisons } from "@/lib/grants/check-service";
import {
  checkEligibility, type EligibilityInput, type EligibilityResult, type Judgement, NV_REASONS, type NvReason, type Requirement, type ReviewSummary,
} from "@/lib/grants/eligibility";
import type { FactKey, FactRow } from "@/lib/grants/facts";
import { buildProfile } from "@/lib/grants/profile";
import { grantStatus, type StatusInput } from "@/lib/grants/status";

const NOW = new Date("2026-11-14T22:00:00Z");
const TODAY = "2026-11-14";
type Decision = EligibilityResult["decision"];
type Case = {
  id: string; why: string;
  customer: { facts: Partial<Record<FactKey, unknown>>; unconfirmed?: FactKey[] };
  record: { fixture?: string; staff?: { official_url: string; eligibility_text: string | null; close_date: string; applicant_codes?: string[] }; status?: Partial<StatusInput> };
  requirements: (Pick<Requirement, "kind" | "rule" | "requirement_text"> & Partial<Requirement>)[];
  review: ReviewSummary | null;
  // Task 23b (ruling T23-e): staff judgements of `other` rules, each linked to the rule with its words; rebuilt: to an id no rule has now
  judgements?: { requirement_text: string; outcome: "met" | "not_met"; confirmed: boolean; rebuilt?: boolean }[];
  expected: { decision: Decision; reasons: NvReason[] };
};
const { cases } = JSON.parse(readFileSync("tests/grants/benchmark/v1/cases.json", "utf8")) as { cases: Case[] };

// A search-only Grants.gov row as the daily sync stores it (fix wave A, C-1): the hit's fields, the table's defaults for the rest
const searchOnly = (hit: unknown) => {
  const h = mapSearchHit(hit, null);
  return h && ({
    applicant_codes: [], eligibility_text: null, cost_sharing: null, award_floor_cents: null, award_ceiling_cents: null, attachments: [], additional_info_url: null,
    rolling: false, archive_date: null, close_date: null, close_at: null, close_tz: null, close_time_basis: "unknown", ...h,
  } as NormalizedOpportunity);
};

// "grants-gov/fetch-357305", "grants-gov/search2-posted#3" (a search hit only) or "sam/search#0", mapped as the sync maps it
function fixture(name: string): NormalizedOpportunity {
  const [file, index] = name.split("#");
  const body = JSON.parse(readFileSync(`tests/fixtures/grants/${file}.json`, "utf8")).response;
  const mapped = file!.startsWith("sam/") ? mapListing(body.assistanceListingsData[Number(index)])
    : file!.includes("/search2-") ? searchOnly(body.data.oppHits[Number(index)]) : mapDetail(body.data, null);
  if (!mapped) throw new Error(`fixture ${name} does not map`);
  return mapped;
}

// The source-field rules private.grant_requirements_rebuild writes for a public record (Task 13 migration).
function sourceRules(o: NormalizedOpportunity): Omit<Requirement, "id">[] {
  const base = { citation_url: o.official_url, approved: true } as const;
  const field = `${o.source_key === "grants_gov" ? "Grants.gov" : "SAM.gov"} field: `;
  return [
    ...(o.applicant_codes.length ? [{ ...base, kind: "applicant_type" as const, rule: { codes: o.applicant_codes }, requirement_text: `Eligible applicant codes: ${o.applicant_codes.join(", ")}`, citation_section: `${field}Eligible Applicants`, severity: "hard" as const }] : []),
    ...(o.cost_sharing ? [{ ...base, kind: "cost_share" as const, rule: { required: true }, requirement_text: "Cost sharing or matching is required.", citation_section: `${field}Cost Sharing or Matching Requirement`, severity: "hard" as const }] : []),
    ...(o.award_floor_cents !== null || o.award_ceiling_cents !== null
      ? [{ ...base, kind: "request_range" as const, rule: { floor_cents: o.award_floor_cents, ceiling_cents: o.award_ceiling_cents }, requirement_text: "Award floor and ceiling", citation_section: `${field}Award Floor, Award Ceiling`, severity: "adjustable" as const }]
      : []),
  ];
}

function inputOf(c: Case): EligibilityInput {
  const live = { data_origin: "live", last_verified_at: "2026-11-14T20:00:00Z", review_state: null, recheck_due: null } as const;
  let status: StatusInput;
  let record: { official_url: string; eligibility_text: string | null; applicant_codes: string[] };
  let source: Omit<Requirement, "id">[] = [];
  if (c.record.fixture) {
    const o = fixture(c.record.fixture);
    status = { ...o, ...live, ...c.record.status };
    record = { official_url: o.official_url, eligibility_text: o.eligibility_text, applicant_codes: o.applicant_codes };
    source = sourceRules(o);
  } else {
    const s = c.record.staff!;
    status = {
      record_type: "opportunity", source_key: "staff", source_status: "open", data_origin: "live", close_date: s.close_date, close_at: null, close_tz: null,
      close_time_basis: "unknown", rolling: false, archive_date: null, last_verified_at: null, review_state: "approved", recheck_due: "2026-12-01T00:00:00Z", ...c.record.status,
    };
    record = { official_url: s.official_url, eligibility_text: s.eligibility_text, applicant_codes: s.applicant_codes ?? [] };
  }
  const staff = c.requirements.map((q) => ({ citation_url: record.official_url, citation_section: "NOFO p. 4", severity: "hard" as const, approved: true, ...q }));
  const requirements = [...source, ...staff].map((q, i) => ({ id: i + 1, ...q }));

  const facts: FactRow[] = Object.entries(c.customer.facts).map(([key, value], i) => ({
    id: i + 1, field_key: key as FactKey, value, state: c.customer.unconfirmed?.includes(key as FactKey) ? "unconfirmed" : "confirmed",
    created_at: "2026-11-01T00:00:00Z", valid_until: null, supersedes_id: null,
  }));
  const profile = buildProfile(facts, TODAY);
  expect(profile.size, `${c.id}: every fact passes its schema`).toBe(facts.length);
  const judgements = new Map((c.judgements ?? []).map((j, i): [number, Judgement] => {
    const rule = requirements.find((q) => q.kind === "other" && q.requirement_text === j.requirement_text);
    expect(rule, `${c.id}: the judged rule exists`).toBeDefined();
    return [rule!.id + (j.rebuilt ? 1000 : 0), {
      factId: 1000 + i, outcome: j.outcome, note: "Judged against the customer's records (synthetic)", confirmed: j.confirmed,
      confirmedBy: j.confirmed ? "owner@example.com" : null, confirmNote: j.confirmed ? "Checked against the official page (synthetic)" : null,
    }];
  }));
  return { requirements, profile, status: grantStatus(status, NOW), review: c.review, record, today: TODAY, judgements };
}
const run = (c: Case): EligibilityResult => checkEligibility(inputOf(c));

describe("eligibility benchmark v1", () => {
  it("covers every reason, every hard rule kind and at least 20 cases", () => {
    expect(cases.length).toBeGreaterThanOrEqual(20);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    expect(new Set(cases.flatMap((c) => c.expected.reasons))).toEqual(new Set(NV_REASONS));
    const hardKinds = new Set(cases.flatMap((c) => [...(c.record.fixture ? sourceRules(fixture(c.record.fixture)) : []), ...c.requirements]
      .filter((q) => (q.severity ?? "hard") === "hard" && q.kind !== "request_range").map((q) => q.kind))); // request_range is always adjustable (I-2)
    expect([...hardKinds].sort()).toEqual(["applicant_type", "certification", "cost_share", "for_profit", "location", "max_employees", "max_revenue", "min_revenue",
      "min_years", "naics", "other", "registration", "small_business_size"]);
  });

  it("agrees with every hand-set answer (100%)", () => {
    const rows = cases.map((c) => ({ c, got: run(c) }));
    const decisions: Decision[] = ["eligible", "ineligible", "needs_verification"];
    const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${((100 * n) / d).toFixed(1)}%`);
    const agree = rows.filter(({ c, got }) => got.decision === c.expected.decision && [...got.reasons].sort().join() === [...c.expected.reasons].sort().join()).length;
    const lines = decisions.map((d) => {
      const tp = rows.filter(({ c, got }) => got.decision === d && c.expected.decision === d).length;
      const predicted = rows.filter(({ got }) => got.decision === d).length;
      const actual = rows.filter(({ c }) => c.expected.decision === d).length;
      return `${d}: ${actual} expected, precision ${pct(tp, predicted)}, recall ${pct(tp, actual)}`;
    });
    console.log([`benchmark v1: ${agree}/${rows.length} cases agree (${pct(agree, rows.length)})`, ...lines].join("\n"));
    for (const { c, got } of rows) expect({ id: c.id, decision: got.decision, reasons: [...got.reasons].sort() }).toEqual({ id: c.id, ...c.expected, reasons: [...c.expected.reasons].sort() });
  });

  // Task 42d (ruling T42b-a): the cause runCheck stores with each finding (findingCauses) is the engine's own. GUARD of the twin (ruling G3C-f):
  // findingCauses and ruleComparisons (check-service.ts) copy decide.ts's context and note reasons, and this fails, on any benchmark case, when
  // a rule finding is not the comparison its cause is read from (its outcome and words), when an unknown finding has no cause or a decided one
  // has one, or when the causes do not add up to exactly the engine's reasons (with rule_pending for a pending rule and facts_to_confirm for a
  // hard rule decided on a fact not yet confirmed, the two reasons decide.ts adds with no unknown finding)
  it("gives each finding the engine's own cause, and the causes add up to exactly the engine's reasons", () => {
    for (const c of cases) {
      const input = inputOf(c);
      const got = checkEligibility(input);
      const causes = findingCauses(input, got.findings);
      const rules = ruleComparisons(input);
      for (const f of got.findings.filter((x) => x.requirement_id !== null)) {
        const r = rules.get(f.requirement_id!);
        expect({ outcome: r?.outcome, explanation: r?.explanation, missing: r?.missing, fact_id: r?.fact_id }, `${c.id}: rule ${f.requirement_id}`)
          .toEqual({ outcome: f.outcome, explanation: f.explanation, missing: f.missing, fact_id: f.fact_id });
      }
      expect(causes.map((x) => x === null), c.id).toEqual(got.findings.map((f) => f.outcome !== "unknown"));
      const expected = new Set<NvReason>(got.findings.flatMap((f, n) => (f.severity === "hard" && causes[n] ? [causes[n]] : [])));
      if (input.requirements.some((r) => !r.approved)) expected.add("rule_pending");
      if (got.findings.some((f) => f.severity === "hard" && f.outcome !== "unknown" && f.action?.includes("Confirm this fact"))) expected.add("facts_to_confirm");
      expect([...got.reasons].sort(), c.id).toEqual(got.decision === "needs_verification" ? [...expected].sort() : []);
    }
  });
});
