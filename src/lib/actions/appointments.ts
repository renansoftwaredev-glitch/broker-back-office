"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { attempt, begin, dbFailure, optionalText, recordId, requiredText } from "./common";
import type { ActionResult } from "./result";

// How an appointment went, or that it is on again (engine Task 22; Task R5a-3, carry C181): the contact and deal pages' Mark buttons and the
// Calendar's Status. Members change a status only through appointment_status_set, which checks the member (staff: their own calendars'
// appointments) and, for a cancelled appointment set on again, that its time was not booked again since (BK019). Cancelling goes through
// appointment_cancel (its locks). The database emits the workflow events and writes the change on the contact's timeline.
// Task R5d-4: `customId`, one of the client's own statuses, set with the system status it sits under (the database checks both).

const markSchema = z
  .object({ id: recordId(), status: z.enum(["booked", "confirmed", "no_show", "completed", "cancelled"], "Choose how it went"), customId: recordId().nullish() })
  .refine((v) => !(v.customId && v.status === "cancelled"), { error: "Choose how it went", path: ["status"] });

export async function markAppointment(input: z.input<typeof markSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(markSchema, input);
    const { error } =
      data.status === "cancelled"
        ? await supabase.rpc("appointment_cancel", { p_id: data.id })
        : await supabase.rpc("appointment_status_set", { p_id: data.id, p_status: data.status, ...(data.customId && { p_custom: data.customId }) });
    if (error) throw dbFailure(error, "update the appointment");
    refresh();
    return { ok: true, data: { id: data.id } };
  });
}

// Record a past visit (Task R5a-3 fix round 1, Ruling EN386 (1)): a visit that already happened, on the contact (and deal) page, the old
// form's ability that Book replaced. appointment_record makes it completed and the recorder's, checks no slot, starts no workflow (so no
// reminders), and writes the timeline line and the audit row.
const recordSchema = z
  .object({
    clientId: recordId(),
    contactId: recordId(),
    dealId: recordId().nullish(),
    title: requiredText("Say what the visit was"),
    startsAt: z.iso.datetime({ offset: true, error: "Enter a valid date and time" }),
    minutes: z.int("Choose how long it took").min(5, "Choose how long it took").max(720, "Choose how long it took"),
    notes: optionalText(2000),
  })
  // fix round 2 (m1): the visit has ended (its start and length are both before now), as appointment_record checks (BK021)
  .refine((v) => Date.parse(v.startsAt) + v.minutes * 60_000 <= Date.now(), { error: "Choose a visit that has ended", path: ["startsAt"] });

export async function recordVisit(input: z.input<typeof recordSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(recordSchema, input);
    const { data: id, error } = await supabase.rpc("appointment_record", {
      p_client_id: data.clientId,
      p_contact: data.contactId,
      ...(data.dealId && { p_deal: data.dealId }),
      p_title: data.title,
      p_starts_at: data.startsAt,
      p_minutes: data.minutes,
      ...(data.notes && { p_notes: data.notes }),
    });
    if (error) throw dbFailure(error, "record the visit");
    refresh();
    return { ok: true, data: { id: id as number } };
  });
}
