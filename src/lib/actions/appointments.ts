"use server";

import { z } from "zod";
import { attempt, begin, recordId, requiredText, writtenId } from "./common";
import type { ActionResult } from "./result";

// Appointments (engine Task 22): any member who reaches the client books one by hand or marks how it went. Row-level security limits both
// to the member's clients; the database emits the workflow events (booked, confirmed, no-show, completed, cancelled) and writes the status
// change on the contact's timeline.

const instant = z.iso.datetime({ offset: true, error: "Enter a valid date and time" });
const createSchema = z
  .object({
    client_id: recordId(),
    contact_id: recordId(),
    opportunity_id: recordId().nullish(),
    title: requiredText("Enter what the appointment is for"),
    starts_at: instant,
    ends_at: instant,
  })
  .refine((a) => Date.parse(a.ends_at) > Date.parse(a.starts_at), { error: "It must end after it starts", path: ["ends_at"] });

export async function createAppointment(input: z.input<typeof createSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(createSchema, input);
    const { data: rows, error } = await supabase.from("appointments").insert(data).select("id");
    return writtenId(rows, error, "book the appointment", "Appointment not found.");
  });
}

const markSchema = z.object({ id: recordId(), status: z.enum(["confirmed", "no_show", "completed", "cancelled"], "Choose how it went") });

// Only a booked or confirmed appointment changes: one that is already over (no-show, completed, cancelled) stays as it was marked.
export async function markAppointment(input: z.input<typeof markSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(markSchema, input);
    const { data: rows, error } = await supabase
      .from("appointments")
      .update({ status: data.status })
      .eq("id", data.id)
      .in("status", data.status === "confirmed" ? ["booked"] : ["booked", "confirmed"])
      .select("id");
    return writtenId(rows, error, "update the appointment", "Appointment not found or already marked.");
  });
}
