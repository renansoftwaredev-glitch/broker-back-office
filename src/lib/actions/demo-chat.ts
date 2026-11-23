"use server";
// Task DS-3 (demo-sprint-spec.md §2 D-c, D-f; §5 Flow B): the typed demo chat's actions. Server actions are public POST endpoints (the Next 16
// guide): each one validates its input, then reads the prospect with the member's own session (loadProspect: row-level security, owners of its
// agency only, aal2, its client not in Deleted), and only then reaches that prospect's client through scopedDb for the service-role definers.
// A prospect the member cannot read answers as one that does not exist. Each returns only what the Try it screen shows.
import { z } from "zod";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, recordId } from "@/lib/actions/common";
import type { ActionResult } from "@/lib/actions/result";
import { type AfterChat, type ChatOpen, type ChatStep, type DemoLine, endChat, resumeChat, sayLine, startChat } from "@/lib/demo/chat";
import { DEMO_WORDS, LINE_MAX } from "@/lib/demo/context";
import { isOwnAgencyClient } from "@/lib/clients/own-agency";
import { loadProspect } from "@/lib/demo/prospect";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";

const sessionId = z.guid({ error: DEMO_WORDS.ended });
const gen = z.int({ error: DEMO_WORDS.ended }).min(0, DEMO_WORDS.ended);
const prospectOnly = z.object({ prospectId: recordId() });
// the receptionist's own name rule (demo_chat_begin): letters, at most 50; blank is "Demo caller"
const startSchema = prospectOnly.extend({
  firstName: z.string().trim().max(50, DEMO_WORDS.badName).regex(/^(?:\p{L}(?:[\p{L}'’ -]{0,48}\p{L})?)?$/u, DEMO_WORDS.badName).optional(),
});
// EN812 M6: one line, at most LINE_MAX characters, in plain words
const saySchema = prospectOnly.extend({
  session: sessionId,
  gen,
  text: z.string({ error: DEMO_WORDS.empty }).trim().min(1, DEMO_WORDS.empty).max(LINE_MAX, DEMO_WORDS.tooLong),
});
const endSchema = prospectOnly.extend({ session: sessionId, gen });

// D-c: the prospect through the member's own session first, then its client's zone and pack the same way; only then the service role, for
// that client alone
async function demoLine<S extends z.ZodType<{ prospectId: number }>>(schema: S, input: unknown) {
  const { data, supabase, userId } = await begin(schema, input);
  const prospect = await loadProspect(supabase, data.prospectId);
  if (!prospect) throw fail(DEMO_WORDS.unavailable);
  const { data: client, error } = await supabase.from("clients").select("timezone, pack_key").eq("id", prospect.client_id).maybeSingle();
  if (error) throw dbFailure(error, "read the demo client");
  if (!client) throw fail(DEMO_WORDS.unavailable);
  const line: DemoLine = { prospect, zone: client.timezone, packKey: client.pack_key, userId };
  const db = scopedDb(createAdminSupabase(), prospect.client_id);
  // AIO-1 fix round 1 (security side note): a prospect outside our own agency (a chat opened before C608) takes no line, as demo_chat_begin
  if (!(await isOwnAgencyClient(db))) throw fail(CODE_MESSAGES.DM005!);
  return { data, line, db };
}

/** Try it opened: the chat to resume (its last line under 30 minutes old), or null; any other open chat of this prospect is ended first. */
export async function openDemoChat(input: { prospectId: number }): Promise<ActionResult<ChatOpen | null>> {
  return attempt(async () => {
    const { line, db } = await demoLine(prospectOnly, input);
    return { ok: true, data: await resumeChat(db, line) };
  });
}

/** Start chat: the contact, the answered call and the session; the notice and the opener. */
export async function startDemoChat(input: { prospectId: number; firstName?: string }): Promise<ActionResult<ChatOpen>> {
  return attempt(async () => {
    const { data, line, db } = await demoLine(startSchema, input);
    return { ok: true, data: await startChat(db, line, data.firstName || null) };
  });
}

/** One line the caller types: what the receptionist says, the cards, and the after-chat panel when the chat ended. */
export async function sayDemoLine(input: { prospectId: number; session: string; gen: number; text: string }): Promise<ActionResult<ChatStep>> {
  return attempt(async () => {
    const { data, line, db } = await demoLine(saySchema, input);
    return { ok: true, data: await sayLine(db, line, { session: data.session, gen: data.gen, text: data.text }) };
  });
}

/** End chat: the transcript and summary on the call, then the after-chat panel. */
export async function endDemoChat(input: { prospectId: number; session: string; gen: number }): Promise<ActionResult<AfterChat>> {
  return attempt(async () => {
    const { data, line, db } = await demoLine(endSchema, input);
    return { ok: true, data: await endChat(db, line, { session: data.session, gen: data.gen }) };
  });
}
