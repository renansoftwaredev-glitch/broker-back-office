"use server";

// "Send a status update" on a funding deal (engine Task 72, EN11): F's status_update template ("An update on your file") to the deal's
// contact, due now. queueClientMessage queues it for the engine, which texts it through GoHighLevel within the texting rules or emails it
// at its next tick (within the minute); when neither can go, the assigned member (the sender) gets F's task "Send the client: An update on
// your file". The deal's timeline shows the message once sent. Any member who reaches the client may send it.
import { z } from "zod";
import { requireFundingClient } from "@/lib/data/lenders";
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
