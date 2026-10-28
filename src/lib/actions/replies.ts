"use server";

// Task R6d-1 (lead engine spec rev 8 R6d "Reading"; mock replies.html): a person's label on a prospect's reply, on the Replies board. It runs
// outreach_reply_relabel with the member's own session (membership, aal2, Trifecta's own account; OB050 for anything but one of its replies),
// which does what the label does (stop, spam or abuse, not interested: their blocks; spam: the mailbox's pause) and audits it without any
// address. Refusals come back in words.
import { z } from "zod";
import { REPLY_LABELS } from "@/lib/outreach/replies/labels";
import { attempt, begin, dbFailure, recordId } from "./common";
import type { ActionResult } from "./result";

const schema = z.object({
  client_id: recordId("Choose a client"),
  message_id: recordId("Choose a reply"),
  label: z.enum(REPLY_LABELS, "Choose a label"),
});

/** Labels one reply. Blocks a label wrote before stay (blocks are never undone). */
export async function relabelReply(input: { client_id: number; message_id: number; label: string }): Promise<ActionResult<{ label: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(schema, input);
    const { error } = await supabase.rpc("outreach_reply_relabel", { p_client_id: data.client_id, p_message_id: data.message_id, p_label: data.label });
    if (error) throw dbFailure(error, "label the reply");
    return { ok: true, data: { label: data.label } };
  });
}
