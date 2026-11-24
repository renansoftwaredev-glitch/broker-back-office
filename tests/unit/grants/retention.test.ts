// Grant intelligence Task 4 (spec §4.3.2, R4): a document's keep-until is the latest date of every rule that applies, unknown while any
// event date is unknown, and never before the vault's own date. supabase/tests/grants_retention.test.sql pins the same cases against
// private.grant_keep_until, the SQL mirror.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appliesWords, assignmentScope, effectiveKeepUntil, GRANT_STAGES, keepView, type RetentionRow } from "@/lib/grants/retention";

describe("effectiveKeepUntil", () => {
  it("takes the latest date of all rules", () =>
    expect(effectiveKeepUntil([{ policyId: 1, periodMonths: 36, startsOn: "2026-01-01" }, { policyId: 2, periodMonths: 84, startsOn: "2026-06-01" }], null).until).toBe("2033-06-01"));
  it("is unknown while any event date is unknown", () =>
    expect(effectiveKeepUntil([{ policyId: 1, periodMonths: 36, startsOn: null }], "2027-01-01")).toEqual({ until: null, unknown: true, reasons: [1] }));
  it("never shortens the vault's own date", () =>
    expect(effectiveKeepUntil([{ policyId: 1, periodMonths: 1, startsOn: "2026-01-01" }], "2030-01-01").until).toBe("2030-01-01"));

  // the reasons and the month end, as Postgres's date + interval: also pinned in pgTAP
  it("names the rules that set the date, once each, and clamps to the month's last day", () => {
    expect(effectiveKeepUntil([{ policyId: 3, periodMonths: 1, startsOn: "2026-01-31" }, { policyId: 2, periodMonths: 1, startsOn: "2026-01-31" },
                               { policyId: 3, periodMonths: 1, startsOn: "2026-01-31" }], "2026-02-01"))
      .toEqual({ until: "2026-02-28", unknown: false, reasons: [2, 3] });
    expect(effectiveKeepUntil([{ policyId: 1, periodMonths: 12, startsOn: "2024-02-29" }], null)).toEqual({ until: "2025-02-28", unknown: false, reasons: [1] });
  });
  it("has no date and no reason with no rule and no vault date, and only the vault's when it is later", () => {
    expect(effectiveKeepUntil([], null)).toEqual({ until: null, unknown: false, reasons: [] });
    expect(effectiveKeepUntil([{ policyId: 1, periodMonths: 1, startsOn: "2026-01-01" }], "2030-01-01")).toEqual({ until: "2030-01-01", unknown: false, reasons: [] });
  });
});

// Task 12 (spec §10; rulings T12-c, T12-e): a document's keep-until in words, from grant_retention_documents' row
describe("keepView", () => {
  const policies = new Map([
    [1, { id: 1, name: "Federal award records", period_months: 36, starts_on_event: "final_financial_report" }],
    [2, { id: 2, name: "Customer contract", period_months: 7, starts_on_event: "contract_end" }],
  ]);
  const row: RetentionRow = {
    vault_document_id: 50, workspace_id: 31, company: "Test Co", file_name: "grant-evidence-1.pdf", kind: "business_plan", keep_until: null,
    unknown: false, deciding_policy_ids: [], policy_ids: [], legal_hold: false, in_use: false, due: false,
  };
  const dates = (id: number) => (id === 1 ? "2026-01-15" : null);

  it("never shows a default period: no rule is 'No retention rule assigned', and the document is kept", () =>
    expect(keepView(row, policies, dates)).toEqual({ keep: "No retention rule assigned", decidedBy: [], applies: [], state: { words: "Kept", tone: "success", detail: null } }));
  it("is unknown until the missing event dates are entered, naming each once", () => {
    expect(keepView({ ...row, unknown: true, deciding_policy_ids: [1], policy_ids: [1] }, policies, dates)).toMatchObject({
      keep: "Unknown until the final financial report date is entered", decidedBy: [], applies: ["Federal award records"],
    });
    expect(keepView({ ...row, unknown: true, deciding_policy_ids: [1, 2], policy_ids: [1, 2] }, policies, dates).keep).toBe(
      "Unknown until the final financial report and contract end dates are entered",
    );
    // fix round 1 (M7): the words follow in_use, so they never contradict the "Kept" chip
    expect(keepView({ ...row, unknown: true, in_use: true, policy_ids: [1] }, policies, dates)).toMatchObject({
      keep: "Unknown while its contact or deal is in use: the vault keeps a loan document until then", state: { words: "In use" },
    });
    expect(keepView({ ...row, unknown: true, policy_ids: [1] }, policies, dates)).toMatchObject({
      keep: "Unknown until the vault dates this loan document: it is kept until then", state: { words: "Kept" },
    });
  });
  it("gives the date with the policy that decided it and the date it counts from, and every policy that applies", () => {
    expect(keepView({ ...row, keep_until: "2029-01-15", deciding_policy_ids: [1], policy_ids: [1, 2] }, policies, dates)).toEqual({
      keep: "Keep until Jan 15, 2029",
      decidedBy: ["Federal award records: 36 months (3 years) from the final financial report date, Jan 15, 2026"],
      applies: ["Federal award records", "Customer contract"],
      state: { words: "Kept", tone: "success", detail: null },
    });
    expect(keepView({ ...row, keep_until: "2030-01-01", policy_ids: [2] }, policies, dates).decidedBy).toEqual(["the vault's own retention for this loan document"]);
  });
  it("says a legal hold, a document in use and one due for disposal", () => {
    const past = { ...row, keep_until: "2020-02-01", deciding_policy_ids: [2], policy_ids: [2] };
    expect(keepView({ ...past, due: true }, policies, dates).state.words).toBe("Due for disposal");
    expect(keepView({ ...past, legal_hold: true }, policies, dates).state).toMatchObject({ words: "Legal hold", detail: "Kept whatever the dates say until the hold is lifted." });
    expect(keepView({ ...past, in_use: true }, policies, dates).state.words).toBe("In use");
    expect(keepView(past, policies, dates).decidedBy).toEqual(["Customer contract: 7 months from the contract end date"]);
  });
});

// Task 23b (Task 20 review M-7): the Retention page reads stage policies and an application's own assignments as what they are
describe("stage policies and application assignments on the Retention page (M-7)", () => {
  it("offers the 13 stages the database's check lists, in its order", () => {
    const sql = readFileSync("supabase/migrations/20261124100015_grants_applications.sql", "utf8");
    const list = /applies_stage text check \(applies_stage in \(([^)]*)\)\)/.exec(sql)![1]!.match(/'([a-z_]+)'/g)!.map((q) => q.slice(1, -1));
    expect(GRANT_STAGES).toEqual(list);
    expect(GRANT_STAGES).toHaveLength(13);
  });

  it("says what a rule applies to: every document, one kind, or the applications that reached a stage", () => {
    expect(appliesWords({ applies_to: "all", applies_kind: null, applies_stage: null })).toBe("All grant documents");
    expect(appliesWords({ applies_to: "kind", applies_kind: "award_notice", applies_stage: null })).toBe("Award notice only");
    expect(appliesWords({ applies_to: "stage", applies_kind: null, applies_stage: "awarded" })).toBe("Applications that reached Awarded");
    expect(appliesWords({ applies_to: "stage", applies_kind: null, applies_stage: "client_information_needed" })).toBe("Applications that reached Client information needed");
  });

  it("names an application's assignment by its grant, apart from the workspace's own", () => {
    expect(assignmentScope(null, null)).toBe("Every document");
    expect(assignmentScope("plan.pdf", null)).toBe("plan.pdf");
    expect(assignmentScope(null, "Rural Business Grant")).toBe("Application: Rural Business Grant · Every document");
    expect(assignmentScope("plan.pdf", "Rural Business Grant")).toBe("Application: Rural Business Grant · plan.pdf");
  });
});

