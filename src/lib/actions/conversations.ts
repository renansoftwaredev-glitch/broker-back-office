"use server";

// The Conversations inbox's actions (Task R4a-1), each with the member's own session. Reading more of the list and searching it are server
// actions, so the search text (a name, a phone number, an email address) never goes into an address or a log (R48). Read, unread and
// archive go through the definer functions, which refuse a conversation the member does not reach with the same CV001 as one that does not
// exist; a star is the member's own row under row-level security. Each change refreshes the page (refresh), so the list's dots and the tab
// counts follow; the sidebar's badge refreshes itself on the inbox's "conversations:changed" event.
import { refresh } from "next/cache";
import { z } from "zod";
import { jobOffCode, jobOffWords } from "@/lib/ai/activity-words";
import { aiRun } from "@/lib/ai/run";
import { loadRules } from "@/lib/ai/rules";
import { AiError, type AiFacts, aiConfigured, runAiStep } from "@/lib/ai/step";
import { aiOff } from "@/lib/automation/content";
import { getOwnAgencyClient } from "@/lib/clients/own-agency";
import { hoursInput } from "@/lib/conversations/hours";
import { readInbox, type InboxRow } from "@/lib/conversations/inbox";
import { mentionsIn } from "@/lib/conversations/notes";
import { replyBlocked, replyInput, SUGGEST_WORDS, suggestionProof, THREAD_MESSAGES } from "@/lib/conversations/suggest";
import { BULK_MAX, CHANNELS } from "@/lib/conversations/words";
import { getClient, withTexts } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, recordId, type Supabase } from "./common";
import type { ActionResult } from "./result";

const filters = z.object({
  tab: z.enum(["mine", "unassigned", "all", "archived"]),
  unread: z.boolean(),
  starred: z.boolean(),
  awaiting: z.boolean(),
  channel: z.enum(CHANNELS.map((c) => c.key) as ["sms", "email", "call"]).nullable(),
  tag: z.string().regex(/^[^,{}"\\]{1,50}$/).nullable(),
});
const listSchema = z.object({
  clientId: recordId(),
  filters,
  q: z.string().trim().max(100, "Use 100 characters or fewer"),
  before: z.object({ at: z.iso.datetime({ offset: true }), id: recordId() }).nullable(),
});

/** The next 50 of the list (after `before`), or the first 50 that match a search. */
export async function loadConversations(input: z.input<typeof listSchema>): Promise<ActionResult<{ rows: InboxRow[]; more: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(listSchema, input);
    const client = await getClient(data.clientId);
    try {
      return { ok: true, data: await readInbox(supabase, client.id, data.filters, { q: data.q, before: data.before, timeZone: client.timezone, now: new Date() }) };
    } catch {
      // the code only: the arguments hold the search text (readInbox's error names no row value)
      throw dbFailure({ code: "LIST" }, "load the conversations");
    }
  });
}

const idSchema = z.object({ id: recordId() });
const readSchema = z.object({ id: recordId(), seen: z.int().nonnegative() });

/** Opening a thread marks it read (GHL: one shared count), up to the inbound events the page showed (`seen`, the conversation's inbound_seq
 *  as drawn): a text or a missed call counted after the page stays unread (Ruling EN261). */
export async function markConversationRead(input: { id: number; seen: number }): Promise<ActionResult<{ unread: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(readSchema, input);
    const { data: unread, error } = await supabase.rpc("conversation_read", { p_id: data.id, p_seen_seq: data.seen });
    if (error) throw dbFailure(error, "mark the conversation read");
    refresh();
    return { ok: true, data: { unread: unread ?? 0 } };
  });
}

/** "Mark unread". */
export async function markConversationUnread(input: { id: number }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idSchema, input);
    const { error } = await supabase.rpc("conversation_unread", { p_id: data.id });
    if (error) throw dbFailure(error, "mark the conversation unread");
    refresh();
    return { ok: true, data: null };
  });
}

const archiveSchema = z.object({ id: recordId(), on: z.boolean() });
/** Archive (on) or bring back (off). A new text or missed call from the customer brings it back too. */
export async function archiveConversation(input: { id: number; on: boolean }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(archiveSchema, input);
    const { error } = await supabase.rpc("conversation_archive", { p_id: data.id, p_on: data.on });
    if (error) throw dbFailure(error, "archive the conversation");
    refresh();
    return { ok: true, data: null };
  });
}

/** Star or unstar, for the signed-in member only. Starring twice is one star. */
export async function starConversation(input: { id: number; on: boolean }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(archiveSchema, input);
    const { error } = data.on
      ? await supabase.from("conversation_stars").insert({ conversation_id: data.id })
      : await supabase.from("conversation_stars").delete().eq("conversation_id", data.id).eq("user_id", userId);
    if (error && error.code !== "23505") throw dbFailure(error.code === "42501" ? { code: "CV001" } : error, "star the conversation");
    refresh();
    return { ok: true, data: null };
  });
}

// ---- internal notes (Task R4a-3; GHL-PARITY E10)

// The words of a note: 1 to 5,000 characters, not only spaces; said under the note box
const noteBody = z.string().max(5000, "Use 5,000 characters or fewer").refine((text) => text.trim().length > 0, "Write the note first");
const noteSchema = z.object({ conversationId: recordId(), body: noteBody });
const noteEditSchema = z.object({ id: recordId(), body: noteBody });

// The people a note mentions: "@" and the email of someone on the client's team. The database keeps only those who reach the client, never
// the author, and alerts each once.
async function mentioned(supabase: Supabase, table: "conversations" | "conversation_notes", id: number, body: string, missing: string): Promise<string[]> {
  const { data, error } = await supabase.from(table).select("client_id").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "read the conversation");
  if (!data) throw dbFailure({ code: missing }, "read the conversation"); // not reached, or none: the database's own refusal words
  const ids = mentionsIn(body, await getClientTeam(data.client_id));
  // the database's cap (22023 there, which would read as the 5,000-character words; C142 j)
  if (ids.length > 50) throw invalid({ body: "Mention 50 people or fewer in one note" });
  return ids;
}

// A refusal of the note's words goes under its box: 22023 (empty or over 5,000), CV009 (over 5,000 once private numbers are masked, fix
// round 1, M-2); anything else is the usual failure
function noteFailure(error: { code?: string }, what: string) {
  if (error.code === "22023") return invalid({ body: "Write the note first, in 5,000 characters or fewer" });
  if (error.code === "CV009") return invalid({ body: CODE_MESSAGES.CV009! });
  return dbFailure(error, what);
}

/** Adds an internal note to a conversation: never sent to the contact; the people it @mentions get an alert. */
export async function addConversationNote(input: { conversationId: number; body: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(noteSchema, input);
    const mentions = await mentioned(supabase, "conversations", data.conversationId, data.body, "CV001");
    const { data: id, error } = await supabase.rpc("conversation_note_add", { p_conversation_id: data.conversationId, p_body: data.body, p_mentions: mentions });
    if (error) throw noteFailure(error, "add the note");
    refresh();
    return { ok: true, data: { id: id! } };
  });
}

/** The author's edit within 15 minutes; someone newly mentioned gets an alert. */
export async function editConversationNote(input: { id: number; body: string }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(noteEditSchema, input);
    const mentions = await mentioned(supabase, "conversation_notes", data.id, data.body, "CV006");
    const { error } = await supabase.rpc("conversation_note_edit", { p_id: data.id, p_body: data.body, p_mentions: mentions });
    if (error) throw noteFailure(error, "save the note");
    refresh();
    return { ok: true, data: null };
  });
}

/** The author's delete within 15 minutes: "Note deleted" stays in its place. */
export async function deleteConversationNote(input: { id: number }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idSchema, input);
    const { error } = await supabase.rpc("conversation_note_delete", { p_id: data.id });
    if (error) throw dbFailure(error, "delete the note");
    refresh();
    return { ok: true, data: null };
  });
}

// ---- bulk actions (Task R4a-3; GHL-PARITY E14: bulk assign too)

const bulkSchema = z.object({
  clientId: recordId(),
  action: z.enum(["read", "unread", "star", "unstar", "archive", "unarchive", "assign"]),
  rows: z.array(z.object({ id: recordId(), seen: z.int().nonnegative() })).min(1, "Choose a conversation first").max(BULK_MAX, `Choose ${BULK_MAX} conversations or fewer at a time.`),
  owner: z.guid().nullable().optional(),
});

/** One action on the chosen conversations of the client, in one call; returns how many were the member's. Mark read clears each only up to
 *  the inbound events its row showed (`seen`, Ruling EN261). Assign sets the contacts' owner: someone on the client's team, or nobody. */
export async function bulkConversations(input: z.input<typeof bulkSchema>): Promise<ActionResult<{ count: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(bulkSchema, input);
    if (data.action === "assign" && data.owner === undefined) throw fail("Choose who to assign them to.");
    const { data: count, error } = await supabase.rpc("conversations_bulk", {
      p_client: data.clientId,
      p_action: data.action,
      p_ids: data.rows.map((r) => r.id),
      p_seen: data.rows.map((r) => r.seen),
      ...(data.action === "assign" && data.owner ? { p_owner: data.owner } : {}),
    });
    if (error) throw dbFailure(error, "change the conversations");
    refresh();
    return { ok: true, data: { count: count ?? 0 } };
  });
}

// ---------------------------------------------------------------- Suggest reply (Task R4c-1)

const suggestSchema = z.object({ conversationId: recordId(), channel: z.enum(["sms", "email"]) });

/** A suggested reply for the composer's channel. The conversation is read under the member's own session first: one they cannot read
 *  answers as one that does not exist (CV001). Then, as R4b-3's summary: never for a funding or credit client or a demo agency (before
 *  anything else is read), the member's 10 a minute [A], having AI, healthcare and the dollar cap (ai_step_facts), a key, the inputs (the member's own reads),
 *  the plan's written replies (usage_take, before the call), the call on Claude Haiku 5.5 and its cost added to the month (a refused or
 *  unusable answer too). Nothing is sent and nothing is stored; the proof lets Send record that the message came from it. Ruling EN970
 *  (F2-P): a funding client of Trifecta's own agency gets one, from the thread with what funding never sends to the model taken out; sent,
 *  it is the person's own text (sendContactMessage's typed mark, EN968). */
export async function suggestReply(input: { conversationId: number; channel: "sms" | "email" }): Promise<ActionResult<{ text: string; proof: string | null }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(suggestSchema, input);
    const { data: conversation, error } = await supabase.from("conversations").select("client_id, contact_id, clients!inner(pack_key, name, timezone, agencies!clients_agency_id_fkey(is_demo))").eq("id", data.conversationId).maybeSingle();
    if (error) throw dbFailure(error, "read the conversation");
    if (!conversation) throw dbFailure({ code: "CV001" }, "read the conversation");
    const { client_id: clientId, contact_id: contactId } = conversation;
    const client = conversation.clients as { pack_key: string | null; name: string; timezone: string; agencies: { is_demo: boolean } | null };
    // fix round 1 (review m2): a demo agency never spends on Trifecta's key, as a demo client's workflow AI steps never do
    if (client.agencies?.is_demo === true) throw fail(SUGGEST_WORDS.off);
    const funding = client.pack_key === "funding";
    if (aiOff(client.pack_key, funding && (await getOwnAgencyClient(clientId)))) throw fail(SUGGEST_WORDS.off);
    const { data: allowed, error: takeError } = await supabase.rpc("reply_suggest_take", { p_client_id: clientId });
    if (takeError) throw dbFailure(takeError, "count the suggestions");
    if (!allowed) throw fail(SUGGEST_WORDS.busy);

    const db = scopedDb(createAdminSupabase(), clientId);
    const facts = await db.rpc("ai_step_facts", {});
    if (facts.error) throw dbFailure(facts.error, "read the AI add-on");
    const ai = facts.data as AiFacts | null;
    if (ai?.ai_off === true) throw fail(CODE_MESSAGES.AI001!); // AIO-1 B3: an owner or admin turned AI off for the client
    if (ai?.jobs_off?.includes("suggest")) throw fail(jobOffWords("suggest")); // item 12: or Suggested replies
    const blocked = replyBlocked(false, ai);
    if (blocked === "used_up") throw fail(SUGGEST_WORDS.usedUp);
    if (blocked || !aiConfigured()) throw fail(SUGGEST_WORDS.off);

    // the inputs, read as the member: the newest messages that reached (or came from) the contact, their first name, the open deal's stage
    const mine = { client_id: clientId, contact_id: contactId };
    // Task R4c-2: the business's hours and closed days, so the reply never promises a time outside them
    const [messages, contact, deal, hours, closed] = await Promise.all([
      supabase
        .from("messages")
        .select("id, direction")
        .match(mine)
        .not("status", "in", "(failed,blocked,undelivered)")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(THREAD_MESSAGES),
      supabase.from("contacts").select("first_name").eq("client_id", clientId).eq("id", contactId).maybeSingle(),
      supabase.from("opportunities").select("pipeline_stages(name)").match({ ...mine, status: "open" }).order("updated_at", { ascending: false }).limit(1),
      supabase.from("client_business_hours").select("weekday, opens, closes").eq("client_id", clientId),
      supabase.from("client_closed_days").select("starts_on, ends_on, repeats_yearly").eq("client_id", clientId),
    ]);
    for (const read of [messages, contact, deal, hours, closed]) if (read.error) throw dbFailure(read.error, "read the conversation");
    const stage = (deal.data?.[0]?.pipeline_stages as { name: string } | null | undefined)?.name ?? null;
    const replyIn = replyInput({
      // C600: the words through message_texts, as the member reads them ("[amount]" without the money grant on our own funding client)
      messages: (await withTexts(supabase, clientId, messages.data ?? [])).map((m) => ({ direction: m.direction === "in" ? "in" : "out", body: m.body })),
      firstName: contact.data?.first_name ?? null,
      stage,
      business: client.name,
      hours: hoursInput({ hours: hours.data ?? [], closed: closed.data ?? [], timeZone: client.timezone, now: new Date() }),
      funding, // F2-P fix round 2 (re-review R1): each message stripped before the mask
    });

    if (ai!.plan_counts) {
      const taken = await db.rpc("usage_take", { p_metric: "ai_messages", p_qty: 1, p_always: false });
      if (taken.error) throw dbFailure(taken.error, "count the written replies");
      if (taken.data === "limit") throw fail(SUGGEST_WORDS.usedUp);
    }
    const spent = async (usage: { model: string; costMicrocents: number }) => {
      const added = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
      if (added.error) throw dbFailure(added.error, "count the AI use");
    };
    try {
      const rules = await loadRules(db, client.name); // AIO-1 B2: the client's confirmed standing rules, read first
      const out = await runAiStep({ kind: "reply", channel: data.channel, input: replyIn, guardrails: ai!.never, facts: ai!.jobs, rules, funding, timeZone: client.timezone, run: aiRun(db, "suggest") });
      await spent(out);
      return { ok: true, data: { text: out.output, proof: suggestionProof({ userId, contactId, channel: data.channel, text: out.output }) } };
    } catch (failure) {
      if (!(failure instanceof AiError)) throw failure;
      if (failure.usage) await spent(failure.usage);
      if (failure.code === "AI_OFF") throw fail(CODE_MESSAGES.AI001!); // turned off since the facts were read
      if (failure.code === jobOffCode("suggest")) throw fail(jobOffWords("suggest"));
      console.error("suggest reply: not written", { code: failure.code, clientId });
      throw fail(SUGGEST_WORDS.failed);
    }
  });
}

// ---------------------------------------------------------------- Auto-pilot in one conversation (Task R4c-2)

/** "Pause Auto-pilot here" (on) and "Turn Auto-pilot back on here" (off; it also ends a handover). Any member who reaches the conversation;
 *  one they do not reach answers as one that does not exist (CV001). */
export async function pauseAutoPilot(input: { id: number; on: boolean }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(archiveSchema, input);
    const { error } = await supabase.rpc("conversation_ai_pause", { p_id: data.id, p_on: data.on });
    if (error) throw dbFailure(error, "change Auto-pilot in this conversation");
    refresh();
    return { ok: true, data: null };
  });
}
