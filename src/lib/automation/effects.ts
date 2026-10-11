// What an internal step does to the client's records: the action's parsed (and rendered) params turned into one effect of the fixed list
// engine_effect applies (Task 7). buildEffect is pure; loadRecord first reads what an effect needs, through the run's scopedDb: the
// deal's stage checklist (with F's Tier 2 lock) and the field's definition (the custom-field rules members' edits follow).
import { checklistOf, checklistTasks } from "@/lib/checklists";
import type { Json, Tables } from "@/lib/database.types";
import { validateCustom } from "@/lib/fields/validate";
import { BUSINESS_CREDIT, TIER2_STAGE, tier2Lock, verifiedCount } from "@/lib/funding/tradelines";
import type { ChecklistItem } from "@/lib/packs/schema";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { DbError } from "./errors";

export type Effect = { kind: string } & { [key: string]: Json | undefined };

// What loadRecord found: the client's zone (due dates), the deal's stage and its checklist, a field value in its stored form.
export type EffectRecord = { timezone: string; stage?: { id: number; items: ChecklistItem[] }; value?: Json };

const HOUR = 3_600_000;
const dbError = (what: string, error: { code?: string }) => new DbError(what, error.code);

export function buildEffect(kind: string, params: Record<string, unknown>, record: EffectRecord, now: number): Effect {
  const p = params as Record<string, Json | undefined>;
  switch (kind) {
    case "add_tag":
      return { kind: "tag_add", tag: p.tag };
    case "remove_tag":
      return { kind: "tag_remove", tag: p.tag };
    case "create_task":
      // no due_in_hours: due when the step runs
      return { kind: "task_create", title: p.title, due_at: new Date(now + (typeof p.due_in_hours === "number" ? p.due_in_hours : 0) * HOUR).toISOString() };
    case "add_note":
      return { kind: "note_add", text: p.text };
    case "set_field":
      return { kind: "field_set", object: p.object, key: p.key, value: record.value ?? p.value };
    case "move_stage":
      return { kind: "stage_move", pipeline_key: p.pipeline_key, stage_key: p.stage_key };
    case "create_deal":
      return { kind: "deal_create", name: p.name, pipeline_key: p.pipeline_key, stage_key: p.stage_key, value_cents: p.value_cents };
    case "assign_owner":
      // turns: the next person is picked inside engine_apply, under the run's lease, so one step key picks once (Task 68)
      return p.mode === "rotate" ? { kind: "owner_rotate", users: p.users, only_unassigned: p.only_unassigned } : { kind: "owner_assign", user_id: p.user_id };
    case "add_stage_checklist":
      // with no deal (a contact's run) there are no rows, and engine_effect refuses the step (23514)
      return {
        kind: "checklist_add",
        stage_id: record.stage?.id ?? null,
        rows: record.stage ? checklistTasks(record.stage.items, new Date(now), record.timezone) : [],
      };
    default:
      throw new Error(`No effect for the step kind ${kind}`);
  }
}

const oneOf = <T>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? (value[0] ?? null) : (value ?? null));

// The facts an effect needs, or the code it fails with.
export async function loadRecord(
  db: ScopedDb,
  run: Pick<Tables<"enrollments">, "subject_type" | "subject_id">,
  kind: string,
  params: Record<string, unknown>,
  client: { timezone: string; packKey: string | null },
): Promise<{ ok: true; record: EffectRecord } | { ok: false; code: string }> {
  const record: EffectRecord = { timezone: client.timezone };

  if (kind === "set_field") {
    // as checkReferences does for a person's edit: a field the client defines, with a value of its type, stored in its stored form
    const key = String(params.key);
    const { data, error } = await db.select("field_definitions", "key, type, options, required").eq("object", String(params.object)).eq("key", key);
    if (error) throw dbError("read the field", error);
    const defs = (data ?? []) as { key: string; type: string; options: unknown; required: boolean }[];
    if (defs.length === 0) return { ok: false, code: "FIELD_UNKNOWN" };
    const checked = validateCustom(defs, { [key]: params.value });
    return checked.ok ? { ok: true, record: { ...record, value: checked.value[key] as Json } } : { ok: false, code: "FIELD_INVALID" };
  }

  if (kind === "add_stage_checklist" && run.subject_type === "opportunity") {
    const { data: deal, error } = await db.select("opportunities", "id, stage_id").eq("id", run.subject_id).maybeSingle();
    if (error) throw dbError("read the deal", error);
    if (!deal) return { ok: true, record }; // gone: engine_effect refuses the step (23503)
    const { data: stage, error: stageError } = await db.select("pipeline_stages", "id, key, checklist, pipelines(key)").eq("id", deal.stage_id).maybeSingle();
    if (stageError) throw dbError("read the stage checklist", stageError);
    if (!stage) return { ok: true, record };
    // F's rule (src/lib/actions/checklists.ts): a business credit deal's Tier 2 checklist opens once enough tradelines are verified
    if (client.packKey === "funding" && stage.key === TIER2_STAGE && oneOf<{ key: string }>(stage.pipelines)?.key === BUSINESS_CREDIT) {
      const { data: tradelines, error: tradelineError } = await db.select("tradelines", "id, tradeline_reports(id)").eq("opportunity_id", deal.id);
      if (tradelineError) throw dbError("read the tradelines", tradelineError);
      if (tier2Lock(verifiedCount(tradelines ?? []))) return { ok: false, code: "TIER2_LOCKED" };
    }
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: client.timezone }); // clients.timezone is checked on write, not by the database
    } catch {
      return { ok: false, code: "TIMEZONE_INVALID" };
    }
    return { ok: true, record: { ...record, stage: { id: stage.id, items: checklistOf(stage.checklist) } } };
  }

  return { ok: true, record };
}
