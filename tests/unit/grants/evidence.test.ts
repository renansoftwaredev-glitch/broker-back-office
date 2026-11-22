// Grant intelligence Task 10 (spec §9.3; rulings T10-b, T10-h): the evidence library's rows. Grouped by state, the current facts first; an
// edit's old row is Replaced and a rejected one Rejected, both in the history; each row says where the fact came from and who confirmed
// and who rejected it.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { FactRecord } from "@/lib/grants/data";
import { citableFacts, DISPOSED_QUOTE, evidenceFilter, evidenceGone, evidenceGroups, factViews, filterGroups, usableFacts } from "@/lib/grants/evidence";

const S1 = "44444444-4444-4444-4444-444444444444";
const fact = (over: Partial<FactRecord> & Pick<FactRecord, "id">): FactRecord => ({
  field_key: "state", value: "TX", state: "unconfirmed", created_at: "2026-11-14T15:00:00Z", valid_until: null, supersedes_id: null,
  claim: "State: TX", source: "staff_entry", document_id: null, location: null, quote: null, extraction_confidence: null,
  confirmed_by: null, confirmed_at: null, confirm_note: null, rejected_by: null, rejected_at: null, reject_note: null, created_by: S1,
  ...over,
});
const options = {
  documents: new Map([[70, "grant-evidence-1.pdf"]]), emails: new Map([[S1, "s1@example.com"]]), timeZone: "America/Chicago", archived: false, today: "2026-11-14",
};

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
    checks: [], actions: ["confirm", "edit", "reject"], form: { "employees.count": "12", "employees.basis": "payroll" },
  });
  expect(views.get(2)).toMatchObject({
    value: "Dallas", claim: null, source: "Edited by s1@example.com on Nov 14, 2026", checks: ["Confirmed by s1@example.com on Nov 14, 2026: the lease"],
    actions: ["edit", "reject"],
  });
  expect(views.get(1)).toMatchObject({ state: "superseded", source: "Entered by staff: s1@example.com on Nov 14, 2026", actions: [] });
  expect(views.get(4)).toMatchObject({ checks: ["Rejected by a former team member on Nov 14, 2026"], actions: [] });
  expect(views.get(5)).toMatchObject({ title: "Other fact", value: null, claim: "Serves three counties.", form: null, source: expect.stringMatching(/^Stated by the client/) });
  expect(views.get(6)).toMatchObject({ actions: ["edit"] });
  // an archived workspace's facts can be read, not changed
  expect(factViews(facts, { ...options, archived: true }).flatMap((v) => v.actions)).toEqual([]);
});

test("T10-h: a fact confirmed and then rejected shows both, the confirmation and the rejection", () => {
  const [view] = factViews(
    [fact({ id: 7, state: "rejected", confirmed_by: S1, confirmed_at: "2026-11-13T16:00:00Z", confirm_note: "the registry", rejected_by: S1, rejected_at: "2026-11-14T16:00:00Z", reject_note: "they moved" })],
    options,
  );
  expect(view!.checks).toEqual(["Confirmed by s1@example.com on Nov 13, 2026: the registry", "Rejected by s1@example.com on Nov 14, 2026: they moved"]);
});

test("T10-h: a fact past its last day is expired, as the profile reads it; an expired one goes to the history once its key has a current fact", () => {
  const groups = evidenceGroups(
    factViews(
      [
        fact({ id: 1, field_key: "annual_revenue", value: { cents: 100, fiscal_year: 2024 }, valid_until: "2025-12-31", state: "confirmed", confirmed_by: S1, confirmed_at: "2026-01-02T00:00:00Z", confirm_note: "x" }),
        fact({ id: 2, field_key: "employees", value: { count: 3, basis: "now" }, valid_until: "2026-11-14" }), // its last day: it holds
        fact({ id: 3, field_key: "registrations", value: {}, state: "expired" }),
        fact({ id: 4, field_key: "registrations", value: { sam_gov: { yes: true, expires_on: null } } }),
      ],
      options,
    ),
  );
  expect(groups.expired.map((v) => [v.id, v.state, v.actions])).toEqual([[1, "expired", ["edit"]]]);
  expect(groups.toConfirm.map((v) => v.id)).toEqual([2, 4]);
  expect(groups.history.map((v) => [v.id, v.state, v.actions])).toEqual([[3, "expired", []]]);
});

test("T10-h: a fact whose value its key refuses is not offered for confirming, only for editing or rejecting", () => {
  const [view] = factViews([fact({ id: 8, field_key: "state", value: "Texas", claim: "Based in Texas" })], options);
  expect(view).toMatchObject({ value: "Not a valid value", claim: "Based in Texas", actions: ["edit", "reject"], form: {} });
});

// Task 11 (spec §9.3, §10; ruling T11-g): the library filtered to one document (its row's "N facts found" link) or to one source. The parts
// are worked out from every fact first, so an edit's old row stays Replaced whatever the filter shows.
test("the filters: ?document= keeps the facts of that document and their edits; ?source= keeps one source; anything else is no filter", () => {
  expect(evidenceFilter({ document: "70", source: "document" })).toEqual({ document: 70, source: "document" });
  expect(evidenceFilter({ document: "-1", source: "nonsense" })).toEqual({ document: null, source: null });
  expect(evidenceFilter({ document: ["70", "71"], source: undefined })).toEqual({ document: null, source: null });
  expect(evidenceFilter({ document: "7.5" })).toEqual({ document: null, source: null });
  expect(evidenceFilter({})).toEqual({ document: null, source: null });

  const edited = [...facts, fact({ id: 7, field_key: "employees", value: { count: 13, basis: "payroll" }, supersedes_id: 3, document_id: 70, location: "page 3", quote: "We employ <b>12</b> people." })];
  const groups = evidenceGroups(factViews(edited, options));
  const byDocument = filterGroups(groups, { document: 70, source: null });
  expect([byDocument.toConfirm.map((v) => v.id), byDocument.history.map((v) => [v.id, v.state])]).toEqual([[7], [[3, "superseded"]]]);
  expect(filterGroups(groups, { document: 71, source: null }).toConfirm).toEqual([]);
  const stated = filterGroups(groups, { document: null, source: "client_statement" });
  expect([stated.toConfirm.map((v) => v.id), stated.confirmed, stated.history]).toEqual([[5], [], []]);
  expect(filterGroups(groups, { document: null, source: null })).toEqual(groups);
});

// Phase 3 Task 29 (spec §4.7, foundation check D2): evidence gone. One case table, carried inline by supabase/tests/grants_p3_briefs.test.sql,
// which runs private.grant_fact_evidence_gone over the same cases: the two rules answer alike.
type GoneCase = { name: string; document_id: number | null; quote: string | null; gone: boolean };
const goneCases = JSON.parse(
  readFileSync("supabase/tests/grants_p3_briefs.test.sql", "utf8").match(/\$evidence_cases\$([\s\S]*?)\$evidence_cases\$/)?.[1] ?? "[]",
) as GoneCase[];

test("evidence gone: a fact with a document and the disposal marker, and nothing else (the shared case table)", () => {
  expect(DISPOSED_QUOTE).toBe("[document disposed]");
  expect(goneCases.length).toBeGreaterThanOrEqual(6);
  expect(goneCases.filter((c) => c.gone).length).toBeGreaterThan(0);
  expect(goneCases.map((c) => c.name)).toEqual(expect.arrayContaining([
    "a document fact whose document was disposed of", "a document fact with its quote", "no document, and the marker typed as the quote",
  ]));
  for (const c of goneCases) expect(evidenceGone(c), c.name).toBe(c.gone);
});

test("usableFacts: confirmed and unexpired facts whose evidence is there; a confirmed one whose document went is returned apart", () => {
  const confirmed = { state: "confirmed" as const, confirmed_by: S1, confirmed_at: "2026-11-14T16:00:00Z", confirm_note: "seen" };
  const list = [
    fact({ id: 1, ...confirmed }),
    fact({ id: 2 }), // unconfirmed
    fact({ id: 3, state: "rejected", rejected_by: S1, rejected_at: "2026-11-14T17:00:00Z" }),
    fact({ id: 4, ...confirmed, valid_until: "2026-11-13" }), // past its last day
    fact({ id: 5, state: "expired" }),
    fact({ id: 6, ...confirmed, source: "document", document_id: 70, location: "page 3", quote: DISPOSED_QUOTE }),
    fact({ id: 7, ...confirmed, valid_until: "2026-11-14" }), // its last day: it holds
    fact({ id: 8, source: "document", document_id: 70, location: "page 3", quote: DISPOSED_QUOTE }), // unconfirmed: in neither
    fact({ id: 9, ...confirmed, source: "document", document_id: 70, location: "page 3", quote: "We employ 12 people." }),
  ];
  const { usable, evidenceGone: gone } = usableFacts(list, "2026-11-14");
  expect(usable.map((f) => f.id)).toEqual([1, 7, 9]);
  expect(gone.map((f) => f.id)).toEqual([6]);
  expect(usable[0]).toBe(list[0]); // the rows given, not copies
});

// Task 42d fix round 1 (I-4, ruling T42b-b): what a verified fact may cite, for the brief (briefFacts) and the Strategy page's "Add a statement"
// options alike, as grant_claim_valid holds it: a usable fact that is its key's newest (knownFacts), and a staff judgement (no key)
test("citableFacts: a key's newest usable fact only, never an older value or one a newer fact that lost its document displaced", () => {
  const confirmed = { state: "confirmed" as const, confirmed_by: S1, confirmed_at: "2026-11-14T16:00:00Z", confirm_note: "seen" };
  const list = [
    fact({ id: 1, ...confirmed, field_key: "employees", value: { count: 12, basis: "employees" }, claim: "12 employees", created_at: "2026-11-01T00:00:00Z" }),
    fact({ id: 2, ...confirmed, field_key: "employees", value: { count: 15, basis: "employees" }, claim: "15 employees", created_at: "2026-11-05T00:00:00Z" }),
    fact({ id: 3, ...confirmed, created_at: "2026-11-01T00:00:00Z" }), // state TX, older
    fact({ id: 4, ...confirmed, value: "OK", claim: "State: OK", source: "document", document_id: 70, location: "page 3", quote: DISPOSED_QUOTE, created_at: "2026-11-05T00:00:00Z" }),
    fact({ id: 5, ...confirmed, field_key: null, value: { outcome: "met" }, claim: "A staff judgement" }),
  ];
  expect(citableFacts(list, "2026-11-14").map((f) => f.id)).toEqual([2, 5]);
});

test("usableFacts: a confirmed fact replaced by an edit is not usable, and its edit is (task-31-carries.md note 3)", () => {
  const confirmed = { state: "confirmed" as const, confirmed_by: S1, confirmed_at: "2026-11-14T16:00:00Z", confirm_note: "seen" };
  const list = [
    fact({ id: 1, ...confirmed }), // replaced by 2: the edit leaves this row as it was, confirmed
    fact({ id: 2, ...confirmed, supersedes_id: 1, value: "OK", claim: "State: OK" }),
    fact({ id: 3, ...confirmed, source: "document", document_id: 70, location: "page 3", quote: DISPOSED_QUOTE }), // replaced by 4: in neither
    fact({ id: 4, ...confirmed, supersedes_id: 3, document_id: 70, quote: "We are in Oklahoma." }),
  ];
  const { usable, evidenceGone: gone } = usableFacts(list, "2026-11-14");
  expect(usable.map((f) => f.id)).toEqual([2, 4]);
  expect(gone).toEqual([]);
});
