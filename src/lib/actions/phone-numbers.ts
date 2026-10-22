"use server";

// Settings > Phone numbers (Task R4b-4, Ruling EN345): a number's name and the client's default number, through the member's own session
// (phone_number_label_set and phone_number_default_set check owner or admin, and give one refusal for a number that is missing or another
// client's). Searching and buying a number stay with the Twilio actions (connections.ts).
import { refresh } from "next/cache";
import { z } from "zod";
import { attempt, begin, dbFailure, recordId } from "./common";
import type { ActionResult } from "./result";

const labelSchema = z.object({ phoneNumberId: recordId(), label: z.string().trim().max(60, "Use 60 characters or fewer.") });

/** Names a number ("Front desk"); blank clears the name. */
export async function setNumberLabel(input: z.input<typeof labelSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(labelSchema, input);
    const { error } = await supabase.rpc("phone_number_label_set", { p_phone_number_id: data.phoneNumberId, p_label: data.label });
    if (error) throw dbFailure(error, "save the number's name");
    refresh();
    return { ok: true, data: { id: data.phoneNumberId } };
  });
}

const abroadSchema = z.object({ client_id: recordId(), on: z.boolean("Choose on or off") });

/** Task C174 (C169): "Allow calls to other countries" for the client (owners only: calls_abroad_set refuses anyone else with CL012, and
 *  the settings trigger audits the change). */
export async function setCallsAbroad(input: z.input<typeof abroadSchema>): Promise<ActionResult<{ on: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(abroadSchema, input);
    const { error } = await supabase.rpc("calls_abroad_set", { p_client_id: data.client_id, p_on: data.on });
    if (error) throw dbFailure(error, "change calls to other countries");
    refresh();
    return { ok: true, data: { on: data.on } };
  });
}

const defaultSchema = z.object({ phoneNumberId: recordId() });

/** Makes the number the client's default: calls and new conversations go from it when nothing else picks a number. */
export async function makeNumberDefault(input: z.input<typeof defaultSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(defaultSchema, input);
    const { error } = await supabase.rpc("phone_number_default_set", { p_phone_number_id: data.phoneNumberId });
    if (error) throw dbFailure(error, "make the number the default");
    refresh();
    return { ok: true, data: { id: data.phoneNumberId } };
  });
}
