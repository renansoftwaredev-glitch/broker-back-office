// Phase 3 Task 51 (spec §18.1; task-51-carries.md): the Phase 4 handoff's types and its pure rules. The contract additions A7 (a submission
// registration's finding) and A8 (a quoted field cut to its record's licence); the type shapes of spec §18.1; and the handoff module's
// sources: no model, no network, documents only through grant_documents (the integration test proves the reads).
import { readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, it } from "vitest";
import { AWARD_RECORDS_LINE } from "@/components/grants/award-records";
import { AWARD_NOTE, packetCitation, packetValue, quotedUnder, recordQuoteLicence, requirementFindingIdOf, usableQuoteWords } from "@/lib/grants/handoff/packet";
import { LICENCE_STATUSES, type SentLicenceStatus, sentLicence } from "@/lib/grants/knowledge/licence";
import type { PatternValue } from "@/lib/grants/awards/patterns";
import type { GrantDocKind } from "@/lib/grants/documents";
import { scanVerdict } from "@/lib/grants/scan";
import type { Citation, ClaimView, KnowledgeRef, PacketBlock, PacketVersions, SectionRef, WriterBlocked, WriterPacket } from "@/lib/grants/handoff/types";
import type { GuideStep } from "@/lib/grants/guide/steps";

const TODAY = "2026-11-22";
const licence = (over: Partial<Parameters<typeof quotedUnder>[1]> = {}) => ({
  licence_status: "public_domain_us_gov", licence_scope: null, licence_expires_on: null, revoked_at: null, max_quote_words: null, ...over,
});
const TEXT = "Applications are due by 5:00 p.m. Eastern Time on March 3, 2027, through Grants.gov.";

describe("quotedUnder (A8, I-2): a quoted field never holds more than its record's license allows, and nothing goes to the writer's model without model_processing", () => {
  const tokens = (t: string | null) => (t ?? "").split(/\s+/).filter(Boolean).length;
  it("keeps the whole text under a license that allows quoting and model processing with no limit", () => {
    expect(quotedUnder(TEXT, licence(), TODAY)).toBe(TEXT);
    expect(quotedUnder(TEXT, licence({ licence_status: "licensed", licence_scope: ["quote", "model_processing"] }), TODAY)).toBe(TEXT);
  });
  it("cuts to the license's word limit, the mark joined to the last word: no more whitespace tokens than the limit (M-7)", () => {
    expect(quotedUnder(TEXT, licence({ max_quote_words: 4 }), TODAY)).toBe("Applications are due by…");
    expect(tokens(quotedUnder(TEXT, licence({ max_quote_words: 4 }), TODAY))).toBe(4);
    expect(quotedUnder("Due March 3.", licence({ max_quote_words: 4 }), TODAY)).toBe("Due March 3.");
  });
  it("withholds the text when the license does not allow model processing, whatever it allows for quoting (I-2)", () => {
    expect(quotedUnder(TEXT, licence({ licence_status: "licensed", licence_scope: ["store", "quote"] }), TODAY)).toBeNull();
    expect(quotedUnder(TEXT, licence({ licence_status: "permission_on_file", licence_scope: ["quote"], max_quote_words: 20 }), TODAY)).toBeNull();
    expect(quotedUnder(TEXT, licence({ licence_status: "link_only", max_quote_words: 30 }), TODAY)).toBeNull();
  });
  it("withholds the text when quoting is banned: a license without quote in its scope, a revoked or ended one, an excluded record", () => {
    expect(quotedUnder(TEXT, licence({ licence_status: "licensed", licence_scope: ["store", "model_processing"] }), TODAY)).toBeNull();
    expect(quotedUnder(TEXT, licence({ revoked_at: "2026-11-01T00:00:00Z" }), TODAY)).toBeNull();
    expect(quotedUnder(TEXT, licence({ licence_expires_on: "2026-11-21" }), TODAY)).toBeNull();
    expect(quotedUnder(TEXT, licence({ licence_status: "excluded", max_quote_words: 30 }), TODAY)).toBeNull();
  });
  // final review M-3: a citation's quote is stored when the research is saved; the packet holds it to the licence as it is today
  it("cuts a stored citation quote to its document's license today, and withholds the citation once the license ended", () => {
    const section = { id: 41, page_from: 2 };
    const version = { final_url: null, retrieved_at: "2026-11-01T00:00:00Z" };
    const doc = { ...licence(), title: "Rural Business NOFO", source_url: "https://www.grants.gov/nofo" };
    expect(packetCitation(section, version, doc, TEXT, null, TODAY)).toEqual({
      sectionId: 41, quote: TEXT, page: 2, title: "Rural Business NOFO", url: "https://www.grants.gov/nofo", retrievedAt: "2026-11-01T00:00:00Z", licenceStatus: "public_domain_us_gov",
    });
    expect(packetCitation(section, version, { ...doc, max_quote_words: 4 }, TEXT, 7, TODAY)).toMatchObject({ quote: "Applications are due by…", page: 7 });
    expect(packetCitation(section, version, { ...doc, licence_expires_on: "2026-11-21" }, TEXT, null, TODAY)).toBeNull();
    expect(packetCitation(section, version, { ...doc, revoked_at: "2026-11-01T00:00:00Z" }, TEXT, null, TODAY)).toBeNull();
    expect(packetCitation(section, version, doc, null, null, TODAY)).toBeNull();
    expect(packetCitation(undefined, version, doc, TEXT, null, TODAY)).toBeNull();
  });
  // FR-1 fix round 1 (ruling FR-k): the packet names a licence by one of the table's values, never "excluded" (an excluded document is
  // never cited, retrieved or quoted), so a citation on one is withheld
  it("names a license by the table's values, never excluded, and withholds a citation on an excluded document", () => {
    const knowledge = readFileSync("supabase/migrations/20261115000500_grants_knowledge.sql", "utf8");
    const listed = knowledge.match(/licence_status text not null check \(licence_status in \(([^)]+)\)\)/)?.[1]?.match(/'([a-z_]+)'/g)?.map((v) => v.slice(1, -1));
    expect(listed).toEqual([...LICENCE_STATUSES]);
    expect(LICENCE_STATUSES.map(sentLicence)).toEqual(["public_domain_us_gov", "open_licence", "licensed", "permission_on_file", "agency_owned", "link_only", null]);
    expect(sentLicence("program_record")).toBeNull();
    const doc = { ...licence({ licence_status: "excluded" }), title: "Excluded guide", source_url: null };
    expect(packetCitation({ id: 41, page_from: 1 }, { final_url: null, retrieved_at: "2026-11-01T00:00:00Z" }, doc, TEXT, null, TODAY)).toBeNull();
  });
  it("reports the usable limit: 0 where quoting or model processing is banned (M-4)", () => {
    expect(usableQuoteWords(licence({ licence_status: "licensed", licence_scope: ["store", "quote"], max_quote_words: 50 }), TODAY)).toBe(0);
    expect(usableQuoteWords(licence({ licence_status: "link_only", max_quote_words: 25 }), TODAY)).toBe(0);
    expect(usableQuoteWords(licence({ licence_status: "agency_owned", max_quote_words: 50 }), TODAY)).toBe(50);
    expect(usableQuoteWords(licence(), TODAY)).toBeNull();
  });
  it("gives null for no text", () => {
    expect(quotedUnder(null, licence(), TODAY)).toBeNull();
  });
});

describe("recordQuoteLicence (T51-e): a deadline sentence quoted from the grant record", () => {
  it("is public domain from a federal host, quoted whole", () => {
    expect(recordQuoteLicence("https://www.grants.gov/search-results-detail/1")).toEqual({ licenceStatus: "public_domain_us_gov", maxQuoteWords: null, url: "https://www.grants.gov/search-results-detail/1" });
  });
  it("is a short quote kept on the program record from any other host: at most 30 words, not the page's link_only", () => {
    expect(recordQuoteLicence("https://www.grants.ca.gov/grants/x")).toEqual({ licenceStatus: "program_record", maxQuoteWords: 30, url: "https://www.grants.ca.gov/grants/x" });
    expect(recordQuoteLicence(null)).toEqual({ licenceStatus: "program_record", maxQuoteWords: 30, url: null });
  });
});

describe("packetValue (M-6): no empty string and no share outside 0 to 100 reaches Phase 4", () => {
  it("drops an empty unit or name to null, and a budget rule with no kind or a share out of range keeps no typed value", () => {
    expect(packetValue("submission_rule", { kind: "page_limit", number: 10, unit: "", name: " ", doc_kind: null }))
      .toEqual({ kind: "page_limit", number: 10, unit: null, name: null, doc_kind: null });
    expect(packetValue("budget_rule", { kind: "", amount_cents: null, pct: 25 })).toBeNull();
    expect(packetValue("budget_rule", { kind: "cost_share", amount_cents: null, pct: 125 })).toEqual({ kind: "cost_share", amount_cents: null, pct: null });
    expect(packetValue("budget_rule", { kind: "cost_share", amount_cents: null, pct: 25 })).toEqual({ kind: "cost_share", amount_cents: null, pct: 25 });
    expect(packetValue("mission", null)).toBeNull();
  });
});

describe("scanVerdict (I-1): extraction's rule for a file's scan, shared with the writer's page read", () => {
  it("blocks infected and failed scans; an unscanned file follows the agency's rule", () => {
    expect(scanVerdict("clean", "block", false)).toBe("read");
    expect(scanVerdict("infected", "allow", true)).toBe("blocked");
    expect(scanVerdict("scan_failed", "allow", true)).toBe("blocked");
    expect(scanVerdict("unscanned", "allow", false)).toBe("read");
    expect(scanVerdict("unscanned", "block", true)).toBe("blocked");
    expect(scanVerdict("unscanned", "ask", false)).toBe("ask");
    expect(scanVerdict("unscanned", "ask", true)).toBe("read");
  });
});

describe("requirementFindingIdOf (A7): a submission registration links to the one met registration finding it restates", () => {
  const rules = [{ id: 1, rule: { name: "sam_gov" } }, { id: 2, rule: { name: "grants_gov" } }, { id: 3, rule: { name: "state_good_standing" } }];
  const findings = [
    { id: 11, requirementId: 1, kind: "registration", outcome: "met" as const },
    { id: 12, requirementId: 2, kind: "registration", outcome: "not_met" as const },
    { id: 13, requirementId: 3, kind: "registration", outcome: "met" as const },
  ];
  const reg = (name: string | null, text = "Register before you apply.") => ({ text, value: { kind: "registration", name } });
  it("names the met finding whose rule is the registration the item names", () => {
    expect(requirementFindingIdOf(reg("SAM.gov registration"), findings, rules)).toBe(11);
    expect(requirementFindingIdOf(reg("an active System for Award Management entity"), findings, rules)).toBe(11);
    expect(requirementFindingIdOf(reg(null, "The applicant must be in good standing with its state."), findings, rules)).toBe(13);
  });
  it("is null when the finding is not met, when none matches, or when the item names more than one registration", () => {
    expect(requirementFindingIdOf(reg("Grants.gov account"), findings, rules)).toBeNull();
    expect(requirementFindingIdOf(reg("A DUNS number"), findings, rules)).toBeNull();
    expect(requirementFindingIdOf(reg("SAM.gov and Grants.gov registrations"), findings, rules)).toBeNull();
    expect(requirementFindingIdOf(reg("SAM.gov registration"), findings.filter((f) => f.id !== 11), rules)).toBeNull();
  });
  it("is null for a submission rule that is not a registration, or with no value", () => {
    expect(requirementFindingIdOf({ text: "SAM.gov", value: { kind: "attachment", name: "SAM.gov" } }, findings, rules)).toBeNull();
    expect(requirementFindingIdOf({ text: "SAM.gov", value: null }, findings, rules)).toBeNull();
  });
});

describe("the spec §18.1 types", () => {
  it("blocks with the nine reasons and the guide's step", () => {
    expectTypeOf<WriterBlocked>().toEqualTypeOf<{ blocked: PacketBlock; step: GuideStep }>();
    expectTypeOf<PacketBlock>().toEqualTypeOf<"not_eligible" | "grant_closed" | "profile_not_approved" | "brief_missing" | "brief_not_approved"
      | "brief_stale" | "recommendation_not_proceed" | "disclosure_missing" | "test_data">();
  });
  it("versions a packet by its six inputs", () => {
    expectTypeOf<PacketVersions>().toEqualTypeOf<{
      opportunityHash: string; profileInputsHash: string; briefInputsHash: string; checkId: number; engineVersion: string; assessVersion: string;
    }>();
  });
  it("holds the spec's top-level parts, and only those", () => {
    expectTypeOf<keyof WriterPacket>().toEqualTypeOf<"application" | "versions" | "aiUse" | "eligibility" | "requirements" | "rubric" | "funder" | "awards"
      | "strategy" | "client" | "guidance" | "assessments">();
    expectTypeOf<WriterPacket["aiUse"]["scope"]>().toEqualTypeOf<"full_drafting" | "strategy_outline_review_only">();
    expectTypeOf<WriterPacket["eligibility"]["decision"]>().toEqualTypeOf<"eligible">();
    expectTypeOf<WriterPacket["strategy"]["recommendation"]>().toEqualTypeOf<"proceed">();
  });
  // FR-1 fix round 1 (ruling FR-k, contract A9): narrowed to what the builder sends, so Phase 4's compile check runs in the plan's direction
  it("names only what the builder sends", () => {
    for (const t of [expectTypeOf<Citation["licenceStatus"]>(), expectTypeOf<KnowledgeRef["licenceStatus"]>(), expectTypeOf<SectionRef["licenceStatus"]>()]) {
      t.toEqualTypeOf<SentLicenceStatus>();
    }
    expectTypeOf<SentLicenceStatus>().toEqualTypeOf<"public_domain_us_gov" | "open_licence" | "licensed" | "permission_on_file" | "agency_owned" | "link_only">();
    type F = WriterPacket["funder"];
    expectTypeOf<F["mission"][number]["part"]>().toEqualTypeOf<"mission">();
    expectTypeOf<F["priorities"][number]["part"]>().toEqualTypeOf<"priority">();
    expectTypeOf<F["purpose"][number]["part"]>().toEqualTypeOf<"program_purpose">();
    expectTypeOf<F["restrictions"][number]["part"]>().toEqualTypeOf<"restriction">();
    expectTypeOf<F["outcomes"][number]["part"]>().toEqualTypeOf<"outcome_information">();
    expectTypeOf<F["mission"][number]["claim_type"]>().toEqualTypeOf<"official_requirement">();
    expectTypeOf<F["mission"][number]["value"]>().toEqualTypeOf<null>();
    expectTypeOf<F["reviewerGuidance"][number]["value"]>().toEqualTypeOf<{ criterion_item_id: number | null } | null>();
    expectTypeOf<F["analysis"][number]["claim_type"]>().toEqualTypeOf<"reasonable_analysis">();
    expectTypeOf<WriterPacket["awards"]["patterns"][number]["claim_type"]>().toEqualTypeOf<"historical_pattern">();
    expectTypeOf<WriterPacket["awards"]["patterns"][number]["value"]>().toEqualTypeOf<PatternValue>();
    expectTypeOf<Extract<WriterPacket["rubric"], { published: false }>["note"]["claim_type"]>().toEqualTypeOf<"missing_evidence">();
    expectTypeOf<WriterPacket["client"]["facts"][number]["claim_type"]>().toEqualTypeOf<"verified_fact">();
    expectTypeOf<WriterPacket["client"]["claimsWithoutEvidence"][number]["claim_type"]>().toEqualTypeOf<"missing_evidence">();
    expectTypeOf<ClaimView["neededDocKind"]>().toEqualTypeOf<GrantDocKind | null>();
  });
});

it("carries the §9.1 line the Award records screens show", () => {
  expect(AWARD_NOTE).toBe(AWARD_RECORDS_LINE);
});

describe("the handoff module's sources (brief Step 1, carry 12)", () => {
  const source = readFileSync("src/lib/grants/handoff/packet.ts", "utf8");
  const imports = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
  it("imports no model client and calls no network", () => {
    expect(imports.filter((i) => /\/ai\/|anthropic|official-docs|fetch-official|connectors|http/.test(i!))).toEqual([]);
    expect(source).not.toMatch(/\bfetch\(/);
  });
  it("lists and reads documents through grant_documents only, never vault_documents, not even as an embed (M-2)", () => {
    const code = source.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(code).not.toMatch(/vault_documents/);
    expect(source).toMatch(/from\("grant_documents"\)/);
  });
});
