// What an internal step does to the client's records: the action's parsed (and rendered) params turned into one effect of the fixed list
// engine_effect applies (Task 7). buildEffect is pure; loadRecord first reads what an effect needs, through the run's scopedDb: the
// deal's stage checklist (with F's Tier 2 lock), the field's definition (the custom-field rules members' edits follow), the other
// workflow a step names (Task 76, in the run's own client), and a calculation's result with the value it was worked out from.
import { checklistOf, checklistTasks } from "@/lib/checklists";
import type { Json, Tables } from "@/lib/database.types";
import { validateCustom } from "@/lib/fields/validate";
import { BUSINESS_CREDIT, TIER2_STAGE, tier2Lock, verifiedCount } from "@/lib/funding/tradelines";
import { amountFieldType, type CalcOp, calculate, isCalcType } from "./calc";
import type { ChecklistItem } from "@/lib/packs/schema";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { isStatusOnly } from "./content";
import { DbError } from "./errors";

export type Effect = { kind: string } & { [key: string]: Json | undefined };

// What loadRecord found: the client's zone (due dates), the deal's stage and its checklist, a field value in its stored form, the other
// workflow's id, and for a calculation the value it read (engine_effect writes the result only while the field still holds it).
export type EffectRecord = { timezone: string; stage?: { id: number; items: ChecklistItem[] }; value?: Json; workflowId?: number; workflowName?: string; expect?: Json; balance?: number | null };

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
    case "contact.set_dnd":
      return { kind: "dnd_set", channels: p.channels, on: p.on }; // Task 28b
    case "set_field":
      return { kind: "field_set", object: p.object, key: p.key, value: record.value ?? p.value };
    case "move_stage":
      return { kind: "stage_move", pipeline_key: p.pipeline_key, stage_key: p.stage_key };
    case "create_deal":
      return { kind: "deal_create", name: p.name, pipeline_key: p.pipeline_key, stage_key: p.stage_key, value_cents: p.value === "deal_balance" ? (record.balance ?? undefined) : p.value_cents };
    case "assign_owner":
      // turns: the next person is picked inside engine_apply, under the run's lease, so one step key picks once (Task 68)
      return p.mode === "rotate" ? { kind: "owner_rotate", users: p.users, only_unassigned: p.only_unassigned } : { kind: "owner_assign", user_id: p.user_id };
    case "workflow.start":
      // EN32b (Task 83): a run this starts from a call-started run carries the call (enrollments.from_call, set when the run is inserted
      // from this event), and the send gate's text-back block refuses its texts too
      return { kind: "run_start", workflow_id: record.workflowId };
    case "workflow.remove":
      // "all" ends every other workflow's run here; the executor then ends this run too. A workflow that is gone has no runs to end.
      return p.from === "all_others" || p.from === "all" ? { kind: "runs_exit", all_others: true } : { kind: "runs_exit", workflow_ids: record.workflowId === undefined ? [] : [record.workflowId] };
    case "calc":
      return { kind: "field_set", object: p.object === "deal" ? "opportunity" : "contact", key: p.field, value: record.value, expect: record.expect };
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

// Money in the text validateCustom reads (dollars), so the field's own rules convert it to cents once: 17500 is "175.00".
const centsText = (cents: number) => `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

// The facts an effect needs, or the code it fails with (`workflow`: the name of a workflow that cannot be started, for the task title).
export async function loadRecord(
  db: ScopedDb,
  run: Pick<Tables<"enrollments">, "subject_type" | "subject_id" | "contact_id" | "workflow_id">,
  kind: string,
  params: Record<string, unknown>,
  client: { timezone: string; packKey: string | null },
): Promise<{ ok: true; record: EffectRecord } | { ok: false; code: string; workflow?: string }> {
  const record: EffectRecord = { timezone: client.timezone };

  if (kind === "workflow.start" || kind === "workflow.remove") {
    // this, all others and all name no workflow; one named is looked for in the run's client only (scopedDb), never another's. Their other
    // runs of this workflow name the run's own (engine_effect leaves this run out).
    const ref = (kind === "workflow.start" ? params.workflow : params.from) as { key: string } | { id: number } | string;
    if (kind === "workflow.remove" && ref === "other_runs") return { ok: true, record: { ...record, workflowId: run.workflow_id } };
    if (typeof ref !== "object") return { ok: true, record };
    const query = db.select("workflows", "id, name, enabled, deleted_at, trigger_kinds");
    const { data, error } = await ("key" in ref ? query.eq("key", ref.key) : query.eq("id", ref.id)).maybeSingle();
    if (error) throw dbError("read the other workflow", error);
    const target = data as { id: number; name: string; enabled: boolean; deleted_at: string | null; trigger_kinds: string[] } | null;
    // GoHighLevel's rule: only a workflow that is on and can be started from a contact takes them (engine_effect checks again, EN003).
    // Task 92-10b (C105): one that is gone (or another client's: the same code, so no existence oracle) or in Deleted is said as such, never
    // as "turn it on"
    if (kind === "workflow.start") {
      if (!target) return { ok: false, code: "TARGET_GONE" };
      if (target.deleted_at !== null) return { ok: false, code: "TARGET_DELETED", workflow: target.name };
      if (!target.enabled || !target.trigger_kinds.includes("manual")) return { ok: false, code: "TARGET_NOT_STARTABLE", workflow: target.name };
    }
    return { ok: true, record: target ? { ...record, workflowId: target.id, workflowName: target.name } : record };
  }

  if (kind === "calc") return loadCalc(db, run, params, record);

  // Task 35 review I-3: a new deal valued at what is left to pay on the run's deal (its value less what its invoices collected, never below
  // 0). A status-only client's deals never carry paid amounts (EN159), so its new deal gets no value.
  if (kind === "create_deal" && params.value === "deal_balance") {
    if (run.subject_type !== "opportunity" || isStatusOnly(client.packKey)) return { ok: true, record: { ...record, balance: null } };
    const [deal, invoices] = await Promise.all([
      db.select("opportunities", "value_cents").eq("id", run.subject_id).maybeSingle(),
      db.select("invoices", "amount_paid_cents").eq("opportunity_id", run.subject_id).neq("status", "void").is("parent_invoice_id", null), // re-review N-3: a late fee is not the job's price
    ]);
    if (deal.error) throw dbError("read the deal", deal.error);
    if (invoices.error) throw dbError("read the deal's invoices", invoices.error);
    const value = (deal.data as { value_cents: number | null } | null)?.value_cents ?? null;
    const collected = ((invoices.data ?? []) as { amount_paid_cents: number }[]).reduce((sum, i) => sum + i.amount_paid_cents, 0);
    return { ok: true, record: { ...record, balance: value === null ? null : Math.max(value - collected, 0) } };
  }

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

// "Calculate a value": the field's definition (a number, money or date field the client defines), the record's value now, the amount
// (a number, or another field's value on the same record), the result in the field's stored form through the field's own rules (what
// checkReferences runs for a person's edit), and the value it was worked out from. Nothing read here goes into the run's values or history.
async function loadCalc(
  db: ScopedDb,
  run: Pick<Tables<"enrollments">, "subject_type" | "subject_id" | "contact_id">,
  params: Record<string, unknown>,
  record: EffectRecord,
): Promise<{ ok: true; record: EffectRecord } | { ok: false; code: string }> {
  const object = params.object === "deal" ? "opportunity" : "contact";
  const field = String(params.field);
  const from = typeof params.amount === "object" && params.amount !== null ? String((params.amount as { field: unknown }).field) : null;
  // the run's own deal (a deal workflow) or its contact, as field_set writes them
  const id = object === "opportunity" ? (run.subject_type === "opportunity" ? run.subject_id : null) : run.contact_id;
  if (id === null) return { ok: false, code: "23514" };
  const { data, error } = await db.select("field_definitions", "key, type, options, required").eq("object", object).in("key", from ? [field, from] : [field]);
  if (error) throw dbError("read the fields", error);
  const defs = (data ?? []) as { key: string; type: string; options: unknown; required: boolean }[];
  const def = defs.find((d) => d.key === field);
  if (!def || (from && !defs.some((d) => d.key === from))) return { ok: false, code: "FIELD_UNKNOWN" };
  if (!isCalcType(def.type)) return { ok: false, code: "CALC_TYPE" };
  // the field the amount comes from must be the kind the calculation needs (publishing checks it too, but a field's type can change since)
  const source = from ? defs.find((d) => d.key === from) : undefined;
  if (source && source.type !== amountFieldType(def.type, params.op as CalcOp)) return { ok: false, code: "CALC_AMOUNT_TYPE" };
  const { data: row, error: rowError } = await db.select(object === "opportunity" ? "opportunities" : "contacts", "custom").eq("id", id).maybeSingle();
  if (rowError) throw dbError("read the record", rowError);
  if (!row) return { ok: false, code: "23503" };
  const custom = ((row as { custom: Json }).custom ?? {}) as Record<string, Json | undefined>;
  const current = custom[field] ?? null;
  const amount = from ? (custom[from] ?? null) : params.amount;
  if (amount === null || amount === "") return { ok: false, code: "CALC_EMPTY" };
  if (typeof amount !== "number" || (current !== null && typeof current !== "number" && typeof current !== "string")) return { ok: false, code: "CALC_TYPE" };
  const result = calculate({ type: def.type, value: current as number | string | null, op: params.op as CalcOp, amount });
  // an empty field reads as CALC_EMPTY in the run log ("a field it calculates with is empty"), not a message's missing value
  if (!result.ok) return { ok: false, code: result.code === "MISSING_VALUE" ? "CALC_EMPTY" : result.code };
  const checked = validateCustom([def], { [field]: def.type === "money" ? centsText(result.value as number) : result.value });
  return checked.ok ? { ok: true, record: { ...record, value: checked.value[field] as Json, expect: current } } : { ok: false, code: "FIELD_INVALID" };
}
