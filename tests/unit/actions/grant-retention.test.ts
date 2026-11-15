// Grant intelligence Task 12 (spec §4.3.2, §8; rulings T12-a, T12-b, T12-c): the Retention page's actions against the fake database. Each
// checks the grant desk on the plan and an owner or admin of the client's agency in code before it calls the database (which still refuses
// anyone else with GR004), and its input at the boundary: a basis, a date to count from and a kind from their lists, months a whole number
// from 1 to 1200 (the table's check), a real day for an event date, and a note for a disposal. Every refusal is said in the house words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { ADMIN_ONLY, CODE_MESSAGES } from "@/lib/actions/common";
import { assignRetention, confirmDisposal, saveRetentionPolicy } from "@/lib/actions/grant-retention";
import { failure, fake } from "./fake-supabase";

const rpcs = () => fake.calls.filter((c) => c.key.startsWith("rpc.grant_")).map((c) => c.key);
const policy = {
  client_id: 7,
  policy_id: null,
  name: " Federal award records ",
  basis: "federal",
  citation: "2 CFR 200.334",
  citation_url: "",
  period_months: "36",
  starts_on_event: "final_financial_report",
  applies_kind: null,
  active: true,
} as const;
const assignment = { workspace_id: 31, policy_id: 5, vault_document_id: null, event_date: "", on: true } as const;
const NOTE = "Contract ended in 2020; the funder's period is over.";

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_members.select", { role: "admin" });
  fake.ok("grant_workspaces.select", { client_id: 7 });
  fake.ok("vault_documents.select", { client_id: 7 });
  fake.ok("rpc.grant_retention_policy_save", 5);
  fake.ok("rpc.grant_retention_assign", null);
  fake.ok("rpc.grant_dispose_confirm", null);
});

test("saveRetentionPolicy saves a rule of the client's agency: trimmed, a blank link is none, all documents when no kind", async () => {
  expect(await saveRetentionPolicy(policy)).toEqual({ ok: true, data: { policy_id: 5 } });
  expect(fake.one("rpc.grant_retention_policy_save").payload).toEqual({
    p_agency_id: 1, p_policy_id: null, p_name: "Federal award records", p_basis: "federal", p_citation: "2 CFR 200.334", p_citation_url: null,
    p_period_months: 36, p_starts_on_event: "final_financial_report", p_applies_to: "all", p_applies_kind: null, p_applies_stage: null, p_active: true,
  });
  fake.calls = [];
  await saveRetentionPolicy({ ...policy, policy_id: 5, applies_kind: "award_notice", active: false, citation_url: "https://www.ecfr.gov/x" });
  expect(fake.one("rpc.grant_retention_policy_save").payload).toMatchObject({ p_policy_id: 5, p_applies_to: "kind", p_applies_kind: "award_notice", p_applies_stage: null, p_active: false, p_citation_url: "https://www.ecfr.gov/x" });
});

test("Task 23b (M-7): a stage policy is saved as one, with its stage, and never as all documents", async () => {
  expect(await saveRetentionPolicy({ ...policy, applies_stage: "awarded" })).toEqual({ ok: true, data: { policy_id: 5 } });
  expect(fake.one("rpc.grant_retention_policy_save").payload).toMatchObject({ p_applies_to: "stage", p_applies_kind: null, p_applies_stage: "awarded" });
  const refused = async (over: Record<string, unknown>) => ((await saveRetentionPolicy({ ...policy, ...over } as never)) as { fieldErrors?: Record<string, string> }).fieldErrors;
  fake.calls = [];
  expect(await refused({ applies_stage: "funded" })).toEqual({ applies_stage: "Choose the stage the applications reached" });
  expect(await refused({ applies_stage: "awarded", applies_kind: "award_notice" })).toEqual({ applies_kind: "Choose one kind of document or one stage, not both" });
  expect(fake.calls).toEqual([]);
});

test("Task 23b (M-7): an application's assignment is changed and removed as that application's, never the workspace's", async () => {
  await assignRetention({ ...assignment, application_id: 44, event_date: "2027-01-31" });
  expect(fake.one("rpc.grant_retention_assign").payload).toEqual({
    p_workspace_id: 31, p_policy_id: 5, p_vault_document_id: null, p_event_date: "2027-01-31", p_on: true, p_application_id: 44,
  });
  fake.calls = [];
  await assignRetention(assignment);
  expect(fake.one("rpc.grant_retention_assign").payload).toMatchObject({ p_application_id: null });
});

test("T12-a: a rule's input is checked before any call: kind, months, the date it counts from, the link", async () => {
  const refused = async (over: Record<string, unknown>) => ((await saveRetentionPolicy({ ...policy, ...over } as never)) as { fieldErrors?: Record<string, string> }).fieldErrors;
  expect(await refused({ basis: "custom" })).toEqual({ basis: "Choose where the rule comes from" });
  expect(await refused({ starts_on_event: "forever" })).toEqual({ starts_on_event: "Choose the date the rule counts from" });
  expect(await refused({ applies_kind: "scrapbook" })).toEqual({ applies_kind: "Choose which documents the rule applies to" });
  for (const months of ["", "0", "-3", "1.5", "1201", "36 months", "99999"]) {
    expect(await refused({ period_months: months })).toEqual({ period_months: months === "" ? "Enter how many months to keep the documents" : "Enter a whole number of months from 1 to 1200" });
  }
  expect(await refused({ period_months: "1200" })).toBeUndefined();
  expect(await refused({ citation_url: "http://example.com" })).toEqual({ citation_url: "Use a web address that starts with https://" });
  expect(await refused({ name: "  " })).toEqual({ name: "Name the rule" });
  expect(await refused({ active: "yes" })).toEqual({ active: "Choose whether the rule is on" });
  fake.calls = [];
  await refused({ basis: "custom" });
  expect(fake.calls).toEqual([]);
});

test("T12-a: staff, and a plan without the grant desk, are refused in code before the database is called", async () => {
  fake.ok("agency_members.select", { role: "staff" });
  expect(await saveRetentionPolicy(policy)).toEqual({ ok: false, error: ADMIN_ONLY });
  expect(await assignRetention(assignment)).toEqual({ ok: false, error: ADMIN_ONLY });
  expect(await confirmDisposal({ document_id: 50, note: NOTE })).toEqual({ ok: false, error: ADMIN_ONLY });
  fake.ok("agency_members.select", { role: "owner" });
  fake.ok("rpc.client_entitlements", [{ client_id: 7, all_modules: false, modules: [], usage: {} }]);
  for (const result of [await saveRetentionPolicy(policy), await assignRetention(assignment), await confirmDisposal({ document_id: 50, note: NOTE })]) {
    expect(result).toEqual({ ok: false, error: CODE_MESSAGES.PL001 });
  }
  expect(rpcs()).toEqual([]);
});

test("the database stays the authority: its GR004 and a rule of another agency read in the house words", async () => {
  fake.fail("rpc.grant_retention_policy_save", failure("GR004"));
  expect(await saveRetentionPolicy(policy)).toEqual({ ok: false, error: CODE_MESSAGES.GR004 });
  fake.fail("rpc.grant_retention_policy_save", failure("42501", "policy not found"));
  expect(await saveRetentionPolicy({ ...policy, policy_id: 99 })).toEqual({ ok: false, error: "This retention rule was not found. Open Retention again." });
  fake.fail("rpc.grant_retention_policy_save", failure("23514"));
  expect(await saveRetentionPolicy(policy)).toEqual({ ok: false, error: "Could not save the retention rule. Please try again." });
});

test("assignRetention applies a rule to a workspace or one document, enters its event date (T12-b) and removes it", async () => {
  expect(await assignRetention(assignment)).toEqual({ ok: true, data: { workspace_id: 31 } });
  expect(fake.one("rpc.grant_retention_assign").payload).toEqual({ p_workspace_id: 31, p_policy_id: 5, p_vault_document_id: null, p_event_date: null, p_on: true, p_application_id: null });
  fake.calls = [];
  await assignRetention({ ...assignment, vault_document_id: 50, event_date: " 2026-01-15 " });
  expect(fake.one("rpc.grant_retention_assign").payload).toEqual({ p_workspace_id: 31, p_policy_id: 5, p_vault_document_id: 50, p_event_date: "2026-01-15", p_on: true, p_application_id: null });
  fake.calls = [];
  await assignRetention({ ...assignment, on: false });
  expect((fake.one("rpc.grant_retention_assign").payload as { p_on: boolean }).p_on).toBe(false);
});

test("T12-a: an assignment's input is checked first; the database's not-found refusals each read in their own words", async () => {
  const refused = async (over: Record<string, unknown>) => ((await assignRetention({ ...assignment, ...over } as never)) as { fieldErrors?: Record<string, string> }).fieldErrors;
  expect(await refused({ workspace_id: 0 })).toEqual({ workspace_id: "Choose a customer" });
  expect(await refused({ policy_id: null })).toEqual({ policy_id: "Choose a rule" });
  expect(await refused({ event_date: "2026-02-30" })).toEqual({ event_date: "Use a date" });
  expect(await refused({ event_date: "2300-01-01" })).toEqual({ event_date: "Use a date before 2200" });
  expect(Object.keys((await refused({ on: "true" })) ?? {})).toEqual(["on"]);
  expect(rpcs()).toEqual([]);
  fake.ok("grant_workspaces.select", null);
  expect(await assignRetention(assignment)).toEqual({ ok: false, error: "This grant workspace was not found. Open Retention again." });
  fake.ok("grant_workspaces.select", { client_id: 7 });
  // fix wave C: each by its code, never by its text
  fake.fail("rpc.grant_retention_assign", failure("GR025", "any text"));
  expect(await assignRetention(assignment)).toEqual({ ok: false, error: "This retention rule was not found. Open Retention again." });
  fake.fail("rpc.grant_retention_assign", failure("GR026", "any text"));
  expect(await assignRetention(assignment)).toEqual({ ok: false, error: "This document was not found. Open Retention again." });
  fake.fail("rpc.grant_retention_assign", failure("GR027", "any text"));
  expect(await assignRetention(assignment)).toEqual({ ok: false, error: "This grant application was not found. Open Retention again." });
  fake.fail("rpc.grant_retention_assign", failure("42501", "policy not found"));
  expect(await assignRetention(assignment)).toEqual({ ok: false, error: "This grant workspace was not found. Open Retention again." });
});

test("T12-c: confirmDisposal needs a note, checked before any call; then grant_dispose_confirm with it", async () => {
  for (const note of ["", "   "]) expect(await confirmDisposal({ document_id: 50, note })).toMatchObject({ ok: false, fieldErrors: { note: "Say why it can be disposed of" } });
  expect(await confirmDisposal({ document_id: 50, note: "x".repeat(501) })).toMatchObject({ ok: false, fieldErrors: { note: "Use 500 characters or fewer" } });
  expect(fake.calls).toEqual([]);
  expect(await confirmDisposal({ document_id: 50, note: ` ${NOTE} ` })).toEqual({ ok: true, data: { document_id: 50 } });
  expect(fake.one("rpc.grant_dispose_confirm").payload).toEqual({ p_document_id: 50, p_note: NOTE });
});

test("a disposal the database refuses says why, never its text", async () => {
  fake.ok("vault_documents.select", null);
  expect(await confirmDisposal({ document_id: 50, note: NOTE })).toEqual({ ok: false, error: "This document was not found. Open Retention again." });
  fake.ok("vault_documents.select", { client_id: 7 });
  fake.fail("rpc.grant_dispose_confirm", failure("GR003"));
  expect(await confirmDisposal({ document_id: 50, note: NOTE })).toEqual({
    ok: false, error: "This document must still be kept: a legal hold, a later keep-until date or its use keeps it. Open Retention again to see why.",
  });
  fake.fail("rpc.grant_dispose_confirm", failure("GR022", "any text")); // fix wave C: by code, never by text
  expect(await confirmDisposal({ document_id: 50, note: "SSN 123-45-6789" })).toMatchObject({ ok: false, fieldErrors: { note: "Say why in up to 500 characters, with no ID or card number." } });
  fake.fail("rpc.grant_dispose_confirm", failure("22023", "Say why it can be disposed of, in up to 500 characters and with no ID or card number."));
  expect(await confirmDisposal({ document_id: 50, note: NOTE })).toEqual({ ok: false, error: "This document is not waiting for disposal. Open Retention again." });
  fake.fail("rpc.grant_dispose_confirm", failure("42501", "document not found"));
  expect(await confirmDisposal({ document_id: 50, note: NOTE })).toEqual({ ok: false, error: "This document was not found. Open Retention again." });
  fake.fail("rpc.grant_dispose_confirm", failure("GR004"));
  expect(await confirmDisposal({ document_id: 50, note: NOTE })).toEqual({ ok: false, error: CODE_MESSAGES.GR004 });
});
