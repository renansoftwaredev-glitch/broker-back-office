// Phase 3 Task 51 (spec §18.1; task-51-carries.md): the Phase 4 handoff's types and its pure rules. The contract additions A7 (a submission
// registration's finding) and A8 (a quoted field cut to its record's licence); the type shapes of spec §18.1; and the handoff module's
// sources: no model, no network, documents only through grant_documents (the integration test proves the reads).
import { readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, it } from "vitest";
import { AWARD_RECORDS_LINE } from "@/components/grants/award-records";
import { AWARD_NOTE, quotedUnder, requirementFindingIdOf } from "@/lib/grants/handoff/packet";
import type { PacketBlock, PacketVersions, WriterBlocked, WriterPacket } from "@/lib/grants/handoff/types";
import type { GuideStep } from "@/lib/grants/guide/steps";

const TODAY = "2026-11-22";
const licence = (over: Partial<Parameters<typeof quotedUnder>[1]> = {}) => ({
  licence_status: "public_domain_us_gov", licence_scope: null, licence_expires_on: null, revoked_at: null, max_quote_words: null, ...over,
});
const TEXT = "Applications are due by 5:00 p.m. Eastern Time on March 3, 2027, through Grants.gov.";

describe("quotedUnder (A8): a quoted field never holds more than its record's licence allows", () => {
  it("keeps the whole text under a licence that allows quoting with no limit", () => {
    expect(quotedUnder(TEXT, licence(), TODAY)).toBe(TEXT);
  });
  it("cuts to the licence's word limit, marked as cut", () => {
    expect(quotedUnder(TEXT, licence({ max_quote_words: 4 }), TODAY)).toBe("Applications are due by …");
    expect(quotedUnder("Due March 3.", licence({ max_quote_words: 4 }), TODAY)).toBe("Due March 3.");
  });
  it("cuts a link_only record to its few words, and withholds the text when it allows none", () => {
    expect(quotedUnder(TEXT, licence({ licence_status: "link_only", max_quote_words: 3 }), TODAY)).toBe("Applications are due …");
    expect(quotedUnder(TEXT, licence({ licence_status: "link_only" }), TODAY)).toBeNull();
    expect(quotedUnder(TEXT, licence({ licence_status: "link_only", max_quote_words: 0 }), TODAY)).toBeNull();
  });
  it("withholds the text when quoting is banned: a licence without quote in its scope, a revoked or ended one, an excluded record", () => {
    expect(quotedUnder(TEXT, licence({ licence_status: "licensed", licence_scope: ["store"] }), TODAY)).toBeNull();
    expect(quotedUnder(TEXT, licence({ licence_status: "licensed", licence_scope: ["quote"] }), TODAY)).toBe(TEXT);
    expect(quotedUnder(TEXT, licence({ revoked_at: "2026-11-01T00:00:00Z" }), TODAY)).toBeNull();
    expect(quotedUnder(TEXT, licence({ licence_expires_on: "2026-11-21" }), TODAY)).toBeNull();
    expect(quotedUnder(TEXT, licence({ licence_status: "link_only", max_quote_words: 30, licence_expires_on: "2026-11-21" }), TODAY)).toBeNull();
    expect(quotedUnder(TEXT, licence({ licence_status: "excluded", max_quote_words: 30 }), TODAY)).toBeNull();
  });
  it("gives null for no text", () => {
    expect(quotedUnder(null, licence(), TODAY)).toBeNull();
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
  it("lists and reads documents through grant_documents only, never vault_documents", () => {
    expect(source).not.toMatch(/from\("vault_documents"\)/);
    expect(source).toMatch(/from\("grant_documents"\)/);
  });
});
