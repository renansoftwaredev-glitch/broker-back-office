"use server";

// "Send a status update" on a funding deal (engine Task 72, EN11): F's status_update template ("An update on your file") to the deal's
// contact, due now. queueClientMessage queues it for the engine, which texts it through GoHighLevel within the texting rules or emails it
// at its next tick (within the minute); when neither can go, the assigned member (the sender) gets F's task "Send the client: An update on
// your file". The deal's timeline shows the message once sent. Any member who reaches the client may send it.
import { z } from "zod";
import { requireFundingClient } from "@/lib/data/lenders";
import { isItemKey } from "@/lib/funding/items";
import { queueClientMessage } from "@/lib/funding/templates";
import { attempt, begin, dbFailure, fail, recordId } from "./common";
import type { ActionResult } from "./result";

const schema = z.object({ opportunity_id: recordId("Choose a deal") });

export async function sendStatusUpdate(input: { opportunity_id: number }): Promise<ActionResult<{ queued: boolean }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(schema, input);
    const { data: deal, error } = await supabase.from("opportunities").select("client_id, contact_id").eq("id", data.opportunity_id).maybeSingle();
    if (error) throw dbFailure(error, "read the deal");
    if (!deal) throw fail("Deal not found.");
    await requireFundingClient(supabase, deal.client_id, "Status updates are for deals of clients on the funding pack.");
    if (deal.contact_id === null) throw fail("Add a contact to this deal to send a status update.");
    await queueClientMessage(supabase, {
      client_id: deal.client_id,
      contact_id: deal.contact_id,
      opportunity_id: data.opportunity_id,
      template: "status_update",
      values: {},
      due_at: new Date().toISOString(),
      assignee_user_id: userId,
    });
    return { ok: true, data: { queued: true } };
  });
}

// ---------------------------------------------------------------- Task F1-2b: the Send dialog (funding spec §15.2, §15.4, I15, I16)

// The messages a person approves in the Send dialog. Never the two system emails (I16): only their service-role definers queue them.
const APPROVED_TEMPLATES = ["documents_missing", "stip_requested", "offer_ready", "application_ready", "status_update"] as const;

// client_message_approve's refusals in plain words, said as they are; any other 22023 gets general words.
const APPROVE_REFUSALS = [
  "Publish the offer first.",
  "This deal has no open link for its contact. Make one first.",
  "Reminders go only with documents, a lender's item or the application.",
  "This deal's link has no application to sign.",
  "Add a contact to this deal first.",
  "Messages to clients are for deals of clients on the funding pack.",
  "Choose the items this message asks for.",
  // fix round 1 (EN704, I2): the send would skip either at once (DEAL_CLOSED, RECEIVED); FN010 (no open link asks for the items) is CODE_MESSAGES'
  "This deal is closed: nothing more goes to the client.",
  "We already have everything this message asks for.", // F1-2g fix round 1 (M3): the client, or staff through the vault
];

const approveSchema = z.object({
  opportunity_id: recordId("Choose a deal"),
  template: z.enum(APPROVED_TEMPLATES, { error: "Choose a message to send" }),
  item_keys: z.array(z.string(), { error: "Choose items from the list" }).max(20, "Choose at most 20 items").refine((keys) => keys.every(isItemKey), "Choose items from the list"),
  reminders: z.boolean(),
});

// "Send" in the Send dialog: the member's approval of one message to the deal's client (the email they read), and with reminders the same
// message again on day 1, 3 and 7 until each item is received (D22). The database checks who may approve and what (§15.4), and queues them;
// the engine sends each, filling the counts and the stip from the link's items at send (I15). Values are never typed here.
export async function approveClientMessage(input: {
  opportunity_id: number;
  template: (typeof APPROVED_TEMPLATES)[number];
  item_keys: string[];
  reminders: boolean;
}): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(approveSchema, input);
    const { data: id, error } = await supabase.rpc("client_message_approve", {
      p_opportunity_id: data.opportunity_id,
      p_template: data.template,
      p_values: {},
      p_item_keys: data.item_keys,
      p_reminders: data.reminders,
    });
    if (error?.code === "22023") throw fail(APPROVE_REFUSALS.includes(error.message) ? error.message : "This message could not be approved. Reload the page and try again.");
    if (error?.code === "23505") throw fail("A status update is already waiting to go."); // one waits per deal (review m5)
    if (error) throw dbFailure(error, "approve the message");
    return { ok: true, data: { id } };
  });
}

// "Cancel reminders": the approval's messages that still wait. Members who reach the client; a system email is never cancelled here.
export async function cancelClientMessages(input: { id: number }): Promise<ActionResult<{ cancelled: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: recordId() }), input);
    const { data: cancelled, error } = await supabase.rpc("client_message_cancel", { p_id: data.id });
    if (error?.code === "22023") throw fail("Only a message a person approved is cancelled here.");
    if (error) throw dbFailure(error, "cancel the reminders");
    if (cancelled === 0) throw fail("Nothing is waiting to go: these messages were already sent or cancelled.");
    return { ok: true, data: { cancelled } };
  });
}
