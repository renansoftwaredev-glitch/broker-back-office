"use server";

import { z } from "zod";
import { attempt, begin, recordId, requiredText, writtenId } from "./common";
import type { ActionResult } from "./result";

const noteSchema = z
  .object({
    client_id: recordId(),
    contact_id: recordId().nullish(),
    opportunity_id: recordId().nullish(),
    body: requiredText("Enter a note", 10000),
  })
  .check((ctx) => {
    if (!ctx.value.contact_id && !ctx.value.opportunity_id) {
      ctx.issues.push({ code: "custom", message: "Choose a contact or opportunity", input: ctx.value, path: ["contact_id"] });
    }
  });

// The author is the signed-in user, never a value from the input.
export async function addNote(input: z.input<typeof noteSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(noteSchema, input);
    const { data: rows, error } = await supabase
      .from("activities")
      .insert({
        client_id: data.client_id,
        contact_id: data.contact_id,
        opportunity_id: data.opportunity_id,
        type: "note",
        body: { text: data.body },
        actor_user_id: userId,
      })
      .select("id");
    return writtenId(rows, error, "save the note", "Note not found.");
  });
}
