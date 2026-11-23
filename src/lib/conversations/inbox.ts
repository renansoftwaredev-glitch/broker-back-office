import "server-only";
import type { Supabase } from "@/lib/actions/common";
import { contactName } from "@/lib/contacts/phone";
import { row, rows, withTexts } from "@/lib/data/load";
import { type Channel, type InboxFilters, whenWords } from "./words";

// The inbox's reads (Task R4a-1), each with the member's own session: conversation_list and conversation_counts are security invoker, and
// the thread's reads are plain selects under row-level security, so a conversation of a client the member does not reach reads as none.

export const PAGE_SIZE = 50;

/** A row of the list, ready to draw (the time is in words in the client's zone). */
export type InboxRow = {
  id: number;
  contactId: number;
  name: string;
  preview: string;
  channel: Channel;
  direction: "in" | "out";
  lastAt: string;
  when: string;
  unread: number;
  starred: boolean;
  // Task R4a-3: the inbound events this row shows (a bulk Mark read sends it back, EN261), and the newest message or note text a search
  // matched (masked as stored), for the snippet under the preview
  inboundSeq: number;
  match: string | null;
  updatedAt: string; // C600: when the row last changed, which the live updates compare (Realtime sends no preview)
};
export type Cursor = { at: string; id: number };

export async function readInbox(
  supabase: Supabase,
  clientId: number,
  filters: InboxFilters,
  { q = "", before = null, timeZone, now }: { q?: string; before?: Cursor | null; timeZone: string; now: Date },
): Promise<{ rows: InboxRow[]; more: boolean }> {
  const found = rows(
    await supabase.rpc("conversation_list", {
      p_client: clientId,
      p_tab: filters.tab,
      p_unread: filters.unread,
      p_starred: filters.starred,
      p_awaiting: filters.awaiting,
      ...(filters.channel ? { p_channel: filters.channel } : {}),
      ...(filters.tag ? { p_tag: filters.tag } : {}),
      ...(q ? { p_q: q } : {}),
      ...(before ? { p_before: before.at, p_before_id: before.id } : {}),
      p_limit: PAGE_SIZE + 1, // one row more than a page: it only says whether another page follows
    }),
    "load the conversations",
  );
  return {
    more: found.length > PAGE_SIZE,
    rows: found.slice(0, PAGE_SIZE).map((r) => ({
      id: r.id,
      contactId: r.contact_id,
      // the generated types call every column of the function's table non-null; a contact may have no name, phone or email
      name: contactName({ first_name: r.first_name ?? null, last_name: r.last_name ?? null, email: r.email ?? null, phone: r.phone ?? null }),
      preview: r.preview,
      channel: r.last_channel as Channel,
      direction: r.last_direction === "in" ? "in" : "out",
      lastAt: r.last_at,
      when: whenWords(r.last_at, now, timeZone),
      unread: r.unread,
      starred: r.starred,
      inboundSeq: r.inbound_seq,
      match: r.match ?? null,
      updatedAt: r.updated_at,
    })),
  };
}

export type InboxCounts = { mine: number; unassigned: number; all: number };

/** Each tab's number of unread conversations (archived ones left out). */
export async function readCounts(supabase: Supabase, clientId: number): Promise<InboxCounts> {
  const { data, error } = await supabase.rpc("conversation_counts", { p_client: clientId });
  if (error) throw new Error(`could not load the unread counts (${error.code})`);
  const counts = (data ?? {}) as Partial<InboxCounts>;
  return { mine: counts.mine ?? 0, unassigned: counts.unassigned ?? 0, all: counts.all ?? 0 };
}

const THREAD_LIMIT = 200;

/** One conversation's thread: the conversation, its contact, their messages, calls and internal notes (the newest 200 of each), and what the
 *  contact pane shows. null when the member cannot read it or it does not exist (the same answer). */
export async function readThread(supabase: Supabase, clientId: number, conversationId: number) {
  const conversation = rows(
    await supabase.from("conversations").select("id, contact_id, unread, archived_at, inbound_seq, last_channel, ai_pause, ai_paused_at").eq("client_id", clientId).eq("id", conversationId).limit(1),
    "load the conversation",
  )[0];
  if (!conversation) return null;
  const mine = { client_id: clientId, contact_id: conversation.contact_id };
  const [contact, messages, calls, star, deals, tasks, scheduled, notes, suggestion] = await Promise.all([
    supabase.from("contacts").select("id, first_name, last_name, phone, email, tags, owner_user_id, source").eq("client_id", clientId).eq("id", conversation.contact_id).maybeSingle(),
    supabase
      .from("messages")
      .select("id, channel, direction, status, error_code, created_at, enrollment_id, step_run_id, sent_by, client_number, cc, bcc, ai_assist, ai_sources")
      .match(mine)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(THREAD_LIMIT),
    supabase
      .from("calls")
      // Task R4b-3: its transcript and summary, read as the call is (members of the client)
      .select("id, direction, provider, answered, duration_seconds, voicemail_seconds, voicemail_ref, recording_seconds, recording_ref, created_at, placed_by, status, outcome, outcome_at, call_transcripts(origin, status, body, summary, summary_skip, failure, created_at, updated_at, intent, urgency, follow_up)")
      .match(mine)
      .order("created_at", { ascending: false })
      .limit(THREAD_LIMIT),
    supabase.from("conversation_stars").select("conversation_id").eq("conversation_id", conversationId),
    supabase.from("opportunities").select("id, name, pipelines(name), pipeline_stages(name)").match({ ...mine, status: "open" }).order("id"),
    supabase.from("tasks").select("id, title, due_at").match(mine).is("done_at", null).order("due_at", { nullsFirst: false }).limit(5),
    // Send later (Task R4a-2): the ones still to go, and those that did not (failed, or cancelled by a STOP or Do not disturb); a sent one
    // shows as its message, and one a person cancelled is gone
    supabase
      .from("scheduled_messages")
      .select("id, channel, cc, bcc, send_at, status, error_code, created_by, from_number") // AIO-1 C610: the words through scheduled_message_texts
      .eq("client_id", clientId)
      .eq("conversation_id", conversationId)
      .is("sent_message_id", null)
      .neq("status", "sent")
      .or("status.neq.cancelled,error_code.not.is.null")
      .order("send_at")
      .limit(THREAD_LIMIT),
    // internal notes (Task R4a-3), in time order with the messages; a deleted one stays as "Note deleted"
    supabase
      .from("conversation_notes")
      .select("id, author_user_id, body, created_at, edited_at, deleted_at")
      .eq("client_id", clientId)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(THREAD_LIMIT),
    // Task R4c-2: the waiting auto-suggestion, if any
    supabase.from("conversation_suggestions").select("body, nonce, created_at, held_reason").eq("client_id", clientId).eq("conversation_id", conversationId).maybeSingle(),
  ]);
  if (contact.error) throw new Error(`could not load the contact (${contact.error.code})`);
  if (!contact.data) return null; // deleted meanwhile (C163): not found, like a missing conversation
  // C600: the subject and body through message_texts ("[amount]" for a member without the money grant on our own funding client)
  const messageRows = await withTexts(supabase, clientId, rows(messages, "load the messages"));
  const callRows = rows(calls, "load the calls");
  const noteRows = rows(notes, "load the notes");
  return {
    conversation,
    contact: contact.data,
    messages: messageRows,
    calls: callRows,
    capped: messageRows.length === THREAD_LIMIT || callRows.length === THREAD_LIMIT || noteRows.length === THREAD_LIMIT,
    starred: rows(star, "load the star").length > 0,
    deals: rows(deals, "load the deals"),
    tasks: rows(tasks, "load the tasks"),
    // AIO-1 C610: masked like a sent message for a member without the money grant on our own funding client
    scheduled: (await withTexts(supabase, clientId, rows(scheduled, "load the scheduled messages"), "scheduled_message_texts")).map((s) => ({ ...s, subject: s.subject ?? "", body: s.body ?? "" })),
    notes: noteRows,
    suggestion: row(suggestion, "load the suggestion"),
  };
}

export type Snippet = { id: number; name: string; folder: string | null; body: string; channel: "sms" | "email" | "any" };

/** What the composer offers for this contact (Task R4a-2): the client's texting numbers, its saved replies, the address email goes from, and
 *  what stops each channel (Do not disturb per channel, a STOP for their number). */
export async function readComposer(supabase: Supabase, clientId: number, contactId: number, emailProvider: string | null, userId?: string) {
  const connection = emailProvider === "gmail" ? "google" : emailProvider;
  const [numbers, snippets, from, dnd, stopped] = await Promise.all([
    supabase.from("phone_numbers").select("e164, is_default, member_user_id").eq("client_id", clientId).order("e164"),
    supabase.from("snippets").select("id, name, folder, body, channel").eq("client_id", clientId).order("folder", { nullsFirst: true }).order("name"),
    connection ? supabase.from("connections").select("account_ref").eq("client_id", clientId).eq("provider", connection).eq("status", "connected").limit(1) : null,
    supabase.from("contact_dnd").select("channel").eq("client_id", clientId).eq("contact_id", contactId),
    supabase.rpc("contact_texts_stopped", { p_contact_id: contactId }),
  ]);
  return {
    numbers: rows(numbers, "load the business's numbers").map((n) => n.e164),
    // Task R4b-4: the client's default number, where a conversation that never texted starts from
    defaultNumber: rows(numbers, "load the business's numbers").find((n) => n.is_default)?.e164 ?? null,
    // F2-O (EN963): the number given to this person, which their texts start from
    ownNumber: (userId && rows(numbers, "load the business's numbers").find((n) => n.member_user_id === userId)?.e164) || null,
    snippets: rows(snippets, "load the saved replies") as Snippet[],
    emailFrom: (from ? rows(from, "load the email address")[0]?.account_ref : null) ?? null,
    dnd: rows(dnd, "load Do not disturb").map((d) => d.channel),
    stopped: rows(stopped, "load the STOP in force").length > 0,
  };
}
export type Thread = NonNullable<Awaited<ReturnType<typeof readThread>>>;
