"use server";

// Calls out by ring-my-phone (Task R4b-1, Ruling EN309) and their outcomes. Each person's own call settings (Settings > My calls) and the
// outcome are the member's own session (row-level security; call_outcome_set checks the client first). A call starts with call_start under
// the member's session (reach, the contact's phone, the person's cell, the business number, the voice gate) and only then is the client's
// own Twilio account used, through scopedDb: its Auth Token read from Vault for this one call, never logged. A demo agency's call is
// recorded and never rings (EN283). Logs hold codes and ids, and a cell only masked.
import { createHash, randomBytes } from "node:crypto";
import { refresh } from "next/cache";
import { z } from "zod";
import { ProviderError } from "@/lib/automation/errors";
import { kickEngine } from "@/lib/automation/kick";
import { askWords, callRefusal, cellE164, MY_CALLS_WORDS, OUTCOME_KEYS, type Outcome, type QuietWhy } from "@/lib/calls/words";
import { inactiveCode, twilioCredentials } from "@/lib/connectors/twilio/client";
import { outStatusUrl, outUrl, ringAgent } from "@/lib/connectors/twilio/voice";
import { maskPhone } from "@/lib/contacts/phone";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, recordId } from "./common";
import type { ActionResult } from "./result";

const cellSchema = z.object({ cell: z.string().max(40, "Enter a US or Canada number, like (312) 555-0123.") });

/** Settings > My calls: the cell Trifecta rings first (My phone, the only way offered until the browser works, EN309). Blank clears it. */
export async function saveMyCalls(input: z.input<typeof cellSchema>): Promise<ActionResult<{ cell: string | null }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(cellSchema, input);
    const raw = data.cell.trim();
    const cell = raw ? cellE164(raw) : null;
    if (raw && !cell) throw invalid({ cell: MY_CALLS_WORDS.cellInvalid });
    const { error } = await supabase.from("user_call_settings").upsert({ user_id: userId, mode: "phone", cell_e164: cell }, { onConflict: "user_id" });
    if (error) throw dbFailure(error, "save your call settings");
    refresh();
    return { ok: true, data: { cell } };
  });
}

const startSchema = z.object({ clientId: recordId(), contactId: recordId(), anyway: z.boolean().optional() });
// a call that started (or a demo one), or the question to confirm first (a closed day, the contact's quiet hours: EN312, EN313)
export type StartedCall = { callId: number; demo: boolean; cellEnding: string | null } | { ask: string };
type Started = {
  call_id?: number;
  demo?: boolean;
  cell?: string | null;
  refused?: string;
  until?: string;
  ask?: boolean;
  closed?: boolean;
  quiet?: boolean;
  local?: string | null;
  why?: QuietWhy | null;
  first_name?: string | null;
};

/**
 * The Call button: rings the person's cell from the business number; when they answer and press 1, Twilio asks voice/out, which dials the
 * contact (EN310). The number is the one this contact last texted with, else the business's first. A closed day or the contact's quiet hours
 * come back as a question; `anyway` is the person's "Call anyway" (never past Do not disturb). A refusal of the voice gate, a ringing call
 * of theirs, a missing cell or number, or a provider that refuses the call comes back in words; a call Twilio refused is marked not
 * connected, one whose answer was lost is left for the status callback (it may ring).
 */
export async function startCall(input: z.input<typeof startSchema>): Promise<ActionResult<StartedCall>> {
  return attempt(async () => {
    const { data, supabase } = await begin(startSchema, input);
    const [client, numbers, last] = await Promise.all([
      supabase.from("clients").select("id, name, timezone").eq("id", data.clientId).maybeSingle(),
      supabase.from("phone_numbers").select("id, e164").eq("client_id", data.clientId).eq("provider", "twilio").order("e164"),
      supabase
        .from("messages")
        .select("client_number")
        .eq("client_id", data.clientId)
        .eq("contact_id", data.contactId)
        .not("client_number", "is", null)
        .order("created_at", { ascending: false })
        .limit(1),
    ]);
    for (const read of [client, numbers, last]) if (read.error) throw dbFailure(read.error, "start the call");
    if (!client.data) throw fail(CODE_MESSAGES.CL001!);
    const list = numbers.data ?? [];
    const number = list.find((n) => n.e164 === last.data?.[0]?.client_number) ?? list[0] ?? null;
    const key = randomBytes(24).toString("base64url"); // only in the addresses Twilio gets; the database keeps its hash
    const started = await supabase.rpc("call_start", {
      p_client_id: data.clientId,
      p_contact_id: data.contactId,
      p_phone_number_id: (number?.id ?? null) as number, // none: call_start refuses it (CL004), unless a demo agency, which needs none
      p_key_sha256: createHash("sha256").update(key).digest("hex"),
      p_anyway: data.anyway ?? false,
    });
    if (started.error) throw dbFailure(started.error, "start the call");
    const result = (started.data ?? {}) as Started;
    if (result.refused) throw fail(callRefusal(result.refused, result.until, client.data.timezone));
    if (result.ask) {
      return { ok: true, data: { ask: askWords({ business: client.data.name, first: result.first_name ?? null, closed: !!result.closed, quiet: !!result.quiet, local: result.local ?? null, why: result.why ?? null }) } };
    }
    const callId = result.call_id!;
    if (result.demo) {
      refresh();
      return { ok: true, data: { callId, demo: true, cellEnding: null } as StartedCall };
    }
    if (!number || !result.cell) throw fail(MY_CALLS_WORDS.failed); // call_start refuses both first (CL004, CL002)

    const db = scopedDb(createAdminSupabase(), data.clientId);
    const notConnected = async (words: string) => {
      const marked = await db.update("calls", { status: "not_connected", answered: false }).eq("id", callId).eq("status", "ringing_agent");
      if (marked.error) console.error("call not marked", { code: marked.error.code, clientId: data.clientId, callId });
      refresh();
      return fail(words);
    };
    try {
      const { auth } = await twilioCredentials(db);
      const sid = await ringAgent(auth, { cell: result.cell, from: number.e164, url: outUrl(callId, key), statusCallback: outStatusUrl(callId, key) });
      // the route records it too when the person answers first (call_connect); a pending id is never overwritten twice
      const saved = await db.update("calls", { provider_call_id: sid }).eq("id", callId).like("provider_call_id", "pending-%");
      if (saved.error) console.error("call id not recorded", { code: saved.error.code, clientId: data.clientId, callId });
    } catch (failure) {
      const code = failure instanceof ProviderError ? failure.code : failureCode(failure);
      console.error("call not started", { code, clientId: data.clientId, callId, cell: maskPhone(result.cell) });
      if (failure instanceof ProviderError && failure.reached && failure.status === null) throw fail(MY_CALLS_WORDS.unsure); // it may ring
      throw await notConnected(code === "TWILIO_NOT_CONNECTED" || inactiveCode(code) ? MY_CALLS_WORDS.notConnected : MY_CALLS_WORDS.failed);
    }
    refresh();
    return { ok: true, data: { callId, demo: false, cellEnding: result.cell.slice(-4) } };
  });
}

const outcomeSchema = z.object({ callId: recordId(), outcome: z.enum(OUTCOME_KEYS, "Choose an outcome") });

/** One outcome click: stored on the call (call_outcome_set), and an After a call workflow starts within the minute. */
export async function setCallOutcome(input: z.input<typeof outcomeSchema>): Promise<ActionResult<{ outcome: Outcome }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(outcomeSchema, input);
    const { error } = await supabase.rpc("call_outcome_set", { p_call_id: data.callId, p_outcome: data.outcome });
    if (error) throw dbFailure(error, "save the call's outcome");
    kickEngine();
    refresh();
    return { ok: true, data: { outcome: data.outcome } };
  });
}
