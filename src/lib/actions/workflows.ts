"use server";

import { z } from "zod";
import type { Json } from "@/lib/database.types";
import { isStatusOnly } from "@/lib/automation/content";
import { DEFINITION_MAX_BYTES, newTriggerId, parseDefinition, type PublishError, type WorkflowDefinition, walkNodes } from "@/lib/automation/definition";
import { connectionProviders, neededConnectors } from "@/lib/automation/needs";
import { publishErrors } from "@/lib/automation/publish-check";
import { STATUS_ONLY_REFUSED } from "@/lib/connectors/webhooks/spec";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, recordId, requireClientAdmin, requiredText, type Supabase, writtenId } from "./common";
import type { ActionResult } from "./result";

// The Workflows list and builder (engine Task 13). Any member who reaches the client creates workflows and saves drafts (row-level
// security and the column grants allow it); publishing, switching on or off and moving runs are for owners and admins
// (requireClientAdmin first, then the definers check again: CR007). updated_at moves only with the draft or the name (fix round 1); each
// action still hands back the value it finds, because the builder sends it with its next save or publish and a stale one reads as
// someone else's change (WF001).

const TOO_LARGE = "This workflow is too large to save. Remove some steps or shorten long messages.";
const NOT_FOUND = "Workflow not found.";

const workflowId = recordId("Choose a workflow");
const name = requiredText("Enter a name", 120);
// The database's own text of updated_at, microseconds and all, passed on as it came (never through a Date).
const stamp = z.string().min(1, "Reload the page and try again").max(64);

// workflows_draft_check measures the database's text of the JSON, which writes a space after every ":" and ",": counting each of those
// characters once more errs on the large side, so a draft this lets through always fits.
const tooLarge = (draft: unknown) => {
  const json = JSON.stringify(draft) ?? "";
  return new TextEncoder().encode(json).length + (json.match(/[:,]/g)?.length ?? 0) > DEFINITION_MAX_BYTES;
};

// 23514 is any check constraint, so the size check is told apart by its name.
function writeFailure(error: { code?: string; message?: string }, what: string) {
  if (error.code === "23514" && error.message?.includes("workflows_draft_check")) return fail(TOO_LARGE);
  return dbFailure(error, what);
}

// The first problem as the message, and one message per step (or trigger) to show on its card.
function refusal(errors: PublishError[]) {
  const fieldErrors: Record<string, string> = {};
  for (const error of errors) fieldErrors[error.nodeId ?? "workflow"] ??= error.message;
  return { ok: false as const, error: errors[0]?.message ?? "Check this workflow.", fieldErrors };
}

const paramsOf = (params: unknown): Record<string, unknown> => (typeof params === "object" && params !== null ? (params as Record<string, unknown>) : {});

async function readWorkflow(supabase: Supabase, id: number) {
  const { data, error } = await supabase.from("workflows").select("id, client_id, draft, updated_at, clients(pack_key)").eq("id", id).is("deleted_at", null).maybeSingle();
  if (error) throw dbFailure(error, "load the workflow");
  if (!data) throw fail(NOT_FOUND);
  return data;
}

// The updated_at the builder sends with its next save or publish.
async function readStamp(supabase: Supabase, id: number) {
  const { data, error } = await supabase.from("workflows").select("updated_at").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "load the workflow");
  if (!data) throw fail(NOT_FOUND);
  return data.updated_at;
}

// The owner-only actions read the workflow first, then check the caller owns or administers its client.
async function adminOf(supabase: Supabase, userId: string, id: number) {
  const row = await readWorkflow(supabase, id);
  await requireClientAdmin(supabase, userId, row.client_id);
  return row;
}

export async function createWorkflow(input: { client_id: number; name: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ client_id: recordId("Choose a client"), name }), input);
    const draft: WorkflowDefinition = {
      schema: 1,
      triggers: [{ id: newTriggerId(), kind: "manual", params: {} }],
      settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
      goals: [],
      nodes: [],
    };
    const { data: rows, error } = await supabase.from("workflows").insert({ client_id: data.client_id, name: data.name, draft: draft as unknown as NonNullable<Json> }).select("id");
    return writtenId(rows, error, "create the workflow", "Client not found.");
  });
}

// Structure only (a half-filled step saves); the write lands only on the version the builder last saw.
export async function saveWorkflowDraft(input: { id: number; draft: unknown; base_updated_at: string; name?: string }): Promise<ActionResult<{ updated_at: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: workflowId, draft: z.unknown(), base_updated_at: stamp, name: name.optional() }), input);
    const parsed = parseDefinition(data.draft, "draft");
    if (!parsed.ok) return refusal(parsed.errors);
    if (tooLarge(parsed.def)) throw fail(TOO_LARGE);
    const { data: rows, error } = await supabase
      .from("workflows")
      .update({ draft: parsed.def as unknown as NonNullable<Json>, ...(data.name === undefined ? {} : { name: data.name }) })
      .eq("id", data.id)
      .eq("updated_at", data.base_updated_at)
      .select("updated_at");
    if (error) throw writeFailure(error, "save the workflow");
    const row = rows?.[0];
    if (!row) throw fail(CODE_MESSAGES.WF001!);
    return { ok: true, data: { updated_at: row.updated_at } };
  });
}

// Owners and admins. The stored draft is checked strictly and against the publish rules; with any problem nothing is published and each
// message goes to its step's card ("workflow" for the workflow as a whole).
export async function publishWorkflow(input: { id: number; base_updated_at: string }): Promise<ActionResult<{ version: number; updated_at: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ id: workflowId, base_updated_at: stamp }), input);
    const row = await adminOf(supabase, userId, data.id);
    if (row.updated_at !== data.base_updated_at) throw fail(CODE_MESSAGES.WF001!);

    const strict = parseDefinition(row.draft, "strict");
    const loose = strict.ok ? strict : parseDefinition(row.draft, "draft");
    const errors = [...(strict.ok ? [] : strict.errors), ...(loose.ok ? publishErrors(loose.def) : [])];
    // EN10: a funding or credit-repair client's amounts never leave for another tool (the step refuses them at run time too).
    if (loose.ok && isStatusOnly(row.clients?.pack_key ?? null)) {
      for (const { node } of walkNodes(loose.def)) {
        const fields = node.type === "action" && node.kind === "webhook.send" ? paramsOf(node.params).fields : undefined;
        if (Array.isArray(fields) && fields.some((field) => STATUS_ONLY_REFUSED.includes(field)))
          errors.push({ nodeId: node.id, code: "WEBHOOK_FIELD_NOT_ALLOWED", message: "This client's invoice amounts cannot be sent to another tool. Untick Invoice total." });
      }
    }
    if (!strict.ok || errors.length) {
      const failed = refusal(errors);
      const count = Object.keys(failed.fieldErrors).length;
      return { ...failed, error: `Fix ${count} ${count === 1 ? "step" : "steps"} before publishing.` };
    }

    const { data: settings, error: settingsError } = await supabase.from("messaging_settings").select("email_provider, sms_provider").eq("client_id", row.client_id).maybeSingle();
    if (settingsError) throw dbFailure(settingsError, "read the sending settings");
    const { data: version, error } = await supabase.rpc("workflow_publish", {
      p_workflow_id: data.id,
      p_expected_updated_at: row.updated_at,
      p_needs: connectionProviders(neededConnectors(strict.def), settings),
    });
    if (error) throw dbFailure(error, "publish the workflow");
    return { ok: true, data: { version, updated_at: await readStamp(supabase, data.id) } };
  });
}

// Owners and admins. On asks for a published version (WF003) of a workflow not in the trash (WF007); off pauses its live runs.
export async function setWorkflowEnabled(input: { id: number; enabled: boolean }): Promise<ActionResult<{ updated_at: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ id: workflowId, enabled: z.boolean("Choose on or off") }), input);
    await adminOf(supabase, userId, data.id);
    const { error } = await supabase.rpc("workflow_set_enabled", { p_workflow_id: data.id, p_enabled: data.enabled });
    if (error) throw dbFailure(error, data.enabled ? "turn the workflow on" : "turn the workflow off");
    return { ok: true, data: { updated_at: await readStamp(supabase, data.id) } };
  });
}

// Any member who reaches the client: the version's definition becomes the draft, which the builder shows from here.
export async function restoreWorkflowVersion(input: { id: number; version: number }): Promise<ActionResult<{ updated_at: string; draft: unknown }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: workflowId, version: recordId("Choose a version") }), input);
    const { error } = await supabase.rpc("workflow_restore_version", { p_workflow_id: data.id, p_version: data.version });
    if (error) throw writeFailure(error, "restore the version");
    const { data: row, error: readError } = await supabase.from("workflows").select("updated_at, draft").eq("id", data.id).maybeSingle();
    if (readError) throw dbFailure(readError, "load the workflow");
    if (!row) throw fail(NOT_FOUND);
    return { ok: true, data: { updated_at: row.updated_at, draft: row.draft } };
  });
}

// Owners and admins. apply false counts the live runs on older versions that can move; apply true moves them.
export async function moveRunsToCurrent(input: { id: number; apply: boolean }): Promise<ActionResult<{ runs: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ id: workflowId, apply: z.boolean() }), input);
    await adminOf(supabase, userId, data.id);
    const { data: runs, error } = await supabase.rpc("workflow_move_runs", { p_workflow_id: data.id, p_apply: data.apply });
    if (error) throw dbFailure(error, "move the running contacts");
    return { ok: true, data: { runs } };
  });
}
