import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { CONFLICT_MESSAGE } from "@/components/use-auto-save";
import { CODE_MESSAGES, dbFailure } from "@/lib/actions/common";
import { createWorkflow, moveRunsToCurrent, publishWorkflow, restoreWorkflowVersion, saveWorkflowDraft, setWorkflowEnabled } from "@/lib/actions/workflows";
import { fake } from "./fake-supabase";

const BASE = "2026-10-10T10:00:00.654321+00:00"; // the database's text, microseconds and all
const NEXT = "2026-10-10T10:00:05.000123+00:00";
const failure = (code: string, message = `raw database text for ${code}`) => ({ code, message });

const manual = { id: "t_manual01", kind: "manual", params: {} };
const draftOf = (nodes: unknown[], extra: Record<string, unknown> = {}) => ({ schema: 1, triggers: [manual], nodes, ...extra });
const task = (title?: string) => ({ id: "n_task0001", type: "action", kind: "create_task", params: title === undefined ? {} : { title } });
const email = (purpose?: string) => ({ id: "n_email001", type: "action", kind: "send_email", params: { subject: "Thanks", body: "We got your request." }, ...(purpose ? { purpose } : {}) });

// The workflow row publish and the switches read first, then the caller's role for requireClientAdmin.
function workflow(draft: unknown, packKey = "hvac", role = "owner") {
  fake.okOnce("workflows.select", { id: 5, client_id: 7, draft, updated_at: BASE, clients: { pack_key: packKey } });
  fake.ok("workflows.select", { client_id: 7, updated_at: NEXT, draft });
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_members.select", { role });
}

beforeEach(() => {
  fake.reset();
});

test("creating a workflow makes a draft with one manual trigger and no steps", async () => {
  fake.ok("workflows.insert", [{ id: 12 }]);
  expect(await createWorkflow({ client_id: 7, name: " Lead follow-up " })).toEqual({ ok: true, data: { id: 12 } });
  const payload = fake.one("workflows.insert").payload as { client_id: number; name: string; draft: { triggers: { id: string }[] } };
  expect(payload).toEqual({
    client_id: 7,
    name: "Lead follow-up",
    draft: {
      schema: 1,
      triggers: [{ id: expect.stringMatching(/^t_[a-z0-9]{10}$/), kind: "manual", params: {} }],
      settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
      goals: [],
      nodes: [],
    },
  });
  expect(await createWorkflow({ client_id: 7, name: "  " })).toMatchObject({ ok: false, fieldErrors: { name: "Enter a name" } });
});

test("saving a draft checks structure only and guards on updated_at", async () => {
  fake.ok("workflows.update", [{ updated_at: NEXT }]);
  // a step with nothing filled in yet is a draft that saves
  expect(await saveWorkflowDraft({ id: 5, name: "Lead follow-up", draft: draftOf([task()]), base_updated_at: BASE })).toEqual({ ok: true, data: { updated_at: NEXT } });
  const call = fake.one("workflows.update");
  expect(call.payload).toMatchObject({ name: "Lead follow-up", draft: { nodes: [{ id: "n_task0001", params: {} }] } });
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "id", 5], ["eq", "updated_at", BASE]]));

  // a structure the database must not keep is refused before any write, with its own words
  fake.reset();
  const until = { id: "n_wait0001", type: "wait", wait: { kind: "until", at: "" }, max_days: 90 };
  expect(await saveWorkflowDraft({ id: 5, draft: draftOf([until]), base_updated_at: BASE })).toEqual({
    ok: false,
    error: "Choose a date and time, with its time zone",
    fieldErrors: { n_wait0001: "Choose a date and time, with its time zone" },
  });
  expect(fake.calls).toEqual([]);
});

test("a changed draft is refused with the reload message", async () => {
  fake.ok("workflows.update", []);
  expect(await saveWorkflowDraft({ id: 5, draft: draftOf([]), base_updated_at: BASE })).toEqual({ ok: false, error: "Someone else changed this workflow. Reload to see their version." });
  expect(CODE_MESSAGES.WF001).toBe(CONFLICT_MESSAGE); // the auto-save stops on exactly this sentence
});

test("a draft too large for the database is refused in plain words, before and at the database", async () => {
  const note = { id: "n_note0001", type: "action", kind: "add_note", params: { text: "x".repeat(530_000) } };
  expect(await saveWorkflowDraft({ id: 5, draft: draftOf([note]), base_updated_at: BASE })).toEqual({ ok: false, error: "This workflow is too large to save. Remove some steps or shorten long messages." });
  expect(fake.calls).toEqual([]);
  // separators count: 300,000 commas are 300 KB as JSON but over 512 KB as the database writes them
  const commas = { ...note, params: { text: ",".repeat(300_000) } };
  expect(await saveWorkflowDraft({ id: 5, draft: draftOf([commas]), base_updated_at: BASE })).toMatchObject({ ok: false, error: expect.stringContaining("too large") });
  fake.fail("workflows.update", failure("23514", 'new row for relation "workflows" violates check constraint "workflows_draft_check"'));
  expect(await saveWorkflowDraft({ id: 5, draft: draftOf([]), base_updated_at: BASE })).toEqual({ ok: false, error: "This workflow is too large to save. Remove some steps or shorten long messages." });
  fake.fail("workflows.update", failure("CR020"));
  expect(await saveWorkflowDraft({ id: 5, draft: draftOf([]), base_updated_at: BASE })).toEqual({ ok: false, error: "Sensitive number: store it in the vault" });
});

test("publish returns publish errors by node and never calls workflow_publish", async () => {
  workflow(draftOf([task(""), email()]));
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({
    ok: false,
    error: "Fix 2 steps before publishing.",
    fieldErrors: { n_task0001: "Enter a title", n_email001: "Choose whether this message is marketing or transactional." },
  });
  expect(fake.all("rpc.workflow_publish")).toEqual([]);

  // a message in a workflow for the whole business has no one to go to (EN42); one step reads "1 step"
  const daily = { id: "t_daily001", kind: "schedule", params: { daily_at: "07:00" } };
  fake.reset();
  workflow(draftOf([email("marketing")], { settings: { subject: "client" }, triggers: [daily] }));
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({
    ok: false,
    error: "Fix 1 step before publishing.",
    fieldErrors: { n_email001: "A message needs a contact to send to, and this workflow runs for the whole business." },
  });

  // workflow-wide errors go under "workflow"
  fake.reset();
  workflow(draftOf([], { triggers: [manual, daily] }));
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toMatchObject({
    ok: false,
    fieldErrors: { workflow: "These triggers work on different kinds of records, so one workflow cannot use them together. Make a separate workflow for each." },
  });
  expect(fake.all("rpc.workflow_publish")).toEqual([]);
});

test("publish passes the connection providers the workflow needs", async () => {
  workflow(draftOf([email("transactional")]));
  fake.ok("messaging_settings.select", null);
  fake.ok("rpc.workflow_publish", 1);
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({ ok: true, data: { version: 1, updated_at: NEXT } });
  expect(fake.one("rpc.workflow_publish").payload).toEqual({ p_workflow_id: 5, p_expected_updated_at: BASE, p_needs: ["google"] });
});

test("publish refuses a draft changed since the builder last saved it", async () => {
  workflow(draftOf([email("transactional")]));
  expect(await publishWorkflow({ id: 5, base_updated_at: "2026-10-10T09:00:00+00:00" })).toEqual({ ok: false, error: CODE_MESSAGES.WF001 });
  expect(fake.all("rpc.workflow_publish")).toEqual([]);
});

test("a funding client's webhook cannot carry an invoice total", async () => {
  const hook = { id: "n_hook0001", type: "action", kind: "webhook.send", params: { endpoint_id: 4, fields: ["contact.first_name", "invoice.total_cents"] } };
  workflow(draftOf([hook]), "funding");
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({
    ok: false,
    error: "Fix 1 step before publishing.",
    fieldErrors: { n_hook0001: "This client's invoice amounts cannot be sent to another tool. Untick Invoice total." },
  });
  fake.reset();
  workflow(draftOf([hook]), "hvac");
  fake.ok("rpc.workflow_publish", 3);
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({ ok: true, data: { version: 3, updated_at: NEXT } });
  expect(fake.one("rpc.workflow_publish").payload).toMatchObject({ p_needs: [] });
});

test("staff publishing gets ADMIN_ONLY, the CR007 message from CODE_MESSAGES", async () => {
  workflow(draftOf([email("transactional")]), "hvac", "staff");
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  expect(fake.all("rpc.workflow_publish")).toEqual([]);
  for (const call of [() => setWorkflowEnabled({ id: 5, enabled: true }), () => moveRunsToCurrent({ id: 5, apply: true })]) {
    expect(await call()).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  }
  expect(fake.calls.filter((c) => c.key.startsWith("rpc."))).toEqual([]);
  // the database's own refusal reads the same
  fake.reset();
  workflow(draftOf([email("transactional")]));
  fake.fail("rpc.workflow_publish", failure("CR007"));
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({ ok: false, error: "Only owners and admins can do this." });
});

test("WF001, WF003 and WF004 map to their sentences", async () => {
  workflow(draftOf([email("transactional")]));
  fake.fail("rpc.workflow_publish", failure("WF001"));
  expect(await publishWorkflow({ id: 5, base_updated_at: BASE })).toEqual({ ok: false, error: "Someone else changed this workflow. Reload to see their version." });
  fake.fail("rpc.workflow_set_enabled", failure("WF003"));
  expect(await setWorkflowEnabled({ id: 5, enabled: true })).toEqual({ ok: false, error: "Publish the workflow before turning it on." });
  expect(dbFailure(failure("WF004"), "start the workflow").result.error).toBe("This workflow cannot be started by hand.");
  expect(dbFailure(failure("WF007"), "switch").result.error).toBe("Restore this workflow before turning it on.");
  expect(dbFailure(failure("WF002"), "publish").result.error).toMatch(/^This workflow cannot be published as it is/);
  expect(CODE_MESSAGES.NO_PHONE).toBe("This contact has no phone number, so no text can go to them.");
});

test("switching, restoring and moving runs send the workflow and hand back the new updated_at", async () => {
  workflow(draftOf([]));
  expect(await setWorkflowEnabled({ id: 5, enabled: false })).toEqual({ ok: true, data: { updated_at: NEXT } });
  expect(fake.one("rpc.workflow_set_enabled").payload).toEqual({ p_workflow_id: 5, p_enabled: false });

  const restored = draftOf([task("Call")]);
  fake.ok("workflows.select", { client_id: 7, updated_at: NEXT, draft: restored });
  expect(await restoreWorkflowVersion({ id: 5, version: 2 })).toEqual({ ok: true, data: { updated_at: NEXT, draft: restored } });
  expect(fake.one("rpc.workflow_restore_version").payload).toEqual({ p_workflow_id: 5, p_version: 2 });

  fake.ok("rpc.workflow_move_runs", 4);
  expect(await moveRunsToCurrent({ id: 5, apply: false })).toEqual({ ok: true, data: { runs: 4 } });
  expect(fake.one("rpc.workflow_move_runs").payload).toEqual({ p_workflow_id: 5, p_apply: false });

  expect(await setWorkflowEnabled({ id: 0, enabled: true })).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
});
