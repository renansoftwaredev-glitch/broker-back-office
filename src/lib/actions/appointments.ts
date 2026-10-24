"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { attempt, begin, dbFailure, recordId } from "./common";
import type { ActionResult } from "./result";

// How an appointment went, or that it is on again (engine Task 22; Task R5a-3, carry C181): the contact and deal pages' Mark buttons and the
// Calendar's Status. Members change a status only through appointment_status_set, which checks the member (staff: their own calendars'
// appointments) and, for a cancelled appointment set on again, that its time was not booked again since (BK019). Cancelling goes through
// appointment_cancel (its locks). The database emits the workflow events and writes the change on the contact's timeline.

const markSchema = z.object({ id: recordId(), status: z.enum(["booked", "confirmed", "no_show", "completed", "cancelled"], "Choose how it went") });

export async function markAppointment(input: z.input<typeof markSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(markSchema, input);
    const { error } =
      data.status === "cancelled"
        ? await supabase.rpc("appointment_cancel", { p_id: data.id })
        : await supabase.rpc("appointment_status_set", { p_id: data.id, p_status: data.status });
    if (error) throw dbFailure(error, "update the appointment");
    refresh();
    return { ok: true, data: { id: data.id } };
  });
}
