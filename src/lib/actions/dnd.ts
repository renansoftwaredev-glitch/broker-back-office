"use server";

import { z } from "zod";
import { attempt, begin, dbFailure, recordId } from "./common";
import type { ActionResult } from "./result";

const dndSchema = z.object({
  contactId: recordId(),
  channels: z.array(z.enum(["sms", "email", "voice"], { error: "Choose texts, email or calls" })).min(1, "Choose a channel").max(3, "Choose a channel"),
  on: z.boolean({ error: "Choose on or off" }),
});

// Do not disturb for a contact (engine Task 28b): any member with access turns channels on or off; off removes whatever set it (EN128:
// the card asks first when the contact opted out themselves). The database checks access and MFA and audits each change.
export async function setDnd(contactId: number, channels: ("sms" | "email" | "voice")[], on: boolean): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(dndSchema, { contactId, channels, on });
    const { error } = await supabase.rpc("contact_dnd_set", { p_contact_id: data.contactId, p_channels: data.channels, p_on: data.on });
    if (error) throw dbFailure(error, "change Do not disturb");
    return { ok: true, data: true };
  });
}
