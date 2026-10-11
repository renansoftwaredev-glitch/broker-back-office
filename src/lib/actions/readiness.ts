"use server";

import { z } from "zod";
import type { Json } from "@/lib/database.types";
import { READINESS_WORDS } from "@/lib/funding/readiness";
import { readinessInputsSchema } from "@/lib/funding/readiness-schema";
import { localDate } from "@/lib/time";
import { attempt, begin, dbFailure, fail, invalid, recordId } from "./common";
import type { ActionResult } from "./result";

// The readiness checklist's inputs (Funding Task 15, spec §8): one row per contact. save_readiness_inputs merges the inputs entered over
// the stored ones, lane by lane, in one SQL statement (ruling FR38), so a blank field keeps its saved value and date and two saves at once
// both keep theirs; an input sent as null is cleared. The saver is the signed-in user (the database checks it).

const saveSchema = z.object({ client_id: recordId(), contact_id: recordId(), inputs: readinessInputsSchema });

export async function saveReadinessInputs(input: { client_id: number; contact_id: number; inputs: unknown }): Promise<ActionResult<{ contact_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(saveSchema, input);
    const { personal = {}, business = {} } = data.inputs;
    if (Object.keys(personal).length + Object.keys(business).length === 0) throw fail(READINESS_WORDS.nothing);

    // read through row-level security: no row, no access
    const { data: client, error } = await supabase.from("clients").select("timezone").eq("id", data.client_id).maybeSingle();
    if (error) throw dbFailure(error, "read the client");
    if (!client) throw fail("Client not found.");
    const today = localDate(new Date(), client.timezone);
    if (personal.report_reviewed_on && personal.report_reviewed_on.value > today) throw invalid({ "inputs.personal.report_reviewed_on.value": READINESS_WORDS.future });
    if ([...Object.values(personal), ...Object.values(business)].some((d) => d && d.as_of > today)) throw invalid({ as_of: READINESS_WORDS.future });

    const { data: id, error: saveError } = await supabase.rpc("save_readiness_inputs", {
      p_client_id: data.client_id,
      p_contact_id: data.contact_id,
      p_inputs: data.inputs as Json,
    });
    if (saveError) throw dbFailure(saveError, "save the readiness inputs");
    if (id === null) throw fail("Contact not found.");
    return { ok: true, data: { contact_id: data.contact_id } };
  });
}
