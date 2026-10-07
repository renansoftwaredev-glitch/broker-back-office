"use server";

import { z } from "zod";
import { attempt, begin, checkTeam, idOnly, recordId, requiredText, teamMember, writtenId } from "./common";
import type { ActionResult } from "./result";

const createSchema = z.object({
  client_id: recordId(),
  title: requiredText("Enter a title"),
  contact_id: recordId().nullish(),
  opportunity_id: recordId().nullish(),
  due_at: z.iso.datetime({ offset: true, error: "Use a date and time with a time zone" }).nullish(),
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
