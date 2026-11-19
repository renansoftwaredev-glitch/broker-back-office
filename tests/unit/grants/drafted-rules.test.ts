// Phase 3 Task 26b (spec §8.3 step 4, §15.2; task-25-review.md §4 a): the requirement review and the Review page read the agency's drafted
// rules (origin document_extract) beside its staff rules, each drafted one with the document, page and note its row carries. A fake client
// records every filter the loaders send, so the test sees the origin and agency filters without a database.
import { describe, expect, it } from "vitest";

type Call = { table: string; method: string; args: unknown[] };

function fakeClient(results: Record<string, unknown>) {
  const calls: Call[] = [];
  const chain = (name: string): unknown =>
    new Proxy(() => undefined, {
      get: (_, prop) => {
        if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data: results[name] ?? [], error: null });
        return (...args: unknown[]) => (calls.push({ table: name, method: String(prop), args }), chain(name));
      },
      apply: () => chain(name),
    });
  return { calls, client: { from: (table: string) => chain(table), rpc: (fn: string) => chain(fn) } };
}

const STAFF = {
  id: 1, kind: "location", rule: { states: ["TX"], basis: "state" }, requirement_text: "Applicants must be located in Texas.", citation_url: "https://example.org/g",
  citation_section: "Eligibility", severity: "hard", origin: "staff", review_state: "pending", review_note: null, approved_hash: null, statement: null,
};
const DRAFTED = {
  id: 2, kind: "applicant_type", rule: { codes: ["23"] }, requirement_text: "Only small businesses may apply.", citation_url: "https://example.org/g/nofo.pdf",
  citation_section: "Section C. Eligibility, page 3", severity: "hard", origin: "document_extract", review_state: "pending",
  review_note: "The funder research changed. Check this rule again.", approved_hash: null,
  statement: { page: 3, section: { item: { title: "TEST DATA: Program solicitation" } } },
};
const grantOf = { title: "A grant", content_hash: "h1", review_state: "approved", data_origin: "fixture" };

// the rule reads: the table's select, eq and in filters, in the order they were sent
const ruleFilters = (calls: Call[]) => calls.filter((c) => c.table === "grant_requirements" && (c.method === "eq" || c.method === "in")).map((c) => [c.method, ...c.args]);

describe("the requirement review reads drafted rules beside staff rules (Task 26b item 1)", () => {
  it("loadRequirementReview asks for the agency's staff and drafted rules and gives each drafted one its document and page", async () => {
    const { loadRequirementReview } = await import("@/lib/grants/data");
    const record = { id: 9, record_type: "opportunity", assistance_listings: [], content_hash: "h1" };
    const { calls, client } = fakeClient({ grant_opportunities: record, grant_requirement_reviews: null, grant_requirements: [STAFF, DRAFTED], grant_applications: [] });
    const data = await loadRequirementReview(client as never, 9, { agencyId: 7, clientId: 3 });
    // loadGrant's read (public and this agency's, not rejected) first, then the review's: this agency's staff and drafted rules only
    expect(ruleFilters(calls).slice(-3)).toEqual([["eq", "opportunity_id", 9], ["eq", "owner_agency_id", 7], ["in", "origin", ["staff", "document_extract"]]]);
    expect(data?.rules).toEqual([
      expect.objectContaining({ id: 1, origin: "staff", drafted: null }),
      expect.objectContaining({
        id: 2, origin: "document_extract", review_note: "The funder research changed. Check this rule again.",
        citation_url: "https://example.org/g/nofo.pdf", drafted: { title: "TEST DATA: Program solicitation", page: 3 },
      }),
    ]);
  });

  it("loadReviewQueue lists the agency's waiting drafted rules with the staff rules, each with its document and page", async () => {
    const { loadReviewQueue } = await import("@/lib/grants/data");
    const rules = [STAFF, DRAFTED, { ...DRAFTED, id: 3, review_state: "approved", approved_hash: "h1" }].map((q) => ({ ...q, opportunity_id: 9, grant_opportunities: grantOf }));
    const { calls, client } = fakeClient({ grant_requirements: rules });
    const queue = await loadReviewQueue(client as never, 7, 3);
    expect(ruleFilters(calls)).toEqual([["eq", "owner_agency_id", 7], ["in", "origin", ["staff", "document_extract"]], ["in", "review_state", ["pending", "approved"]]]);
    // rule 3 is approved for this version: it waits for nothing
    expect(queue.rules).toEqual([
      expect.objectContaining({ id: 1, origin: "staff", drafted: null, title: "A grant" }),
      expect.objectContaining({ id: 2, origin: "document_extract", drafted: { title: "TEST DATA: Program solicitation", page: 3 }, title: "A grant", data_origin: "fixture" }),
    ]);
  });
});
