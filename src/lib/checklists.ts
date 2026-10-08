import { z } from "zod";
import { type ChecklistItem, checklistItemSchema } from "@/lib/packs/schema";
import { addDays, localDate, wallClockToIso } from "@/lib/time";

// The columns of tasks_checklist_once, in order: what "the same task on the same deal" means to the database.
export const CHECKLIST_CONFLICT = "opportunity_id,checklist_stage_id,checklist_item";

export type ChecklistTask = { title: string; due_at: string; checklist_item: number };

// The tasks a checklist adds when pressed at `now`: each is due at 23:59 on the client's local date plus `due_in_days`.
// `checklist_item` is the item's position in the list, which is what makes a second press add nothing.
export function checklistTasks(items: ChecklistItem[], now: Date, timeZone: string): ChecklistTask[] {
  const today = localDate(now, timeZone);
  return items.map(({ title, due_in_days }, checklist_item) => {
    const day = addDays(today, due_in_days);
    const due_at = wallClockToIso(`${day}T23:59`, timeZone);
    if (!due_at) throw new Error(`Could not read 23:59 of ${day} in ${timeZone}`);
    return { title, due_at, checklist_item };
  });
}

// The database only checks that a stage's checklist is an array, and a member can write any JSON there, so read it like input:
// anything that is not a whole valid list (1 to 30 items, as the pack format allows) is no checklist at all.
export function checklistOf(raw: unknown): ChecklistItem[] {
  const parsed = z.array(checklistItemSchema).min(1).max(30).safeParse(raw);
  return parsed.success ? parsed.data : [];
}
