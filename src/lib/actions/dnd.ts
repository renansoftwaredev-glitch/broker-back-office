"use server";

import { z } from "zod";
import { attempt, begin, dbFailure, recordId } from "./common";
import type { ActionResult } from "./result";

const dndSchema = z.object({
  contactId: recordId(),
  channels: z.array(z.enum(["sms", "email", "voice"], { error: "Choose texts, email or calls" })).min(1, "Choose a channel").max(3, "Choose a channel"),
  on: z.boolean({ error: "Choose on or off" }),
  confirmed: z.boolean({ error: "Choose on or off" }),
});

// Do not disturb for a contact (engine Task 28b): any member with access turns channels on or off; off removes whatever set it (EN128).
// A switch the contact set by opting out goes off only `confirmed`: unconfirmed, the database refuses (CR037) and the answer is "confirm",
// so the card asks first even about a STOP that came after the page loaded (review M2). The database checks access and MFA and audits.
export async function setDnd(contactId: number, channels: ("sms" | "email" | "voice")[], on: boolean, confirmed = false): Promise<ActionResult<"done" | "confirm">> {
  return attempt(async () => {
    const { data, supabase } = await begin(dndSchema, { contactId, channels, on, confirmed });
    const { error } = await supabase.rpc("contact_dnd_set", { p_contact_id: data.contactId, p_channels: data.channels, p_on: data.on, p_confirmed: data.confirmed });
    if (error?.code === "CR037") return { ok: true, data: "confirm" };
    if (error) throw dbFailure(error, "change Do not disturb");
    return { ok: true, data: "done" };
  });
}
