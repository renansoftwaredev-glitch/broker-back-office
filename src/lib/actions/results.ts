"use server";

import { z } from "zod";
import { attempt, begin, dbFailure, recordId } from "./common";
import type { ActionResult } from "./result";

// The monthly results email (engine Task 91): the signed-in member turns it on or off for themselves on one client. The database checks
// that they reach the client (42501 otherwise) and audits a change (results.email_on / results.email_off).
const schema = z.object({ clientId: recordId(), on: z.boolean() });

export async function setResultsEmail(clientId: number, on: boolean): Promise<ActionResult<{ on: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(schema, { clientId, on });
    const { error } = await supabase.rpc("results_email_set", { p_client_id: data.clientId, p_on: data.on });
    if (error) throw dbFailure(error, "change the monthly email");
    return { ok: true, data: { on: data.on } };
  });
}
