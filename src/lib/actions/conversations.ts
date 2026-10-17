"use server";

// The Conversations inbox's actions (Task R4a-1), each with the member's own session. Reading more of the list and searching it are server
// actions, so the search text (a name, a phone number, an email address) never goes into an address or a log (R48). Read, unread and
// archive go through the definer functions, which refuse a conversation the member does not reach with the same CV001 as one that does not
// exist; a star is the member's own row under row-level security. Each change refreshes the page (refresh), so the list's dots and the tab
// counts follow; the sidebar's badge refreshes itself on the inbox's "conversations:changed" event.
import { refresh } from "next/cache";
import { z } from "zod";
import { readInbox, type InboxRow } from "@/lib/conversations/inbox";
import { CHANNELS } from "@/lib/conversations/words";
import { getClient } from "@/lib/data/load";
import { attempt, begin, dbFailure, recordId } from "./common";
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
const readSchema = z.object({ id: recordId(), seen: z.iso.datetime({ offset: true }).nullable() });

/** Opening a thread marks it read (GHL: one shared count), up to the newest inbound the page showed (`seen`): a text that came in after the
 *  page was drawn stays unread (Ruling EN261). */
export async function markConversationRead(input: { id: number; seen: string | null }): Promise<ActionResult<{ unread: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(readSchema, input);
    // the generated types call every argument non-null; null means the page showed no inbound
    const { data: unread, error } = await supabase.rpc("conversation_read", { p_id: data.id, p_seen: data.seen as string });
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
