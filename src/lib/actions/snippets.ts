"use server";

// Saved replies (Task R4a-2; Settings, Saved replies; "/" in the Conversations composer). Owners, admins and staff of the client add, edit
// and delete them with their own session: row-level security keeps each to the clients the member reaches, and the database records who
// made one. A name is used once per client (23505 says so on the name).
import { refresh } from "next/cache";
import { z } from "zod";
import { hasCardNumber } from "@/lib/automation/content";
import { attempt, begin, blankText, CODE_MESSAGES, dbFailure, invalid, recordId, requiredText, writtenId } from "./common";
import type { ActionResult } from "./result";

const snippetSchema = z.object({
  client_id: recordId(),
  id: recordId().nullable(),
  name: requiredText("Enter a name", 80),
  folder: blankText(60),
  channel: z.enum(["any", "sms", "email"], "Choose where it can be used"),
  body: requiredText("Write the reply", 5000),
});

/** Adds a saved reply (no id) or changes one. */
export async function saveSnippet(input: z.input<typeof snippetSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(snippetSchema, input);
    const row = { name: data.name, folder: data.folder, channel: data.channel, body: data.body };
    // fix round 1, I2: a card or Social Security number is refused on the field that holds it (the database's CR020 trigger is the backstop)
    const sensitive = (["name", "folder", "body"] as const).find((field) => row[field] && hasCardNumber(row[field]!));
    if (sensitive) throw invalid({ [sensitive]: CODE_MESSAGES.CR020! });
    const { data: rows, error } = data.id
      ? await supabase.from("snippets").update(row).eq("client_id", data.client_id).eq("id", data.id).select("id")
      : await supabase.from("snippets").insert({ ...row, client_id: data.client_id }).select("id");
    if (error?.code === "23505") throw invalid({ name: "A saved reply already has this name" });
    if (error?.code === "CR020") throw invalid({ body: CODE_MESSAGES.CR020! });
    const saved = writtenId(rows, error, "save the saved reply", "This saved reply was not found. Open the page again.");
    refresh();
    return saved;
  });
}

const deleteSchema = z.object({ client_id: recordId(), id: recordId() });
export async function deleteSnippet(input: z.input<typeof deleteSchema>): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(deleteSchema, input);
    const { error } = await supabase.from("snippets").delete().eq("client_id", data.client_id).eq("id", data.id);
    if (error) throw dbFailure(error, "delete the saved reply");
    refresh();
    return { ok: true, data: null };
  });
}
