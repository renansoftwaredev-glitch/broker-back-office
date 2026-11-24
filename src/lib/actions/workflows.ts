"use server";

import { z } from "zod";
import type { Json } from "@/lib/database.types";
import { appUrl } from "@/lib/app-url";
import { changePaths } from "@/lib/booking/words";
import { loadFacts } from "@/lib/automation/conditions";
import { isStatusOnly, ownFunding } from "@/lib/automation/content";
import { DEFINITION_MAX_BYTES, fitSubject, newTriggerId, parseDefinition, type PublishError, type WorkflowDefinition, walkNodes } from "@/lib/automation/definition";
import { runStatus } from "@/lib/automation/describe";
import { listTriggers } from "@/lib/automation/catalog";
import { DbError } from "@/lib/automation/errors";
import { galleryFor, galleryFrom, latestPacks, WORKFLOW_KEY } from "@/lib/automation/gallery";
import { clientFacts } from "@/lib/automation/load";
import { connectionProviders, neededConnectors } from "@/lib/automation/needs";
import { publishErrors } from "@/lib/automation/publish-check";
import { newReentry, newTriggerParams, triggerWorkflowName } from "@/lib/automation/trigger-picker";
import { describeNames } from "@/lib/automation/registry";
import { type GateDecision, simulateRun, type TestStep } from "@/lib/automation/test-run";
import { getOwnAgencyClient } from "@/lib/clients/own-agency";
import { STATUS_ONLY_REFUSED } from "@/lib/connectors/webhooks/spec";
import { contactName } from "@/lib/contacts/phone";
import { stripSensitive } from "@/lib/funding/sensitive";
import { describeFilter } from "@/lib/packs/describe";
import { isRecord } from "@/lib/record";
import { segmentFilterSchema } from "@/lib/segments/schema";
import { wallClockToIso } from "@/lib/time";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, recordId, requireClientAdmin, requiredText, type Supabase, writtenId } from "./common";
import type { ActionResult } from "./result";

// The Workflows list and builder (engine Task 13). Any member who reaches the client creates workflows and saves drafts (row-level
// security and the column grants allow it); publishing, switching on or off and moving runs are for owners and admins
// (requireClientAdmin first, then the definers check again: CR007). updated_at moves only with the draft or the name (fix round 1); each
// action still hands back the value it finds, because the builder sends it with its next save or publish and a stale one reads as
// someone else's change (WF001).

const TOO_LARGE = "This workflow is too large to save. Remove some steps or shorten long messages.";
const NOT_FOUND = "Workflow not found.";

const workflowId = recordId("Choose a workflow");
const NAME_MAX = 120; // workflows.name's check
const name = requiredText("Enter a name", NAME_MAX);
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
  const { data, error } = await supabase.from("workflows").select("id, client_id, key, name, draft, folder_id, updated_at, clients(pack_key)").eq("id", id).is("deleted_at", null).maybeSingle();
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

// Task 95d: "Build your own" sends the trigger that starts it (one of the catalog's; old callers send none and get "Started from a contact")
// and may leave the name out: it is then the trigger's sentence ("When a new lead arrives"), renamed in the builder. Who it runs for follows
// the trigger (fitSubject: an invoice trigger runs for invoices, a schedule for the whole business).
const triggerKinds = listTriggers().map((t) => t.kind) as [string, ...string[]];

// Task 97: the folder a workflow goes in (null: no folder). A folder of another client or one that has gone is refused by the database
// (the composite foreign key, 23503) and said in words.
const FOLDER_GONE = "That folder is not there any more. Reload the page.";
const folderId = recordId("Choose a folder");
const inFolder = folderId.nullable();
const withFolder = (folder_id: number | null | undefined) => (folder_id === undefined ? {} : { folder_id });
const folderGone = (error: { code?: string }) => error.code === "23503";
const triggerKind = z.enum(triggerKinds, "Choose what starts the workflow");

export async function createWorkflow(input: { client_id: number; name?: string; trigger_kind?: string; folder_id?: number | null }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(
      z.object({ client_id: recordId("Choose a client"), name: name.optional(), trigger_kind: triggerKind.default("manual"), folder_id: inFolder.optional() }),
      input,
    );
    const draft: WorkflowDefinition = fitSubject({
      schema: 1,
      triggers: [{ id: newTriggerId(), kind: data.trigger_kind, params: newTriggerParams(data.trigger_kind) }],
      settings: { subject: "contact", reentry: newReentry(data.trigger_kind), stop_on_reply: false, pause_on_closed_days: false },
      goals: [],
      nodes: [],
    });
    const named = data.name ?? triggerWorkflowName(data.trigger_kind);
    const { data: rows, error } = await supabase
      .from("workflows")
      .insert({ client_id: data.client_id, name: named, draft: draft as unknown as NonNullable<Json>, ...withFolder(data.folder_id) })
      .select("id");
    if (error && folderGone(error)) throw fail(FOLDER_GONE);
    return writtenId(rows, error, "create the workflow", "Client not found.");
  });
}

const draftInput = z.object({ client_id: recordId("Choose a client"), name, draft: z.unknown() });

const COPY = " (copy)";
// "<name> (copy)", with the name cut so all of it fits (never leaving half of an emoji).
const copyName = (original: string) => `${original.trim().slice(0, NAME_MAX - COPY.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}${COPY}`;
// A copy's own key (Task 92-10b, C111): "<key>_copy", then "<key>_copy_2"…, cut to fit a key's 40 characters, so a step can name the copy
// by key as it names the original. A copy of a copy counts on from the original's key. Only a copy of a keyed workflow (a template's) gets one.
const COPY_TRIES = 20;
const copyKey = (key: string, n: number) => {
  const end = n === 1 ? "_copy" : `_copy_${n}`;
  return `${key.replace(/_copy(_\d+)?$/, "").slice(0, 40 - end.length).replace(/_+$/, "")}${end}`;
};

// A new workflow from a draft, switched off and unpublished: the table's defaults (not enabled, no version) say so, and the insert grant
// cannot change them. The caller has begun the action once (`begin`), checked who may (owners and admins for a duplicate or a describe-it
// draft; any member who reaches the client for a template, EN81) and hands over the session and the checked input. `mode` is how the draft
// is read: "strict" for a draft that comes from outside (the describe-it seam, a pack template), "draft" for a copy of work in progress that
// auto-save already stored (EN66). `key` is a pack template's (Task 80): taken since the caller looked (another tab, another member), the
// template lands as "<name> (copy)" under a copy's key, never as "That already exists". `copyOf` is the key a copy's own key comes from
// (copyKey; `tries` counts the ones taken). `mode`, `key` and `copyOf` are arguments of this private function, never of an exported
// action's input, so no caller from the browser can choose them. The data says the name the workflow got.
async function insertDraft(
  mode: "draft" | "strict",
  supabase: Supabase,
  data: z.output<typeof draftInput> & { folder_id?: number | null; key?: string; copyOf?: string; tries?: number },
): Promise<ActionResult<{ id: number; name: string }>> {
  const parsed = parseDefinition(data.draft, mode);
  if (!parsed.ok) {
    const failed = refusal(parsed.errors);
    const count = Object.keys(failed.fieldErrors).length;
    return { ...failed, error: `Fix ${count} ${count === 1 ? "step" : "steps"} before creating this workflow.` };
  }
  if (tooLarge(parsed.def)) throw fail(TOO_LARGE);
  const tries = data.tries ?? 1;
  const key = data.copyOf !== undefined ? copyKey(data.copyOf, tries) : data.key;
  const { data: rows, error } = await supabase
    .from("workflows")
    .insert({
      client_id: data.client_id,
      name: data.name,
      draft: parsed.def as unknown as NonNullable<Json>,
      ...withFolder(data.folder_id),
      ...(key === undefined ? {} : { key }),
    })
    .select("id");
  // workflows_client_id_key_key, the one unique key a member's insert can meet: a copy's key taken tries the next one (and, past
  // COPY_TRIES, lands with none); a template's taken since the caller looked lands as a copy
  if (error?.code === "23505" && data.copyOf !== undefined) {
    return insertDraft(mode, supabase, tries < COPY_TRIES ? { ...data, tries: tries + 1 } : { ...data, copyOf: undefined });
  }
  if (error?.code === "23505" && data.key !== undefined) return insertDraft(mode, supabase, { ...data, key: undefined, copyOf: data.key, name: copyName(data.name) });
  if (error && folderGone(error)) throw fail(FOLDER_GONE);
  if (error) throw writeFailure(error, "create the workflow");
  const { data: made } = writtenId(rows, null, "create the workflow", "Client not found.");
  return { ok: true, data: { id: made.id, name: data.name } };
}

// The id alone, as the owner-only paths have always answered.
const idAlone = (result: ActionResult<{ id: number; name: string }>): ActionResult<{ id: number }> => (result.ok ? { ok: true, data: { id: result.data.id } } : result);

// Owners and admins. A workflow made from a finished draft the describe-it seam built: always read strictly, as a version would be, so
// a generated draft never skips the strict schema. The person reads it, fixes what the publish check says, and publishes it.
export async function createDraftWorkflow(input: { client_id: number; name: string; draft: unknown }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(draftInput, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    return idAlone(await insertDraft("strict", supabase, data));
  });
}

// Owners and admins. The draft of a workflow, as a new workflow named "<name> (copy)", off and unpublished, in the original's folder (EN79,
// as GoHighLevel's copy). Work in progress copies as it is, an unfinished step included (the structure check auto-save uses, EN66); the
// copy cannot be published until the publish checks pass. Versions, runs and the switch stay with the original; a keyed original's copy gets
// a key of its own (copyKey, C111). The client is the source row's, read through row-level security.
export async function duplicateWorkflow(input: { id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ id: workflowId }), input);
    const source = await readWorkflow(supabase, data.id);
    await requireClientAdmin(supabase, userId, source.client_id);
    return idAlone(
      await insertDraft("draft", supabase, { client_id: source.client_id, name: copyName(source.name), draft: source.draft, folder_id: source.folder_id, ...(source.key ? { copyOf: source.key } : {}) }),
    );
  });
}

// ---------------------------------------------------------------- the template gallery (Task 80)

const UNKNOWN_TEMPLATE = "That template is not available. Reload the page to see the templates there are.";

// Any member who reaches the client (EN81: any member may already make a blank workflow, and this one lands off and unpublished too; owners
// and admins publish it and switch it on as usual). The template is read here, from the newest version of every pack (EN64), never taken
// from the browser: strict-parsed and passing the publish checks (galleryFor leaves out any that does not), it becomes a new workflow under
// the template's key, so the list and a pack applied later know it. When the client already has a workflow with that key, in Deleted too
// (a deleted workflow keeps its key for 90 days, Task 78), it lands as "<name> (copy)" under a copy's key (C111). The funding and credit repair packs'
// templates are for their own clients only (EN82). The data names the workflow made, so the page can say which.
// Task 97: `folder_id` puts it straight into a folder (the start page's "Save in").
export async function addTemplate(input: { client_id: number; template_key: string; folder_id?: number | null }): Promise<ActionResult<{ id: number; name: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(
      z.object({ client_id: recordId("Choose a client"), template_key: z.string(UNKNOWN_TEMPLATE), folder_id: inFolder.optional() }),
      input,
    );
    // a key no template can have is refused before anything is read (cleanup round 1, M2)
    if (!WORKFLOW_KEY.test(data.template_key)) throw fail(UNKNOWN_TEMPLATE);
    const { data: client, error } = await supabase.from("clients").select("pack_key").eq("id", data.client_id).maybeSingle();
    if (error) throw dbFailure(error, "load the client");
    if (!client) throw fail("Client not found.");
    const { data: packRows, error: packError } = await supabase.from("packs").select("key, version, name, definition");
    if (packError) throw dbFailure(packError, "load the templates");
    const packs = latestPacks(packRows ?? []);
    const template = galleryFor(packs, client.pack_key).find((t) => t.key === data.template_key);
    if (!template) {
      const theirs = galleryFrom(packs).find((t) => t.key === data.template_key);
      if (!theirs) throw fail(UNKNOWN_TEMPLATE);
      const names = theirs.packKeys.map((key) => packs.find((pack) => pack.key === key)?.name ?? key);
      throw fail(`This template is only for clients on the ${names.join(" or ")} pack.`);
    }
    // the key check counts the trash: Restore there brings the original back, so the gallery offers a copy instead
    const { data: taken, error: takenError } = await supabase.from("workflows").select("id").eq("client_id", data.client_id).eq("key", template.key).limit(1);
    if (takenError) throw dbFailure(takenError, "check the client's workflows");
    const fresh = !taken?.length;
    return insertDraft("strict", supabase, {
      client_id: data.client_id,
      name: fresh ? template.name : copyName(template.name),
      draft: template.definition,
      ...(fresh ? { key: template.key } : { copyOf: template.key }),
      ...withFolder(data.folder_id),
    });
  });
}

// Structure only (a half-filled step saves); the write lands only on the version the builder last saw, and never on a workflow in the trash
// (a stale tab gets WF001 there; Task 78).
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
      .is("deleted_at", null)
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
    // a calculation whose amount comes from another field is checked against the client's field types (Task 76), read only when needed
    const fromField = loose.ok && walkNodes(loose.def).some(({ node }) => node.type === "action" && node.kind === "calc" && typeof paramsOf(node.params).amount === "object");
    let fields: { object: string; key: string; type: string }[] | undefined;
    if (fromField) {
      const { data: found, error: fieldsError } = await supabase.from("field_definitions").select("object, key, type").eq("client_id", row.client_id);
      if (fieldsError) throw dbFailure(fieldsError, "load the custom fields");
      fields = found ?? [];
    }
    const errors = [...(strict.ok ? [] : strict.errors), ...(loose.ok ? publishErrors(loose.def, fields) : [])];
    // EN10: a funding or credit-repair client's amounts never leave for another tool (the step refuses them at run time too). Ruling EN970
    // (F2-P): a funding client of Trifecta's own agency may send them to its own endpoints.
    const pack = row.clients?.pack_key ?? null;
    if (loose.ok && isStatusOnly(pack) && !ownFunding(pack, pack === "funding" && (await getOwnAgencyClient(row.client_id)))) {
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
    // Task 26 (carry 9): the default payment provider's connection joins what the version needs
    const { data: payment, error: paymentError } = await supabase.from("payment_settings").select("default_provider").eq("client_id", row.client_id).maybeSingle();
    if (paymentError) throw dbFailure(paymentError, "read the payment settings");
    const { data: version, error } = await supabase.rpc("workflow_publish", {
      p_workflow_id: data.id,
      p_expected_updated_at: row.updated_at,
      p_needs: connectionProviders(neededConnectors(strict.def), { email_provider: settings?.email_provider ?? null, sms_provider: settings?.sms_provider ?? null, payment_provider: payment?.default_provider ?? null }),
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

// Any member who reaches the client: the version's definition becomes the draft, which the builder shows from here. Not for a workflow in
// the trash (WF007, Task 78).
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

// ---------------------------------------------------------------- delete, restore and folders (Task 78)

// Owners and admins, a workflow that is off (WF009). It waits in the trash for 90 days; its live runs that are not paused end (EN78).
export async function deleteWorkflow(input: { id: number }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ id: workflowId }), input);
    await adminOf(supabase, userId, data.id);
    const { error } = await supabase.rpc("workflow_delete", { p_workflow_id: data.id });
    if (error) throw dbFailure(error, "delete the workflow");
    return { ok: true, data: null };
  });
}

// Owners and admins: a workflow in the trash comes back off, with its versions, folder and history.
export async function restoreWorkflow(input: { id: number }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ id: workflowId }), input);
    const { data: row, error: readError } = await supabase.from("workflows").select("client_id").eq("id", data.id).maybeSingle();
    if (readError) throw dbFailure(readError, "load the workflow");
    if (!row) throw fail(NOT_FOUND);
    await requireClientAdmin(supabase, userId, row.client_id);
    const { error } = await supabase.rpc("workflow_restore", { p_workflow_id: data.id });
    if (error) throw dbFailure(error, "restore the workflow");
    return { ok: true, data: null };
  });
}

// ---------------------------------------------------------------- folders (Task 97, ruling EN206)

const FOLDER_MAX = 60; // workflow_folders.name's check, in characters (an emoji is one)
const MOVE_MAX = 500; // workflows moved at once
const folderName = z
  .string()
  .trim()
  .min(1, "Enter a folder name")
  .refine((folder) => Array.from(folder).length <= FOLDER_MAX, `Use ${FOLDER_MAX} characters or fewer`);
const NAME_TAKEN = "A folder with this name is already there. Choose another name.";

// Whoever may edit the workflows (row-level security decides) moves one or many: the folder and nothing else, so no version is made, the
// draft and its stamp stay, and the builder's next save is not refused. null takes them out of any folder. The count is how many moved
// (one in the trash, or not the member's to edit, does not). C64: only the client's own, the one whose list the rows were dragged onto, so a
// workflow dragged in from another client's tab is refused as an unknown one is.
export async function moveToFolder(input: { client_id: number; ids: number[]; folder_id: number | null }): Promise<ActionResult<{ count: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(
      z.object({ client_id: recordId("Choose a client"), ids: z.array(workflowId).min(1, "Choose a workflow").max(MOVE_MAX), folder_id: inFolder }),
      input,
    );
    const { data: rows, error } = await supabase
      .from("workflows")
      .update({ folder_id: data.folder_id })
      .eq("client_id", data.client_id)
      .in("id", [...new Set(data.ids)])
      .is("deleted_at", null)
      .select("id");
    if (error && folderGone(error)) throw fail(FOLDER_GONE);
    if (error) throw dbFailure(error, "move the workflows");
    if (!rows?.length) throw fail(NOT_FOUND);
    return { ok: true, data: { count: rows.length } };
  });
}

// The folder's client, read through row-level security, then the caller must own or administer it. `clientId` (C64): only a folder of
// that client is there.
async function folderAdmin(supabase: Supabase, userId: string, id: number, clientId?: number) {
  const query = supabase.from("workflow_folders").select("client_id").eq("id", id);
  const { data, error } = await (clientId === undefined ? query : query.eq("client_id", clientId)).maybeSingle();
  if (error) throw dbFailure(error, "load the folder");
  if (!data) throw fail(FOLDER_GONE);
  await requireClientAdmin(supabase, userId, data.client_id);
}

// A write to a folder: a name taken among its new siblings (23505) and the database's level rules (WF010, WF011) in words.
function folderWrite(rows: { id: number }[] | null, error: { code?: string; message?: string } | null, what: string, taken: "field" | "move"): ActionResult<{ id: number }> {
  if (error?.code === "23505" && taken === "field") return { ok: false, error: NAME_TAKEN, fieldErrors: { name: NAME_TAKEN } };
  if (error?.code === "23505") throw fail("A folder with this name is already there. Rename one of them first.");
  if (error && folderGone(error)) throw fail(FOLDER_GONE);
  return writtenId(rows, error, what, FOLDER_GONE);
}

// Owners and admins: a new folder, empty, at the top or inside another (3 levels at most).
export async function createFolder(input: { client_id: number; name: string; parent_id: number | null }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ client_id: recordId("Choose a client"), name: folderName, parent_id: inFolder }), input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: rows, error } = await supabase.from("workflow_folders").insert({ client_id: data.client_id, name: data.name, parent_id: data.parent_id }).select("id");
    return folderWrite(rows, error, "create the folder", "field");
  });
}

// Owners and admins.
export async function renameFolder(input: { id: number; name: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ id: folderId, name: folderName }), input);
    await folderAdmin(supabase, userId, data.id);
    const { data: rows, error } = await supabase.from("workflow_folders").update({ name: data.name }).eq("id", data.id).select("id");
    return folderWrite(rows, error, "rename the folder", "field");
  });
}

// Owners and admins: into another folder, or to the top (null). Never inside itself or one of its own subfolders, never past 3 levels.
// C64: a folder of the client whose list it was dropped on only (one dragged in from another client's tab is not there).
export async function moveFolder(input: { client_id: number; id: number; parent_id: number | null }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ client_id: recordId("Choose a client"), id: folderId, parent_id: inFolder }), input);
    await folderAdmin(supabase, userId, data.id, data.client_id);
    const { data: rows, error } = await supabase
      .from("workflow_folders")
      .update({ parent_id: data.parent_id })
      .eq("id", data.id)
      .eq("client_id", data.client_id)
      .select("id");
    return folderWrite(rows, error, "move the folder", "move");
  });
}

// Owners and admins (the database checks the role). The folder's workflows and subfolders move up one level first; no workflow is deleted.
export async function deleteFolder(input: { id: number }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: folderId }), input);
    const { error } = await supabase.rpc("workflow_folder_delete", { p_folder_id: data.id });
    if (error?.code === "23505") throw fail("A subfolder has the same name as a folder one level up. Rename one of them first.");
    if (error) throw dbFailure(error, "delete the folder");
    return { ok: true, data: null };
  });
}

// ---------------------------------------------------------------- the test run, the run log's bulk actions, manual starts (Task 14)

// Any member who reaches the client. The stored draft (strictly parsed) walks one contact through, with that contact's real data: each
// branch is decided, each message rendered and put to the send gate (send_gate_preview, asked for the time the run would reach it), and
// waits are fast-forwarded. Nothing is applied and nothing is sent. The steps are logged as a test run (workflow_test_log): codes and
// times only; the rendered messages go back to the page and are never stored.
// `deal` (a deal workflow only): the name of the deal the test read, null when the contact has none.
// `run`: the test's entry in the run log (Task 95j: "Open in run log").
export async function runWorkflowTest(input: { id: number; contact_id: number }): Promise<ActionResult<{ steps: TestStep[]; deal?: string | null; run: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: workflowId, contact_id: recordId("Choose a contact") }), input);
    const row = await readWorkflow(supabase, data.id);
    const strict = parseDefinition(row.draft, "strict");
    if (!strict.ok) {
      const failed = refusal(strict.errors);
      const count = Object.keys(failed.fieldErrors).length;
      return { ...failed, error: `Fix ${count} ${count === 1 ? "step" : "steps"} before a test run.` };
    }
    const { data: contact, error } = await supabase.from("contacts").select("id, first_name, email, timezone").eq("client_id", row.client_id).eq("id", data.contact_id).maybeSingle();
    if (error) throw dbFailure(error, "load the contact");
    if (!contact) throw fail("Contact not found.");
    const facts = await clientFacts(supabase, row.client_id);
    const clientId = row.client_id;
    const now = new Date();
    // A deal workflow's run reads its own deal, whatever its status: the test takes the contact's most recently updated deal and says which.
    // Any other run reads the contact's most recently updated deal of any status too (loadFacts, EN71).
    let subject: { subject_type: "contact" | "opportunity"; subject_id: number } = { subject_type: "contact", subject_id: contact.id };
    let deal: string | null | undefined;
    let standIn = false; // a deal workflow tested on a contact with no deal: the contact stands in for the draw
    if (strict.def.settings.subject === "opportunity") {
      const { data: latest, error: dealError } = await supabase
        .from("opportunities")
        .select("id, name")
        .eq("client_id", clientId)
        .eq("contact_id", contact.id)
        .order("updated_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (dealError) throw dbFailure(dealError, "load the contact's deal");
      deal = latest?.name ?? null;
      if (latest) subject = { subject_type: "opportunity", subject_id: latest.id };
      else standIn = true;
    }
    // what the branches read, as the executor reads it (Task 73), through this member's row-level security; a test has no trigger
    const conditionFacts = await loadFacts(supabase, { client_id: clientId, contact_id: contact.id, ...subject, trigger_id: null }, now.getTime(), facts.context.client.timezone).catch(
      (error: unknown) => {
        throw error instanceof DbError ? dbFailure({ code: error.code, message: "" }, "read the contact's records") : error;
      },
    );

    // the names a step's sentence uses, as its card shows them: field labels and types, workflow names (Task 76)
    const [fieldRows, workflowRows, templateRows] = await Promise.all([
      supabase.from("field_definitions").select("object, key, label, type").eq("client_id", clientId),
      supabase.from("workflows").select("id, key, name").eq("client_id", clientId),
      supabase.from("signing_templates").select("id, name").eq("client_id", clientId), // Task 85b
    ]);
    if (fieldRows.error) throw dbFailure(fieldRows.error, "load the custom fields");
    if (workflowRows.error) throw dbFailure(workflowRows.error, "load the workflows");
    if (templateRows.error) throw dbFailure(templateRows.error, "load the signing templates");

    const steps = await simulateRun(strict.def, {
      facts: conditionFacts,
      names: describeNames(fieldRows.data ?? [], workflowRows.data ?? [], undefined, templateRows.data ?? []),
      subject: { workflowId: data.id, type: subject.subject_type, id: subject.subject_id, ...(standIn ? { standIn } : {}) }, // the record a live run is for: a split draws on it
      async gate(channel, purpose, sendAnyway, contentClass, at, body) {
        const { data: decision, error: gateError } = await supabase.rpc("send_gate_preview", {
          p_client_id: clientId,
          p_contact_id: contact.id,
          p_channel: channel,
          p_purpose: purpose,
          p_workflow_id: data.id,
          p_content_class: contentClass as string,
          p_send_anyway: sendAnyway,
          p_at: at.toISOString(),
          ...(body !== undefined && { p_body: body }), // Ruling EN970 (F2-P): our own funding client's text meets the offer check
        });
        if (gateError) throw dbFailure(gateError, "check the sending rules");
        const answer = decision as GateDecision;
        // an email needs an address too (engine_begin's NO_EMAIL)
        return answer.decision === "send" && channel === "email" && !contact.email ? { decision: "block", reason: "NO_EMAIL", fallback: "task" } : answer;
      },
      async closedUntil(at) {
        const { data: until, error: closedError } = await supabase.rpc("client_closed_until", { p_client_id: clientId, p_at: at.toISOString() });
        if (closedError) throw dbFailure(closedError, "read the closed days");
        return until ? new Date(until) : null;
      },
      // the links a real send makes per contact (Task 21) read as words here: a test run mints no live link. Task C200 fix round 1 (M3): the
      // change links are samples on the app's address, so the test shows the lines a real send carries while each change is open
      context: { ...facts.context, contact: { first_name: contact.first_name?.trim() || null }, links: { review: "[review link]", unsubscribe: "[unsubscribe link]", ...sampleChangeLinks() } },
      zone: contact.timezone ?? facts.context.client.timezone,
      now,
      canSend: facts.demo ? { email: true, sms: true } : { email: facts.status.email, sms: facts.status.sms },
      statusOnly: isStatusOnly(row.clients?.pack_key ?? null),
    });

    const logged = steps.map((step) => ({ node_id: step.nodeId || null, kind: step.kind, reason_code: step.reason ?? null, detail: step.detail ?? {} }));
    const { data: run, error: logError } = await supabase.rpc("workflow_test_log", { p_workflow_id: data.id, p_contact_id: contact.id, p_steps: logged as unknown as Json });
    if (logError) throw dbFailure(logError, "save the test run");
    return { ok: true, data: { steps, run, ...(deal === undefined ? {} : { deal }) } };
  });
}

// A test run's sample reschedule and cancel links (Task C200 fix round 1, M3): no token is made; their words when the app has no address.
function sampleChangeLinks(): { reschedule: string; cancel: string } {
  const paths = changePaths("sample");
  try {
    return { reschedule: appUrl(paths.reschedule), cancel: appUrl(paths.cancel) };
  } catch {
    return { reschedule: "[reschedule link]", cancel: "[cancel link]" };
  }
}

const runIds =z.object({ ids: z.array(recordId("Choose a run")).min(1, "Choose at least one run").max(100, "Choose 100 runs or fewer") });

// Owners and admins (requireClientAdmin for each run's client, read through row-level security; the definers check again: CR007).
// Retry and Skip go through enrollments_act, which never runs a step again that ran or may have (EN46).
async function actOnRuns(input: { ids: number[] }, act: "enrollment_retry" | "enrollment_skip" | "enrollment_remove", what: string): Promise<ActionResult<{ count: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(runIds, input);
    const { data: runs, error } = await supabase.from("enrollments").select("id, client_id, workflow_id, status, error_code").in("id", data.ids);
    if (error) throw dbFailure(error, "load the runs");
    if (!runs?.length) throw fail("Those runs were not found.");
    for (const clientId of new Set(runs.map((run) => run.client_id))) await requireClientAdmin(supabase, userId, clientId);
    // EN78: a run of a workflow in the trash waits for its restore (the database leaves it alone too); Remove still ends it
    if (act !== "enrollment_remove") {
      const workflowIds = [...new Set(runs.map((run) => run.workflow_id))];
      const { data: trashed, error: trashError } = await supabase.from("workflows").select("id").in("id", workflowIds).not("deleted_at", "is", null);
      if (trashError) throw dbFailure(trashError, "load the workflows");
      if (trashed?.length) throw fail("This workflow was deleted. Restore it before you retry or skip its runs.");
    }
    // a run paused at its 500th step pauses again at once on Retry or Skip (carry 2): those are left to Remove
    const ids = runs.filter((run) => act === "enrollment_remove" || !(run.status === "paused" && run.error_code === "LOOP_NODE_VISITS")).map((run) => run.id);
    if (!ids.length) return { ok: true, data: { count: 0 } };
    const { data: count, error: actError } = await supabase.rpc(act, { p_ids: ids });
    if (actError) throw dbFailure(actError, what);
    return { ok: true, data: { count } };
  });
}

export async function retryRuns(input: { ids: number[] }): Promise<ActionResult<{ count: number }>> {
  return actOnRuns(input, "enrollment_retry", "retry the runs");
}

export async function skipRuns(input: { ids: number[] }): Promise<ActionResult<{ count: number }>> {
  return actOnRuns(input, "enrollment_skip", "skip the step");
}

export async function removeRuns(input: { ids: number[] }): Promise<ActionResult<{ count: number }>> {
  return actOnRuns(input, "enrollment_remove", "remove the runs");
}

// Any member who reaches the client: queues a start of an "on" workflow with a "Started from a contact" trigger (WF004 otherwise). The
// engine starts the run on its next tick, within a minute, unless the workflow's re-entry rule says no.
export async function startManualRun(input: { workflow_id: number; contact_id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ workflow_id: recordId("Choose a workflow"), contact_id: recordId("Choose a contact") }), input);
    const { data: id, error } = await supabase.rpc("enrollment_start_manual", { p_workflow_id: data.workflow_id, p_contact_id: data.contact_id });
    if (error) throw dbFailure(error, "start the workflow");
    return { ok: true, data: { id } };
  });
}

// Task 23: email replies land in the owner's inbox (Gmail is send-only), so any member who reaches the client presses "Mark replied": one
// message.replied for the contact, which resumes runs waiting for a reply and ends those whose workflow stops on one (the next tick).
export async function markReplied(input: { contact_id: number }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ contact_id: recordId("Choose a contact") }), input);
    const { error } = await supabase.rpc("contact_mark_replied", { p_contact_id: data.contact_id });
    if (error) throw dbFailure(error, "mark the reply");
    return { ok: true, data: null };
  });
}

// ---------------------------------------------------------------- adding contacts in bulk (Task 77)

const BULK_LIMIT = 10_000; // [A] enrollment_jobs.total
const LABEL_MAX = 100; // enrollment_jobs.selection_label
const YEAR_MS = 365 * 86_400_000;
const UNIT_MINUTES = { minutes: 1, hours: 60, days: 1_440 } as const;

// A saved list of the client, everyone who matches contact conditions (the contact list's own rules), or chosen contacts. It travels in the
// request body only, never in an address.
const bulkShapes = z.union([
  z.strictObject({ segment_id: recordId("Choose a saved list") }),
  z.strictObject({ filter: segmentFilterSchema }),
  z.strictObject({ ids: z.array(recordId("Choose a contact")).min(1, "Choose at least one contact").max(BULK_LIMIT, CODE_MESSAGES.WF005!) }),
]);
// The ids cap is checked first, on the length alone, under selection.ids: zod 4.6.7 (GHSA-mrhx-c7xc-m3w5) stops an over-long array
// before its items, and a plain union whose options all stop says only "Invalid input" (EN385). The union never reads more than
// BULK_LIMIT ids.
const bulkSelection = z
  .unknown()
  .refine((value) => !(isRecord(value) && Array.isArray(value.ids) && value.ids.length > BULK_LIMIT), { message: CODE_MESSAGES.WF005!, path: ["ids"] })
  .pipe(bulkShapes);
export type BulkSelection = z.input<typeof bulkShapes>;
// `reentry`: the live version's re-entry rule, which decides how `already_in` was counted and how it is worded (I1); `filtered_out`: those the
// "Started from a contact" trigger's own filter will skip (fix round 2), each contact counted once
export type BulkPreview = { total: number; already_in: number; filtered_out: number; no_marketing_sms: number; no_marketing_email: number; reentry: string };

const BATCH_SIZE = "Use 1 to 1,000 contacts per batch.";
const TOO_CLOSE = "Leave at least 5 minutes between batches.";
// "Spread out": `size` contacts every `every` minutes, hours or days, from 5 minutes to 7 days apart (enrollment_jobs' checks)
const bulkBatch = z
  .object({
    size: z.int(BATCH_SIZE).min(1, BATCH_SIZE).max(1_000, BATCH_SIZE),
    every: z.int("Enter a whole number.").positive(TOO_CLOSE),
    unit: z.enum(["minutes", "hours", "days"]),
  })
  .check((ctx) => {
    const minutes = ctx.value.every * UNIT_MINUTES[ctx.value.unit];
    if (minutes < 5) ctx.issues.push({ code: "custom", message: TOO_CLOSE, input: ctx.value, path: ["every"] });
    if (minutes > 10_080) ctx.issues.push({ code: "custom", message: "Leave 7 days or less between batches.", input: ctx.value, path: ["every"] });
  });
export type BulkBatch = z.input<typeof bulkBatch>;
// what <input type="datetime-local"> holds: a wall-clock time, read in the client's zone on the server
const wallClock = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter a date and time.");

// An SSN or card number is removed (M9); the rest is kept as written, to at most 100 characters (the database counts characters, not
// UTF-16 units).
const clipLabel = (text: string) => {
  const chars = Array.from(stripSensitive(text.trim()).text);
  return chars.length > LABEL_MAX ? `${chars.slice(0, LABEL_MAX - 1).join("")}…` : chars.join("");
};

async function countSelection(supabase: Supabase, workflow: number, selection: z.output<typeof bulkSelection>): Promise<BulkPreview> {
  const { data: rows, error } = await supabase.rpc("enrollment_job_preview", { p_workflow_id: workflow, p_selection: selection as Json });
  if (error) throw dbFailure(error, "count the contacts");
  const row = rows?.[0];
  if (!row) throw fail("Could not count the contacts. Please try again.");
  return row;
}

// The words the run log shows for a selection: the saved list's name, the conditions in words, or how many of the chosen contacts are this
// client's (M6: the database's count, as the job's total will be; an id of another client or of a contact that is gone is not counted).
// A condition's value is shown as typed (it is in the saved filter already), except an SSN or card number (clipLabel).
async function selectionLabel(supabase: Supabase, clientId: number, workflow: number, selection: z.output<typeof bulkSelection>): Promise<string> {
  if ("segment_id" in selection) {
    const { data, error } = await supabase.from("segments").select("name").eq("client_id", clientId).eq("id", selection.segment_id).maybeSingle();
    if (error) throw dbFailure(error, "load the saved list");
    if (!data) throw fail("That saved list no longer exists.");
    return clipLabel(data.name) || "A saved list";
  }
  if ("filter" in selection) {
    const { data, error } = await supabase.from("field_definitions").select("key, label").eq("client_id", clientId).eq("object", "contact");
    if (error) throw dbFailure(error, "load the custom fields");
    return clipLabel(`Everyone who matches: ${describeFilter(selection.filter, new Map((data ?? []).map((f) => [f.key, f.label])))}`);
  }
  const { total } = await countSelection(supabase, workflow, selection);
  return `${total} chosen ${total === 1 ? "contact" : "contacts"}`;
}

// Any member who reaches the client: who the selection holds, who is already in this workflow (counted and worded by its re-entry rule),
// who its start filter will skip, and who has not agreed to marketing texts or emails (the send gate holds those messages; the preview only
// says so).
export async function previewBulkAdd(input: { workflow_id: number; selection: BulkSelection }): Promise<ActionResult<BulkPreview>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ workflow_id: workflowId, selection: bulkSelection }), input);
    return { ok: true, data: await countSelection(supabase, data.workflow_id, data.selection) };
  });
}

// Owners and admins (requireClientAdmin, then the definer again: CR007). Now (at null) or at a wall-clock time in the CLIENT's zone, never
// the browser's (a time in a spring-forward gap is the moment the clocks change, as the engine's private.local_instant reads it: EN80); all
// at once, or `batch.size` contacts every `batch.every` minutes, hours or days. The database takes a snapshot of the selection and queues one
// start per contact (WF004, WF005, WF006, WF008 refuse with nothing written).
export async function startBulkAdd(input: {
  workflow_id: number;
  selection: BulkSelection;
  at: string | null;
  batch: BulkBatch | null;
}): Promise<ActionResult<{ id: number; total: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ workflow_id: workflowId, selection: bulkSelection, at: wallClock.nullable(), batch: bulkBatch.nullable() }), input);
    const { data: workflow, error } = await supabase.from("workflows").select("client_id, clients(timezone)").eq("id", data.workflow_id).is("deleted_at", null).maybeSingle();
    if (error) throw dbFailure(error, "load the workflow");
    if (!workflow) throw fail(NOT_FOUND);
    await requireClientAdmin(supabase, userId, workflow.client_id);
    let startAt: string | null = null;
    if (data.at !== null) {
      startAt = wallClockToIso(data.at, workflow.clients?.timezone ?? "UTC");
      if (!startAt) throw invalid({ at: "Enter a date and time." });
      if (Date.parse(startAt) < Date.now() - 60_000) throw invalid({ at: "Pick a time that has not passed yet." });
      if (Date.parse(startAt) > Date.now() + YEAR_MS) throw invalid({ at: "Pick a time within the next year." });
    }
    const selection = "ids" in data.selection ? { ids: [...new Set(data.selection.ids)] } : data.selection;
    const { data: id, error: createError } = await supabase.rpc("enrollment_job_create", {
      p_workflow_id: data.workflow_id,
      p_selection: selection as Json,
      p_selection_label: await selectionLabel(supabase, workflow.client_id, data.workflow_id, selection),
      p_start_at: startAt as string,
      p_batch_size: (data.batch?.size ?? null) as number,
      p_every_minutes: (data.batch ? data.batch.every * UNIT_MINUTES[data.batch.unit] : null) as number,
    });
    if (createError) throw dbFailure(createError, "start the bulk add");
    const { data: job, error: jobError } = await supabase.from("enrollment_jobs").select("total").eq("id", id).maybeSingle();
    if (jobError) throw dbFailure(jobError, "load the bulk add");
    return { ok: true, data: { id, total: job?.total ?? 0 } };
  });
}

// Owners and admins: the contacts still waiting for their batch are not added; runs already started go on.
export async function cancelBulkAdd(input: { id: number }): Promise<ActionResult<{ count: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ id: recordId("Choose a bulk add") }), input);
    const { data: job, error } = await supabase.from("enrollment_jobs").select("client_id").eq("id", data.id).maybeSingle();
    if (error) throw dbFailure(error, "load the bulk add");
    if (!job) throw fail("That bulk add was not found.");
    await requireClientAdmin(supabase, userId, job.client_id);
    const { data: count, error: cancelError } = await supabase.rpc("enrollment_job_cancel", { p_job_id: data.id });
    if (cancelError) throw dbFailure(cancelError, "cancel the rest");
    return { ok: true, data: { count } };
  });
}

const SEARCH_PAGE = 50;
type FoundRun = { id: number; contact_name: string; status: string; node_id: string | null; started_at: string };

// Any member: the contacts that match the search (search_contacts, a POST, so the term never reaches an address or a log), then this
// workflow's runs for them, newest first.
export async function findContactRuns(input: { workflow_id: number; q: string }): Promise<ActionResult<{ runs: FoundRun[]; note: string | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(
      z.object({ workflow_id: workflowId, q: z.string().trim().min(1, "Type part of a name, an email or a phone number").max(200, "Use 200 characters or fewer") }),
      input,
    );
    const { data: workflow, error } = await supabase.from("workflows").select("client_id").eq("id", data.workflow_id).maybeSingle();
    if (error) throw dbFailure(error, "load the workflow");
    if (!workflow) throw fail(NOT_FOUND);
    // code only: an error message can echo the search text
    const { data: found, error: searchError } = await supabase.rpc("search_contacts", { p_client_id: workflow.client_id, p_q: data.q, p_tag: "" });
    if (searchError) throw dbFailure({ code: searchError.code }, "search the contacts");
    // search_contacts answers a page of 50, and one more when more match: only that page is looked at
    const contacts = new Map((found ?? []).slice(0, SEARCH_PAGE).map((contact) => [contact.id, contact]));
    const note = (found ?? []).length > SEARCH_PAGE ? `Showing runs for the first ${SEARCH_PAGE} matching contacts; type more of the name.` : null;
    if (contacts.size === 0) return { ok: true, data: { runs: [], note } };
    const { data: runs, error: runError } = await supabase
      .from("enrollments")
      .select("id, contact_id, status, node_id, error_code, next_run_at, started_at, test")
      .eq("workflow_id", data.workflow_id)
      .in("contact_id", [...contacts.keys()])
      .order("started_at", { ascending: false })
      .limit(50);
    if (runError) throw dbFailure(runError, "load the runs");
    const now = Date.now();
    const nobody = { first_name: null, last_name: null, email: null, phone: null };
    return {
      ok: true,
      data: {
        runs: (runs ?? []).map((run) => ({
          id: run.id,
          contact_name: contactName((run.contact_id === null ? undefined : contacts.get(run.contact_id)) ?? nobody),
          status: run.test ? "Test finished: nothing was sent" : runStatus(run, now),
          node_id: run.node_id,
          started_at: run.started_at,
        })),
        note,
      },
    };
  });
}
