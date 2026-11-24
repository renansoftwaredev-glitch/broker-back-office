"use server";

// Calls out by ring-my-phone (Task R4b-1) and in the browser (Task R4b-2), and their outcomes. Each person's own call settings (Settings > My calls) and the
// outcome are the member's own session (row-level security; call_outcome_set checks the client first). A call starts with call_start under
// the member's session (reach, the contact's phone, the person's cell, the business number, the voice gate) and only then is the client's
// own Twilio account used, through scopedDb: its Auth Token read from Vault for this one call, never logged. A demo agency's call is
// recorded and never rings (EN283). Logs hold codes and ids, and a cell only masked.
// Task R4b-2: voiceToken gives a person who takes calls in the browser an access token for one client, after their own session read the
// client (membership, aal2) and their mode; only then is the client's calling key and app read (or made once) through scopedDb. The token
// goes to their browser only, never into an address or a log. A browser call starts with the same call_start; the browser gets the call's
// id and its random key, which it hands to Twilio, never a number to dial.
import { createHash, randomBytes } from "node:crypto";
import { refresh } from "next/cache";
import { z } from "zod";
import { twilioOff } from "@/lib/automation/content";
import { ProviderError } from "@/lib/automation/errors";
import { rebuildAuditFindings } from "@/lib/business-audit/rebuild";
import { kickEngine } from "@/lib/automation/kick";
import { voiceAccessToken, voiceIdentity } from "@/lib/calls/token";
import { askWords, CALL_MODES, callRefusal, cellE164, dialE164, MY_CALLS_WORDS, OUTCOME_KEYS, type Outcome, pickNumber, type QuietWhy, spokenNumber, takesBrowserCalls } from "@/lib/calls/words";
import { inactiveCode, twilioCredentials } from "@/lib/connectors/twilio/client";
import { outStatusUrl, outUrl, ringAgent } from "@/lib/connectors/twilio/voice";
import { voiceApp } from "@/lib/connectors/twilio/voice-app";
import { maskPhone } from "@/lib/contacts/phone";
import { DNC_CHUNK, DNC_MAX_AGE_DAYS, type DncArea, dncShortWords } from "@/lib/outreach/dnc";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, recordId, refuseDemo } from "./common";
import { createContact } from "./contacts";
import type { ActionResult } from "./result";

const MODE_KEYS = CALL_MODES.map((m) => m.key) as [(typeof CALL_MODES)[number]["key"], ...(typeof CALL_MODES)[number]["key"][]];
const cellSchema = z.object({
  cell: z.string().max(40, "Enter a US or Canada number, like (312) 555-0123."),
  mode: z.enum(MODE_KEYS, "Choose how you take calls").default("phone"),
});

/** Settings > My calls: how the person takes calls (Browser, My phone or Both; R4b-2) and the cell Trifecta rings first. Blank clears it. */
export async function saveMyCalls(input: z.input<typeof cellSchema>): Promise<ActionResult<{ cell: string | null }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(cellSchema, input);
    const raw = data.cell.trim();
    const cell = raw ? cellE164(raw) : null;
    if (raw && !cell) throw invalid({ cell: MY_CALLS_WORDS.cellInvalid });
    const { error } = await supabase.from("user_call_settings").upsert({ user_id: userId, mode: data.mode, cell_e164: cell }, { onConflict: "user_id" });
    if (error) throw dbFailure(error, "save your call settings");
    refresh();
    return { ok: true, data: { cell } };
  });
}

// Task R6a-6: a test call (never recorded; its outcome goes on the lead's audit) or a sales call (the registry and state rules); call_start
// treats a prospect called with no purpose as a sales call
const startSchema = z.object({
  clientId: recordId(),
  contactId: recordId(),
  anyway: z.boolean().optional(),
  way: z.enum(["phone", "browser"]).optional(),
  purpose: z.enum(["test", "sales"]).optional(),
});
// a call that started (or a demo one), or the question to confirm first (a closed day, the contact's quiet hours: EN312, EN313); a browser
// call also gets its random key, which the browser hands to Twilio with the call's id (R4b-2)
export type StartedCall = { callId: number; demo: boolean; cellEnding: string | null; key?: string } | { ask: string };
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
    const { data, supabase, userId } = await begin(startSchema, input);
    await refuseDemo(supabase, data.clientId);
    const [client, numbers, last] = await Promise.all([
      supabase.from("clients").select("id, name, timezone, pack_key, agencies!clients_agency_id_fkey(is_demo)").eq("id", data.clientId).maybeSingle(),
      supabase.from("phone_numbers").select("id, e164, is_default, member_user_id").eq("client_id", data.clientId).eq("provider", "twilio").order("e164"),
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
    // F2-N fix round 1 (review M4): calls are off for credit repair (twilioOff) on the server too, as Call readiness says; a demo agency's
    // calls are recorded, never made, on any pack (EN283)
    if (twilioOff(client.data.pack_key) && ([client.data.agencies].flat()[0] as { is_demo: boolean } | null | undefined)?.is_demo !== true) throw fail(MY_CALLS_WORDS.notSetUp);
    const number = pickNumber(numbers.data ?? [], last.data?.[0]?.client_number, userId); // F2-O: theirs first; Task R4b-4: else the client's default
    const key = randomBytes(24).toString("base64url"); // only in the addresses Twilio gets; the database keeps its hash
    const started = await supabase.rpc("call_start", {
      p_client_id: data.clientId,
      p_contact_id: data.contactId,
      p_phone_number_id: (number?.id ?? null) as number, // none: call_start refuses it (CL004), unless a demo agency, which needs none
      p_key_sha256: createHash("sha256").update(key).digest("hex"),
      p_anyway: data.anyway ?? false,
      p_way: data.way ?? "phone",
      ...(data.purpose && { p_purpose: data.purpose }),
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
    if (data.way === "browser") {
      refresh();
      return { ok: true, data: { callId, demo: false, cellEnding: null, key } };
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

const dialSchema = z.object({ clientId: recordId(), number: z.string().max(40, MY_CALLS_WORDS.cellInvalid), create: z.boolean().optional() });
export type Dialed = { contactId: number; name: string; phone: string } | { ask: true; phone: string };

/**
 * The top bar's dialer (Task R4b-4, EN344): a typed number is called only as a contact of the client. The member's own session finds the
 * client's contact with that number (the oldest); none: the person is asked, and their yes (`create`) makes one with the source Dialer and
 * no name. The call then starts as any Call press, with that contact's id (call_start takes no number: the R4b-2 toll-fraud rule).
 */
export async function dialNumber(input: z.input<typeof dialSchema>): Promise<ActionResult<Dialed>> {
  return attempt<Dialed>(async () => {
    const { data, supabase } = await begin(dialSchema, input);
    const client = await supabase.from("clients").select("id, messaging_settings(calls_abroad)").eq("id", data.clientId).maybeSingle();
    if (client.error) throw dbFailure(client.error, "find the contact");
    if (!client.data) throw fail(MY_CALLS_WORDS.notFound);
    // Task C174 (C169): the client's "Allow calls to other countries" lets a number outside the +1 area through, by call_start's rule
    const settings = client.data.messaging_settings as { calls_abroad: boolean } | { calls_abroad: boolean }[] | null;
    const abroad = (Array.isArray(settings) ? settings[0] : settings)?.calls_abroad === true;
    const e164 = dialE164(data.number, abroad);
    if (!e164) throw fail(abroad ? MY_CALLS_WORDS.dialInvalidAbroad : MY_CALLS_WORDS.cellInvalid);
    const phone = spokenNumber(e164);
    const find = async () => {
      const found = await supabase.from("contacts").select("id, first_name, last_name, email").eq("client_id", data.clientId).eq("phone", e164).order("id").limit(1);
      if (found.error) throw dbFailure(found.error, "find the contact");
      const c = found.data?.[0];
      return c ? { contactId: c.id, name: [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || phone, phone } : null;
    };
    const known = await find();
    if (known) return { ok: true, data: known };
    if (!data.create) return { ok: true, data: { ask: true, phone } };
    const made = await createContact({ client_id: data.clientId, phone: e164, source: "Dialer" });
    if (!made.ok) return made;
    return { ok: true, data: { contactId: made.data.id, name: phone, phone } };
  });
}

const failedSchema = z.object({ callId: recordId() });

/** The browser could not connect a call it started (R4b-2): the person's own browser call, still ringing, is closed as not connected, so
 *  the thread does not read "starting" and their next call is not held back. Any other call (another person's, one Twilio reached) is left. */
export async function browserCallFailed(input: z.input<typeof failedSchema>): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(failedSchema, input);
    const read = await supabase.from("calls").select("client_id").eq("id", data.callId).maybeSingle(); // row-level security: a call they reach
    if (read.error) throw dbFailure(read.error, "close the call");
    if (!read.data) return { ok: true, data: null };
    const db = scopedDb(createAdminSupabase(), read.data.client_id);
    const closed = await db
      .update("calls", { status: "not_connected", answered: false })
      .eq("id", data.callId)
      .eq("placed_by", userId)
      .eq("way", "browser")
      .eq("status", "ringing_agent");
    if (closed.error) throw dbFailure(closed.error, "close the call");
    refresh();
    return { ok: true, data: null };
  });
}

const clientSchema = z.object({ clientId: recordId() });

/**
 * An access token for calls in this browser on one client (R4b-2): for a person who reaches the client (their own session: membership and
 * aal2) and takes calls in the browser (Browser or Both), never for a demo agency. Incoming calls are allowed by the same mode.
 */
export async function voiceToken(input: z.input<typeof clientSchema>): Promise<ActionResult<{ token: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(clientSchema, input);
    const [client, mine] = await Promise.all([
      supabase.from("clients").select("id, agencies!clients_agency_id_fkey(is_demo)").eq("id", data.clientId).maybeSingle(),
      supabase.from("user_call_settings").select("mode").maybeSingle(),
    ]);
    for (const read of [client, mine]) if (read.error) throw dbFailure(read.error, "start calls in this browser");
    if (!client.data) throw fail(MY_CALLS_WORDS.notFound);
    if (!takesBrowserCalls(mine.data?.mode)) throw fail(MY_CALLS_WORDS.browserOff);
    const agency = client.data.agencies as { is_demo: boolean } | { is_demo: boolean }[] | null;
    if ((Array.isArray(agency) ? agency[0] : agency)?.is_demo) throw fail(MY_CALLS_WORDS.demoBrowser); // EN283: never provisioned

    const db = scopedDb(createAdminSupabase(), data.clientId);
    try {
      const { auth } = await twilioCredentials(db);
      const app = await voiceApp(db, data.clientId, auth);
      const token = voiceAccessToken({
        accountSid: auth.accountSid,
        keySid: app.api_key_sid,
        keySecret: app.api_key_secret,
        appSid: app.app_sid,
        identity: voiceIdentity(userId, data.clientId),
        incoming: takesBrowserCalls(mine.data?.mode),
      });
      return { ok: true, data: { token } };
    } catch (failure) {
      const code = failure instanceof ProviderError ? failure.code : failureCode(failure);
      console.error("calls in the browser not started", { code, clientId: data.clientId });
      throw fail(code === "TWILIO_NOT_CONNECTED" || inactiveCode(code) ? MY_CALLS_WORDS.notConnected : MY_CALLS_WORDS.browserFailed);
    }
  });
}

const callerSchema = z.object({ clientId: recordId(), contactId: recordId() });
export type IncomingCaller = { name: string | null; phone: string | null; contactId: number; deal: { id: number; name: string; stage: string | null } | null };

/** The incoming call's card (R4b-2): the caller's name and number, and their open deal and its stage, read with the member's own session. */
export async function incomingCaller(input: z.input<typeof callerSchema>): Promise<ActionResult<IncomingCaller>> {
  return attempt(async () => {
    const { data, supabase } = await begin(callerSchema, input);
    const [contact, deal] = await Promise.all([
      supabase.from("contacts").select("id, first_name, last_name, phone").eq("id", data.contactId).eq("client_id", data.clientId).maybeSingle(),
      supabase
        .from("opportunities")
        .select("id, name, pipeline_stages(name)")
        .eq("client_id", data.clientId)
        .eq("contact_id", data.contactId)
        .eq("status", "open")
        .order("updated_at", { ascending: false })
        .limit(1),
    ]);
    for (const read of [contact, deal]) if (read.error) throw dbFailure(read.error, "read the caller");
    if (!contact.data) throw fail(CODE_MESSAGES.CL001!);
    const name = [contact.data.first_name, contact.data.last_name].filter(Boolean).join(" ") || null;
    const open = deal.data?.[0];
    const stage = open?.pipeline_stages as { name: string } | { name: string }[] | null | undefined;
    return {
      ok: true,
      data: {
        name,
        phone: contact.data.phone,
        contactId: contact.data.id,
        deal: open ? { id: open.id, name: open.name, stage: (Array.isArray(stage) ? stage[0] : stage)?.name ?? null } : null,
      },
    };
  });
}

const outcomeSchema = z.object({ callId: recordId(), outcome: z.enum(OUTCOME_KEYS, "Choose an outcome") });

/** One outcome click: stored on the call (call_outcome_set), and an After a call workflow starts within the minute. Task R6a-6: Do not call
 *  blocks the number for this business; a test call's outcome is logged on its lead's audit, whose findings are rebuilt here (the
 *  definer checked the member reaches the call first). */
export async function setCallOutcome(input: z.input<typeof outcomeSchema>): Promise<ActionResult<{ outcome: Outcome }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(outcomeSchema, input);
    const { data: logged, error } = await supabase.rpc("call_outcome_set", { p_call_id: data.callId, p_outcome: data.outcome });
    if (error) throw dbFailure(error, "save the call's outcome");
    const audit = logged as { client_id: number; audit_id: number } | null;
    if (audit) {
      const client = await supabase.from("clients").select("timezone").eq("id", audit.client_id).maybeSingle();
      if (client.error) throw dbFailure(client.error, "update the audit");
      await rebuildAuditFindings(scopedDb(createAdminSupabase(), audit.client_id), audit.audit_id, client.data?.timezone ?? "UTC");
    }
    kickEngine();
    refresh();
    return { ok: true, data: { outcome: data.outcome } };
  });
}

// ---------------------------------------------------------------- Task R6a-6: the national do-not-call registry

// An owner of Trifecta's own account uploads the full lists downloaded with Trifecta's SAN (EN443): the browser parses the file
// (parseDncFile; one line that is not a number refuses it there) and sends it in chunks; the check refuses the whole upload when an area
// code's new list is under 90% [A] of the one before, keeping the old lists; then each area code is finished on its own (review M7). The
// definers check reach, owner (CR007) and Trifecta's own account (OB001); call_start reads the lists (OB021, OB022).
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const dncStartSchema = z.object({
  clientId: recordId(),
  downloadedOn: z.iso.date({ error: "Enter the day you downloaded the list" }).refine((day) => {
    const today = new Date();
    return day <= isoDay(today) && day >= isoDay(new Date(today.getTime() - DNC_MAX_AGE_DAYS * 86_400_000));
  }, `Upload a list downloaded in the last ${DNC_MAX_AGE_DAYS} days.`),
});
const dncAddSchema = z.object({
  clientId: recordId(),
  importId: recordId(),
  numbers: z.array(z.string().regex(/^[2-9][0-9]{2}[2-9][0-9]{6}$/)).min(1).max(DNC_CHUNK),
});
const dncImportSchema = z.object({ clientId: recordId(), importId: recordId() });
const dncAreaSchema = z.object({ clientId: recordId(), importId: recordId(), areaCode: z.string().regex(/^[2-9][0-9]{2}$/) });
// QF-3 SA4 (fix round 1): the upload is for owners only, so the database's CR007 reads as the owner-only words
const dncFailure = (error: { code?: string }, what: string) =>
  error.code === "CR007" ? fail("Only an owner can upload the do-not-call lists.") : dbFailure(error, what);

/** Starts an upload of the lists downloaded on `downloadedOn` (no later than today, no more than 31 days ago). */
export async function startDncImport(input: z.input<typeof dncStartSchema>): Promise<ActionResult<{ importId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(dncStartSchema, input);
    const { data: importId, error } = await supabase.rpc("dnc_import_start", { p_client_id: data.clientId, p_downloaded_on: data.downloadedOn });
    if (error) throw dncFailure(error, "start the upload");
    return { ok: true, data: { importId: importId as number } };
  });
}

/** One chunk of the upload's numbers (10 digits each, up to 50,000). */
export async function addDncNumbers(input: z.input<typeof dncAddSchema>): Promise<ActionResult<{ added: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(dncAddSchema, input);
    const { data: added, error } = await supabase.rpc("dnc_import_add", { p_client_id: data.clientId, p_import_id: data.importId, p_numbers: data.numbers });
    if (error) throw dncFailure(error, "upload the numbers");
    return { ok: true, data: { added: added as number } };
  });
}

/** The upload's area codes with their counts; refused whole (and dropped) when one is under 90% of the list it would replace. */
export async function checkDncImport(input: z.input<typeof dncImportSchema>): Promise<ActionResult<{ areas: DncArea[] }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(dncImportSchema, input);
    const { data: checked, error } = await supabase.rpc("dnc_import_check", { p_client_id: data.clientId, p_import_id: data.importId });
    if (error) throw dncFailure(error, "check the upload");
    const result = checked as { ok: boolean; areas: DncArea[] };
    if (!result.ok) throw fail(dncShortWords(result.areas));
    return { ok: true, data: { areas: result.areas } };
  });
}

/** One area code of a checked upload: its list becomes this one, replacing the one before. */
export async function finishDncArea(input: z.input<typeof dncAreaSchema>): Promise<ActionResult<{ areaCode: string; numbers: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(dncAreaSchema, input);
    const { data: done, error } = await supabase.rpc("dnc_import_finish", { p_client_id: data.clientId, p_import_id: data.importId, p_area_code: data.areaCode });
    if (error) throw dncFailure(error, `save the list of area code ${data.areaCode}`);
    const result = done as { area_code: string; numbers: number };
    refresh();
    return { ok: true, data: { areaCode: result.area_code, numbers: result.numbers } };
  });
}
