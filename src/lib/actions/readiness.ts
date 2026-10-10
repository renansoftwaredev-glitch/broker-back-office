"use server";

import { z } from "zod";
import { type Dated, READINESS_WORDS, readinessInputsSchema } from "@/lib/funding/readiness";
import { localDate } from "@/lib/time";
import { attempt, begin, dbFailure, fail, invalid, recordId } from "./common";
import type { ActionResult } from "./result";

// The readiness checklist's inputs (Funding Task 15, spec §8): one row per contact. A save merges the inputs entered over the stored
// ones, input by input, so a blank field keeps its saved value and date. The saver is the signed-in user (the database checks it).

const saveSchema = z.object({ client_id: recordId(), contact_id: recordId(), inputs: readinessInputsSchema });

export async function saveReadinessInputs(input: { client_id: number; contact_id: number; inputs: unknown }): Promise<ActionResult<{ contact_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(saveSchema, input);
    const entered: Dated<unknown>[] = Object.values({ ...data.inputs.personal, ...data.inputs.business }).filter((d) => d !== undefined);
    if (entered.length === 0) throw fail(READINESS_WORDS.nothing);

    // read through row-level security: no row, no access
    const { data: client, error } = await supabase.from("clients").select("timezone").eq("id", data.client_id).maybeSingle();
    if (error) throw dbFailure(error, "read the client");
    if (!client) throw fail("Client not found.");
    const today = localDate(new Date(), client.timezone);
    if (entered.some((d) => d.as_of > today)) throw invalid({ as_of: READINESS_WORDS.future });

    const mine = { client_id: data.client_id, contact_id: data.contact_id };
    const { data: stored, error: readError } = await supabase.from("readiness_inputs").select("inputs").match(mine).maybeSingle();
    if (readError) throw dbFailure(readError, "read the readiness inputs");
    // written only through this action, so it parses; anything else is dropped rather than kept unchecked
    const before = readinessInputsSchema.safeParse(stored?.inputs ?? {});
    const old = before.success ? before.data : {};
    // ponytail: read, merge, write; two saves at the same moment can drop one's inputs. A merge in SQL (an rpc) fixes it if that happens.
    const inputs = { personal: { ...old.personal, ...data.inputs.personal }, business: { ...old.business, ...data.inputs.business } };

    const { data: rows, error: writeError } = await supabase
      .from("readiness_inputs")
      .upsert({ ...mine, inputs, updated_by: userId }, { onConflict: "client_id,contact_id" })
      .select("contact_id");
    if (writeError) throw dbFailure(writeError, "save the readiness inputs");
    const row = rows?.[0];
    if (!row) throw fail("Contact not found.");
    return { ok: true, data: { contact_id: row.contact_id } };
  });
}
