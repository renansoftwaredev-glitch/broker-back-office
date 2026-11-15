"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { GRANT_DOC_KINDS } from "@/lib/grants/documents";
import { GRANT_STAGES, RETENTION_BASES, RETENTION_EVENTS } from "@/lib/grants/retention";
import { requireModule } from "@/lib/plans/entitlements";
import { attempt, begin, blankText, dbFailure, fail, invalid, optionalDay, recordId, requireClientAdmin, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Grant intelligence Task 12 (spec §4.3.2, §8, §10; rulings T12-a, T12-b, T12-c): the Retention page. Owners and admins only: each action
// checks the grant desk on the plan and the caller's role in code before it calls the database, whose functions (grant_retention_policy_save,
// grant_retention_assign, grant_dispose_confirm) refuse anyone else with GR004 and stay the authority. An event date (the final financial
// report's, say) is entered by assigning the same rule again with the date (T12-b): that recomputes the keep-until and is audited.
// Each refusal is said in the house words, never the database's text.

const RULE_NOT_FOUND = "This retention rule was not found. Open Retention again.";
const WORKSPACE_NOT_FOUND = "This grant workspace was not found. Open Retention again.";
const DOC_NOT_FOUND = "This document was not found. Open Retention again.";
const NOTE_NEEDED = "Say why it can be disposed of";
// grant_dispose_confirm's own refusals of a note and of a document that is not protected (22023), by their text
const NOTE_REFUSED = "Say why it can be disposed of, in up to 500 characters and with no ID or card number.";
const NOT_PROTECTED = "This is not a grant document waiting for disposal.";

// The caller owns or administers the client's agency (spec §8), with the grant desk on the client's plan; returns the agency.
async function adminOf(supabase: Supabase, userId: string, clientId: number): Promise<number> {
  await requireModule(clientId, "grant_desk");
  await requireClientAdmin(supabase, userId, clientId);
  const { data, error } = await supabase.from("clients").select("agency_id").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the client");
  if (!data) throw fail(WORKSPACE_NOT_FOUND);
  return data.agency_id;
}

const months = z
  .string({ error: "Enter how many months to keep the documents" })
  .trim()
  .transform((text, ctx) => {
    if (text === "") ctx.issues.push({ code: "custom", message: "Enter how many months to keep the documents", input: text });
    else if (!/^\d{1,4}$/.test(text) || Number(text) < 1 || Number(text) > 1200) ctx.issues.push({ code: "custom", message: "Enter a whole number of months from 1 to 1200", input: text });
    return Number(text);
  });
const policySchema = z.object({
  client_id: recordId(),
  policy_id: recordId().nullable(), // null: a new rule
  name: requiredText("Name the rule"),
  basis: z.enum(RETENTION_BASES, { error: "Choose where the rule comes from" }),
  citation: blankText(500),
  citation_url: blankText(2000).refine((url) => url === null || /^https:\/\/\S+$/.test(url), "Use a web address that starts with https://"),
  period_months: months,
  starts_on_event: z.enum(RETENTION_EVENTS, { error: "Choose the date the rule counts from" }),
  applies_kind: z.enum(GRANT_DOC_KINDS, { error: "Choose which documents the rule applies to" }).nullable(), // null: every grant document
  // Task 23b (M-7): the applications that reached a stage; with neither a kind nor a stage, every grant document
  applies_stage: z.enum(GRANT_STAGES, { error: "Choose the stage the applications reached" }).nullable().default(null),
  active: z.boolean({ error: "Choose whether the rule is on" }),
}).refine((p) => p.applies_kind === null || p.applies_stage === null, { path: ["applies_kind"], message: "Choose one kind of document or one stage, not both" });

// Adds or changes a rule of the client's agency's library. Turning it on, or saving it while on, records the caller as its approver; every
// document it is assigned to is recomputed (the database does both).
export async function saveRetentionPolicy(input: z.input<typeof policySchema>): Promise<ActionResult<{ policy_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(policySchema, input);
    const agencyId = await adminOf(supabase, userId, data.client_id);
    const { data: id, error } = await supabase.rpc("grant_retention_policy_save", {
      p_agency_id: agencyId,
      // null: a new rule, no citation, no link, every kind (the generated types call each a value)
      p_policy_id: data.policy_id as number,
      p_name: data.name,
      p_basis: data.basis,
      p_citation: data.citation as string,
      p_citation_url: data.citation_url as string,
      p_period_months: data.period_months,
      p_starts_on_event: data.starts_on_event,
      p_applies_to: data.applies_stage !== null ? "stage" : data.applies_kind !== null ? "kind" : "all", // M-7: a stage policy is never sent as all
      p_applies_kind: data.applies_kind as string,
      p_applies_stage: data.applies_stage as string,
      p_active: data.active,
    });
    if (error?.code === "42501") throw fail(RULE_NOT_FOUND);
    if (error) throw dbFailure(error, "save the retention rule");
    refresh();
    return { ok: true, data: { policy_id: id } };
  });
}

const assignSchema = z.object({
  workspace_id: recordId("Choose a customer"),
  policy_id: recordId("Choose a rule"),
  vault_document_id: recordId("Choose a document").nullable(), // null: every document of the workspace
  application_id: recordId().nullable().default(null), // Task 23b (M-7): one application's own assignment; null: the workspace's
  event_date: optionalDay, // blank: not known yet, and the documents are kept
  on: z.boolean(),
});
const ASSIGN_REFUSED: Record<string, string> = {
  "workspace not found": WORKSPACE_NOT_FOUND, "policy not found": RULE_NOT_FOUND, "document not found": DOC_NOT_FOUND,
  "application not found": "This grant application was not found. Open Retention again.",
};

// Applies a rule to a workspace (every document of it) or to one of its documents, with the event date once known; the same call with a
// new date enters or changes that date (T12-b), and `on: false` removes the assignment.
export async function assignRetention(input: z.input<typeof assignSchema>): Promise<ActionResult<{ workspace_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(assignSchema, input);
    const { data: workspace, error: readError } = await supabase.from("grant_workspaces").select("client_id").eq("id", data.workspace_id).maybeSingle();
    if (readError) throw dbFailure(readError, "read the grant workspace");
    if (!workspace) throw fail(WORKSPACE_NOT_FOUND);
    await adminOf(supabase, userId, workspace.client_id);
    const { error } = await supabase.rpc("grant_retention_assign", {
      p_workspace_id: data.workspace_id,
      p_policy_id: data.policy_id,
      p_vault_document_id: data.vault_document_id as number, // null: every document (the generated types call it a number)
      p_event_date: data.event_date as string, // null: not known yet
      p_on: data.on,
      p_application_id: data.application_id as number, // null: the workspace's own (the generated types call it a number)
    });
    if (error?.code === "42501") throw fail(ASSIGN_REFUSED[error.message ?? ""] ?? WORKSPACE_NOT_FOUND);
    if (error) throw dbFailure(error, "apply the retention rule");
    refresh();
    return { ok: true, data: { workspace_id: data.workspace_id } };
  });
}

const disposeSchema = z.object({ document_id: recordId(), note: requiredText(NOTE_NEEDED, 500) });

// "Confirm disposal" (spec §4.3.2, T12-c) of a document whose keep-until has passed, with the note saying why: grant_dispose_confirm deletes
// its key at once and marks it disposed, the vault's daily run removes the file, and every fact citing it loses its quote. It cannot be
// undone. The database refuses a document under a legal hold, still in use, or not yet due (GR003).
export async function confirmDisposal(input: z.input<typeof disposeSchema>): Promise<ActionResult<{ document_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(disposeSchema, input);
    const { data: doc, error: readError } = await supabase.from("vault_documents").select("client_id").eq("id", data.document_id).maybeSingle();
    if (readError) throw dbFailure(readError, "read the document");
    if (!doc) throw fail(DOC_NOT_FOUND);
    await adminOf(supabase, userId, doc.client_id);
    const { error } = await supabase.rpc("grant_dispose_confirm", { p_document_id: data.document_id, p_note: data.note });
    if (error?.code === "22023" && error.message === NOTE_REFUSED) throw invalid({ note: "Say why in up to 500 characters, with no ID or card number." });
    if (error?.code === "22023" && error.message === NOT_PROTECTED) throw fail("This document is not waiting for disposal. Open Retention again.");
    if (error?.code === "GR003") throw fail("This document must still be kept: a legal hold, a later keep-until date or its use keeps it. Open Retention again to see why.");
    if (error?.code === "42501") throw fail(DOC_NOT_FOUND);
    if (error) throw dbFailure(error, "dispose of the document");
    refresh();
    return { ok: true, data: { document_id: data.document_id } };
  });
}
