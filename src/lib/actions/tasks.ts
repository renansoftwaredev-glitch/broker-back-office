"use server";

import { z } from "zod";
import { attempt, begin, changes, checkTeam, idOnly, recordId, requiredText, teamMember, writtenId } from "./common";
import type { ActionResult } from "./result";

const dueAt = z.iso.datetime({ offset: true, error: "Use a date and time with a time zone" }).nullish();

const createSchema = z.object({
  client_id: recordId(),
  title: requiredText("Enter a title"),
  contact_id: recordId().nullish(),
  opportunity_id: recordId().nullish(),
  due_at: dueAt,
  assignee_user_id: teamMember,
});
// Task 86: an open task's title, due date and assignee; each left out stays as it is, null clears the due date or the assignee.
const updateSchema = z.object({
  client_id: recordId(),
  id: recordId(),
  title: requiredText("Enter a title").optional(),
  due_at: dueAt,
  assignee_user_id: teamMember,
});

export async function createTask(input: z.input<typeof createSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(createSchema, input);
    await checkTeam(supabase, userId, data.client_id, { assignee_user_id: data.assignee_user_id });
    const { data: rows, error } = await supabase.from("tasks").insert(data).select("id");
    return writtenId(rows, error, "save the task", "Task not found.");
  });
}

// Edits an open task (a done one is not touched: "not found or already completed"). The database writes the timeline line
// (private.task_timeline) and refuses an assignee who does not reach the client (owner_guard, CR038); checkTeam says so first, by field.
export async function updateTask(input: z.input<typeof updateSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(updateSchema, input);
    const { client_id, id, ...rest } = data;
    const set = changes(rest);
    await checkTeam(supabase, userId, client_id, { assignee_user_id: rest.assignee_user_id });
    const { data: rows, error } = await supabase.from("tasks").update(set).eq("client_id", client_id).eq("id", id).is("done_at", null).select("id");
    return writtenId(rows, error, "save the task", "Task not found or already completed.");
  });
}

// Stamps done_at once: a task that is already done is not touched again.
export async function completeTask(id: number): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, { id });
    const { data: rows, error } = await supabase
      .from("tasks")
      .update({ done_at: new Date().toISOString() })
      .eq("id", data.id)
      .is("done_at", null)
      .select("id");
    return writtenId(rows, error, "complete the task", "Task not found or already completed.");
  });
}
