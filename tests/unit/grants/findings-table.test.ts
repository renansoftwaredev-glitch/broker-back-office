// Phase 5 bridge B6, fix round 3 (review-fix2.md m3, I2): what the application page's findings table says beside a judgement the facts changed under, and
// where it links a staff record's review. The real table, rendered on the server.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type CitedFact, FindingsTable, type FindingRow } from "@/components/grants/findings-table";
import { textOf } from "../actions/fake-supabase";

const links = { workspace: "/clients/7/grants/customers/3", requirements: "/clients/7/grants/9/requirements", grant: "/clients/7/grants/9", review: "/clients/7/grants/review",
  check: "/clients/7/grants/programs/grant/9" };
const row = (o: Partial<FindingRow>): FindingRow => ({ id: 1, requirement_id: null, kind: "source", outcome: "unknown", severity: "hard", requirement_text: "The grant's record is current and verified",
  citation_url: "https://grants.gov/x", citation_section: "Record status", fact_id: null, explanation: "This record is not verified", missing: null, action: null, ...o });
const html = (findings: FindingRow[], o: { facts?: Map<number, CitedFact>; reviewState?: string | null } = {}) =>
  renderToStaticMarkup(createElement(FindingsTable, { findings, facts: o.facts ?? new Map(), checkedStates: new Map(), links, reviewState: o.reviewState ?? null }));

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
});
