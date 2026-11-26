// Phase 5 bridge B6, fix round 3 (review-fix2.md m3, I2): what the application page's findings table says beside a judgement the facts changed under, and
// where it links a staff record's review. The real table, rendered on the server.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type CitedFact, FindingsTable, type FindingRow } from "@/components/grants/findings-table";
import type { RecordRead } from "@/lib/grants/findings";
import { textOf } from "../actions/fake-supabase";

const links = { workspace: "/clients/7/grants/customers/3", requirements: "/clients/7/grants/9/requirements", grant: "/clients/7/grants/9", review: "/clients/7/grants/review",
  check: "/clients/7/grants/programs/grant/9", sources: "/clients/7/grants/sources" };
const row = (o: Partial<FindingRow>): FindingRow => ({ id: 1, requirement_id: null, kind: "source", outcome: "unknown", severity: "hard", requirement_text: "The grant's record is current and verified",
  citation_url: "https://grants.gov/x", citation_section: "Record status", fact_id: null, explanation: "This record is not verified", missing: null, action: null, ...o });
const html = (findings: FindingRow[], o: { facts?: Map<number, CitedFact>; reviewState?: string | null; read?: RecordRead | null; admin?: boolean } = {}) =>
  renderToStaticMarkup(createElement(FindingsTable, { findings, facts: o.facts ?? new Map(), checkedStates: new Map(), links, reviewState: o.reviewState ?? null, read: o.read ?? null,
    admin: o.admin ?? true }));

describe("FindingsTable", () => {
  it("says what the judgement panel does for a judgement the facts changed under (m3)", () => {
    const judged = row({ id: 2, requirement_id: 80, kind: "other", fact_id: 9, requirement_text: "The project must be in a rural area.", action: "Confirm the judgement again" });
    const facts = new Map([[9, { id: 9, field_key: null, claim: "Met: in Lake County", state: "stale" }]]);
    expect(textOf(html([judged], { facts }))).toContain("Staff judgement (out of date: record a new judgement)");
    expect(html([judged], { facts })).toContain('href="#judge-80"');
  });
  it("links a staff record's review where it is done, as the guide does (I2)", () => {
    const record = row({ action: "Review this grant record" });
    expect(html([record])).toContain(`href="${links.review}#rechecks"`);
    expect(html([record], { reviewState: "pending" })).toContain(`href="${links.review}#programs"`);
    expect(html([record], { reviewState: "rejected" })).toContain(`href="${links.check}"`);
    expect(textOf(html([record], { reviewState: "rejected" }))).toContain("Check its official page");
  });
  // fix round 4 (ruling 4): the guide's own step for the grant's record, from the one function both read (recordStep)
  it("says what the guide says of a grant record that is not current, with its link or none", () => {
    const stale = row({ action: "Refresh the record from its source" });
    const gone = html([stale], { read: { source: "Grants.gov", kind: "gone", key: "grants_gov" } });
    expect(textOf(gone)).toContain("Grants.gov no longer lists this grant, so its record cannot be verified. Withdraw the application and tell the client.");
    expect(gone).toContain('href="#application-actions"');
    expect(gone).not.toContain(`href="${links.grant}"`);
    expect(textOf(gone)).not.toContain("Refresh the record from its source");
    const reading = html([stale], { read: { source: "Grants.gov", kind: "reading", at: null } });
    expect(textOf(reading)).toContain("The grant's record is being read again from Grants.gov by itself");
    expect(reading).not.toContain(`href="${links.grant}"`);
    const stopped = html([stale], { read: { source: "SAM.gov Assistance Listings", kind: "stopped", key: "sam_listings", since: null } });
    expect(stopped).toContain(`href="${links.sources}#source-sam_listings-heading"`);
    expect(textOf(stopped)).toContain("SAM.gov Assistance Listings has not been read yet");
    expect(textOf(stopped)).toContain("An owner or admin");
    // review-fix3.md m-4: staff, who cannot open the Sources page, get no link to it
    const staffSees = html([stale], { read: { source: "SAM.gov Assistance Listings", kind: "stopped", key: "sam_listings", since: null }, admin: false });
    expect(staffSees).not.toContain(links.sources);
    expect(textOf(staffSees)).toContain("Next: An owner or admin sees to the source on the Sources page");
    // none on hand (not being written, or a check waits or would answer differently): the finding's own link, to the grant's page
    expect(html([stale])).toContain(`href="${links.grant}"`);
  });
  it("gives staff a staff record's review with no link, as the guide does (review-fix3.md m-4)", () => {
    const record = row({ action: "Review this grant record" });
    expect(html([record], { admin: false })).not.toContain(links.review);
    expect(textOf(html([record], { admin: false }))).toContain("An owner or admin reviews it");
    expect(html([record], { admin: false, reviewState: "rejected" })).toContain(`href="${links.check}"`);
  });
  it("names an owner or admin where only they end the finding, as the guide does (fix round 4, rulings 2 and 3)", () => {
    expect(textOf(html([row({ kind: "review", action: "Review the official requirements" })]))).toContain("An owner or admin");
    const adjustable = row({ kind: "applicant_type", missing: "Who may apply is not recorded as a rule that must be met",
      action: "Ask an owner or admin to reject the rule marked Can be adjusted, then add it again as a rule that must be met, quoted from the official documents" });
    expect(html([adjustable])).toContain(`href="${links.requirements}"`);
    expect(textOf(html([adjustable]))).toContain("An owner or admin");
    // what anyone who reaches it ends names no one
    expect(textOf(html([row({ kind: "review", action: "Get the missing official documents and finish the review" })]))).not.toContain("An owner or admin");
  });
});
