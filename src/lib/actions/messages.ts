"use server";

// "Send a message" on the contact page (engine Task 38, EN156) and the Conversations composer (Task R4a-2): a text or an email to the contact
// now, or later, through the send gate like a workflow's. The member's own session reads the contact and its client first (row-level
// security, aal2); only then do message_begin, the send and message_finish run with the service role, through scopedDb (ruling 53, EF13).
// request_id is the form's UUID: one message per click, however often it is pressed. The composer may choose the text's number (one of the
// client's own, read under the member's session) and an email's CC and BCC. Send later stores the message (scheduled_message_add, a definer
// that checks the member again) after the same checks a send makes before the gate (oneOffProblem), so a refusal shows now, not at send
// time; the engine's tick sends it through the same path with every gate.
import { refresh } from "next/cache";
import { z } from "zod";
import { oneOffAction, oneOffProblem, type Recipient, recipientOf } from "@/lib/automation/one-off";
import { addressList } from "@/lib/conversations/compose";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { wallClockToIso } from "@/lib/time";
import { attempt, begin, dbFailure, fail, invalid, recordId, type Supabase } from "./common";
import type { ActionResult } from "./result";

const copies = z
  .string()
  .max(3000, "Use fewer addresses")
  .transform((value, ctx) => {
    const read = addressList(value);
    if (!read.ok) {
      ctx.addIssue({ code: "custom", message: read.error });
      return z.NEVER;
    }
    return read.list;
  });

const words = {
  channel: z.enum(["sms", "email"], "Choose text or email"),
  subject: z.string().trim().max(200, "Use 200 characters or fewer"),
  body: z.string().trim().min(1, "Write the message").max(5000, "Use 5,000 characters or fewer"),
  // Task R4a-2: the composer's number and copies; the contact page's form sends none of them
  from: z.string().regex(/^\+[1-9]\d{1,14}$/, "Choose one of the business's numbers").nullish(),
  cc: copies.optional(),
  bcc: copies.optional(),
};
type Words = { channel: "sms" | "email"; subject: string; from?: string | null; cc?: string[]; bcc?: string[] };
const rules = <T extends Words>(m: T, ctx: z.RefinementCtx) => {
  if (m.channel === "email" && m.subject.length === 0) ctx.addIssue({ code: "custom", path: ["subject"], message: "Enter a subject" });
  if (m.channel === "sms" && (m.cc?.length || m.bcc?.length)) ctx.addIssue({ code: "custom", path: ["cc"], message: "A text has no copies" });
  if (m.channel === "email" && m.from) ctx.addIssue({ code: "custom", path: ["from"], message: "An email goes from the connected address" });
};

const messageSchema = z.object({ contact_id: recordId("Choose a contact"), ...words, request_id: z.uuid("Open the form again") }).superRefine(rules);

type MessageInput = { contact_id: number; channel: "sms" | "email"; subject: string; body: string; request_id: string; from?: string | null; cc?: string; bcc?: string };

// A number the composer offers is one of the client's, under the member's own session.
async function checkNumber(supabase: Supabase, clientId: number, from: string | null | undefined) {
  if (!from) return;
  const { data, error } = await supabase.from("phone_numbers").select("id").eq("client_id", clientId).eq("e164", from).limit(1);
  if (error) throw dbFailure(error, "read the business's numbers");
  if (!data?.length) throw invalid({ from: "That number is not one of this business's texting numbers." });
}

/** A text or an email to the contact now. A refused text says why and may offer the email (emailInstead). */
export async function sendContactMessage(input: MessageInput): Promise<ActionResult<{ message_id: number; status: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(messageSchema, input);
    const to = await recipientOf(supabase, data.contact_id);
    await checkNumber(supabase, to.clientId, data.from);
    return oneOffAction(scopedDb(createAdminSupabase(), to.clientId), to, {
      channel: data.channel,
      subject: data.subject,
      body: data.body,
      requestId: data.request_id,
      userId,
      ...(data.from && { from: data.from }),
      ...(data.cc?.length && { cc: data.cc }),
      ...(data.bcc?.length && { bcc: data.bcc }),
    });
  });
}

// ---------------------------------------------------------------- Send later (Task R4a-2)

// "YYYY-MM-DDTHH:MM" as the <input type="datetime-local"> holds it, read in the client's zone
const at = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose a date and time");
const laterSchema = z.object({ contact_id: recordId("Choose a contact"), ...words, at }).superRefine(rules);
const editSchema = z.object({ id: recordId(), subject: words.subject, body: words.body, cc: words.cc, bcc: words.bcc, at });

export type Scheduled = { id: number } | { quietUntil: string };

function sendAt(local: string, timeZone: string): string {
  const iso = wallClockToIso(local, timeZone);
  if (!iso) throw invalid({ at: "Choose a date and time" });
  if (Date.parse(iso) <= Date.now()) throw invalid({ at: "Choose a time after now" });
  return iso;
}

// The checks a send makes before the gate (copy rules, placeholders, the content gate, the length, a connected sender), now
function precheck(to: Recipient, m: { channel: "sms" | "email"; subject: string; body: string }) {
  const problem = oneOffProblem(scopedDb(createAdminSupabase(), to.clientId), to, { ...m, requestId: crypto.randomUUID(), userId: null });
  if (problem) throw fail(problem.error);
}

const answer = (data: unknown): Scheduled => {
  const row = (data ?? {}) as { id?: number; quiet_until?: string };
  return row.quiet_until ? { quietUntil: row.quiet_until } : { id: row.id! };
};

/** Send later: stored to go at `at` in the client's zone; a text whose time is in the contact's quiet hours gets the next allowed time back. */
export async function scheduleMessage(input: Omit<MessageInput, "request_id"> & { at: string }): Promise<ActionResult<Scheduled>> {
  return attempt(async () => {
    const { data, supabase } = await begin(laterSchema, input);
    const to = await recipientOf(supabase, data.contact_id);
    await checkNumber(supabase, to.clientId, data.from);
    const when = sendAt(data.at, to.client.timezone);
    precheck(to, data);
    const { data: added, error } = await supabase.rpc("scheduled_message_add", {
      p_contact_id: data.contact_id,
      p_channel: data.channel,
      p_from_number: (data.from ?? null) as string,
      p_subject: data.channel === "email" ? data.subject : "",
      p_body: data.body,
      p_cc: data.cc ?? [],
      p_bcc: data.bcc ?? [],
      p_send_at: when,
    });
    if (error) throw dbFailure(error, "schedule the message");
    const scheduled = answer(added);
    if ("id" in scheduled) refresh();
    return { ok: true, data: scheduled };
  });
}

/** Edit a scheduled message's words, copies or time, until a minute before it goes. */
export async function editScheduledMessage(input: { id: number; subject: string; body: string; cc?: string; bcc?: string; at: string }): Promise<ActionResult<Scheduled>> {
  return attempt(async () => {
    const { data, supabase } = await begin(editSchema, input);
    const { data: row, error: readError } = await supabase.from("scheduled_messages").select("contact_id, channel").eq("id", data.id).maybeSingle();
    if (readError) throw dbFailure(readError, "read the scheduled message");
    if (!row) throw dbFailure({ code: "CV002" }, "read the scheduled message");
    const channel = row.channel === "email" ? "email" : "sms";
    if (channel === "email" && !data.subject) throw invalid({ subject: "Enter a subject" });
    if (channel === "sms" && (data.cc?.length || data.bcc?.length)) throw invalid({ cc: "A text has no copies" });
    const to = await recipientOf(supabase, row.contact_id);
    const when = sendAt(data.at, to.client.timezone);
    precheck(to, { channel, subject: data.subject, body: data.body });
    const { data: edited, error } = await supabase.rpc("scheduled_message_edit", {
      p_id: data.id,
      p_subject: channel === "email" ? data.subject : "",
      p_body: data.body,
      p_cc: data.cc ?? [],
      p_bcc: data.bcc ?? [],
      p_send_at: when,
    });
    if (error) throw dbFailure(error, "change the scheduled message");
    const scheduled = answer(edited);
    if ("id" in scheduled) refresh();
    return { ok: true, data: scheduled };
  });
}

const idSchema = z.object({ id: recordId() });
/** Cancel a scheduled message while it has not started to go. */
export async function cancelScheduledMessage(input: { id: number }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idSchema, input);
    const { error } = await supabase.rpc("scheduled_message_cancel", { p_id: data.id });
    if (error) throw dbFailure(error, "cancel the scheduled message");
    refresh();
    return { ok: true, data: null };
  });
}
