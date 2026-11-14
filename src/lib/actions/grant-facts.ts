"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { stripBidi } from "@/lib/bidi";
import { one } from "@/lib/data/load";
import type { Json } from "@/lib/database.types";
import { loadFacts } from "@/lib/grants/data";
import { FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import { buildProfile } from "@/lib/grants/profile";
import { type Answer, type Change, claimFor, diffAnswers, FACT_STEPS, FIELD_ERRORS, FIELDS, NOTE_NEEDED, noteErrors } from "@/lib/grants/wizard";
import { requireModule } from "@/lib/plans/entitlements";
import { localDate } from "@/lib/time";
import { attempt, begin, blankText, dbFailure, fail, invalid, recordId, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Grant intelligence Task 10 (spec §9.2, §9.3, §8; ruling T10-a): the onboarding answers and the evidence library's confirm, reject and
// edit. Anyone who reaches the workspace may: owners and admins on every workspace, staff on the ones they are assigned to (spec §8, read
// here through row-level security, private.grant_workspace_ids(), and checked again by the grant_fact_* functions). Every answer is checked
// against its key's schema before anything is read; the note whatever is written confirmed needs is asked for at its field before any
// write; each refusal is said in the house words, never the database's text. A changed answer stays unconfirmed unless ticked (T10-g).

const NOT_FOUND = "This grant workspace was not found. Open Grant customers again.";
const ARCHIVED = "This grant workspace is archived, so its facts cannot change. An owner or admin can restore it.";
const FACT_NOT_FOUND = "This fact was not found. Open Evidence again.";
const CHANGED = "This fact changed meanwhile, or the workspace was archived. Open Evidence again to see it.";
const REPLACED = "This fact was replaced by a newer version. Open Evidence again to see it.";

const keys = Object.keys(FACT_CATALOGUE) as [FactKey, ...FactKey[]];
const stepSchema = z.object({
  workspace_id: recordId(),
  step: z.enum(FACT_STEPS),
  answers: z.partialRecord(z.enum(keys), z.strictObject({ value: z.unknown(), confirmed: z.boolean().optional(), note: z.string().optional() })),
});
export type SaveStepInput = z.input<typeof stepSchema>;

// The workspace through row-level security (none: the caller does not reach it), the grant desk on its plan, and still active.
async function activeWorkspace(supabase: Supabase, workspaceId: number): Promise<{ id: number; timezone: string }> {
  const { data, error } = await supabase.from("grant_workspaces").select("id, client_id, status, clients(timezone)").eq("id", workspaceId).maybeSingle();
  if (error) throw dbFailure(error, "read the grant workspace");
  if (!data) throw fail(NOT_FOUND);
  await requireModule(data.client_id, "grant_desk");
  if (data.status !== "active") throw fail(ARCHIVED);
  return { id: data.id, timezone: one(data.clients)?.timezone ?? "UTC" };
}

// One step's answers (spec §9.2): each checked against its key's schema, then only the changed ones written, in the catalogue's order. The
// profile they are compared with is read here, so two people's saves compare with what is saved now. Returns how many facts changed.
export async function saveWizardStep(input: SaveStepInput): Promise<ActionResult<{ saved: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(stepSchema, input);
    const errors: Record<string, string> = {};
    const answers: Partial<Record<FactKey, Answer>> = {};
    for (const [key, answer] of Object.entries(data.answers) as [FactKey, Answer][]) {
      if (FACT_CATALOGUE[key].step !== data.step) throw fail("These answers belong to another step. Open the step again.");
      const note = stripBidi(answer.note ?? "").trim();
      if (note.length > 500) errors[`${key}.note`] = "Use 500 characters or fewer";
      if (answer.value === null || answer.value === undefined) continue;
      const parsed = FACT_CATALOGUE[key].schema.safeParse(answer.value);
      if (!parsed.success) errors[key] = FIELD_ERRORS[FIELDS[key].kind];
      answers[key] = { value: parsed.data, confirmed: answer.confirmed, note };
    }
    if (Object.keys(errors).length > 0) throw invalid(errors);

    const workspace = await activeWorkspace(supabase, data.workspace_id);
    const profile = buildProfile(await loadFacts(supabase, workspace.id), localDate(new Date(), workspace.timezone));
    const changes = diffAnswers(profile, answers);
    const refused = noteErrors(changes);
    if (Object.keys(refused).length > 0) throw invalid(refused);

    let saved = 0;
    for (const change of changes) {
      const { error } = await write(supabase, workspace.id, change);
      if (error) {
        if (saved > 0) refresh();
        const words = error.code === "23505" ? "Someone changed this answer meanwhile. Open the step again to see the newest one."
          : error.code === "22023" ? "This answer changed meanwhile, or the workspace was archived. Open the step again to see it."
          : dbFailure(error, "save the answers").message;
        throw fail(saved > 0 ? `${words} Saved ${saved} of ${changes.length} changed answers.` : words);
      }
      saved += 1;
    }
    if (saved > 0) refresh();
    return { ok: true, data: { saved } };
  });
}

function write(supabase: Supabase, workspaceId: number, change: Change) {
  const value = change.value as Json;
  if (change.kind === "confirm") return supabase.rpc("grant_fact_confirm", { p_fact_id: change.factId!, p_note: change.note });
  if (change.kind === "edit") {
    return supabase.rpc("grant_fact_edit", { p_fact_id: change.factId!, p_claim: claimFor(change.key, value), p_value: value, p_note: change.note, p_confirm: change.confirmed });
  }
  return supabase.rpc("grant_fact_add", {
    p_workspace_id: workspaceId,
    p_field_key: change.key,
    p_claim: claimFor(change.key, value),
    p_value: value,
    p_source: "staff_entry",
    p_confirm: change.confirmed,
    p_note: change.note,
  });
}

// The fact through row-level security, not replaced by an edit (ruling T10-h; the grant_fact_* functions refuse it too), its workspace
// active and on the plan. One read finds the fact and the row that replaced it, if any.
async function reachableFact(supabase: Supabase, factId: number) {
  const { data, error } = await supabase
    .from("grant_facts")
    .select("id, workspace_id, field_key, state, supersedes_id")
    .or(`id.eq.${factId},supersedes_id.eq.${factId}`);
  if (error) throw dbFailure(error, "read the fact");
  const fact = data.find((f) => f.id === factId);
  if (!fact) throw fail(FACT_NOT_FOUND);
  if (data.some((f) => f.supersedes_id === factId)) throw fail(REPLACED);
  await activeWorkspace(supabase, fact.workspace_id);
  return fact;
}

const confirmSchema = z.object({ fact_id: recordId(), note: requiredText(NOTE_NEEDED, 500) });
const rejectSchema = z.object({ fact_id: recordId(), note: blankText(500) });
// claim: a free claim's sentence; a catalogue key's claim is made here from its value (ruling T10-h)
const editSchema = z.object({ fact_id: recordId(), claim: blankText(1000).optional(), value: z.unknown(), note: requiredText(NOTE_NEEDED, 500) });

// Confirms a fact waiting for review, with how it was checked (spec §9.3).
export async function confirmFact(input: z.input<typeof confirmSchema>): Promise<ActionResult<{ fact_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(confirmSchema, input);
    await reachableFact(supabase, data.fact_id);
    const { error } = await supabase.rpc("grant_fact_confirm", { p_fact_id: data.fact_id, p_note: data.note });
    if (error?.code === "22023") throw fail(CHANGED);
    if (error) throw dbFailure(error, "confirm the fact");
    refresh();
    return { ok: true, data: { fact_id: data.fact_id } };
  });
}

// Rejects a fact; it stays in the library's history. A confirmed fact needs the reason it is wrong (grant_fact_reject's rule).
export async function rejectFact(input: z.input<typeof rejectSchema>): Promise<ActionResult<{ fact_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(rejectSchema, input);
    const fact = await reachableFact(supabase, data.fact_id);
    if (fact.state === "confirmed" && !data.note) throw invalid({ note: "Say why the confirmed fact is wrong" });
    const { error } = await supabase.rpc("grant_fact_reject", { p_fact_id: data.fact_id, p_note: data.note ?? "" });
    if (error?.code === "22023") throw fail(CHANGED);
    if (error) throw dbFailure(error, "reject the fact");
    refresh();
    return { ok: true, data: { fact_id: data.fact_id } };
  });
}

// Writes a new version of a fact that supersedes it (kept in the history), confirmed by the editor with the note (T3-a; p_confirm). A fact
// of a catalogue key needs a value its key's schema takes, and its claim is made from it; a free claim has its sentence and no value.
// Returns the new row's id.
export async function editFact(input: z.input<typeof editSchema>): Promise<ActionResult<{ fact_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(editSchema, input);
    const fact = await reachableFact(supabase, data.fact_id);
    const key = fact.field_key as FactKey | null;
    const parsed = key ? FACT_CATALOGUE[key].schema.safeParse(data.value) : null;
    if (parsed && !parsed.success) throw invalid({ value: FIELD_ERRORS[FIELDS[key!].kind] });
    if (!key && data.value !== null && data.value !== undefined) throw invalid({ value: "A fact with no question has no value" });
    const claim = key ? claimFor(key, parsed!.data) : data.claim;
    if (!claim) throw invalid({ claim: "Say the fact in one sentence" });
    const { data: id, error } = await supabase.rpc("grant_fact_edit", {
      p_fact_id: data.fact_id,
      p_claim: claim,
      p_value: (parsed?.data ?? null) as Json,
      p_note: data.note,
      p_confirm: true,
    });
    if (error?.code === "23505") throw fail("Someone changed this fact meanwhile. Open Evidence again to see the newest version.");
    if (error?.code === "22023") throw fail(CHANGED);
    if (error) throw dbFailure(error, "save the edit");
    refresh();
    return { ok: true, data: { fact_id: id } };
  });
}
