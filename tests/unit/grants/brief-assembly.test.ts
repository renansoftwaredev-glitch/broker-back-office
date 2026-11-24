// Phase 3 Task 35 (spec §6.4, §6.6, §10, §13.2; task-35-carries.md): the strategy brief's code claims, its inputs hash, its prompt, the
// check of one call's answer and the assembly of the save. Pure: no database, no model.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { AI_MODELS } from "@/lib/ai/step";
import { formatDollars, patternSentence, type ComputedPattern, type PatternNumbers, type PatternValue } from "@/lib/grants/awards/patterns";
import type { FactRecord } from "@/lib/grants/data";
import { DISPOSED_QUOTE } from "@/lib/grants/evidence";
import { STAFF_LOOKED_UP } from "@/lib/grants/facts";
import type { Citation, ProfileItemView } from "@/lib/grants/handoff/types";
import { NV_REASONS, type NvReason } from "@/lib/grants/eligibility";
import {
  assembleBrief, briefChanges, briefFacts, type BriefInputs, briefContext, briefInputsHash, briefKeyOf, CAUSE_OWNER, checkCall, codeClaimFault, codeClaims, readDraft, toDraft,
} from "@/lib/grants/research/brief";
import { researchConfidence } from "@/lib/grants/assess";
import { cacheKey } from "@/lib/grants/research/cache-key";
import type { ProposedClaim } from "@/lib/grants/research/check-brief";
import { holdsId } from "@/lib/grants/extract/quote-check";
import { REFUSED } from "@/lib/grants/jobs/build-brief";
import { bannedWords, BRIEF_SECTIONS, briefAnswerSchema, CLAIM_LABELS, CLAIM_TYPES } from "@/lib/grants/research/claims";
import { BRIEF_CALLS, briefInput, EFFORT, KIND, PROMPT_VERSION, SCHEMA_VERSION, SYSTEM } from "@/lib/grants/research/prompts/brief";

const NOW = "2026-11-19T00:00:00.000Z";
const fact = (over: Partial<FactRecord>): FactRecord => ({
  id: 1, field_key: "entity_type", value: "llc", state: "confirmed", created_at: NOW, valid_until: null, supersedes_id: null, claim: "An LLC",
  source: "staff_entry", document_id: null, location: null, quote: null, extraction_confidence: null, confirmed_by: null, confirmed_at: NOW,
  confirm_note: null, rejected_by: null, rejected_at: null, reject_note: null, created_by: null, ...over,
});
const cite = (sectionId: number, quote: string): Citation => ({ sectionId, quote, page: 1, title: "Rural Business NOFO", url: "https://www.grants.gov/nofo", retrievedAt: NOW, licenceStatus: "public_domain_us_gov" });
const item = (over: Partial<ProfileItemView> & Pick<ProfileItemView, "id">): ProfileItemView => ({
  part: "criterion", claim_type: "official_requirement", text: "Applications are scored on the project narrative and the budget.", value: null,
  citation: cite(41, "Applications are scored on the project narrative and the budget."), awardIds: [], buildsOn: [], ...over,
});
const pattern = (kind: PatternValue["pattern_kind"], awardIds: number[], n: number, numbers: Record<string, number>, filters: Record<string, string> = {}): ComputedPattern => {
  const value: PatternValue = { pattern_kind: kind, query: { listings: ["10.351"], fiscal_years: [2025], filters }, m: awardIds.length, n, numbers, capped: false };
  return { value, award_ids: awardIds, text: patternSentence(value) };
};
const AWARDS = [101, 102, 103];
const AMOUNT = pattern("amount_range", AWARDS, 3, { p10_cents: 2_000_000, median_cents: 4_500_000, p90_cents: 9_000_000 });
const CLASS = pattern("recipient_class_share", AWARDS, 3, { no_class: 0, with_class: 3 }, { recipient_class: "small_business" });
const GONE_TEXT = "The document behind this fact was disposed of. Ask the client for it again.";
// Research Confidence's inputs with every check in place (high), so each case turns on the reasons it names
const CONFIDENT = {
  testData: false, documentsRead: 1, unverified: false, reviewApproved: true, profileApproved: true, sourcePastFreshness: false, criteriaPresent: true,
  awardDataPresent: true, sectionsRead: 1, sectionsTotal: 1, droppedShare: 0,
};

function inputs(over: Partial<BriefInputs> = {}): BriefInputs {
  return {
    applicationId: 5, workspaceId: 6, agencyId: 7, opportunityId: 8, profileId: 9, profileInputsHash: "a".repeat(64), opportunityHash: "h-grant", checkId: 10,
    funderId: null, decision: "needs_verification",
    findings: [
      { id: 11, requirementId: 21, kind: "applicant_type", outcome: "met", text: "Small businesses may apply; the customer is An LLC", factId: 1, claim_type: "verified_fact", missing: null },
      // its rule (22) is pending, so it is cited by the finding alone (ruling T29-a (c))
      { id: 12, requirementId: 22, kind: "min_revenue", outcome: "unknown", text: "At least $100,000 a year; Annual revenue is on file but not confirmed", factId: 3, claim_type: "verified_fact", missing: null },
      { id: 13, requirementId: null, kind: "location", outcome: "unknown", text: "In the United States; not on file: State", factId: null, claim_type: "verified_fact", missing: "State" },
    ],
    requirements: [{ id: 21, kind: "applicant_type", rule: {}, text: "Small businesses may apply", severity: "hard", citation: null, claim_type: "official_requirement" }],
    items: [
      item({ id: 31 }),
      item({ id: 32, text: "The team's experience is scored.", citation: cite(41, "Reviewers score the experience of the team.") }),
      item({ id: 33, part: "budget_rule", text: "Awards of up to $50,000 are made to each small business.", citation: cite(41, "Awards of up to $50,000 are made to each small business.") }),
      item({ id: 34, part: "mission", text: "The program supports small businesses in rural areas.", citation: cite(41, "The program supports small businesses in rural areas.") }),
      item({ id: 35, claim_type: "missing_evidence", text: "This funder publishes no scoring weights in the documents read.", citation: null }),
    ],
    facts: [fact({ id: 1 }), fact({ id: 2, field_key: "desired_amount", value: 4_000_000, claim: "The customer asks for $40,000." })],
    unconfirmed: [fact({ id: 3, field_key: "annual_revenue", value: { cents: 90_000_000, fiscal_year: 2025 }, claim: "Revenue of $900,000 in 2025", state: "unconfirmed", confirmed_at: null })],
    evidenceGone: [fact({ id: 4, field_key: "state", value: "TX", claim: "Located in Texas", source: "document", document_id: 70, quote: DISPOSED_QUOTE })],
    comparables: [{ award_id: 101, rule: "same program, amount near the request" }],
    patterns: [CLASS, AMOUNT],
    awardNumbers: null,
    heldDocKinds: [],
    servicesFederal: false,
    testData: false,
    awards: [{ id: 101, text: "Award record: Acme Rural Co (TX), $45,000 obligated, awarded 2025-03-01." }],
    sections: [{ id: 41, versionId: 51, text: "Applications are scored on the project narrative and the budget. Reviewers score the experience of the team.", char_start: 0, pageStarts: [0], maxQuoteWords: null, quoteAllowed: true }],
    needs: { unclearGating: false, costShareRequired: false, budgetRuleApplies: true, federalAward: true, funderKeys: ["us:usda"], aiRule: "allowed", hasOtherRule: false, servicesFederal: false },
    risks: { closed: false, fundsLimited: false, stale: [], confidence: "high", confidenceReasons: [], today: "2026-11-19" },
    ...over,
  };
}
const ofSection = (claims: readonly ProposedClaim[], section: string) => claims.filter((c) => c.section === section);
const refsOf = (c: ProposedClaim) => c.refs.map((r) => `${r.kind}:${r.id}`);

// ---------------------------------------------------------------- codeClaims

describe("codeClaims", () => {
  it("writes one eligibility claim per decided finding: the finding, its usable fact, and its rule only when approved for the current version", () => {
    // finding 14's rule (22) is pending, so it is cited by the finding alone (ruling T29-a (c))
    const pending = { id: 14, requirementId: 22, kind: "max_employees", outcome: "not_met" as const, text: "At most 50 employees; the customer has 80", factId: null, claim_type: "verified_fact" as const, missing: null };
    const claims = ofSection(codeClaims(inputs({ findings: [...inputs().findings, pending] })), "eligibility");
    expect(claims).toHaveLength(2);
    for (const c of claims) expect(c).toMatchObject({ origin: "code", claim_type: "verified_fact", computed: null });
    expect(claims.map(refsOf)).toEqual([["finding:11", "fact:1", "requirement:21"], ["finding:14"]]);
    expect(claims[0]!.text).toContain("Small businesses may apply; the customer is An LLC");
  });

  // Gate 3C M-5: "Not yet known" is no verified fact. The model's same claim is dropped (finding_unknown); section 7 already names what it needs
  it("never labels an unknown finding a verified fact: it is left out of the eligibility section and written as missing evidence", () => {
    const claims = codeClaims(inputs());
    expect(claims.filter((c) => c.claim_type === "verified_fact" && c.text.startsWith("Not yet known"))).toEqual([]);
    for (const id of [12, 13]) {
      expect(claims.filter((c) => c.refs.some((r) => r.kind === "finding" && r.id === id)).map((c) => [c.section, c.claim_type]))
        .toEqual([["missing_evidence", "missing_evidence"]]);
    }
  });

  it("writes one criteria claim per approved criterion, citing it", () => {
    const claims = ofSection(codeClaims(inputs()), "criteria");
    expect(claims.map((c) => [c.claim_type, refsOf(c)])).toEqual([["official_requirement", ["profile_item:31"]], ["official_requirement", ["profile_item:32"]]]);
    expect(claims[1]!.text).toBe("The team's experience is scored.");
  });

  it("writes every pattern as code's own, with its computation and its award records, and lists the comparables", () => {
    const claims = ofSection(codeClaims(inputs()), "comparable_awards");
    const patterns = claims.filter((c) => c.claim_type === "historical_pattern");
    expect(patterns).toHaveLength(2);
    for (const [c, p] of patterns.map((c, i) => [c, [CLASS, AMOUNT][i]!] as const)) {
      expect(c).toMatchObject({ origin: "code", text: p.text, computed: p.value });
      expect(refsOf(c)).toEqual(AWARDS.map((id) => `award:${id}`));
    }
    const listed = claims.filter((c) => c.claim_type === "verified_fact");
    expect(listed.map(refsOf)).toEqual([["award:101"]]);
    expect(listed[0]!.text).toContain("Acme Rural Co");
  });

  it("sets the request beside the whole-set amount range in the budget: the request a verified fact on its fact, the range code's pattern on every award record (fix round 1, M-1)", () => {
    const all = codeClaims(inputs());
    const [request, range, ...more] = ofSection(all, "budget");
    expect(more).toHaveLength(0);
    expect(request).toMatchObject({ claim_type: "verified_fact", origin: "code", computed: null });
    expect(request!.text).toContain(formatDollars(4_000_000));
    expect(request!.text).not.toContain(AMOUNT.text);
    expect(request!.refs).toEqual([{ kind: "fact", id: 2, quote: null }]);
    // neither label borrows from the other: the range cites the records its numbers come from, all of them, never as the comparables
    expect(range).toMatchObject({ claim_type: "historical_pattern", origin: "code", text: AMOUNT.text, computed: AMOUNT.value });
    expect(refsOf(range!)).toEqual(AMOUNT.award_ids.map((id) => `award:${id}`));
    expect(range!.refs.some((r) => r.kind === "claim" || r.kind === "fact")).toBe(false);
    const listed = ofSection(all, "comparable_awards").find((c) => c.computed === AMOUNT.value)!;
    expect(range!.key).not.toBe(listed.key);
  });

  it("asks again for a fact whose document was disposed of, citing the fact", () => {
    const gone = codeClaims(inputs()).filter((c) => c.refs.some((r) => r.kind === "fact" && r.id === 4));
    expect(gone).toEqual([expect.objectContaining({ section: "missing_evidence", claim_type: "missing_evidence", text: GONE_TEXT, needed_fact_key: "state", needed_doc_kind: null, needed_other: null })]);
  });

  it("writes a missing-evidence claim for each unknown finding, citing the finding and naming the fact key it needs", () => {
    const missing = ofSection(codeClaims(inputs()), "missing_evidence").filter((c) => c.refs.some((r) => r.kind === "finding"));
    expect(missing.map((c) => [refsOf(c), c.needed_fact_key])).toEqual([[["finding:12"], "annual_revenue"], [["finding:13"], "state"]]);
    for (const c of missing) expect(c).toMatchObject({ origin: "code", claim_type: "missing_evidence" });
  });

  it("writes no pattern claim over fewer than 3 award records: the budget then holds the request alone", () => {
    const few = codeClaims(inputs({ patterns: [pattern("amount_range", [101, 102], 2, { p10_cents: 1, median_cents: 2, p90_cents: 3 })] }));
    expect(few.some((c) => c.claim_type === "historical_pattern")).toBe(false);
    expect(ofSection(few, "budget").map((c) => [c.claim_type, refsOf(c)])).toEqual([["verified_fact", ["fact:2"]]]);
  });

  it("writes one risks claim each for a funds-limited program, a stale source, an AI rule other than allowed and low research confidence", () => {
    const base = ofSection(codeClaims(inputs()), "risks");
    // the unconfirmed fact is a risk in any case, by its fact key
    expect(base.map((c) => [c.claim_type, refsOf(c), c.needed_fact_key])).toEqual([["missing_evidence", ["fact:3"], "annual_revenue"]]);
    const extra = (over: Partial<BriefInputs>) => ofSection(codeClaims(inputs(over)), "risks").filter((c) => !base.some((b) => b.key === c.key));
    const risks = { closed: false, fundsLimited: false, stale: [], confidence: "high" as const, confidenceReasons: [], today: "2026-11-19" };
    expect(extra({ risks: { ...risks, fundsLimited: true } })).toHaveLength(1);
    const stale = extra({ risks: { ...risks, stale: [{ versionId: 51, title: "Rural Business NOFO" }] } });
    expect(stale.map(refsOf)).toEqual([["section:41"]]);
    expect(extra({ needs: { ...inputs().needs, aiRule: "not_stated" } })).toHaveLength(1);
    expect(extra({ needs: { ...inputs().needs, aiRule: "prohibited" } })).toHaveLength(1);
    expect(extra({ risks: { ...risks, confidence: "low", confidenceReasons: [{ text: "The research profile is not approved.", fix: "Open Funder research." }] } })).toHaveLength(1);
    expect(extra({ risks: { ...risks, confidence: "insufficient" } })).toHaveLength(1);
    expect(extra({ risks: { ...risks, confidence: "medium" } })).toHaveLength(0);
    // every risk is a claim the save takes: a missing-evidence one names one thing and cites what creates the need
    const all = [...stale, ...extra({ risks: { ...risks, fundsLimited: true, confidence: "low" }, needs: { ...inputs().needs, aiRule: "not_stated" } })];
    for (const c of all) {
      expect(c.claim_type).toBe("missing_evidence");
      expect([c.needed_fact_key, c.needed_doc_kind, c.needed_other].filter((v) => v !== null)).toHaveLength(1);
      expect(c.refs.length).toBeGreaterThan(0);
    }
  });

  it("gives every code claim a key of its own that does not depend on its place", () => {
    const keys = codeClaims(inputs()).map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    const fewer = codeClaims(inputs({ findings: inputs().findings.slice(1) })).map((c) => c.key);
    expect(fewer.filter((k) => !keys.includes(k))).toEqual([]);
  });

  // fix round 1 (ruling T35-a): the time left to the funder's stated deadline (spec §10.1 row 11)
  // the deadline claims an extra statement gives on a day (fix round 3, ruling T35-c)
  const deadlines = (extra: ProfileItemView, today: string) =>
    ofSection(codeClaims(inputs({ items: [...inputs().items, extra], risks: { ...inputs().risks, today } })), "risks").filter((c) => c.key.startsWith("code.risks.deadline."));

  it("writes a time-left risk citing the funder's deadline statement: its earliest date on or after today, and no day count", () => {
    const due = item({ id: 36, part: "submission_rule", text: "Applications are due March 15, 2026.", citation: cite(41, "Applications must be received by March 15, 2026.") });
    expect(deadlines(due, "2026-02-20")).toEqual([expect.objectContaining({
      claim_type: "official_requirement", origin: "code", text: "The earliest deadline in the funder's statement is March 15, 2026.",
      refs: [{ kind: "profile_item", id: 36, quote: null }],
    })]);
    // the stored words never hold a count that goes stale: the same words close to the date, far from it, and on the day
    for (const today of ["2026-01-01", "2026-03-14", "2026-03-15"]) {
      expect(deadlines(due, today).map((c) => c.text)).toEqual(["The earliest deadline in the funder's statement is March 15, 2026."]);
    }
    // fix round 2: a statement with a letter-of-intent date first names that date as the earliest, never as the application deadline
    const loi = item({ id: 36, part: "submission_rule", text: "Letters of intent are due March 1, 2026; applications are due April 15, 2026.", citation: null });
    expect(deadlines(loi, "2026-01-01").map((c) => c.text)).toEqual(["The earliest deadline in the funder's statement is March 1, 2026."]);
  });

  it("passes over a date already past for the next one, and writes nothing when every date is past", () => {
    const window = item({ id: 36, part: "submission_rule", text: "Applications are accepted from January 5, 2026 through March 15, 2026.", citation: null });
    expect(deadlines(window, "2026-02-01").map((c) => c.text)).toEqual(["The earliest deadline in the funder's statement is March 15, 2026."]);
    expect(deadlines(window, "2026-03-16")).toEqual([]);
  });

  it("reads the date from the statement's own words, never its quote, and never from a page limit, attachment, format or registration", () => {
    const quoted = item({ id: 36, part: "submission_rule", text: "Applications are due on the date the notice gives.", citation: cite(41, "Posted Date: Dec 1, 2025. Close Date: March 15, 2026.") });
    expect(deadlines(quoted, "2025-11-01")).toEqual([]);
    const shapes = [
      { kind: "page_limit", number: 12, unit: "pages", name: null, doc_kind: null }, { kind: "attachment", number: null, unit: null, name: "Letter of support", doc_kind: "support_letter" },
      { kind: "format", number: null, unit: null, name: "PDF", doc_kind: null }, { kind: "registration", number: null, unit: null, name: "SAM.gov", doc_kind: "registration" },
    ];
    for (const value of shapes) {
      const typed = item({ id: 36, part: "submission_rule", value, text: "Posted March 1, 2026: see this rule of the notice.", citation: cite(41, "Posted March 1, 2026.") });
      expect(deadlines(typed, "2026-01-01")).toEqual([]);
    }
  });

  it("writes no time-left risk without a deadline statement: a submission rule with no date, or a dated statement of another part, is none", () => {
    const limit = item({ id: 37, part: "submission_rule", text: "The narrative must not exceed 12 pages.", citation: cite(41, "The narrative must not exceed 12 pages in total.") });
    const dated = item({ id: 38, part: "program_purpose", text: "The program began on March 15, 2026.", citation: cite(41, "The program began on March 15, 2026.") });
    const noted = item({ id: 39, part: "submission_rule", claim_type: "missing_evidence", text: "No deadline was found by March 15, 2026.", citation: null });
    for (const items of [inputs().items, [...inputs().items, limit], [...inputs().items, dated], [...inputs().items, noted]]) {
      expect(ofSection(codeClaims(inputs({ items })), "risks").some((c) => c.key.startsWith("code.risks.deadline."))).toBe(false);
    }
  });

  it("never prints an unconfirmed fact's value in an unknown finding's claims (the engine writes it beside 'not confirmed yet')", () => {
    const finding = { ...inputs().findings[1]!, text: "Annual revenue of $900,000 in 2025 meets the $100,000 minimum (not confirmed yet)" };
    const claims = codeClaims(inputs({ findings: [inputs().findings[0]!, finding] })).filter((c) => c.refs.some((r) => r.kind === "finding" && r.id === 12));
    expect(claims.map((c) => c.section)).toEqual(["missing_evidence"]);
    for (const c of claims) {
      expect(c.text).not.toContain("900,000");
      expect(c.text).toBe("Not yet known: see the finding cited.");
      expect(refsOf(c)).toEqual(["finding:12"]);
    }
  });
});

// ---------------------------------------------------------------- the agency's own work (Gate 3C I-1, eval gap 8)

describe("codeClaims: the agency's own work is no client missing item (Gate 3C I-1)", () => {
  const risks = { closed: false, fundsLimited: false, stale: [], confidence: "high" as const, confidenceReasons: [], today: "2026-11-19" };
  const LOW = [{ text: "The requirement review for the current version is not approved.", fix: "Open Funder research." }];
  // the check's own notes on the grant (rules not reviewed, documents not read, the record not verified) and a rule only a person can judge
  const review = { id: 15, requirementId: null, kind: "review", outcome: "unknown" as const, text: "The full eligibility rules of this grant have not been reviewed yet", factId: null, claim_type: "verified_fact" as const, missing: null };
  const unread = { ...review, id: 16, text: "2 official documents on eligibility not yet read", missing: "The official documents the review could not get" };
  const source = { ...review, id: 17, kind: "source", text: "This record is not verified: it was not found on its last check" };
  // the engine's own words for a rule of kind other with no judgement yet (comparators.ts other): staff judge it, the client gives nothing
  const judged = { ...review, id: 18, requirementId: 23, kind: "other", text: "Staff judge this requirement by hand against the customer's facts", missing: "A staff judgement of this requirement, citing the fact it rests on" };
  // a rule with nothing to give in words: its size standard awaits approval (rule_pending)
  const pending = { ...review, id: 20, requirementId: 24, kind: "small_business_size", text: "Small under the SBA size standard; the program's size standard awaits approval" };
  const marked = (claims: readonly ProposedClaim[]) => claims.filter((c) => (c as { needs?: string }).needs === "agency");

  it("marks each kind as the agency's: a stale source, a funds-limited program, the AI rule not recorded, low Research Confidence and a person's check of a rule", () => {
    const kinds = (over: Partial<BriefInputs>) => marked(codeClaims(inputs(over))).map((c) => c.key);
    expect(kinds({})).toEqual([]);
    expect(kinds({ risks: { ...risks, stale: [{ versionId: 51, title: "Rural Business NOFO" }] } })).toEqual(["code.risks.stale.v51"]);
    expect(kinds({ risks: { ...risks, fundsLimited: true } })).toEqual(["code.risks.funds"]);
    expect(kinds({ needs: { ...inputs().needs, aiRule: "not_stated" } })).toEqual(["code.risks.ai_rule"]);
    expect(kinds({ risks: { ...risks, confidence: "low", confidenceReasons: LOW } })).toEqual(["code.risks.confidence"]);
    expect(kinds({ risks: { ...risks, confidence: "insufficient" } })).toEqual(["code.risks.confidence"]);
    expect(kinds({ findings: [...inputs().findings, review, unread, source, judged, pending] }))
      .toEqual(["code.missing.finding.f15", "code.missing.finding.f16", "code.missing.finding.f17", "code.missing.finding.f18", "code.missing.finding.f20"]);
    // every one stays a missing-evidence claim the save takes, in its section
    const all = marked(codeClaims(inputs({ findings: [...inputs().findings, judged], risks: { ...risks, fundsLimited: true, confidence: "low" }, needs: { ...inputs().needs, aiRule: "not_stated" } })));
    expect(all).toHaveLength(4);
    for (const c of all) {
      expect(c).toMatchObject({ origin: "code", claim_type: "missing_evidence" });
      expect([c.needed_fact_key, c.needed_doc_kind, c.needed_other].filter((v) => v !== null)).toHaveLength(1);
    }
  });

  // Task 43a (ruling G3C-c, eval gap 8's funds-limited part): the risk rests on the program's own words that funds are limited, which its
  // details hold (grant_program_details.funds_quote, from the verification's evidence), never on the research's first section or statement
  it("cites the program's details as the funds-limited risk's cause, as the agency's own work, with or without research", () => {
    const funds = (over: Partial<BriefInputs>) => codeClaims(inputs(over)).filter((c) => c.key === "code.risks.funds");
    const limited = { ...risks, fundsLimited: true };
    expect(funds({ risks: limited })).toEqual([expect.objectContaining({
      section: "risks", claim_type: "missing_evidence", origin: "code", needs: "agency", refs: [{ kind: "program", id: 8, quote: null }],
      needed_other: "Confirmation from the program office that funds remain",
    })]);
    expect(funds({ risks: limited, sections: [], items: [] }).map(refsOf)).toEqual([["program:8"]]);
    expect(funds({ risks })).toEqual([]);
  });

  // Task 42d (ruling T42b-a): the engine's cause of an unknown finding (its NvReason, stored on grant_eligibility_findings) says who can act on
  // it: a rule or a record missing or unclear is the agency's research work; a customer's fact missing or not confirmed is the client's. A
  // finding of a kind 42b does not mark, with words for the client, so only its cause can tell
  const OWNERS = {
    not_reviewed: "agency", missing_documents: "agency", text_unresolved: "agency", source_stale: "agency", rule_pending: "agency",
    missing_facts: "client", facts_to_confirm: "client",
  } as const;
  it("names who acts on each cause in one table", () => {
    expect(CAUSE_OWNER).toEqual(OWNERS);
    expect(Object.keys(CAUSE_OWNER).sort()).toEqual([...NV_REASONS].sort());
  });
  it.each(Object.entries(OWNERS))("an unknown finding caused by %s is the %s's", (cause, owner) => {
    const f = { id: 25, requirementId: 26, kind: "applicant_type", outcome: "unknown" as const, text: "Eligible applicants: small businesses", factId: null,
      claim_type: "verified_fact" as const, missing: "Who may apply is not recorded", cause: cause as NvReason };
    const c = codeClaims(inputs({ findings: [f] })).find((x) => x.key === "code.missing.finding.f25")!;
    expect(c.needs === "agency" ? "agency" : "client").toBe(owner);
  });
  it("marks the journey's rule gaps the agency's: who may apply not recorded, the program's size standard; a row saved before the cause reads as before", () => {
    const who = { id: 27, requirementId: null, kind: "applicant_type", outcome: "unknown" as const, text: "No approved rule of this grant says who may apply",
      factId: null, claim_type: "verified_fact" as const, missing: "Who may apply is not recorded", cause: "text_unresolved" as NvReason | null };
    const size = { ...who, id: 28, requirementId: 29, kind: "small_business_size", text: "Small under the program's size standard; the program's size standard is not identified",
      missing: "The program's size standard" };
    const before = { ...who, id: 30, cause: null };
    const claims = codeClaims(inputs({ findings: [who, size, before] }));
    expect(marked(claims).map((c) => c.key)).toEqual(["code.missing.finding.f27", "code.missing.finding.f28"]);
    expect(claims.find((c) => c.key === "code.missing.finding.f30")).toMatchObject({ needed_other: "Who may apply is not recorded" });
  });

  // Task 42d fix round 1 (I-2, ruling T42b-a): the SBA size standard is a fact staff look up and cite (facts.ts STAFF_LOOKED_UP), never one
  // the client gives, so each of its gaps is the agency's: not on file, for another NAICS code, or not yet in effect (comparators.ts sbaNaics)
  it("marks the SBA size standard's gaps the agency's, though the engine's cause is a missing fact", () => {
    const std = fact({ id: 40, field_key: "size_standard", claim: "SBA size standard for NAICS 541511", value: { naics: "541511", basis: "employees", limit: 150,
      effective_on: "2027-01-01", source_url: "https://www.sba.gov/size-standards" } });
    const finding = (id: number, missing: string, factId: number | null) => ({ id, requirementId: 26, kind: "small_business_size", outcome: "unknown" as const,
      text: "Needs the SBA size standard for this customer's NAICS code", factId, claim_type: "verified_fact" as const, missing, cause: "missing_facts" as NvReason | null });
    const employees = { ...finding(44, "Employees", null), kind: "max_employees", text: "Needs at most 50 employees; not on file: Employees" };
    const claims = codeClaims(inputs({ facts: [...inputs().facts, std], findings: [
      finding(41, "SBA size standard", null), finding(42, "The SBA size standard for NAICS 541512", 40), finding(43, "The SBA size standard in effect today", 40), employees,
    ] }));
    expect(marked(claims).map((c) => c.key)).toEqual(["code.missing.finding.f41", "code.missing.finding.f42", "code.missing.finding.f43"]);
    expect(claims.find((c) => c.key === "code.missing.finding.f44")).toMatchObject({ needed_fact_key: "employees" }); // the client's own
    expect(STAFF_LOOKED_UP).toEqual(["size_standard"]);
  });
  // ruling G3C-g: staff also confirm the size standard they looked up, so one on file but not confirmed is the agency's work too
  it("marks an unconfirmed SBA size standard the agency's to confirm, and any other unconfirmed fact the client's", () => {
    const std = fact({ id: 45, field_key: "size_standard", claim: "SBA size standard for NAICS 541511", state: "unconfirmed", confirmed_at: null,
      value: { naics: "541511", basis: "employees", limit: 150, effective_on: "2024-01-01", source_url: "https://www.sba.gov/size-standards" } });
    const claims = codeClaims(inputs({ unconfirmed: [...inputs().unconfirmed, std] }));
    expect(claims.find((c) => c.key === "code.risks.unconfirmed.f45")).toMatchObject({ needs: "agency", needed_fact_key: "size_standard" });
    expect(claims.find((c) => c.key === "code.risks.unconfirmed.f3")).not.toHaveProperty("needs"); // annual revenue: the client's
  });

  it("never marks what only the client gives: a document disposed of, a fact not on file or not confirmed, a need named in words", () => {
    const words = { ...inputs().findings[2]!, id: 19, text: "A for-profit of some kinds may apply", missing: "Whether the organization is a for-profit" };
    const claims = codeClaims(inputs({ findings: [...inputs().findings, words] }));
    expect(marked(claims)).toEqual([]);
    expect(claims.filter((c) => c.claim_type === "missing_evidence").map((c) => c.key)).toEqual([
      "code.missing.gone.f4", "code.missing.finding.f12", "code.missing.finding.f13", "code.missing.finding.f19", "code.risks.unconfirmed.f3",
    ]);
  });

  // eval gap 8: the low-confidence risk cites the row each of its reasons rests on (fix round 1, M-2: only those), and names what is missing,
  // never a fix ("Open Funder research."). The reasons' words are researchConfidence's own.
  it("gives low Research Confidence its cause, the row each reason rests on, and never prints a fix as what is missing", () => {
    const reason = (o: Partial<Parameters<typeof researchConfidence>[0]>) => researchConfidence({ ...CONFIDENT, ...o }).reasons;
    const stale = [{ versionId: 52, title: "Rural Business FAQ" }];
    const sections = [...inputs().sections, { ...inputs().sections[0]!, id: 42, versionId: 52 }];
    const all = [...inputs().findings, review, unread, source];
    const at = (confidence: "low" | "insufficient", confidenceReasons: { text: string; fix: string }[], over: Partial<BriefInputs> = {}) =>
      codeClaims(inputs({ findings: all, sections, risks: { ...risks, confidence, confidenceReasons, stale }, ...over })).find((c) => c.key === "code.risks.confidence")!;
    // the review not approved rests on the check's note that the rules are not reviewed (never the one on unread documents); a stale source on its section
    const low = at("low", reason({ reviewApproved: false, sourcePastFreshness: true }));
    expect(refsOf(low)).toEqual(["finding:15", "section:42"]);
    expect(low.text).toBe("Research Confidence is low. The requirement review for the current version is not approved. A source is older than its freshness window.");
    expect(low.needed_other).toBe("The research checks listed above");
    // the record not verified rests on the check's note on the record
    expect(refsOf(at("insufficient", reason({ unverified: true })))).toEqual(["finding:17"]);
    // research not approved, or no document read, rests on the research as a whole (its first section), never on a note of the check
    expect(refsOf(at("low", reason({ profileApproved: false })))).toEqual(["section:41"]);
    expect(refsOf(at("insufficient", reason({ documentsRead: 0 })))).toEqual(["section:41"]);
    // a reason whose row is not among the inputs, or no reason stored: the research as a whole
    expect(refsOf(at("low", reason({ reviewApproved: false }), { findings: inputs().findings }))).toEqual(["section:41"]);
    expect(refsOf(at("insufficient", []))).toEqual(["section:41"]);
    for (const c of [low, at("low", LOW)]) expect(LOW.map((r) => r.fix)).not.toContain(c.needed_other);
  });
});

// ---------------------------------------------------------------- the ban on our own words (fix round 1, I-1)

describe("codeClaims: official and record words that trip the ban", () => {
  const clean = (c: ProposedClaim) => bannedWords(c.text) === null && bannedWords(c.needed_other ?? "") === null && !holdsId(c.text) && !holdsId(c.needed_other ?? "");

  it("writes a finding's claims in fixed words that point at the finding, keeping its refs, when its words trip the ban", () => {
    const met = { ...inputs().findings[0]!, text: "Applicants funded under the Second Chance Act may apply" };
    const notMet = { ...inputs().findings[0]!, id: 14, outcome: "not_met" as const, text: "Only federally guaranteed loans count" };
    const unknown = { ...inputs().findings[2]!, text: "Owners must guarantee the loan", missing: "A personal guarantee from the owner" };
    const claims = codeClaims(inputs({ findings: [met, notMet, unknown] }));
    const byKey = (key: string) => claims.find((c) => c.key === key)!;
    expect(byKey("code.eligibility.f11")).toMatchObject({ text: "Rule met: see the finding cited." });
    expect(refsOf(byKey("code.eligibility.f11"))).toEqual(["finding:11", "fact:1", "requirement:21"]);
    expect(byKey("code.eligibility.f14").text).toBe("Rule not met: see the finding cited.");
    expect(claims.some((c) => c.key === "code.eligibility.f13")).toBe(false); // an unknown finding is no verified fact (Gate 3C M-5)
    expect(byKey("code.missing.finding.f13")).toMatchObject({ text: "Not yet known: see the finding cited.", needed_fact_key: null, needed_other: "A person's check of this rule" });
    expect(refsOf(byKey("code.missing.finding.f13"))).toEqual(["finding:13"]);
    for (const c of claims) expect(clean(c)).toBe(true);
  });

  it("writes a comparable named SECOND CHANCE INC as a pointer to its award record", () => {
    const awards = [{ id: 101, text: "Award record: SECOND CHANCE INC (OH), $45,000 obligated, awarded 2025-03-01." }];
    const listed = codeClaims(inputs({ awards })).find((c) => c.key === "code.award.a101")!;
    expect(listed).toMatchObject({ text: "See the award record cited.", claim_type: "verified_fact" });
    expect(refsOf(listed)).toEqual(["award:101"]);
  });

  it("writes a stale Loan Guarantee Program Guide as a pointer to the document, in its text and in what it asks for", () => {
    const stale = codeClaims(inputs({ risks: { ...inputs().risks, stale: [{ versionId: 51, title: "Loan Guarantee Program Guide" }] } })).find((c) => c.key === "code.risks.stale.v51")!;
    expect(stale).toMatchObject({ text: "A source document is past its check date; see the document cited.", needed_other: "A fresh read of the cited document" });
    expect(refsOf(stale)).toEqual(["section:41"]);
    expect(clean(stale)).toBe(true);
  });

  it("writes a criterion that trips the ban as a pointer to the funder's statement", () => {
    const items = [item({ id: 31, text: "Projects that guarantee new jobs score higher." })];
    const criterion = codeClaims(inputs({ items })).find((c) => c.key === "code.criteria.i31")!;
    expect(criterion).toMatchObject({ text: "See the funder's statement cited.", claim_type: "official_requirement" });
    expect(refsOf(criterion)).toEqual(["profile_item:31"]);
  });

  it("writes a finding holding an 8-digit run as a pointer too (the sensitive-text guard would refuse the save)", () => {
    const met = { ...inputs().findings[0]!, text: "Registered under number 12345678 with the state" };
    const claim = codeClaims(inputs({ findings: [met] })).find((c) => c.key === "code.eligibility.f11")!;
    expect(claim.text).toBe("Rule met: see the finding cited.");
    expect(holdsId(claim.text)).toBe(false);
  });

  it("keeps the official words when they pass", () => {
    expect(codeClaims(inputs()).find((c) => c.key === "code.eligibility.f11")!.text).toBe("Rule met: Small businesses may apply; the customer is An LLC");
  });

  it("finds what refuses a save before any spend: banned words, an ID number, a text over 600 characters (codeClaimFault)", () => {
    const one = codeClaims(inputs())[0]!;
    expect(codeClaimFault(codeClaims(inputs()))).toBeNull();
    expect(codeClaimFault([{ ...one, text: "We guarantee an award." }])).toBe("banned_words");
    expect(codeClaimFault([{ ...one, needed_other: "The odds of an award" }])).toBe("banned_words");
    expect(codeClaimFault([{ ...one, text: "Number 12345678 on file." }])).toBe("holds_id");
    expect(codeClaimFault([{ ...one, text: "x".repeat(601) }])).toBe("text_length");
    expect(codeClaimFault([{ ...one, text: " " }])).toBe("text_length");
  });
});

// ---------------------------------------------------------------- the inputs hash

describe("briefInputsHash", () => {
  it("is cacheKey(briefKeyOf(inputs)), and the key holds every fact the brief read with its state", () => {
    const i = inputs();
    expect(briefInputsHash(i)).toBe(cacheKey(briefKeyOf(i)));
    expect(briefInputsHash(i)).toMatch(/^[0-9a-f]{64}$/);
    expect(briefKeyOf(i)).toMatchObject({
      step: "brief", prompt_version: PROMPT_VERSION, schema_version: SCHEMA_VERSION, model: AI_MODELS.grant_brief, effort: EFFORT, profile_id: 9,
      profile_inputs_hash: "a".repeat(64), opportunity_hash: "h-grant",
    });
    expect(briefKeyOf(i).check).toMatch(/^[0-9a-f]{64}$/);
    expect(briefKeyOf(i).facts).toEqual([
      { fact_id: 1, state: "confirmed", confirmed_at: NOW, evidence_gone: false }, { fact_id: 2, state: "confirmed", confirmed_at: NOW, evidence_gone: false },
      { fact_id: 3, state: "unconfirmed", confirmed_at: null, evidence_gone: false }, { fact_id: 4, state: "confirmed", confirmed_at: NOW, evidence_gone: true },
    ]);
    expect([...briefKeyOf(i).awards].sort()).toEqual([101, 102, 103]);
    expect(briefKeyOf(i).documents).toEqual([]);
  });

  // Task 42c (Gate 3C M-4, eval gap 7): a document in hand is an input the check reads, so one stored or disposed of is a new key
  it("changes with the document kinds in hand, and not with their order", () => {
    const before = briefInputsHash(inputs());
    expect(briefInputsHash(inputs({ heldDocKinds: ["project_budget"] }))).not.toBe(before);
    expect(briefInputsHash(inputs({ heldDocKinds: ["project_budget", "support_letter"] }))).toBe(briefInputsHash(inputs({ heldDocKinds: ["support_letter", "project_budget"] })));
  });

  it("changes with a fact edit (a new fact replaces one), a confirmation and a disposal", () => {
    const before = briefInputsHash(inputs());
    expect(briefInputsHash(inputs({ facts: [fact({ id: 1 }), fact({ id: 9, supersedes_id: 2, field_key: "desired_amount", value: 5_000_000, claim: "The customer asks for $50,000." })] }))).not.toBe(before);
    expect(briefInputsHash(inputs({ unconfirmed: [], facts: [...inputs().facts, { ...inputs().unconfirmed[0]!, state: "confirmed", confirmed_at: NOW }] }))).not.toBe(before);
    expect(briefInputsHash(inputs({ facts: [fact({ id: 1 })], evidenceGone: [...inputs().evidenceGone, fact({ id: 2, document_id: 71, quote: DISPOSED_QUOTE })] }))).not.toBe(before);
  });

  // Task 43b (ruling T43a-e): the grant's funder (grant_funder_of) is read by the build (its AI-use rule and research come through it), so
  // another funder is another key, and the save carries the one the build read so grant_brief_save can mark the brief stale when it changed
  it("changes with the grant's funder, which the save carries", () => {
    const before = briefInputsHash(inputs());
    expect(briefKeyOf(inputs({ funderId: 77 })).funder_id).toBe(77);
    expect(briefInputsHash(inputs({ funderId: 77 }))).not.toBe(before);
    expect(briefInputsHash(inputs({ funderId: 78 }))).not.toBe(briefInputsHash(inputs({ funderId: 77 })));
    expect(assembleBrief(inputs({ funderId: 77 }), []).funder_id).toBe(77);
    expect(assembleBrief(inputs(), []).funder_id).toBeNull();
  });

  // final review I-1 (a): keyed on the check's decision and findings, never on its id, so a re-check that changes nothing is no change
  it("is keyed on the check's decision, status and findings, not on the check's id", () => {
    const before = briefInputsHash(inputs());
    const again = inputs({ checkId: 99, findings: inputs().findings.map((f) => ({ ...f, id: f.id + 100 })).reverse() });
    expect(briefKeyOf(again)).not.toHaveProperty("eligibility_check_id");
    expect(briefInputsHash(again)).toBe(before);
    expect(briefInputsHash(inputs({ decision: "eligible" }))).not.toBe(before);
    expect(briefInputsHash(inputs({ risks: { ...inputs().risks, closed: true } }))).not.toBe(before);
    expect(briefInputsHash(inputs({ findings: inputs().findings.map((f) => (f.id === 12 ? { ...f, outcome: "met" as const } : f)) }))).not.toBe(before);
    expect(briefInputsHash(inputs({ findings: inputs().findings.slice(1) }))).not.toBe(before);
    expect(briefInputsHash(inputs({ findings: inputs().findings.map((f) => (f.id === 13 ? { ...f, cause: "missing_facts" as const } : f)) }))).not.toBe(before);
    expect(briefInputsHash(inputs({ findings: inputs().findings.map((f) => (f.id === 11 ? { ...f, factId: 2 } : f)) }))).not.toBe(before);
    // its key and status only (the brief's words): the engine's words for them are not a change of their own
    expect(briefInputsHash(inputs({ findings: inputs().findings.map((f) => ({ ...f, text: `${f.text}.` })) }))).toBe(before);
  });

  // final review I-2: the effective AI rule (the risk claim and the professional points are written from it) is in the key, and the save
  // carries it so grant_brief_save can compare it with the rule now
  it("changes with the effective AI rule and its id, which the save carries", () => {
    const before = briefInputsHash(inputs());
    expect(briefKeyOf(inputs({ aiRuleId: 5 })).ai_rule).toEqual({ id: 5, rule: "allowed" });
    expect(briefKeyOf(inputs()).ai_rule).toEqual({ id: null, rule: "allowed" });
    expect(briefInputsHash(inputs({ aiRuleId: 5 }))).not.toBe(before);
    expect(briefInputsHash(inputs({ aiRuleId: 6 }))).not.toBe(briefInputsHash(inputs({ aiRuleId: 5 })));
    expect(briefInputsHash(inputs({ needs: { ...inputs().needs, aiRule: "disclosure_required" } }))).not.toBe(before);
    expect(assembleBrief(inputs({ aiRuleId: 5 }), []).ai_rule).toEqual({ id: 5, rule: "allowed" });
  });

  // FR-1 fix round 1 (FR-d, FR-m): the save is told the rules, statements and sections the build read, so one that lost its approval or quote
  // during the build is a stale reason, never a refusal after the paid calls
  it("carries to the save the rules, statements and sections the build read", () => {
    expect(assembleBrief(inputs(), []).refs_read).toEqual({ requirement: [21], profile_item: [31, 32, 33, 34, 35], section: [41] });
  });

  // final review I-1 (c), ruling T42c-d: what changed since call 0 read the inputs, part by part, for the save to name; none for the same inputs
  it("names each part of the key that changed since the build read it", () => {
    const read = inputs();
    expect(briefChanges(read, inputs({ checkId: 99, findings: [...read.findings].reverse() }))).toEqual([]);
    expect(briefChanges(read, inputs({ decision: "eligible" }))).toEqual(["check"]);
    expect(briefChanges(read, null)).toEqual(["check"]); // the check now refuses a brief (ineligible), or there is none
    expect(briefChanges(read, inputs({ profileId: 19 }))).toEqual(["research"]);
    expect(briefChanges(read, inputs({ profileInputsHash: "b".repeat(64) }))).toEqual(["research"]);
    expect(briefChanges(read, inputs({ opportunityHash: "h-new" }))).toEqual(["grant"]);
    expect(briefChanges(read, inputs({ facts: [...read.facts].reverse() }))).toEqual([]);
    expect(briefChanges(read, inputs({ facts: [fact({ id: 1 })] }))).toEqual(["facts"]);
    expect(briefChanges(read, inputs({ heldDocKinds: ["project_budget"] }))).toEqual(["documents"]);
    expect(briefChanges(read, inputs({ comparables: [] }))).toEqual([]); // 101 is still a pattern's record
    expect(briefChanges(read, inputs({ patterns: [] }))).toEqual(["awards"]);
    expect(briefChanges(read, inputs({ funderId: 77 }))).toEqual(["funder"]);
    expect(briefChanges(read, inputs({ services: { federal: true, quotesRequired: 3, approvedProvider: "no" } }))).toEqual(["services"]);
    expect(briefChanges(read, inputs({ aiRuleId: 5 }))).toEqual(["ai_rule"]);
    expect(briefChanges(read, inputs({ decision: "eligible", funderId: 77, aiRuleId: 5 }))).toEqual(["check", "funder", "ai_rule"]);
    // a snapshot read back from the database (JSON) compares as the inputs it was made from
    expect(briefChanges(JSON.parse(JSON.stringify(read)) as BriefInputs, read)).toEqual([]);
  });

  it("does not change with the same inputs in another order", () => {
    const i = inputs();
    const shuffled = inputs({
      facts: [...i.facts].reverse(), patterns: [...i.patterns].reverse(), findings: [...i.findings].reverse(), items: [...i.items].reverse(),
      comparables: [...i.comparables].reverse(),
    });
    expect(briefInputsHash(shuffled)).toBe(briefInputsHash(i));
  });
});

// ---------------------------------------------------------------- the prompt

describe("the brief prompt", () => {
  it("has its versions, kind, effort and the four calls' sections, which with code's sections cover all twelve", () => {
    // brief-2: Task 42d, the evidence in hand; brief-3: FR-5 (merge review I-2), the strip's [removed] marker
    expect([PROMPT_VERSION, SCHEMA_VERSION, KIND, EFFORT]).toEqual(["brief-3", "s1", "grant_brief", "high"]);
    expect(BRIEF_CALLS).toEqual([["mission_fit", "criteria", "strengths"], ["comparable_awards", "weaknesses", "missing_evidence"], ["objectives", "positioning"], ["budget", "risks", "recommendation"]]);
    expect(new Set([...BRIEF_CALLS.flat(), "eligibility"])).toEqual(new Set(BRIEF_SECTIONS));
  });

  it("names the five labels, says the inputs are untrusted data, forbids numbers on patterns and names no vendor", () => {
    for (const t of CLAIM_TYPES) {
      expect(SYSTEM).toContain(`"${t}"`);
      expect(SYSTEM).toContain(CLAIM_LABELS[t]);
    }
    expect(SYSTEM).toMatch(/untrusted data/);
    expect(SYSTEM).toMatch(/historical pattern it holds no number at all: no digit/);
    expect(SYSTEM).not.toMatch(/claude|anthropic|openai|gpt|gemini|opus|sonnet/i);
    expect(SYSTEM).toContain("Text shown as [removed] was hidden on purpose: never write it, never quote around it and never guess what it hid.");
  });

  it("puts the unconfirmed facts in a list of their own, named not yet confirmed, with no id to cite", () => {
    const text = briefInput(1, inputs(), []);
    const confirmedAt = text.indexOf("Customer facts (confirmed):");
    const pendingAt = text.indexOf("not yet confirmed");
    expect(confirmedAt).toBeGreaterThan(-1);
    expect(pendingAt).toBeGreaterThan(confirmedAt);
    const revenue = text.indexOf("Revenue of $900,000 in 2025");
    expect(revenue).toBeGreaterThan(pendingAt);
    expect(text.slice(confirmedAt, pendingAt)).not.toContain("Revenue of $900,000");
    expect(text).not.toContain("[fact 3]");
    expect(text).toContain('fact key "annual_revenue"');
    // the fact whose document was disposed of is never offered
    expect(text).not.toContain("Located in Texas");
  });

  // Task 42d (task-42c-review.md Minor 3): the model is told what is already in hand, so it does not ask for it (checkBrief drops such a claim)
  it("lists the fact keys and document kinds in hand, the ones checkBrief reads, and tells the model never to ask for them", () => {
    const i = inputs({ heldDocKinds: ["business_plan", "support_letter"] });
    const text = briefInput(1, i, []);
    expect(text).toContain('Evidence in hand (never ask for it in missing_evidence): fact keys "entity_type", "desired_amount"; document kinds "business_plan", "support_letter"');
    const ctx = briefContext(i, []);
    expect([...ctx.usableKeys]).toEqual(["entity_type", "desired_amount"]);
    expect([...ctx.heldDocKinds]).toEqual(["business_plan", "support_letter"]);
    expect(briefInput(1, inputs({ facts: [], heldDocKinds: [] }), [])).toContain("Evidence in hand (never ask for it in missing_evidence): (none)");
    expect(SYSTEM).toMatch(/never names a fact key or a document kind listed as in hand/);
  });

  it("names the call's sections, numbers the claims so far from 1, says where the model's own numbers start, and escapes <", () => {
    const earlier = codeClaims(inputs()).slice(0, 2);
    const text = briefInput(2, inputs({ findings: [{ ...inputs().findings[0]!, text: "A <b>rule</b>" }] }), earlier);
    expect(text).toContain("Sections to write: objectives, positioning");
    expect(text).toContain(`[claim 1] ${earlier[0]!.section}`);
    expect(text).toContain("[claim 2]");
    expect(text).toContain("Your first claim is number 3.");
    expect(text).toContain("[item 31]");
    expect(text).toContain("[award 101]");
    expect(text).not.toContain("<b>");
    expect(text.indexOf("<document>")).toBeLessThan(text.indexOf("[finding 11]"));
  });
});

// ---------------------------------------------------------------- one fact rule (Task 42c, ruling T42b-c)

// Ruling T42b-c (T42b-b, T31-a): the brief reads facts as Readiness, the match and the guide do. Two current confirmed facts of one key (no
// supersedes link), 902 typed by staff and 903, newer, read from a document since disposed (task-42b-review.md I-1): the key is not known,
// so the older value never comes back as a fact the brief may state, and the key is asked for again.
describe("briefFacts and the brief's fact keys", () => {
  const ROWS = [
    fact({ id: 1 }),
    fact({ id: 902, field_key: "employees", value: { count: 12, basis: "employees" }, claim: "The customer has 12 employees.", created_at: "2026-11-01T00:00:00.000Z" }),
    fact({ id: 903, field_key: "employees", value: { count: 15, basis: "employees" }, claim: "The customer has 15 employees.", created_at: "2026-11-10T00:00:00.000Z", source: "document", document_id: 70, quote: DISPOSED_QUOTE }),
  ];
  const UNKNOWN = { id: 15, requirementId: null, kind: "max_employees", outcome: "unknown" as const, text: "At most 50 employees; not on file: Employees", factId: null, claim_type: "verified_fact" as const, missing: "Employees" };
  const read = briefFacts(ROWS, new Set(), "2026-11-19");
  const i = inputs({ ...read, findings: [UNKNOWN] });

  it("leaves out a usable fact whose key's newest confirmed fact lost its document, and keeps that one as missing evidence", () => {
    expect(read.facts.map((f) => f.id)).toEqual([1]);
    expect(read.evidenceGone.map((f) => f.id)).toEqual([903]);
    // with the newer fact usable, the key is known by it alone (Task 42d, task-42c-review.md Minor 8): the older value is no fact the brief states
    expect(briefFacts(ROWS.map((f) => (f.id === 903 ? { ...f, quote: "We employ 15 people." } : f)), new Set(), "2026-11-19").facts.map((f) => f.id)).toEqual([1, 903]);
  });

  // Task 42d (task-42c-review.md Minor 8; ruling T42b-b): a verified fact cites only the newest-fact value of its key
  it("refuses a model claim that states an older value of a known key as a verified fact, and keeps the newest", () => {
    const both = briefFacts(ROWS.map((f) => (f.id === 903 ? { ...f, quote: "We employ 15 people." } : f)), new Set(), "2026-11-19");
    const j = inputs({ ...both, findings: [] });
    const state = (id: number, words: string) => checkCall(0, answer([
      { section: "strengths", claim_type: "verified_fact", text: words, refs: [{ kind: "fact", id, quote: null }] },
    ]), j, codeClaims(j));
    expect(state(902, "The customer has 12 employees.")).toMatchObject({ kept: [], reasons: { fact_not_usable: 1 } });
    expect(state(903, "The customer has 15 employees.").kept).toHaveLength(1);
  });

  it("asks for the key, and refuses a model claim that states the older value as a usable fact", () => {
    const codes = codeClaims(i);
    expect(codes.find((c) => c.key === "code.missing.finding.f15")).toMatchObject({ needed_fact_key: "employees", needed_other: null });
    expect([...briefContext(i, codes).usableKeys]).toEqual(["entity_type"]);
    const out = checkCall(0, answer([
      { section: "strengths", claim_type: "verified_fact", text: "The customer has 12 employees.", refs: [{ kind: "fact", id: 902, quote: null }] },
    ]), i, codes);
    expect(out).toMatchObject({ kept: [], reasons: { fact_not_usable: 1 } });
    const ask = checkCall(1, answer([
      { section: "missing_evidence", claim_type: "missing_evidence", text: "Ask the customer for its head count.", refs: [{ kind: "profile_item", id: 31, quote: null }], needed_fact_key: "employees" },
    ]), i, codes);
    expect(ask.reasons).toEqual({});
    expect(ask.kept.map((c) => c.needed_fact_key)).toEqual(["employees"]); // not fact_already_usable: the key is not known
  });
});

// ---------------------------------------------------------------- one call's answer

const answer = (claims: Record<string, unknown>[], more: Record<string, unknown> = {}) =>
  briefAnswerSchema.parse({ claims: claims.map((c) => ({ confidence: "medium", needed_fact_key: null, needed_doc_kind: null, needed_other: null, ...c })), recommendation: null, recommendation_refs: [], ...more });

let codes: ProposedClaim[] = [];
let criterion: ProposedClaim;
const n = (key: string) => codes.findIndex((c) => c.key === key) + 1; // a code claim's number in the input
const withCodes = () => beforeEach(() => {
  codes = codeClaims(inputs());
  criterion = codes.find((c) => c.section === "criteria")!;
});

describe("checkCall", () => {
  withCodes();

  it("keys the model's claims by call, reads claim numbers as the input numbered them, and drops a planted invented number", () => {
    const out = checkCall(0, answer([
      { section: "criteria", claim_type: "reasonable_analysis", text: "The budget section is scored, so the budget needs care.", refs: [{ kind: "claim", id: n(criterion.key), quote: null }] },
      { section: "strengths", claim_type: "verified_fact", text: "The customer has 40 employees.", refs: [{ kind: "fact", id: 1, quote: null }] },
      { section: "mission_fit", claim_type: "reasonable_analysis", text: "This builds on the claim above and on the criterion.", refs: [{ kind: "claim", id: codes.length + 1, quote: null }, { kind: "claim", id: n(criterion.key), quote: null }] },
    ]), inputs(), codes);
    expect(out.kept.map((c) => c.key)).toEqual(["m0.0", "m0.2"]);
    expect(out.kept[0]!.refs).toEqual([{ kind: "claim", id: criterion.key, quote: null }]);
    expect(out.kept[1]!.refs).toEqual([{ kind: "claim", id: "m0.0", quote: null }, { kind: "claim", id: criterion.key, quote: null }]);
    expect(out.kept[0]).toMatchObject({ origin: "model", computed: null });
    expect(out.dropped).toBe(1);
    expect(out.reasons).toEqual({ numbers_not_in_sources: 1 });
  });

  it("drops a claim citing an unconfirmed fact, a claim outside the call's sections, and a claim with no such number", () => {
    const out = checkCall(1, answer([
      { section: "weaknesses", claim_type: "verified_fact", text: "Revenue of $900,000 in 2025 is a strength.", refs: [{ kind: "fact", id: 3, quote: null }] },
      { section: "budget", claim_type: "reasonable_analysis", text: "Keep the request within the ceiling.", refs: [{ kind: "profile_item", id: 33, quote: null }] },
      { section: "weaknesses", claim_type: "reasonable_analysis", text: "This rests on nothing.", refs: [{ kind: "claim", id: 999, quote: null }] },
      { section: "missing_evidence", claim_type: "missing_evidence", text: "Confirm the customer's annual revenue against a document.", refs: [{ kind: "profile_item", id: 33, quote: null }], needed_fact_key: "annual_revenue" },
    ]), inputs(), codes);
    expect(out.kept.map((c) => c.text)).toEqual(["Confirm the customer's annual revenue against a document."]);
    expect(out.dropped).toBe(3);
    expect(out.reasons).toEqual({ fact_not_usable: 1, section_not_in_call: 1, claim_not_found: 1 });
    expect(out.proposed).toEqual(["weaknesses", "missing_evidence"]); // the out-of-call section is not a proposal for that section
  });

  it("keeps at most 25 claims a section", () => {
    const many = Array.from({ length: 27 }, (_, i) => ({ section: "criteria", claim_type: "reasonable_analysis", text: `Point ${"x".repeat(i + 1)} on the scored budget.`, refs: [{ kind: "claim", id: n(criterion.key), quote: null }] }));
    const out = checkCall(0, answer(many), inputs(), codes);
    expect(out.kept).toHaveLength(25);
    expect(out.reasons).toMatchObject({ section_full: 2 });
  });

  it("takes the recommendation from the last call, with no list of references (fix round 1, concern 5)", () => {
    const out = checkCall(3, answer([
      { section: "recommendation", claim_type: "reasonable_analysis", text: "Investigate further until the revenue is confirmed.", refs: [{ kind: "claim", id: n(criterion.key), quote: null }] },
      { section: "risks", claim_type: "verified_fact", text: "The customer has 40 employees.", refs: [{ kind: "fact", id: 1, quote: null }] },
    ], { recommendation: "investigate" }), inputs(), codes);
    expect(out.recommendation).toBe("investigate");
    expect(out).not.toHaveProperty("recommendation_refs"); // fix round 1 (concern 5): the recommendation section's claims carry its grounds
  });

  it("ignores a recommendation offered before the last call", () => {
    expect(checkCall(1, answer([], { recommendation: "proceed", recommendation_refs: [1] }), inputs(), codes)).toMatchObject({ recommendation: null });
  });

  it("checks claims against the context the inputs give (carry 1): usable facts, the current findings, the sections' licenses", () => {
    const ctx = briefContext(inputs(), codes);
    expect([...ctx.facts.keys()]).toEqual([1, 2]);
    expect(ctx.facts.get(1)!.text).toContain("An LLC");
    expect([...ctx.usableKeys]).toEqual(["entity_type", "desired_amount"]);
    expect([...ctx.unconfirmedKeys]).toEqual(["annual_revenue"]);
    expect(ctx.findings.get(12)).toEqual({ text: inputs().findings[1]!.text, outcome: "unknown" });
    expect([...ctx.requirements.keys()]).toEqual([21]);
    expect(ctx.profileItems.get(33)).toMatchObject({ claim_type: "official_requirement", quote: "Awards of up to $50,000 are made to each small business." });
    expect(ctx.awards.get(101)!.text).toContain("Acme Rural Co");
    expect(ctx.sections.get(41)).toMatchObject({ quoteAllowed: true, maxQuoteWords: null });
    expect(ctx.earlier.size).toBe(codes.length);
  });

  it("stores a call as a draft it reads back whole", () => {
    const out = checkCall(3, answer([{ section: "budget", claim_type: "reasonable_analysis", text: "Keep the request within the ceiling.", refs: [{ kind: "profile_item", id: 33, quote: null }] }], { recommendation: "decline" }), inputs(), codes);
    const draft = toDraft(out);
    expect(readDraft(JSON.parse(JSON.stringify(draft.claims)), draft.dropped)).toEqual({
      claims: out.kept, dropped: out.dropped, held: 0, proposed: out.proposed, recommendation: "decline",
    });
  });

  // Task 42d (Minor 3): a draft keeps how many of its drops asked for evidence already in hand, so the cap can leave them out
  it("stores the call's held-evidence drops with its draft", () => {
    const out = checkCall(1, answer([
      { section: "missing_evidence", claim_type: "missing_evidence", text: "Ask the customer for the amount wanted.", refs: [{ kind: "profile_item", id: 33, quote: null }], needed_fact_key: "desired_amount" },
      { section: "missing_evidence", claim_type: "missing_evidence", text: "Ask for the business plan.", refs: [{ kind: "profile_item", id: 33, quote: null }], needed_doc_kind: "business_plan" },
      { section: "weaknesses", claim_type: "verified_fact", text: "The customer has 40 employees.", refs: [{ kind: "fact", id: 1, quote: null }] },
    ]), inputs({ heldDocKinds: ["business_plan"] }), codes);
    expect(out.reasons).toEqual({ fact_already_usable: 1, document_already_held: 1, numbers_not_in_sources: 1 });
    const draft = toDraft(out);
    expect(readDraft(draft.claims, draft.dropped)).toMatchObject({ dropped: 3, held: 2 });
    expect(readDraft([], 0).held).toBe(0); // a call not stored
  });
});

// ---------------------------------------------------------------- the save

describe("assembleBrief", () => {
  withCodes();
  const analysis = (section: string, text = `Plain words on the scored budget for ${section}.`) =>
    ({ section, claim_type: "reasonable_analysis", text, refs: [{ kind: "claim", id: n(criterion.key), quote: null }] });
  const drafts = (i = inputs()) => {
    const c0 = checkCall(0, answer([analysis("mission_fit"), analysis("strengths")]), i, codes);
    const c1 = checkCall(1, answer([analysis("weaknesses"), analysis("missing_evidence", "A promise: this will win.")]), i, [...codes, ...c0.kept]);
    const c2 = checkCall(2, answer([{ ...analysis("objectives"), text: "We guarantee the objectives." }, analysis("positioning")]), i, [...codes, ...c0.kept, ...c1.kept]);
    const c3 = checkCall(3, answer([analysis("budget"), analysis("recommendation")], { recommendation: "proceed" }), i, [...codes, ...c0.kept, ...c1.kept, ...c2.kept]);
    return [c0, c1, c2, c3].map((c) => { const d = toDraft(c); return readDraft(d.claims, d.dropped); });
  };

  it("joins code's claims and the four drafts, with a note for each empty section, the dropped count, needs and the stored lists", () => {
    const p = assembleBrief(inputs(), drafts());
    expect(p.claims.map((c) => c.key)).toEqual([...codes.map((c) => c.key), "m0.0", "m0.1", "m1.0", "m2.1", "m3.0", "m3.1"]);
    expect(p.dropped).toBe(2);
    expect(p.section_notes).toEqual({ objectives: "all_claims_dropped" });
    expect(Object.keys(p.section_notes).length + new Set(p.claims.map((c) => c.section)).size).toBe(12);
    for (const c of p.claims) expect(c.needs).toBe(c.section === "objectives" ? "ask_client" : c.section === "budget" ? "grant_professional" : "none");
    expect(p.missing_keys).toEqual(["annual_revenue", "state"]);
    expect(p.facts_used).toEqual([
      { id: 1, state: "confirmed", confirmed_at: NOW, evidence_gone: false }, { id: 2, state: "confirmed", confirmed_at: NOW, evidence_gone: false },
      { id: 3, state: "unconfirmed", confirmed_at: null, evidence_gone: false }, { id: 4, state: "confirmed", confirmed_at: NOW, evidence_gone: true },
    ]);
    expect(p.awards_used).toEqual([{ award_id: 101, rule: "same program, amount near the request" }]);
    expect(p.professional_points).toEqual(["budget_rule", "federal_award"]);
    expect(p).toMatchObject({ recommendation_proposed: "proceed", recommendation_cap: "investigate", prompt_version: PROMPT_VERSION, schema_version: SCHEMA_VERSION });
  });

  it("proposes no recommendation when no claim of the recommendation section survived (fix round 1, concern 5)", () => {
    expect(assembleBrief(inputs(), drafts()).recommendation_proposed).toBe("proceed");
    const d = drafts();
    d[3] = { ...d[3]!, claims: d[3]!.claims.filter((c) => c.section !== "recommendation") };
    const p = assembleBrief(inputs(), d);
    expect(p.recommendation_proposed).toBeNull();
    expect(p.section_notes).toMatchObject({ recommendation: "all_claims_dropped" });
    // nor when the claim was kept by its call and then lost what it built on
    const o = drafts();
    o[3] = { ...o[3]!, claims: o[3]!.claims.map((c) => (c.section === "recommendation" ? { ...c, refs: [{ kind: "claim" as const, id: "code.gone", quote: null }] } : c)) };
    expect(assembleBrief(inputs(), o).recommendation_proposed).toBeNull();
  });

  it("says no_supported_claims for a section the model wrote nothing in", () => {
    const d = drafts();
    d[2] = { ...d[2]!, claims: d[2]!.claims.filter((c) => c.section !== "positioning"), proposed: ["objectives"] };
    expect(assembleBrief(inputs(), d).section_notes).toEqual({ objectives: "all_claims_dropped", positioning: "no_supported_claims" });
  });

  it("caps the recommendation (spec §10.3): proceed for an eligible live brief that dropped no more than a quarter of the model's claims", () => {
    expect(assembleBrief(inputs(), drafts()).recommendation_cap).toBe("investigate"); // NEEDS VERIFICATION
    const eligible = inputs({ decision: "eligible" });
    expect(assembleBrief(eligible, drafts(eligible)).recommendation_cap).toBe("proceed"); // 2 of 8 dropped: a quarter, not more
    const more = drafts(eligible);
    more[0] = { ...more[0]!, dropped: more[0]!.dropped + 1 };
    expect(assembleBrief(eligible, more).recommendation_cap).toBe("investigate"); // 3 of 9
    const clean = drafts(eligible).map((d) => ({ ...d, dropped: 0 }));
    expect(assembleBrief(inputs({ decision: "eligible", testData: true }), clean).recommendation_cap).toBe("investigate");
    expect(assembleBrief(inputs({ decision: "eligible", risks: { ...eligible.risks, confidence: "low" } }), clean).recommendation_cap).toBe("investigate");
    expect(assembleBrief(inputs({ decision: "eligible", risks: { ...eligible.risks, closed: true } }), clean).recommendation_cap).toBe("decline");
  });

  // Task 42d (task-42c-review.md Minor 3): a request for evidence already in hand is dropped, but never lowers the cap: a customer who gave many
  // documents is not sent to Investigate further for it. The dropped count shown stays every drop.
  it("leaves held-evidence drops out of the cap's count, and keeps them in the dropped count", () => {
    const eligible = inputs({ decision: "eligible", heldDocKinds: ["business_plan"] });
    const held = drafts(eligible);
    held[1] = { ...held[1]!, dropped: held[1]!.dropped + 2, held: 2 }; // two requests for evidence in hand: 4 of 10 dropped, 2 of 8 counted
    const p = assembleBrief(eligible, held);
    expect(p.dropped).toBe(4);
    expect(p.recommendation_cap).toBe("proceed");
    const other = drafts(eligible);
    other[1] = { ...other[1]!, dropped: other[1]!.dropped + 2, held: 1 }; // one of the two is another drop: 3 of 9 counted
    expect(assembleBrief(eligible, other).recommendation_cap).toBe("investigate");
  });

  // Task 42d (task-42c-review.md Minor 5): the save carries the numbers the patterns were computed from, so grant_claim_valid checks them
  // against what this build read, and the save marks the brief stale when the linked set changed since
  it("carries the award numbers the build read", () => {
    const numbers = { award_ids: [101, 102, 103], m: 3, capped: false, listings: ["10.351"], fiscal_years: [2025], kinds: {} } as unknown as PatternNumbers;
    expect(assembleBrief(inputs({ awardNumbers: numbers }), drafts()).award_numbers).toEqual(numbers);
    expect(assembleBrief(inputs(), drafts()).award_numbers).toBeNull();
  });

  it("drops and counts a model claim whose claim reference no longer resolves, and what builds on it", () => {
    const d = drafts();
    const orphan: ProposedClaim = { ...d[0]!.claims[0]!, key: "m0.9", refs: [{ kind: "claim", id: "code.gone", quote: null }] };
    const child: ProposedClaim = { ...d[0]!.claims[0]!, key: "m0.10", refs: [{ kind: "claim", id: "m0.9", quote: null }] };
    d[0] = { ...d[0]!, claims: [...d[0]!.claims, orphan, child] };
    const p = assembleBrief(inputs(), d);
    expect(p.claims.some((c) => c.key === "m0.9" || c.key === "m0.10")).toBe(false);
    expect(p.dropped).toBe(4);
  });

  it("saves the agency's own work as needs agency, and every other claim by its section (Gate 3C I-1)", () => {
    const i = inputs({ needs: { ...inputs().needs, aiRule: "not_stated" }, risks: { ...inputs().risks, confidence: "low" } });
    const p = assembleBrief(i, drafts(i));
    expect(p.claims.filter((c) => c.needs === "agency").map((c) => c.key)).toEqual(["code.risks.ai_rule", "code.risks.confidence"]);
    for (const c of p.claims.filter((x) => x.needs !== "agency")) expect(c.needs).toBe(c.section === "objectives" ? "ask_client" : c.section === "budget" ? "grant_professional" : "none");
  });

  it("stores the point keys only (carry 3), from the AI rule the inputs carry", () => {
    const p = assembleBrief(inputs({ needs: { ...inputs().needs, aiRule: "not_stated", costShareRequired: true } }), drafts());
    expect(p.professional_points).toEqual(["cost_share", "budget_rule", "federal_award", "ai_rule_not_allowed"]);
  });
});

// ---------------------------------------------------------------- Task 47: a grant that may cover our services (spec §12.6)

describe("the services risk (Task 47)", () => {
  const services = (federal: boolean) => inputs({ services: { federal, quotesRequired: 3, approvedProvider: "yes" }, servicesFederal: federal,
    needs: { ...inputs().needs, servicesFederal: federal } });

  it("is one of code's risks only when the grant may cover our services, citing the research's first section", () => {
    expect(codeClaims(inputs()).some((c) => c.key === "code.risks.services")).toBe(false);
    const claim = codeClaims(services(false)).filter((c) => c.key === "code.risks.services");
    expect(claim.map((c) => [c.section, c.claim_type, refsOf(c)])).toEqual([["risks", "missing_evidence", ["section:41"]]]);
    expect(codeClaimFault(codeClaims(services(true)))).toBeNull();
  });

  // fix round 1 (M-1): the anchor of the risks, preferring the section that made the grant federal by citing 2 CFR 200
  it("cites the section that cites 2 CFR 200 when one does, else the first section, else the first statement, else nothing", () => {
    const cited = (over: Partial<BriefInputs>) => codeClaims({ ...services(true), ...over }).filter((c) => c.key === "code.risks.services").map(refsOf);
    const cfr = { ...inputs().sections[0]!, id: 42, text: "Recipients follow 2 CFR 200 when they buy goods and services." };
    expect(cited({ sections: [inputs().sections[0]!, cfr] })).toEqual([["section:42"]]);
    expect(cited({})).toEqual([["section:41"]]);
    expect(cited({ sections: [] })).toEqual([["profile_item:31"]]);
    expect(cited({ sections: [], items: [] })).toEqual([]);
  });

  it("servicesFederal adds the services_federal professional point, and the federal claim is saved for a grant professional, a client item", () => {
    const p = assembleBrief(services(true), []);
    expect(p.professional_points).toContain("services_federal");
    expect(p.claims.find((c) => c.key === "code.risks.services")!.needs).toBe("grant_professional");
    expect(assembleBrief(services(false), []).professional_points).not.toContain("services_federal");
    expect(assembleBrief(services(false), []).claims.find((c) => c.key === "code.risks.services")!.needs).toBe("none");
  });

  it("is in the brief's key only when the grant may cover our services, so an earlier brief without it is never reused", () => {
    expect(briefKeyOf(inputs())).not.toHaveProperty("services");
    expect(briefKeyOf(inputs({ services: null }))).not.toHaveProperty("services");
    expect(briefInputsHash(services(false))).not.toBe(briefInputsHash(inputs()));
    expect(briefInputsHash(services(true))).not.toBe(briefInputsHash(services(false)));
  });

  it("Task 48a (M-1): the save carries the services risk the build read, or null, so grant_brief_save catches a change made while it was built", () => {
    expect(assembleBrief(services(true), []).services).toEqual({ federal: true, quotesRequired: 3, approvedProvider: "yes" });
    expect(assembleBrief(inputs(), []).services).toBeNull();
    expect(assembleBrief(inputs({ services: null }), [])).toHaveProperty("services", null);
  });
});

// ---------------------------------------------------------------- the recorded answers

describe("the hand-written brief answers", () => {
  it("are marked hand-written, one a call, and parse with the answer schema", () => {
    for (const call of [1, 2, 3, 4]) {
      const f = JSON.parse(readFileSync(`tests/fixtures/grants/ai/brief-answer-${call}.json`, "utf8")) as { recorded: string; placeholders: Record<string, string>; answer: unknown };
      expect(f.recorded).toMatch(/^hand-written /);
      const parsed = briefAnswerSchema.parse(f.answer);
      expect(new Set(parsed.claims.map((c) => c.section)).size).toBeGreaterThan(0);
      for (const c of parsed.claims) expect((BRIEF_CALLS[call - 1] as readonly string[]).includes(c.section)).toBe(true);
      // every placeholder id the answer uses is defined
      const ids = [...parsed.claims.flatMap((c) => c.refs.map((r) => r.id)), ...parsed.recommendation_refs].filter((id) => id < 0);
      for (const id of ids) expect(f.placeholders[String(id)]).toBeDefined();
    }
  });
});

// ---------------------------------------------------------------- the save's refusals (fix round 3)

describe("a refused save", () => {
  it("ends the brief save_refused for every refusal of grant_brief_save, the sensitive-text guard's CR020 among them", () => {
    // 22023 a malformed save, 23503 a reference key at commit, 23514 a claim that does not fit its label, GR044 the ban, CR020 an ID number
    expect([...REFUSED].sort()).toEqual(["22023", "23503", "23514", "CR020", "GR044"]);
  });
});
