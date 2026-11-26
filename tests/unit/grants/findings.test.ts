// Phase 5 bridge B6 (fix round 1, I2): where a finding's next step is done, as the findings table links it (findingWay), and what the latest check of an
// application being written lists for a person, under the guide step it belongs to (checkNeeds). Pure.
import { describe, expect, it } from "vitest";
import { checkEligibility, type Requirement } from "@/lib/grants/eligibility";
import { FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import { type CheckedFinding, checkNeeds, findingsSignature, findingWay, recordRead } from "@/lib/grants/findings";
import type { ProfileEntry } from "@/lib/grants/profile";

const links = { workspace: "/clients/7/grants/customers/3", requirements: "/clients/7/grants/9/requirements", grant: "/clients/7/grants/9", application: "/clients/7/grants/applications/42",
  review: "/clients/7/grants/review", check: "/clients/7/grants/programs/grant/9", sources: "/clients/7/grants/sources" };
const finding = (o: Partial<CheckedFinding> = {}): CheckedFinding => ({
  requirement_id: 80, kind: "registration", outcome: "unknown", severity: "hard", requirement_text: "Active in SAM.gov", fact_id: null, missing: null, action: null, cause: null, ...o,
});
const MISSING = finding({ kind: "location", requirement_text: "Located in Texas", missing: FACT_CATALOGUE.state.label, action: `Add ${FACT_CATALOGUE.state.label} to the customer's profile` });
const CONFIRM = finding({ fact_id: 5, action: "Confirm this fact" });
const STALE = finding({ kind: "other", fact_id: 9, requirement_text: "The project must be in a rural area.", action: "Confirm the judgement again" });
const JUDGED = finding({ kind: "other", fact_id: 9, requirement_text: "The project must be in a rural area.", action: "An owner or admin confirms or rejects this judgement" });
const PENDING = finding({ outcome: "met", fact_id: 5, action: "Approve or reject this rule" });
const SOURCE = finding({ requirement_id: null, kind: "source", requirement_text: "The grant's record is current and verified", action: "Refresh the record from its source" });
const STAFF_RECORD = { ...SOURCE, action: "Review this grant record" };
const NO_DATE = { ...SOURCE, action: "Find the close date on the official page" };
const NO_TIME = { ...SOURCE, action: "Check the closing time on the official page" };
// m2: the record's codes with no rule built from them, and no rule saying who may apply at all
const CODES = finding({ requirement_id: null, kind: "applicant_type", requirement_text: "Eligible applicant codes: 22, 23", missing: "Who may apply is not recorded as a rule",
  action: "Add a rule saying who may apply, quoted from the official documents" });
const WHO = { ...CODES, requirement_text: "Who may apply", missing: "Who may apply is not recorded" };
// fix round 4 (ruling 3): a rule on who may apply that is there but only can be adjusted (decide.ts); fix round 5 (Known 2): ended by adding one that must be met
const ADJUSTABLE = { ...CODES, missing: "Who may apply is not recorded as a rule that must be met",
  action: "Add a rule that must be met saying who may apply, quoted from the official documents" };
const REVIEW = finding({ requirement_id: null, kind: "review", requirement_text: "A person reviews the complete eligibility requirements of this version of the grant",
  action: "Review the official requirements" });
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
  it("links what only the agency's own records end where they are recorded (fix round 3: I2, m1, m2)", () => {
    // a staff record's re-check is decided in the Review page's queue; one waiting there under Programs; a rejected one is checked again by staff
    expect(findingWay(STAFF_RECORD, links)).toEqual({ label: "Review this grant record", href: `${links.review}#rechecks`, whole: true });
    expect(findingWay(STAFF_RECORD, links, null, "approved")).toEqual({ label: "Review this grant record", href: `${links.review}#rechecks`, whole: true });
    expect(findingWay(STAFF_RECORD, links, null, "pending")).toEqual({ label: "Review this grant record", href: `${links.review}#programs`, whole: true });
    expect(findingWay(STAFF_RECORD, links, null, "rejected")).toEqual({ label: "Check its official page", href: links.check, whole: true });
    // a deadline is recorded in the requirement review, which an owner or admin approves
    for (const f of [NO_DATE, NO_TIME]) expect(findingWay(f, links)).toEqual({ label: f.action, href: `${links.requirements}#deadline-heading`, whole: true });
    // who may apply is a rule on the requirements page
    for (const f of [CODES, WHO]) expect(findingWay(f, links)).toEqual({ label: f.action, href: links.requirements, whole: true });
  });
  it("links the rule on who may apply that only can be adjusted to where rules are made (fix round 4, ruling 3)", () => {
    expect(findingWay(ADJUSTABLE, links)).toEqual({ label: ADJUSTABLE.action, href: links.requirements, whole: true });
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
    // fix round 3 (I2, m1): a staff record is reviewed in the Review page's queue; a deadline is recorded in the requirement review an owner or admin approves
    expect(checkNeeds([STAFF_RECORD], NO_FACTS, links).eligibility).toEqual({
      words: "The grant's record is current and verified: not settled yet. Next: Review this grant record.", who: "owner_or_admin",
      action: { label: "Review this grant record", href: `${links.review}#rechecks` } });
    expect(checkNeeds([STAFF_RECORD], { ...NO_FACTS, reviewState: "pending" }, links).eligibility?.action).toEqual({ label: "Review this grant record", href: `${links.review}#programs` });
    for (const f of [NO_DATE, NO_TIME]) {
      expect(checkNeeds([f], NO_FACTS, links).eligibility).toEqual({ words: `The grant's record is current and verified: not settled yet. Next: ${f.action}.`, who: "owner_or_admin",
        action: { label: f.action, href: `${links.requirements}#deadline-heading` } });
    }
  });
  it("gives an owner or admin the review's approval, which only they end (fix round 4, ruling 2), and anyone the rule that must be met (fix round 5, Known 2)", () => {
    expect(checkNeeds([REVIEW], NO_FACTS, links).eligibility).toEqual({
      words: "A person reviews the complete eligibility requirements of this version of the grant: not settled yet. Next: Review the official requirements.",
      who: "owner_or_admin", action: { label: "Review the official requirements", href: links.requirements } });
    // any member adds a rule (grant_requirement_add); its approval is then the rule waiting's step, an owner's or admin's
    expect(checkNeeds([ADJUSTABLE], NO_FACTS, links).eligibility).toEqual({
      words: `Eligible applicant codes: 22, 23: Who may apply is not recorded as a rule that must be met is missing. Next: ${ADJUSTABLE.action}.`,
      who: "you", action: { label: ADJUSTABLE.action, href: links.requirements } });
    // the missing documents are got and the review finished by whoever reaches it; its approval is the finding above
    expect(checkNeeds([{ ...REVIEW, action: "Get the missing official documents and finish the review" }], NO_FACTS, links).eligibility?.who).toBe("you");
  });
  // fix round 6 (review-fix5.md I-1): the engine's own findings once a member added the rule that must be met (Known 2's step, which stores it pending):
  // its approval is the step, an owner's or admin's on the requirements page, never "you" to add another; the same on a grant with no codes
  it("gives the pending rule on who may apply to an owner or admin to approve, never asks to add another (I-1)", () => {
    const rule = (id: number, o: Partial<Requirement>): Requirement => ({ id, kind: "applicant_type", rule: { codes: ["22", "23"] }, requirement_text: "For-profit businesses may apply.",
      citation_url: "https://example.gov/nofo.pdf", citation_section: "Who may apply", severity: "hard", approved: true, ...o });
    for (const [name, requirements, codes] of [["after Known 2", [rule(1, { severity: "adjustable" }), rule(2, { approved: false })], ["22", "23"]],
      ["no codes", [rule(2, { approved: false })], []]] as const) {
      const { findings } = checkEligibility({ requirements, profile: new Map<FactKey, ProfileEntry>([["entity_type", { key: "entity_type", factId: 5, value: "llc", confirmed: true }]]),
        status: { shown: "open", underlying: "open", reason: null, verification: "verified" }, today: "2026-11-26",
        review: { approved: true, complete: true, missingSources: 0, textResolved: true, hashMatches: true },
        record: { official_url: "https://grants.gov/search-results-detail/1", eligibility_text: null, applicant_codes: [...codes] } });
      expect(checkNeeds(findings.map((f) => ({ ...f, cause: null })), NO_FACTS, links), name).toEqual({ eligibility: {
        words: "For-profit businesses may apply: the rule is not approved yet. Next: Approve or reject this rule.", who: "owner_or_admin",
        action: { label: "Approve or reject this rule", href: links.requirements } } });
    }
  });
  it("gives staff a rejected staff record to check again on its verification screen, and who may apply to record as a rule (I2, m2)", () => {
    expect(checkNeeds([STAFF_RECORD], { ...NO_FACTS, reviewState: "rejected" }, links).eligibility).toEqual({
      words: "The grant's record is current and verified: not settled yet. Next: Check its official page.", who: "you", action: { label: "Check its official page", href: links.check } });
    expect(checkNeeds([CODES], NO_FACTS, links).eligibility).toEqual({
      words: "Eligible applicant codes: 22, 23: Who may apply is not recorded as a rule is missing. Next: Add a rule saying who may apply, quoted from the official documents.",
      who: "you", action: { label: "Add a rule saying who may apply, quoted from the official documents", href: links.requirements } });
  });
  it("gives anyone who reaches it the grant's record to read again, on the grant's page (I-A)", () => {
    expect(checkNeeds([SOURCE], NO_FACTS, links).eligibility).toEqual({ words: "The grant's record is current and verified: not settled yet. Next: Refresh the record from its source.",
      who: "you", action: { label: "Refresh the record from its source", href: links.grant }, then: "Then check eligibility again on this page." }); // review-fix3.md m-1
    // fix round 3: Grants.gov, no read waiting: the grant's page asks for one when it opens
    expect(checkNeeds([SOURCE], { ...NO_FACTS, read: { source: "Grants.gov", kind: "page", after: null } }, links).eligibility)
      .toEqual(checkNeeds([SOURCE], NO_FACTS, links).eligibility);
  });
  // fix round 3 (I-A): what ends a record that is not current, as writing-check.ts reads it (grant_record_reads). Fix round 4 (review-fix3.md m-7, m-1): in
  // plain words of the record, never opening with the finding's "is current and verified"; then the check is pressed again on the page
  const THEN = "Then check eligibility again on this page.";
  it("a read that comes on its own says so and names no one, with when", () => {
    expect(checkNeeds([SOURCE], { ...NO_FACTS, read: { source: "Grants.gov", kind: "reading", at: null } }, links).eligibility).toEqual({
      title: "The grant's record is being read again", who: null, action: null, then: THEN,
      words: "The grant's record is being read again from Grants.gov by itself. It takes about a minute: open this page again then." });
    expect(checkNeeds([SOURCE], { ...NO_FACTS, read: { source: "Grants.gov", kind: "reading", at: "Nov 25, 2026, 3:10 PM" } }, links).eligibility?.words)
      .toBe("The grant's record is being read again from Grants.gov by itself. It is asked for again at Nov 25, 2026, 3:10 PM: open this page again then.");
    // fix round 5 (ruling 1): a last run that recorded no start waits for the next, which ends it within a day either way
    expect(checkNeeds([SOURCE], { ...NO_FACTS, read: { source: "SAM.gov Assistance Listings", kind: "next" } }, links).eligibility).toEqual({
      title: "The grant's record is being read again", who: null, action: null, then: THEN,
      words: "Whether SAM.gov Assistance Listings still lists this grant is known after its next daily sync, within a day." });
  });
  it("a source whose reads stopped names an owner or admin, says since when, and links its card on the Sources page (fix round 4, ruling 1)", () => {
    const stopped = { source: "SAM.gov Assistance Listings", kind: "stopped", key: "sam_listings", since: "Nov 22, 2026, 7:31 AM" } as const;
    expect(checkNeeds([SOURCE], { ...NO_FACTS, read: stopped }, links).eligibility).toEqual({
      title: "The grant's source is not being read", who: "owner_or_admin", action: { label: "Open the Sources page", href: `${links.sources}#source-sam_listings-heading` }, then: THEN,
      words: "SAM.gov Assistance Listings has not been read since Nov 22, 2026, 7:31 AM, so the grant's record is not read again by itself. Next: See to the source on the Sources page, where its state, key and terms are." });
    expect(checkNeeds([SOURCE], { ...NO_FACTS, read: { source: "Grants.gov", kind: "stopped", key: "grants_gov", since: null } }, links).eligibility?.words)
      .toBe("Grants.gov has not been read yet, so the grant's record is not read again by itself. Next: See to the source on the Sources page, where its state, key and terms are.");
    // review-fix3.md m-4: the Sources page is owners' and admins' only, so staff get no link to it
    expect(checkNeeds([SOURCE], { ...NO_FACTS, read: stopped, byAdmin: false }, links).eligibility).toMatchObject({ who: "owner_or_admin", action: null,
      words: "SAM.gov Assistance Listings has not been read since Nov 22, 2026, 7:31 AM, so the grant's record is not read again by itself. Next: An owner or admin sees to the source on the Sources page, where its state, key and terms are." });
  });
  // fix round 5 (ruling 1, review-fix4.md I-A): its listing is there but was not read, or the run had listings with no id: the reader is fixed, then the next run
  // saves the record or finds it gone
  it("a listing our reader could not read sends an owner or admin to the platform team, with no link", () => {
    const unread = { source: "California Grants Portal", kind: "unread", nameless: null } as const;
    expect(checkNeeds([SOURCE], { ...NO_FACTS, read: unread }, links).eligibility).toEqual({
      title: "The grant's listing could not be read", who: "owner_or_admin", action: null, then: THEN,
      words: "We could not read this grant's listing on California Grants Portal. Next: Ask the platform team to fix the California Grants Portal reader." });
    // fix round 6 (brief ruling 6): not listed while the run had listings without an id: how many, so the platform team sees the reader's gap
    expect(checkNeeds([SOURCE], { ...NO_FACTS, read: { ...unread, nameless: 3 } }, links).eligibility).toEqual({
      title: "The grant's listing could not be read", who: "owner_or_admin", action: null, then: THEN,
      words: "The last California Grants Portal sync did not list this grant but had 3 listings without an id, so whether it still lists the grant is not known. Next: Ask the platform team to fix the California Grants Portal reader." });
    expect(checkNeeds([SOURCE], { ...NO_FACTS, read: unread, byAdmin: false }, links).eligibility).toMatchObject({ who: "owner_or_admin", action: null,
      words: "We could not read this grant's listing on California Grants Portal. Next: An owner or admin asks the platform team to fix the California Grants Portal reader." });
  });
  it("a read the grant's page asks for only after a day says from when", () => {
    expect(checkNeeds([SOURCE], { ...NO_FACTS, read: { source: "Grants.gov", kind: "page", after: "Nov 26, 2026, 9:00 AM" } }, links).eligibility).toEqual({ then: THEN,
      words: "Grants.gov could not give the grant's record when it was last asked. Next: Open the grant's page after Nov 26, 2026, 9:00 AM: it is read again then.",
      who: "you", action: { label: "Refresh the record from its source", href: links.grant } });
  });
  it("a source that no longer lists the grant leaves Withdraw alone, for an owner or admin, before anything else the check lists", () => {
    const gone = { words: "Grants.gov no longer lists this grant, so its record cannot be verified. Withdraw the application and tell the client.", title: "The grant is no longer listed",
      who: "owner_or_admin", action: { label: "Withdraw", href: links.application }, only: true };
    expect(checkNeeds([MISSING, finding({ requirement_id: null, kind: "review", action: "Review the official requirements" }), SOURCE],
      { ...NO_FACTS, read: { source: "Grants.gov", kind: "gone", key: "grants_gov" } }, links)).toEqual({ eligibility: gone });
    // review-fix3.md I-1: SAM.gov's sync asks for active listings only
    expect(checkNeeds([SOURCE], { ...NO_FACTS, read: { source: "SAM.gov Assistance Listings", kind: "gone", key: "sam_listings" } }, links).eligibility?.words)
      .toBe("SAM.gov Assistance Listings no longer lists this grant as active, so its record cannot be verified. Withdraw the application and tell the client.");
    // a staff record's review is never a source's answer
    expect(checkNeeds([STAFF_RECORD], { ...NO_FACTS, read: { source: "Grants.gov", kind: "gone", key: "grants_gov" } }, links).eligibility).toMatchObject({ who: "owner_or_admin", action: { label: "Review this grant record" } });
  });
  it("gives staff a staff record's review with no link, as only owners and admins open the Review page (review-fix3.md m-4)", () => {
    expect(findingWay(STAFF_RECORD, links, null, null, false)).toEqual({ label: "An owner or admin reviews it", href: null, whole: true });
    expect(findingWay(STAFF_RECORD, links, null, "rejected", false)).toEqual({ label: "Check its official page", href: links.check, whole: true });
    expect(checkNeeds([STAFF_RECORD], { ...NO_FACTS, byAdmin: false }, links).eligibility).toEqual({
      words: "The grant's record is current and verified: not settled yet. Next: An owner or admin reviews it.", who: "owner_or_admin", action: null });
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
    expect(long.eligibility!.action!.href).toBe(links.requirements);
  });
});

// fix round 3 (I-A), round 4 (ruling 1, review-fix3.md I-1, m-6): what reads the record again, from grant_record_reads (writing-check.ts)
describe("recordRead", () => {
  const NOW = new Date("2026-11-25T15:00:00Z");
  type Reads = NonNullable<Parameters<typeof recordRead>[1]>;
  const at = (key: string, o: Partial<Reads> = {}) => recordRead({ source_key: key },
    { read_after: null, asked_at: null, gone: false, unread: false, nameless: null, source_reading: true, source_read_at: "2026-11-25T07:31:00Z", ...o }, NOW, "UTC");
  it("a read that comes by itself while the source is read: the detail read that waits, and SAM.gov's or the portal's next run, which says whether it is listed", () => {
    expect(at("grants_gov", { read_after: "2026-11-25T14:59:00Z" })).toEqual({ source: "Grants.gov", kind: "reading", at: null });
    expect(at("grants_gov", { read_after: "2026-11-25T15:10:00Z" })).toEqual({ source: "Grants.gov", kind: "reading", at: "Nov 25, 2026, 3:10 PM UTC" });
    expect(at("sam_listings")).toEqual({ source: "SAM.gov Assistance Listings", kind: "next" });
    expect(at("ca_grants_portal")).toEqual({ source: "California Grants Portal", kind: "next" });
  });
  it("neither once the source stopped (off, failing, or no success within about a day), with since when", () => {
    expect(at("grants_gov", { read_after: "2026-11-25T14:59:00Z", source_reading: false }))
      .toEqual({ source: "Grants.gov", kind: "stopped", key: "grants_gov", since: "Nov 25, 2026, 7:31 AM UTC" });
    expect(at("sam_listings", { source_reading: false, source_read_at: null })).toEqual({ source: "SAM.gov Assistance Listings", kind: "stopped", key: "sam_listings", since: null });
    expect(at("ca_grants_portal", { source_reading: false, unread: true })).toMatchObject({ kind: "stopped", key: "ca_grants_portal" });
  });
  it("a listing the last run could not read, or could not tell from one with no id (fix round 5)", () => {
    expect(at("ca_grants_portal", { unread: true })).toEqual({ source: "California Grants Portal", kind: "unread", nameless: null });
    expect(at("sam_listings", { unread: true })).toEqual({ source: "SAM.gov Assistance Listings", kind: "unread", nameless: null });
    expect(at("sam_listings", { unread: true, nameless: 2 })).toEqual({ source: "SAM.gov Assistance Listings", kind: "unread", nameless: 2 }); // fix round 6 (ruling 6)
    // fix round 7 (review-fix6.md m-4): a database before 20261125005000 sends no `nameless`; its words never say "undefined listings"
    expect(at("sam_listings", { unread: true, nameless: undefined })).toEqual({ source: "SAM.gov Assistance Listings", kind: "unread", nameless: null });
  });
  it("Grants.gov's own answer that it no longer lists the grant, and the grant's page with no read waiting, whatever the sync does", () => {
    for (const reading of [true, false]) {
      expect(at("grants_gov", { gone: true, source_reading: reading })).toEqual({ source: "Grants.gov", kind: "gone", key: "grants_gov" });
      expect(at("grants_gov", { source_reading: reading })).toEqual({ source: "Grants.gov", kind: "page", after: null });
    }
    // fix round 5 (ruling 1): SAM.gov's or the portal's last run says so only while the source is read; else the source is seen to first
    expect(at("sam_listings", { gone: true })).toEqual({ source: "SAM.gov Assistance Listings", kind: "gone", key: "sam_listings" });
    expect(at("sam_listings", { gone: true, source_reading: false })).toMatchObject({ kind: "stopped", key: "sam_listings" });
    // a read asked for within the day: the page asks again only a day after it
    expect(at("grants_gov", { asked_at: "2026-11-25T09:00:00Z" })).toEqual({ source: "Grants.gov", kind: "page", after: "Nov 26, 2026, 9:00 AM UTC" });
    expect(at("grants_gov", { asked_at: "2026-11-24T09:00:00Z" })).toEqual({ source: "Grants.gov", kind: "page", after: null });
    expect(at("staff")).toBeNull();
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
