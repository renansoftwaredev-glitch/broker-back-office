// Grant intelligence Task 10 (spec §9.3; ruling T10-b): the evidence library's rows. Grouped by state, the current facts first; an edit's
// old row is Replaced and a rejected one Rejected, both in the history; each row says where the fact came from and who confirmed it.
import { expect, test } from "vitest";
import type { FactRecord } from "@/lib/grants/data";
import { evidenceGroups, factViews } from "@/lib/grants/evidence";

const S1 = "44444444-4444-4444-4444-444444444444";
const fact = (over: Partial<FactRecord> & Pick<FactRecord, "id">): FactRecord => ({
  field_key: "state", value: "TX", state: "unconfirmed", created_at: "2026-11-14T15:00:00Z", valid_until: null, supersedes_id: null,
  claim: "State: TX", source: "staff_entry", document_id: null, location: null, quote: null, extraction_confidence: null,
  confirmed_by: null, confirmed_at: null, confirm_note: null, rejected_by: null, rejected_at: null, reject_note: null, created_by: S1,
  ...over,
});
const options = { documents: new Map([[70, "grant-evidence-1.pdf"]]), emails: new Map([[S1, "s1@example.com"]]), timeZone: "America/Chicago", archived: false };

const facts = [
  fact({ id: 1, field_key: "city", value: "Austin", claim: "City: Austin" }),
  fact({ id: 2, field_key: "city", value: "Dallas", claim: "City: Dallas", state: "confirmed", supersedes_id: 1, confirmed_by: S1, confirmed_at: "2026-11-14T16:00:00Z", confirm_note: "the lease" }),
  fact({
    id: 3, field_key: "employees", value: { count: 12, basis: "payroll" }, claim: "The company had 12 employees on its 2025 payroll.", source: "document", document_id: 70,
    location: "page 3", quote: "We employ <b>12</b> people.", extraction_confidence: 0.82, created_by: null,
  }),
  fact({ id: 4, field_key: "naics", value: "5415", claim: "NAICS code: 5415", state: "rejected", rejected_by: "gone", rejected_at: "2026-11-14T17:00:00Z" }),
  fact({ id: 5, field_key: null, value: null, claim: "Serves three counties.", source: "client_statement" }),
  fact({ id: 6, field_key: "annual_revenue", value: { cents: 100, fiscal_year: 2020 }, state: "expired", claim: "Annual revenue: $1.00 in fiscal year 2020" }),
];

test("grouped by state, current first; the replaced and the rejected rows stay, in the history", () => {
  const groups = evidenceGroups(factViews(facts, options));
  expect(groups.toConfirm.map((v) => v.id)).toEqual([3, 5]); // the catalogue's order, then free claims
  expect(groups.confirmed.map((v) => v.id)).toEqual([2]);
  expect(groups.expired.map((v) => v.id)).toEqual([6]);
  expect(groups.history.map((v) => [v.id, v.state])).toEqual([[4, "rejected"], [1, "superseded"]]);
});

test("each row: value and claim, the source with the document, page and quote, who confirmed it with the note, and what may be done", () => {
  const views = new Map(factViews(facts, options).map((v) => [v.id, v]));
  expect(views.get(3)).toMatchObject({
    title: "Employees", step: "Financial and operational", value: "12 (payroll)", claim: "The company had 12 employees on its 2025 payroll.",
    source: "Read from grant-evidence-1.pdf, page 3", quote: "We employ <b>12</b> people.", confidence: "Extraction confidence 82%",
    checked: null, actions: ["confirm", "edit", "reject"], form: { "employees.count": "12", "employees.basis": "payroll" },
  });
  expect(views.get(2)).toMatchObject({
    value: "Dallas", claim: null, source: "Edited by s1@example.com on Nov 14, 2026", checked: "Confirmed by s1@example.com on Nov 14, 2026", note: "the lease",
    actions: ["edit", "reject"],
  });
  expect(views.get(1)).toMatchObject({ state: "superseded", source: "Entered by staff: s1@example.com on Nov 14, 2026", actions: [] });
  expect(views.get(4)).toMatchObject({ checked: "Rejected by a former team member on Nov 14, 2026", actions: [] });
  expect(views.get(5)).toMatchObject({ title: "Other fact", value: null, claim: "Serves three counties.", form: null, source: expect.stringMatching(/^Stated by the client/) });
  expect(views.get(6)).toMatchObject({ actions: ["edit"] });
  // an archived workspace's facts can be read, not changed
  expect(factViews(facts, { ...options, archived: true }).flatMap((v) => v.actions)).toEqual([]);
});
