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

const LIFT_LABELS = REPLY_LABELS.filter((label) => label !== "stop" && label !== "spam");
const liftSchema = z.object({
  client_id: recordId("Choose a client"),
  message_id: recordId("Choose a reply"),
  label: z.enum(LIFT_LABELS, "Choose what the reply says"),
});

/**
 * Fix round 1 (Ruling EN468 Y6 + Q2): an owner or admin lifts the block a stop the stop words read wrote, giving the reply what it really says
 * (outreach_stop_lift with their own session: CR007 for anyone else, OB051 for any other block); audited.
 */
export async function liftStop(input: { client_id: number; message_id: number; label: string }): Promise<ActionResult<{ label: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(liftSchema, input);
    const { error } = await supabase.rpc("outreach_stop_lift", { p_client_id: data.client_id, p_message_id: data.message_id, p_label: data.label });
    if (error) throw dbFailure(error, "lift the stop");
    return { ok: true, data: { label: data.label } };
  });
}

/** Labels one reply. Blocks a label wrote stay; taking spam off lifts its block for every account (fix round 1, EN468 Y4). */
export async function relabelReply(input: { client_id: number; message_id: number; label: string }): Promise<ActionResult<{ label: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(schema, input);
    const { error } = await supabase.rpc("outreach_reply_relabel", { p_client_id: data.client_id, p_message_id: data.message_id, p_label: data.label });
    if (error) throw dbFailure(error, "label the reply");
    return { ok: true, data: { label: data.label } };
  });
}
