"use server";

// Task R6d-1 (lead engine spec rev 8 R6d "Reading"; mock replies.html): a person's label on a prospect's reply, on the Replies board. It runs
// outreach_reply_relabel with the member's own session (membership, aal2, Trifecta's own account; OB050 for anything but one of its replies),
// which does what the label does (stop, spam or abuse, not interested: their blocks; spam: the mailbox's pause) and audits it without any
// address. Refusals come back in words.
// Task R6d-2: then what the label starts (afterReplyLabel: a positive reply's deal, full audit and drafted answer; a "not now" or
// out-of-office reply's wait), as the poll does; "Draft the answer" runs it again for a positive reply; Send sends a drafted answer
// (sendAnswer: outreach_answer_send with the person's own session, then the gate and the reply's mailbox, in its Gmail thread).
import { refresh } from "next/cache";
import { z } from "zod";
import { DbError } from "@/lib/automation/errors";
import { ANSWER_REFUSALS, laterOf, waitCame } from "@/lib/outreach/answer-words";
import { formatDateTime } from "@/lib/format";
import { afterReplyLabel, draftAnswer, sendAnswer as sendTheAnswer } from "@/lib/outreach/answers";
import { answerOutcomeWords } from "@/lib/outreach/answer-words";
import { POSITIVE, REPLY_LABELS, type ReplyLabel } from "@/lib/outreach/replies/labels";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, dbFailure, fail, recordId, type Supabase } from "./common";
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
    await labelled(data.client_id, data.message_id, data.label);
    return { ok: true, data: { label: data.label } };
  });
}

/** Labels one reply. Blocks a label wrote stay; taking spam off lifts its block for every account (fix round 1, EN468 Y4). */
export async function relabelReply(input: { client_id: number; message_id: number; label: string }): Promise<ActionResult<{ label: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(schema, input);
    const { error } = await supabase.rpc("outreach_reply_relabel", { p_client_id: data.client_id, p_message_id: data.message_id, p_label: data.label });
    if (error) throw dbFailure(error, "label the reply");
    await labelled(data.client_id, data.message_id, data.label);
    return { ok: true, data: { label: data.label } };
  });
}

// Task R6d-2: what a person's label starts (the definer checked them and stored it). The label stands whatever happens here: a failure is
// logged by code, and the board offers "Draft the answer" for a positive reply.
async function labelled(clientId: number, messageId: number, label: string) {
  try {
    await afterReplyLabel(scopedDb(createAdminSupabase(), clientId), messageId, label);
  } catch (error) {
    console.error("reply label: what it starts did not run", { code: error instanceof DbError ? error.code : "UNEXPECTED", messageId });
  }
}

// The reply as the member's own session reads it (row-level security): one of this account's prospecting replies, with the account's zone
async function replyOf(supabase: Supabase, clientId: number, messageId: number) {
  const { data, error } = await supabase.from("messages").select("reply_label, waits_until, clients(timezone)").eq("client_id", clientId).eq("id", messageId)
    .eq("direction", "in").not("mailbox_id", "is", null).maybeSingle();
  if (error) throw dbFailure(error, "read the reply");
  if (!data) throw fail("This is not one of this account's prospecting replies.");
  return data as unknown as { reply_label: string | null; waits_until: string | null; clients: { timezone: string } | null };
}

const replySchema = z.object({ client_id: recordId("Choose a client"), message_id: recordId("Choose a reply") });

/**
 * "Draft the answer": the yes flow for a positive reply with no drafted answer (the poll's did not run, or the reply came before it); fix
 * round (EN479 I3): for a "not now" reply once its day has come, the answer only (no deal, no audit).
 */
export async function draftReplyAnswer(input: { client_id: number; message_id: number }): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(replySchema, input);
    const reply = await replyOf(supabase, data.client_id, data.message_id);
    const later = reply.reply_label === "not_now" && waitCame(reply.waits_until, new Date(), reply.clients?.timezone ?? "America/New_York");
    if (!later && (!reply.reply_label || !POSITIVE.has(reply.reply_label as ReplyLabel))) {
      throw fail("An answer is drafted for a reply labelled interested, wants a time or has a question, or for a not-now reply once the day it gave has come.");
    }
    try {
      const db = scopedDb(createAdminSupabase(), data.client_id);
      if (later) await draftAnswer(db, data.message_id);
      else await afterReplyLabel(db, data.message_id, reply.reply_label);
    } catch (error) {
      if (error instanceof DbError) throw dbFailure(error, "draft the answer");
      throw error;
    }
    refresh();
    return { ok: true, data: true };
  });
}

const sendSchema = z.object({ client_id: recordId("Choose a client"), check_id: recordId("Open the answer again"), request_id: z.uuid("Open the answer again") });

/**
 * Send: a person sends the opened answer (Screen decisions 4 and 7: sending it is their approval). Answers what happened in words: sent, or
 * held (with when it can go) or refused, with the reason.
 */
export async function sendAnswer(input: { client_id: number; check_id: number; request_id: string }): Promise<ActionResult<{ status: string; words: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(sendSchema, input);
    const { data: client, error: clientError } = await supabase.from("clients").select("timezone").eq("id", data.client_id).maybeSingle();
    if (clientError) throw dbFailure(clientError, "send the answer");
    let outcome;
    try {
      outcome = await sendTheAnswer(supabase, scopedDb(createAdminSupabase(), data.client_id), { clientId: data.client_id, checkId: data.check_id, userId, requestId: data.request_id });
    } catch (error) {
      if (error instanceof DbError && error.code && Object.hasOwn(ANSWER_REFUSALS, error.code)) throw fail(ANSWER_REFUSALS[error.code]!);
      if (error instanceof DbError) throw dbFailure(error, "send the answer");
      throw error;
    }
    const words = answerOutcomeWords(outcome, (until) => formatDateTime(until, client?.timezone ?? "America/New_York"));
    // Task R6f-1 (carry C244): a hold it sends by itself later is no failure: the card says when
    const done = outcome.status === "sent" || outcome.status === "demo" || laterOf(outcome).send_at !== null;
    return done ? { ok: true, data: { status: outcome.status, words } } : { ok: false, error: words };
  });
}

const cancelSchema = z.object({ client_id: recordId("Choose a client"), check_id: recordId("Open the answer again") });

/**
 * Task R6f-1 (carry C244): cancels a held answer's later send ("Send when the window opens"), with the person's own session
 * (outreach_answer_send_cancel: those who may send it); the answer stays in Needs you for a person's Send.
 */
export async function cancelLaterSend(input: { client_id: number; check_id: number }): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(cancelSchema, input);
    const { error } = await supabase.rpc("outreach_answer_send_cancel", { p_client_id: data.client_id, p_check_id: data.check_id });
    if (error?.code === "55000") throw fail("It is not waiting any more: it went, it is going now, or it was cancelled. Reload to see it.");
    if (error?.code === "CR007") throw fail(ANSWER_REFUSALS.CR007!);
    if (error) throw dbFailure(error, "cancel the later send");
    refresh();
    return { ok: true, data: true };
  });
}
