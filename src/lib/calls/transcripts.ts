// Task R4b-3: call transcripts and the three-line AI summary. Verified 2026-10-18 (task-r4b-3-report.md has every page):
//  * Twilio writes a recording out through Conversation Intelligence: an Intelligence Service in the client's own account (POST
//    https://intelligence.twilio.com/v2/Services: UniqueName, AutoTranscribe, AutoRedaction, LanguageCode, WebhookUrl, WebhookHttpMethod),
//    then one Transcript per Recording (POST /v2/Transcripts: ServiceSid, Channel {"media_properties":{"source_sid":"RE…"}}, CustomerKey).
//    The Service's webhook says when it is ready (transcript_sid, account_sid, customer_key, event_type
//    voice_intelligence_transcript_available); the text is GET /v2/Transcripts/{GT}/Sentences (Redacted, PageSize up to 5,000,
//    meta.next_page_url). <Record transcribe> is not used: American English only, two minutes at most, and voicemails only.
//  * Batch transcription is $0.024 a minute [A] (https://www.twilio.com/en-us/voice/pricing/us, 2026-10-18), billed to the client's own
//    Twilio account. Recordings under two seconds are not transcribed; one Transcript per Recording.
// One Service per account, found by its UniqueName (listed, not guessed) and made the first time; its webhook follows APP_URL. Auto-transcribe
// stays off (only what we ask for is written out) and Twilio's own PII redaction is on; stripSensitive then removes card numbers and SSNs
// again before the text is stored (transcriptText). The text and the summary are never logged; logs hold codes and ids only.
// Fix round 1: each number's switch decides (EN325, EN326); a Service changed in the Console is put back (M-2); a callback that finds the
// transcript still queued or in progress leaves it requested (M-1); and the engine tick's sweep (I-1) fetches by SID what a callback never
// brought and writes a summary an after() lost, so the webhook is only the fast path.
import "server-only";
import { getBrand } from "@/lib/brand";
import type Anthropic from "@anthropic-ai/sdk";
import { after } from "next/server";
import { aiRun } from "@/lib/ai/run";
import { AiError, type AiFacts, aiBlocked, aiConfigured, runAiStep } from "@/lib/ai/step";
import { appUrl } from "@/lib/app-url";
import { isStatusOnly } from "@/lib/automation/content";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { isOwnAgencyClient } from "@/lib/clients/own-agency";
import { type TwilioAuth, twilioCall, twilioCredentials } from "@/lib/connectors/twilio/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { withoutFee } from "@/lib/receptionist/lines";
import type { CallFields } from "./after-call";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { SUMMARY_SWEEP_MINUTES, TRANSCRIPT_SWEEP_HOURS } from "./words";
import { type Sentence, transcriptText } from "./transcript-text";

export const SERVICE_NAME = "crm-call-transcripts"; // the Service's UniqueName in the client's account
const TRANSCRIPT = /^GT[0-9a-f]{32}$/;
const SERVICE = /^[A-Z]{2}[0-9a-f]{32}$/; // its sid (the pages show no prefix for it)
const DEADLINE_MS = 5_000; // [A] each request; the recording callback answers well inside Twilio's 15 seconds
const soon = () => Date.now() + DEADLINE_MS; // providerFetch takes the time the request must end by
const MAX_PAGES = 5; // [A] 5 × 5,000 sentences: far past the stored text's ceiling
export const transcriptHookUrl = () => appUrl("/api/hooks/twilio/transcript");

/** Work for after the answer (next/server's after, within the route's maxDuration); with no request scope (tests, scripts) it runs now.
 *  Work an after() lost is picked up by sweepTranscripts (I-1). */
export async function later(work: () => Promise<unknown>): Promise<void> {
  try {
    after(work);
  } catch {
    await work();
  }
}

type ServiceAnswer = { sid?: unknown; unique_name?: unknown; webhook_url?: unknown; webhook_http_method?: unknown; auto_transcribe?: unknown; auto_redaction?: unknown };
const code = (failure: unknown) => (failure instanceof ProviderError || failure instanceof DbError ? (failure.code ?? "UNEXPECTED") : "UNEXPECTED");
const safeCode = (value: string) => (/^[A-Z][A-Z0-9_]{0,63}$/.test(value) ? value : "UNEXPECTED");

// The account's transcript Service: found by its UniqueName, made when missing (a second request making it at the same moment fails
// on the name and finds the first), put back to our settings when they differ (APP_URL changed, or someone turned auto-transcribe on or
// redaction off in the client's Console, review M-2).
async function transcriptService(auth: TwilioAuth): Promise<string> {
  const find = async () => {
    const list = await twilioCall<{ services?: ServiceAnswer[] }>(auth, "intelligence", "/v2/Services", { query: { PageSize: "100" }, deadline: soon() });
    return (list.services ?? []).find((s) => s.unique_name === SERVICE_NAME && typeof s.sid === "string" && SERVICE.test(s.sid)) ?? null;
  };
  const url = transcriptHookUrl();
  let service = await find();
  if (!service) {
    const friendly = `${(await getBrand()).name} call transcripts`; // what the client sees in their Twilio Console (broker P0 Task 10)
    try {
      service = await twilioCall<ServiceAnswer>(auth, "intelligence", "/v2/Services", {
        method: "POST",
        form: { UniqueName: SERVICE_NAME, FriendlyName: friendly, AutoTranscribe: "false", AutoRedaction: "true", LanguageCode: "en-US", WebhookUrl: url, WebhookHttpMethod: "POST" },
        deadline: soon(),
      });
    } catch (failure) {
      service = await find();
      if (!service) throw failure;
    }
    if (typeof service.sid !== "string" || !SERVICE.test(service.sid)) throw new ProviderError("TWILIO_ANSWER_INVALID", 201, true, null);
  } else if (service.webhook_url !== url || String(service.webhook_http_method) !== "POST" || String(service.auto_transcribe) !== "false" || String(service.auto_redaction) !== "true") {
    await twilioCall(auth, "intelligence", `/v2/Services/${service.sid as string}`, {
      method: "POST",
      form: { WebhookUrl: url, WebhookHttpMethod: "POST", AutoTranscribe: "false", AutoRedaction: "true" },
      deadline: soon(),
    });
  }
  return service.sid as string;
}

/** A recording or voicemail just completed (the voice route's recording step): ask the client's own Twilio to write it out, when the call's
 *  number has its switch on (EN325; the call's own number, so calls out are covered too; no number, nothing). One per call (the row's
 *  key): a repeated callback, or a second recording on the same call, asks nothing. Never throws: a failure is stored as a code (the
 *  thread says it in words) and logged as one; the call itself is already recorded. A callback that comes before the transcript id is
 *  saved finds nothing; the sweep fetches it by that id later. */
export async function requestTranscript(db: ScopedDb, auth: TwilioAuth, call: { id: number; recordingSid: string; seconds: number | null }): Promise<void> {
  const read = await db.select("calls", "phone_numbers(transcribe_calls)").eq("id", call.id).maybeSingle();
  if (read.error) {
    console.error("call transcript: number not read", { code: `DB_${read.error.code}`, callId: call.id });
    return;
  }
  if ((read.data as { phone_numbers: { transcribe_calls: boolean } | null } | null)?.phone_numbers?.transcribe_calls !== true) return;
  const short = call.seconds !== null && call.seconds < 2; // Twilio does not transcribe under two seconds
  const made = await db.insert("call_transcripts", { call_id: call.id, source_ref: call.recordingSid, ...(short && { status: "failed", failure: "TOO_SHORT" }) });
  if (made.error) {
    if (made.error.code === "23505") return; // already asked for this call
    console.error("call transcript: not recorded", { code: `DB_${made.error.code}`, callId: call.id });
    return;
  }
  if (short) return;
  try {
    const service = await transcriptService(auth);
    const answer = await twilioCall<{ sid?: unknown }>(auth, "intelligence", "/v2/Transcripts", {
      method: "POST",
      form: { ServiceSid: service, Channel: JSON.stringify({ media_properties: { source_sid: call.recordingSid } }), CustomerKey: String(call.id) },
      deadline: soon(),
    });
    if (typeof answer.sid !== "string" || !TRANSCRIPT.test(answer.sid)) throw new ProviderError("TWILIO_ANSWER_INVALID", 201, true, null);
    const saved = await db.update("call_transcripts", { transcript_sid: answer.sid }).eq("call_id", call.id);
    if (saved.error) throw new DbError("save the transcript id", saved.error.code);
  } catch (failure) {
    const reason = safeCode(code(failure));
    console.error("call transcript: not requested", { code: reason, callId: call.id });
    await db.update("call_transcripts", { status: "failed", failure: reason }).eq("call_id", call.id).eq("status", "requested");
  }
}

type TranscriptAnswer = { status?: unknown };
const ENDED = new Set(["failed", "canceled", "error"]); // Twilio's statuses that never become completed
type SentencesAnswer = { sentences?: Sentence[]; meta?: { next_page_url?: unknown } };

/** Twilio's callback (or the sweep) says the transcript may be ready: read it by its SID from the client's own account and, once completed,
 *  its sentences (redacted); store the text masked, once. Still queued or in progress: nothing changes (M-1). Returns whether this request
 *  stored text (a repeated callback, or one racing it, stores nothing and returns false). */
export async function receiveTranscript(db: ScopedDb, auth: TwilioAuth, row: { call_id: number; transcript_sid: string; direction: "in" | "out" }): Promise<boolean> {
  let text: string | null = null;
  let failure: string | null = null;
  try {
    const transcript = await twilioCall<TranscriptAnswer>(auth, "intelligence", `/v2/Transcripts/${row.transcript_sid}`, { deadline: soon() });
    if (ENDED.has(String(transcript.status))) failure = "TRANSCRIPT_FAILED";
    else if (transcript.status !== "completed") return false;
    else {
      const sentences: Sentence[] = [];
      let path: string | null = `/v2/Transcripts/${row.transcript_sid}/Sentences`;
      let query: Record<string, string> | undefined = { Redacted: "true", PageSize: "5000" };
      for (let page = 0; path && page < MAX_PAGES; page++) {
        const answer: SentencesAnswer = await twilioCall<SentencesAnswer>(auth, "intelligence", path, { query, deadline: soon() });
        for (const s of answer.sentences ?? []) {
          if (typeof s?.transcript === "string" && Number.isFinite(s.sentence_index) && Number.isFinite(s.media_channel)) sentences.push(s);
        }
        // the next page is an address on Twilio's host: its path and query only, on the same host (and so the mock in tests)
        const next = typeof answer.meta?.next_page_url === "string" && URL.canParse(answer.meta.next_page_url) ? new URL(answer.meta.next_page_url) : null;
        path = next && next.pathname.startsWith(`/v2/Transcripts/${row.transcript_sid}/Sentences`) ? next.pathname : null;
        query = next ? Object.fromEntries(next.searchParams) : undefined;
      }
      text = transcriptText(sentences, row.direction);
    }
  } catch (caught) {
    failure = safeCode(code(caught));
  }
  if (failure !== null) console.error("call transcript: not read", { code: failure, callId: row.call_id });
  const stored = await db
    .update("call_transcripts", failure === null ? { status: "done", body: text, ...(text === "" && { summary_skip: "NO_SPEECH" }) } : { status: "failed", failure })
    .eq("call_id", row.call_id)
    .eq("status", "requested")
    .select("call_id");
  if (stored.error) throw new DbError("store the transcript", stored.error.code);
  return failure === null && text !== "" && (stored.data?.length ?? 0) === 1;
}

/** The three-line summary of a stored transcript, under every AI guard (EN217, EN218): a funding or credit client (status-only) gets none
 *  before anything is read; then having AI at all, healthcare and the dollar cap (ai_step_facts); a key; the plan's written replies
 *  (usage_take 'ai_messages', 1, before the call); the call on Claude Haiku 5.5 with the pack's guardrails; its cost added to the month (a
 *  refused or unusable answer too). The summary or the code for none is stored once. Never throws; nothing is logged but codes.
 *  Task DS-3 (EN822 M5; rx spec 8.2: no amount in the model's input): the receptionist's own transcript is read through withoutFee, DS-1's
 *  one rule for code's fee line, here and in the sweep alike; a recorded call's text is read as stored. The stored text never changes.
 *  Ruling EN970 (F2-P): `funding` (the client is on funding): a funding client of Trifecta's own agency (read here, private.is_own_agency_client)
 *  is summarized, from the transcript with what funding never sends to the model taken out (runAiStep's fundingSafe). */
export async function summarizeCall(db: ScopedDb, callId: number, opts: { statusOnly: boolean; funding: boolean; ai?: Anthropic }): Promise<void> {
  const skip = (reason: string) => db.update("call_transcripts", { summary_skip: safeCode(reason) }).eq("call_id", callId).eq("status", "done").is("summary", null).is("summary_skip", null);
  try {
    if (opts.statusOnly && !(opts.funding && (await isOwnAgencyClient(db)))) return void (await skip("AI_PACK_EXCLUDED"));
    // only a stored transcript with no summary yet and no reason for none: a second run (a repeated callback) calls nothing
    const read = await db.select("call_transcripts", "body, origin").eq("call_id", callId).eq("status", "done").is("summary", null).is("summary_skip", null).maybeSingle();
    if (read.error) throw new DbError("read the transcript", read.error.code);
    const stored = read.data as { body: string; origin: string } | null;
    const body = stored?.origin === "receptionist" ? withoutFee(stored.body) : stored?.body;
    if (!body?.trim()) return;
    const facts = await db.rpc("ai_step_facts", {});
    if (facts.error) throw new DbError("read the AI add-on", facts.error.code);
    const ai = facts.data as AiFacts | null;
    const blocked = aiBlocked(false, ai, "call_summary");
    if (blocked) return void (await skip(blocked));
    if (!aiConfigured(opts.ai)) return void (await skip("AI_NOT_CONFIGURED"));
    if (ai!.plan_counts) {
      const taken = await db.rpc("usage_take", { p_metric: "ai_messages", p_qty: 1, p_always: false });
      if (taken.error) throw new DbError("count the written replies", taken.error.code);
      if (taken.data === "limit") return void (await skip("AI_REPLIES_USED_UP"));
    }
    const spent = async (usage: { model: string; costMicrocents: number }) => {
      const added = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
      if (added.error) throw new DbError("count the AI use", added.error.code);
    };
    let summary: string;
    let fields: CallFields = { intent: null, urgency: null, follow_up: null };
    try {
      const out = await runAiStep({ kind: "call", input: { "call.transcript": body }, guardrails: ai!.never, facts: ai!.jobs, funding: opts.funding, timeZone: ai!.timezone ?? "UTC", run: aiRun(db, "call_summary"), client: opts.ai });
      await spent(out);
      summary = out.output;
      if (out.call) fields = out.call; // AIO-1 B11: each checked against its list (callFields)
    } catch (failure) {
      if (!(failure instanceof AiError)) throw failure;
      if (failure.usage) await spent(failure.usage);
      console.error("call summary: not written", { code: failure.code, callId });
      return void (await skip(failure.code));
    }
    const saved = await db.update("call_transcripts", { summary, ...fields }).eq("call_id", callId).eq("status", "done").is("summary", null).is("summary_skip", null);
    if (saved.error) throw new DbError("store the summary", saved.error.code);
  } catch (failure) {
    console.error("call summary: failed", { code: code(failure), callId });
  }
}

// ---------------------------------------------------------------- the sweep (review I-1)

const SWEEP_AFTER_MINUTES = 15; // [A] a callback normally comes within minutes; before this the sweep leaves a transcript to it
const SUMMARY_AFTER_MINUTES = 10; // [A] the summary is written right after the text; a later one was lost with its after()
const SWEEP_ROWS = 10; // [A] transcripts per tick, each a few requests of at most 5 s
const SWEEP_SUMMARIES = 3; // [A] summaries per tick, each up to 20 s of the AI
const NEEDS_MS = { transcript: 3 * DEADLINE_MS, summary: 25_000 }; // what one more of each needs before the tick's deadline

type SweepRow = {
  call_id: number;
  client_id: number;
  transcript_sid: string | null;
  updated_at: string;
  calls: { direction: string; clients: { pack_key: string | null; deleted_at: string | null } };
};

/** The engine tick's sweep, after runEngine, until `deadline` (epoch ms): (a) transcripts requested 15 minutes to 24 hours ago [A] whose
 *  callback never came (refused, early, lost) are read by their SID from the client's own Twilio account, then summarized; (b) stored
 *  transcripts whose summary was not written 10 to 60 minutes after the text [A] (a lost after()), stored within the last 24 hours [A], are
 *  summarized. Bounded per tick; one client's failure never stops the others; logs hold codes and ids only. The one cross-client read of
 *  each kind is here (ruling 53); everything after it is scoped to the row's client. Re-review R-1: a client in Deleted is left out by the
 *  query itself, and (a) takes the rows looked at longest ago, touching each one that stays requested (still at Twilio, no credentials, an
 *  error), so stuck rows go to the back and never take every place. R-3: a (b) row is claimed with a conditional touch before its summary,
 *  so two ticks at once write it once. */
export async function sweepTranscripts(opts: { admin: SupabaseClient<Database>; deadline: number; ai?: Anthropic }): Promise<{ transcripts: number; summaries: number }> {
  const { admin } = opts;
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  // inner embeds: a row of a client in Deleted is never selected
  const columns = "call_id, client_id, transcript_sid, updated_at, calls!inner(direction, clients!inner(pack_key, deleted_at))";
  let transcripts = 0;
  let summaries = 0;

  const lost = await admin
    .from("call_transcripts")
    .select(columns)
    .eq("status", "requested")
    .not("transcript_sid", "is", null)
    .lt("created_at", ago(SWEEP_AFTER_MINUTES))
    .gt("created_at", ago(TRANSCRIPT_SWEEP_HOURS * 60))
    .is("calls.clients.deleted_at", null)
    .order("updated_at")
    .limit(SWEEP_ROWS);
  if (lost.error) throw new DbError("find transcripts not back", lost.error.code);
  for (const row of (lost.data ?? []) as unknown as SweepRow[]) {
    if (Date.now() + NEEDS_MS.transcript > opts.deadline) break;
    const db = scopedDb(admin, row.client_id);
    let stored = false;
    try {
      const { auth } = await twilioCredentials(db, { connected: false });
      stored = await receiveTranscript(db, auth, { call_id: row.call_id, transcript_sid: row.transcript_sid!, direction: row.calls.direction === "out" ? "out" : "in" });
      transcripts++;
    } catch (failure) {
      console.error("call transcript sweep: not read", { code: safeCode(code(failure)), callId: row.call_id });
    }
    // still requested: to the back of the line (set_updated_at moves updated_at; the thread reads created_at, so nothing on screen changes)
    const touched = await db.update("call_transcripts", { status: "requested" }).eq("call_id", row.call_id).eq("status", "requested");
    if (touched.error) console.error("call transcript sweep: not moved back", { code: `DB_${touched.error.code}`, callId: row.call_id });
    if (stored && summaries < SWEEP_SUMMARIES && Date.now() + NEEDS_MS.summary <= opts.deadline) {
      await summarizeCall(db, row.call_id, { statusOnly: isStatusOnly(row.calls.clients.pack_key), funding: row.calls.clients.pack_key === "funding", ai: opts.ai });
      summaries++;
    }
  }

  const unwritten = await admin
    .from("call_transcripts")
    .select(columns)
    .eq("status", "done")
    .is("summary", null)
    .is("summary_skip", null)
    .lt("updated_at", ago(SUMMARY_AFTER_MINUTES))
    .gt("updated_at", ago(SUMMARY_SWEEP_MINUTES))
    .gt("created_at", ago(TRANSCRIPT_SWEEP_HOURS * 60))
    .is("calls.clients.deleted_at", null)
    .order("updated_at")
    .limit(SWEEP_SUMMARIES);
  if (unwritten.error) throw new DbError("find summaries not written", unwritten.error.code);
  for (const row of (unwritten.data ?? []) as unknown as SweepRow[]) {
    if (summaries >= SWEEP_SUMMARIES || Date.now() + NEEDS_MS.summary > opts.deadline) break;
    const db = scopedDb(admin, row.client_id);
    // the claim: only the sweep whose touch finds the row as it read it writes the summary
    const claimed = await db
      .update("call_transcripts", { status: "done" })
      .eq("call_id", row.call_id)
      .eq("updated_at", row.updated_at)
      .is("summary", null)
      .is("summary_skip", null)
      .select("call_id");
    if (claimed.error) {
      console.error("call summary sweep: not claimed", { code: `DB_${claimed.error.code}`, callId: row.call_id });
      continue;
    }
    if ((claimed.data?.length ?? 0) !== 1) continue; // another sweep has it
    await summarizeCall(db, row.call_id, { statusOnly: isStatusOnly(row.calls.clients.pack_key), funding: row.calls.clients.pack_key === "funding", ai: opts.ai });
    summaries++;
  }
  return { transcripts, summaries };
}
