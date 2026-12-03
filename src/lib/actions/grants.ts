"use server";

import { z } from "zod";
import { attempt, begin, dbFailure, fail, recordId } from "./common";
import type { ActionResult } from "./result";

// The Access settings page's action (Funding Task 1, spec §3). The database enforces every rule (grant_set: CR007 for staff, 22023 for an
// owner or admin, who hold every power already, 23503 for someone not assigned to the client); this turns its refusals into plain words.
const grantSchema = z.object({
  client_id: recordId(),
  user_id: z.guid({ error: "Not a team member" }),
  grant: z.enum(["money", "vault"], { error: "Choose money or vault" }),
  on: z.boolean({ error: "Choose on or off" }),
});

// Gives (on) or takes away a staff member's money or vault grant on one client.
export async function setClientGrant(input: z.input<typeof grantSchema>): Promise<ActionResult<{ client_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(grantSchema, input);
    const { error } = await supabase.rpc("grant_set", { p_client_id: data.client_id, p_user_id: data.user_id, p_grant: data.grant, p_on: data.on });
    if (error?.code === "23503") throw fail("Assign this person to the client on the Team page first.");
    if (error?.code === "22023") throw fail("Owners and admins already have this access.");
    if (error) throw dbFailure(error, "change the access");
    return { ok: true, data: { client_id: data.client_id } };
  });
}
