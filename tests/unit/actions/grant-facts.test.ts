// Grant intelligence Task 10 (spec §9.2, §9.3; ruling T10-a): the fact actions. Every answer is checked against its key's schema before
// anything is read or written; only changed answers write (a new key is added as a staff entry, a changed one is edited, which supersedes
// the saved row); Confirmed without a note is refused before any write; every database refusal is said in the house words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { confirmFact, editFact, rejectFact, saveWizardStep } from "@/lib/actions/grant-facts";
import { failure, fake } from "./fake-supabase";

const WORKSPACE = { id: 31, client_id: 7, status: "active", clients: { timezone: "America/Chicago" } };
const saved = (id: number, field_key: string, value: unknown, state = "unconfirmed") => ({
  id, field_key, value, state, created_at: `2026-11-1${id}T10:00:00Z`, valid_until: null, supersedes_id: null,
});
const writes = () => fake.calls.filter((c) => c.key.startsWith("rpc.grant_fact")).map((c) => c.key);

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_workspaces.select", WORKSPACE);
  fake.ok("grant_facts.select", [saved(1, "legal_name", "Test Co"), saved(2, "state", "TX", "confirmed")]);
  fake.ok("rpc.grant_fact_add", 50);
  fake.ok("rpc.grant_fact_edit", 51);
});

test("only the changed answers write: a new key as an unconfirmed staff entry; unchanged ones write nothing", async () => {
  const result = await saveWizardStep({
    workspace_id: 31,
    step: "organization",
    answers: { legal_name: { value: " Test Co " }, state: { value: "TX" }, city: { value: "Austin" }, naics: { value: null } },
  });
  expect(result).toEqual({ ok: true, data: { saved: 1 } });
  expect(writes()).toEqual(["rpc.grant_fact_add"]);
  expect(fake.one("rpc.grant_fact_add").payload).toEqual({
    p_workspace_id: 31, p_field_key: "city", p_claim: "City: Austin", p_value: "Austin", p_source: "staff_entry", p_confirm: false, p_note: "",
  });

  fake.calls = [];
  expect(await saveWizardStep({ workspace_id: 31, step: "organization", answers: { legal_name: { value: "Test Co" }, state: { value: "TX" } } })).toEqual({ ok: true, data: { saved: 0 } });
  expect(writes()).toEqual([]);
});

test("a changed answer for a key with a fact is an edit of that fact, which supersedes it; Confirmed with a note adds it confirmed", async () => {
  const result = await saveWizardStep({
    workspace_id: 31,
    step: "organization",
    answers: { legal_name: { value: "Test Co LLC", note: "checked the articles" }, entity_type: { value: "llc", confirmed: true, note: " the articles " } },
  });
  expect(result).toEqual({ ok: true, data: { saved: 2 } });
  expect(fake.one("rpc.grant_fact_edit").payload).toEqual({ p_fact_id: 1, p_claim: "Legal name: Test Co LLC", p_value: "Test Co LLC", p_note: "checked the articles" });
  expect(fake.one("rpc.grant_fact_add").payload).toMatchObject({ p_field_key: "entity_type", p_value: "llc", p_source: "staff_entry", p_confirm: true, p_note: "the articles" });
});

test("Confirmed on an unchanged answer confirms its fact with the note", async () => {
  expect(await saveWizardStep({ workspace_id: 31, step: "organization", answers: { legal_name: { value: "Test Co", confirmed: true, note: "the articles" } } })).toEqual({
    ok: true,
    data: { saved: 1 },
  });
  expect(fake.one("rpc.grant_fact_confirm").payload).toEqual({ p_fact_id: 1, p_note: "the articles" });
});

test("Confirmed without a note, or a changed saved answer without one, is refused at its field before any write", async () => {
  const result = await saveWizardStep({
    workspace_id: 31,
    step: "organization",
    answers: { city: { value: "Austin" }, entity_type: { value: "llc", confirmed: true, note: "  " }, legal_name: { value: "Other Co" } },
  });
  expect(result).toMatchObject({ ok: false, error: "Check the highlighted fields." });
  expect(Object.keys((result as { fieldErrors: object }).fieldErrors)).toEqual(["legal_name.note", "entity_type.note"]);
  expect(writes()).toEqual([]); // not even the valid new city
});

test("every answer is checked against its key's schema before anything is read or written", async () => {
  const result = await saveWizardStep({
    workspace_id: 31,
    step: "financial",
    answers: { annual_revenue: { value: { cents: 100, fiscal_year: "" } }, affiliate_receipts: { value: 5 }, matching_funds: { value: "12.345" }, employees: { value: { count: 3, basis: "now" }, note: "x".repeat(501) } },
  });
  expect(result).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: {
      annual_revenue: "Enter the amount in dollars and the year the fiscal year ends in",
      matching_funds: "Enter an amount in dollars, such as 25000",
      "employees.note": "Use 500 characters or fewer",
    },
  });
  expect(fake.calls.map((c) => c.key)).toEqual([]);
});

test("answers of another step, an archived workspace and one the caller does not reach are refused", async () => {
  expect(await saveWizardStep({ workspace_id: 31, step: "goals", answers: { city: { value: "Austin" } } })).toEqual({
    ok: false,
    error: "These answers belong to another step. Open the step again.",
  });
  fake.ok("grant_workspaces.select", { ...WORKSPACE, status: "archived" });
  expect(await saveWizardStep({ workspace_id: 31, step: "organization", answers: { city: { value: "Austin" } } })).toMatchObject({
    ok: false,
    error: "This grant workspace is archived, so its facts cannot change. An owner or admin can restore it.",
  });
  fake.ok("grant_workspaces.select", null);
  expect(await saveWizardStep({ workspace_id: 31, step: "organization", answers: { city: { value: "Austin" } } })).toMatchObject({
    ok: false,
    error: "This grant workspace was not found. Open Grant customers again.",
  });
  fake.ok("grant_workspaces.select", WORKSPACE);
  fake.ok("rpc.client_entitlements", [{ client_id: 7, all_modules: false, modules: [], usage: {} }]);
  expect(await saveWizardStep({ workspace_id: 31, step: "organization", answers: { city: { value: "Austin" } } })).toEqual({ ok: false, error: CODE_MESSAGES.PL001 });
  expect(writes()).toEqual([]);
});

test("a write the database refuses is said in the house words, with how many changes were saved before it", async () => {
  const answers = { city: { value: "Austin" }, legal_name: { value: "Other Co", note: "articles" } }; // written in the catalogue's order
  fake.failOnce("rpc.grant_fact_edit", failure("23505"));
  const raced = await saveWizardStep({ workspace_id: 31, step: "organization", answers });
  expect(raced).toEqual({ ok: false, error: "Someone changed this answer meanwhile. Open the step again to see the newest one." });
  expect(writes()).toEqual(["rpc.grant_fact_edit"]);
  fake.failOnce("rpc.grant_fact_add", failure("23514"));
  const refused = await saveWizardStep({ workspace_id: 31, step: "organization", answers });
  expect(refused).toEqual({ ok: false, error: "Could not save the answers. Please try again. Saved 1 of 2 changed answers." });
  expect(JSON.stringify([raced, refused])).not.toContain("raw database text");
});

test("confirmFact needs a note; a fact no longer waiting is said plainly", async () => {
  fake.ok("grant_facts.select", { id: 9, workspace_id: 31, field_key: "state", state: "unconfirmed" });
  expect(await confirmFact({ fact_id: 9, note: "  " })).toMatchObject({ ok: false, fieldErrors: { note: "Say how you checked it, such as against the 2025 tax return" } });
  expect(writes()).toEqual([]);
  expect(await confirmFact({ fact_id: 9, note: "the 2025 tax return" })).toEqual({ ok: true, data: { fact_id: 9 } });
  expect(fake.one("rpc.grant_fact_confirm").payload).toEqual({ p_fact_id: 9, p_note: "the 2025 tax return" });
  fake.failOnce("rpc.grant_fact_confirm", failure("22023"));
  expect(await confirmFact({ fact_id: 9, note: "again" })).toEqual({ ok: false, error: "This fact changed meanwhile, or the workspace was archived. Open Evidence again to see it." });
  fake.ok("grant_facts.select", null);
  expect(await confirmFact({ fact_id: 9, note: "x" })).toEqual({ ok: false, error: "This fact was not found. Open Evidence again." });
});

test("rejectFact: a reason is optional for an unconfirmed fact and needed for a confirmed one", async () => {
  fake.ok("grant_facts.select", { id: 9, workspace_id: 31, field_key: "state", state: "unconfirmed" });
  expect(await rejectFact({ fact_id: 9, note: "" })).toEqual({ ok: true, data: { fact_id: 9 } });
  expect(fake.one("rpc.grant_fact_reject").payload).toEqual({ p_fact_id: 9, p_note: "" });
  fake.ok("grant_facts.select", { id: 9, workspace_id: 31, field_key: "state", state: "confirmed" });
  expect(await rejectFact({ fact_id: 9, note: "" })).toMatchObject({ ok: false, fieldErrors: { note: "Say why the confirmed fact is wrong" } });
  expect(fake.all("rpc.grant_fact_reject")).toHaveLength(1);
});

test("editFact checks the value against the fact's key, needs a note, and returns the new row", async () => {
  fake.ok("grant_facts.select", { id: 9, workspace_id: 31, field_key: "desired_amount", state: "unconfirmed" });
  expect(await editFact({ fact_id: 9, claim: "Amount wanted: $5.00", value: "5", note: "the plan" })).toMatchObject({
    ok: false,
    fieldErrors: { value: "Enter an amount in dollars, such as 25000" },
  });
  expect(await editFact({ fact_id: 9, claim: "Amount wanted: $5.00", value: 500, note: "" })).toMatchObject({ ok: false, fieldErrors: { note: expect.any(String) } });
  expect(writes()).toEqual([]);
  expect(await editFact({ fact_id: 9, claim: "Amount wanted: $5.00", value: 500, note: "the plan" })).toEqual({ ok: true, data: { fact_id: 51 } });
  expect(fake.one("rpc.grant_fact_edit").payload).toEqual({ p_fact_id: 9, p_claim: "Amount wanted: $5.00", p_value: 500, p_note: "the plan" });
  // a free claim has no value
  fake.ok("grant_facts.select", { id: 10, workspace_id: 31, field_key: null, state: "unconfirmed" });
  expect(await editFact({ fact_id: 10, claim: "Serves three counties.", value: 3, note: "the plan" })).toMatchObject({ ok: false, fieldErrors: { value: expect.any(String) } });
  fake.failOnce("rpc.grant_fact_edit", failure("23505"));
  expect(await editFact({ fact_id: 10, claim: "Serves three counties.", value: null, note: "the plan" })).toEqual({
    ok: false,
    error: "Someone changed this fact meanwhile. Open Evidence again to see the newest version.",
  });
});
