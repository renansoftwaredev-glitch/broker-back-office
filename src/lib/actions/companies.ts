"use server";

import { z } from "zod";
import { attempt, begin, changes, checkReferences, customInput, optionalText, recordId, requiredText, writtenId } from "./common";
import type { ActionResult } from "./result";

const fields = { domain: optionalText(253), custom: customInput };
const createSchema = z.object({ client_id: recordId(), name: requiredText("Enter a name"), ...fields });
const updateSchema = z.object({ client_id: recordId(), id: recordId(), name: requiredText("Enter a name").optional(), ...fields });

export async function createCompany(input: z.input<typeof createSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(createSchema, input);
    const custom = await checkReferences(supabase, userId, { clientId: data.client_id, object: "company", custom: data.custom ?? {} });
    const { data: rows, error } = await supabase.from("companies").insert({ ...data, custom }).select("id");
    return writtenId(rows, error, "save the company", "Company not found.");
  });
}

// Sends only the fields given. `custom`, when given, is merged over the stored values (a key set to null is
// removed) and the merged result is validated.
export async function updateCompany(input: z.input<typeof updateSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(updateSchema, input);
    const { client_id, id, custom: customValues, ...rest } = data;
    const custom = await checkReferences(supabase, userId, { clientId: client_id, object: "company", custom: customValues, updating: id });
    const { data: rows, error } = await supabase
      .from("companies")
      .update(changes({ ...rest, custom }))
      .eq("client_id", client_id)
      .eq("id", id)
      .select("id");
    return writtenId(rows, error, "save the company", "Company not found.");
  });
}
