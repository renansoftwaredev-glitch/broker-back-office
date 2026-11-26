// Phase 5 bridge B6 (fix round 1, I2): where a finding's next step is done, as the findings table links it (findingWay), and what the latest check of an
// application being written lists for a person, under the guide step it belongs to (checkNeeds). Pure.
import { describe, expect, it } from "vitest";
import { FACT_CATALOGUE } from "@/lib/grants/facts";
import { type CheckedFinding, checkNeeds, findingsSignature, findingWay } from "@/lib/grants/findings";

const links = { workspace: "/clients/7/grants/customers/3", requirements: "/clients/7/grants/9/requirements", grant: "/clients/7/grants/9", application: "/clients/7/grants/applications/42" };
const finding = (o: Partial<CheckedFinding> = {}): CheckedFinding => ({
  requirement_id: 80, kind: "registration", outcome: "unknown", severity: "hard", requirement_text: "Active in SAM.gov", fact_id: null, missing: null, action: null, cause: null, ...o,
});
const MISSING = finding({ kind: "location", requirement_text: "Located in Texas", missing: FACT_CATALOGUE.state.label, action: `Add ${FACT_CATALOGUE.state.label} to the customer's profile` });
const CONFIRM = finding({ fact_id: 5, action: "Confirm this fact" });
const STALE = finding({ kind: "other", fact_id: 9, requirement_text: "The project must be in a rural area.", action: "Confirm the judgement again" });
const JUDGED = finding({ kind: "other", fact_id: 9, requirement_text: "The project must be in a rural area.", action: "An owner or admin confirms or rejects this judgement" });
const PENDING = finding({ outcome: "met", fact_id: 5, action: "Approve or reject this rule" });
const SOURCE = finding({ requirement_id: null, kind: "source", requirement_text: "The grant's record is current and verified", action: "Refresh the record from its source" });
// fix round 2 (M-a): the size standard's rule waits in its own words (comparators.ts), with its cause
const SIZE = finding({ kind: "applicant_type", requirement_text: "A small business", cause: "rule_pending", action: "Approve or reject the size standard rule" });
const SHORT = finding({ kind: "naics", requirement_text: "Needs a NAICS code starting with 5415", fact_id: 6, missing: "The customer's full 6-digit NAICS code",
  action: "Add the customer's full 6-digit NAICS code", cause: "missing_facts" });
const NO_FACTS = { unconfirmed: new Set<number>(), judgementsWaiting: new Set<number>(), keys: new Map<number, string | null>() };

describe("findingWay", () => {
  it("links each finding's next step where the page does it", () => {
    expect(findingWay(finding({ kind: "review", action: "Review the official requirements" }), links)).toEqual({ label: "Review the official requirements", href: links.requirements, whole: true });
    // fix round 2 (M-j): the panel there records a new judgement, so the link says that
    expect(findingWay(STALE, links)).toEqual({ label: "Record a new judgement", href: "#judge-80", whole: true });
    expect(findingWay(MISSING, links)).toEqual({ label: "Add in Organization", href: `${links.workspace}/onboarding/organization`, whole: false });
    expect(findingWay(CONFIRM, links)).toEqual({ label: "Confirm in Evidence", href: `${links.workspace}/evidence`, whole: false });
    expect(findingWay(PENDING, links)).toEqual({ label: "Approve or reject this rule", href: links.requirements, whole: true }); // a rule waiting for approval
    expect(findingWay(SIZE, links)).toEqual({ label: "Approve or reject the size standard rule", href: links.requirements, whole: true }); // M-a
    expect(findingWay({ ...PENDING, action: "Approve or reject this rule; Confirm this fact" }, links)?.href).toBe(links.requirements); // the first of two
    // an answer on file that does not say enough is changed where it was asked
    expect(findingWay(SHORT, links, "naics")).toEqual({ label: "Update in Organization", href: `${links.workspace}/onboarding/organization`, whole: false });
    expect(findingWay(SHORT, links)).toBeNull();
    expect(findingWay({ ...SHORT, cause: "text_unresolved", action: "Turn each eligibility sentence into a rule" }, links, "naics")).toBeNull(); // the rule's gap, not the fact's
    // fix round 2 (I-A): the grant's record is seen to on the grant's page, which reads a stale Grants.gov record again when it opens
    expect(findingWay(SOURCE, links)).toEqual({ label: "Refresh the record from its source", href: links.grant, whole: true });
    expect(findingWay(finding(), links)).toBeNull();
  });
});

describe("checkNeeds", () => {
  it("names the first thing for each step: what to do, who does it and where", () => {
    expect(checkNeeds([finding({ outcome: "met" }), MISSING, CONFIRM, STALE], { ...NO_FACTS, unconfirmed: new Set([5]) }, links)).toEqual({
      profile: { words: `Located in Texas: ${FACT_CATALOGUE.state.label} is missing. Next: Add ${FACT_CATALOGUE.state.label} to the customer's profile.`, who: "you",
        action: { label: "Add in Organization", href: `${links.workspace}/onboarding/organization` } },
      documents: { words: "Active in SAM.gov: not settled yet. Next: Confirm this fact.", who: "you", action: { label: "Confirm in Evidence", href: `${links.workspace}/evidence` } },
      eligibility: { words: "The project must be in a rural area: not settled yet. Next: Record a new judgement.", who: "you",
        action: { label: "Record a new judgement", href: `${links.application}#judge-80` } },
    });
  });
  it("gives an owner or admin what only they do: a judgement that waits, a rule to approve, a staff record to review", () => {
    expect(checkNeeds([JUDGED], { ...NO_FACTS, unconfirmed: new Set([9]), judgementsWaiting: new Set([80]) }, links)).toEqual({ documents: {
      words: "The project must be in a rural area: not settled yet. Next: An owner or admin confirms or rejects this judgement.", who: "owner_or_admin",
      action: { label: "An owner or admin confirms or rejects this judgement", href: `${links.application}#judge-80` } } });
    // a new judgement recorded over the one out of date waits for them too
    expect(checkNeeds([STALE], { ...NO_FACTS, judgementsWaiting: new Set([80]) }, links).eligibility).toEqual({
      words: "The project must be in a rural area: a new judgement waits. Next: An owner or admin confirms or rejects it.", who: "owner_or_admin",
      action: { label: "Confirm or reject the new judgement", href: `${links.application}#judge-80` } });
    expect(checkNeeds([PENDING], NO_FACTS, links).eligibility).toEqual({ words: "Active in SAM.gov: the rule is not approved yet. Next: Approve or reject this rule.",
      who: "owner_or_admin", action: { label: "Approve or reject this rule", href: links.requirements } });
    expect(checkNeeds([SIZE], NO_FACTS, links).eligibility).toMatchObject({ who: "owner_or_admin", action: { label: "Approve or reject the size standard rule", href: links.requirements } });
    expect(checkNeeds([{ ...SOURCE, action: "Review this grant record" }], NO_FACTS, links).eligibility).toEqual({
      words: "The grant's record is current and verified: not settled yet. Next: Review this grant record.", who: "owner_or_admin",
      action: { label: "Review this grant record", href: links.grant } });
  });
  it("gives anyone who reaches it the grant's record to read again, on the grant's page (I-A)", () => {
    expect(checkNeeds([SOURCE], NO_FACTS, links).eligibility).toEqual({ words: "The grant's record is current and verified: not settled yet. Next: Refresh the record from its source.",
      who: "you", action: { label: "Refresh the record from its source", href: links.grant } });
    expect(checkNeeds([{ ...SOURCE, action: "Find the close date on the official page" }], NO_FACTS, links).eligibility)
      .toMatchObject({ who: "you", action: { label: "Find the close date on the official page", href: links.grant } });
  });
  it("links an answer that does not say enough to where it was asked", () => {
    expect(checkNeeds([SHORT], { ...NO_FACTS, keys: new Map([[6, "naics"]]) }, links).eligibility).toEqual({ who: "you",
      words: "Needs a NAICS code starting with 5415: The customer's full 6-digit NAICS code is missing. Next: Add the customer's full 6-digit NAICS code.",
      action: { label: "Update in Organization", href: `${links.workspace}/onboarding/organization` } });
  });
  it("never names what does not hold the decision: a met rule, one that can be adjusted", () => {
    expect(checkNeeds([finding({ outcome: "met" }), finding({ outcome: "not_met", severity: "adjustable" }), finding({ severity: "adjustable", action: "Ask the funder" })], NO_FACTS, links)).toEqual({});
  });
  it("clips a whole eligibility text", () => {
    const long = checkNeeds([finding({ requirement_id: null, kind: "eligibility_text", requirement_text: `${"Any business may apply. ".repeat(40)}`, action: "Turn each eligibility sentence into a rule" })], NO_FACTS, links);
    expect(long.eligibility!.words.length).toBeLessThan(260);
    expect(long.eligibility!.action.href).toBe(links.requirements);
  });
});

describe("findingsSignature", () => {
  it("is the same for the same findings, whatever their order of reading, and differs when one was settled", () => {
    expect(findingsSignature([MISSING, CONFIRM])).toBe(findingsSignature([CONFIRM, MISSING]));
    expect(findingsSignature([MISSING, CONFIRM])).not.toBe(findingsSignature([{ ...MISSING, outcome: "met", missing: null, action: null }, CONFIRM]));
    expect(findingsSignature([STALE])).not.toBe(findingsSignature([JUDGED]));
    // what the database cuts at 500 characters compares equal
    const words = "x".repeat(700);
    expect(findingsSignature([finding({ action: words, missing: words })])).toBe(findingsSignature([finding({ action: words.slice(0, 500), missing: words.slice(0, 500) })]));
  });
});
