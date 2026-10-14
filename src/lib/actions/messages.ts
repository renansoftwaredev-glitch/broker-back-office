"use server";

// "Send a message" on the contact page (engine Task 38, EN156): a text or an email to the contact now, through the send gate like a
// workflow's. The member's own session reads the contact and its client first (row-level security, aal2); only then do message_begin, the
// send and message_finish run with the service role, through scopedDb (ruling 53, EF13). request_id is the form's UUID: one message per
// click, however often it is pressed.
import { z } from "zod";
import { oneOffAction, recipientOf } from "@/lib/automation/one-off";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, recordId } from "./common";
import type { ActionResult } from "./result";

const messageSchema = z
  .object({
    contact_id: recordId("Choose a contact"),
    channel: z.enum(["sms", "email"], "Choose text or email"),
    subject: z.string().trim().max(200, "Use 200 characters or fewer"),
    body: z.string().trim().min(1, "Write the message").max(5000, "Use 5,000 characters or fewer"),
    request_id: z.uuid("Open the form again"),
  })
  .refine((m) => m.channel !== "email" || m.subject.length > 0, { path: ["subject"], message: "Enter a subject" });

/** A text or an email to the contact now. A refused text says why and may offer the email (emailInstead). */
export async function sendContactMessage(input: { contact_id: number; channel: "sms" | "email"; subject: string; body: string; request_id: string }): Promise<ActionResult<{ message_id: number; status: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(messageSchema, input);
    const to = await recipientOf(supabase, data.contact_id);
    return oneOffAction(scopedDb(createAdminSupabase(), to.clientId), to, { channel: data.channel, subject: data.subject, body: data.body, requestId: data.request_id, userId });
  });
}
