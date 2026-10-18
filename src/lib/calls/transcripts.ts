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
import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { after } from "next/server";
import { AiError, type AiFacts, aiBlocked, aiConfigured, runAiStep } from "@/lib/ai/step";
import { appUrl } from "@/lib/app-url";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { type TwilioAuth, twilioCall } from "@/lib/connectors/twilio/client";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { type Sentence, transcriptText } from "./transcript-text";

export const SERVICE_NAME = "trifecta-call-transcripts"; // the Service's UniqueName in the client's account
const FRIENDLY = "Trifecta call transcripts"; // what the client sees in their Twilio Console
const TRANSCRIPT = /^GT[0-9a-f]{32}$/;
const SERVICE = /^[A-Z]{2}[0-9a-f]{32}$/; // its sid (the pages show no prefix for it)
const DEADLINE_MS = 5_000; // [A] each request; the recording callback answers well inside Twilio's 15 seconds
const soon = () => Date.now() + DEADLINE_MS; // providerFetch takes the time the request must end by
const MAX_PAGES = 5; // [A] 5 × 5,000 sentences: far past the stored text's ceiling
export const transcriptHookUrl = () => appUrl("/api/hooks/twilio/transcript");

/** Work for after the answer (next/server's after, within the route's maxDuration); with no request scope (tests, scripts) it runs now.
 *  ponytail: a lost after() leaves a transcript "requested" or a summary unwritten; the thread says so after 30 or 10 minutes [A]. */
export async function later(work: () => Promise<unknown>): Promise<void> {
  try {
    after(work);
  } catch {
    await work();
  }
}

type ServiceAnswer = { sid?: unknown; unique_name?: unknown; webhook_url?: unknown };
const code = (failure: unknown) => (failure instanceof ProviderError || failure instanceof DbError ? (failure.code ?? "UNEXPECTED") : "UNEXPECTED");
const safeCode = (value: string) => (/^[A-Z][A-Z0-9_]{0,63}$/.test(value) ? value : "UNEXPECTED");

// The account's transcript Service: found by its UniqueName, made when missing (a second request making it at the same moment fails
// on the name and finds the first), its webhook pointed at this app when APP_URL changed.
async function transcriptService(auth: TwilioAuth): Promise<string> {
  const find = async () => {
    const list = await twilioCall<{ services?: ServiceAnswer[] }>(auth, "intelligence", "/v2/Services", { query: { PageSize: "100" }, deadline: soon() });
    return (list.services ?? []).find((s) => s.unique_name === SERVICE_NAME && typeof s.sid === "string" && SERVICE.test(s.sid)) ?? null;
  };
  const url = transcriptHookUrl();
  let service = await find();
  if (!service) {
    try {
      service = await twilioCall<ServiceAnswer>(auth, "intelligence", "/v2/Services", {
        method: "POST",
        form: { UniqueName: SERVICE_NAME, FriendlyName: FRIENDLY, AutoTranscribe: "false", AutoRedaction: "true", LanguageCode: "en-US", WebhookUrl: url, WebhookHttpMethod: "POST" },
        deadline: soon(),
      });
    } catch (failure) {
      service = await find();
      if (!service) throw failure;
    }
    if (typeof service.sid !== "string" || !SERVICE.test(service.sid)) throw new ProviderError("TWILIO_ANSWER_INVALID", 201, true, null);
  } else if (service.webhook_url !== url) {
    await twilioCall(auth, "intelligence", `/v2/Services/${service.sid as string}`, { method: "POST", form: { WebhookUrl: url, WebhookHttpMethod: "POST" }, deadline: soon() });
  }
  return service.sid as string;
}

/** A recording or voicemail just completed (the voice route's recording step): ask the client's own Twilio to write it out. One per call
 *  (the row's key): a repeated callback, or a second recording on the same call, asks nothing. Never throws: a failure is stored as a
 *  code (the thread says it in words) and logged as one; the call itself is already recorded. ponytail: a callback that came before the
 *  transcript id is saved finds nothing (batch transcription takes minutes); the thread then says it did not arrive after 30 minutes. */
export async function requestTranscript(db: ScopedDb, auth: TwilioAuth, call: { id: number; recordingSid: string; seconds: number | null }): Promise<void> {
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
type SentencesAnswer = { sentences?: Sentence[]; meta?: { next_page_url?: unknown } };

/** Twilio's callback said the transcript is ready: read its sentences (redacted), store the text masked, once. Returns whether this request
 *  stored it (a repeated callback, or one racing it, stores nothing and returns false). */
export async function receiveTranscript(db: ScopedDb, auth: TwilioAuth, row: { call_id: number; transcript_sid: string; direction: "in" | "out" }): Promise<boolean> {
  let text: string | null = null;
  let failure: string | null = null;
  try {
    const transcript = await twilioCall<TranscriptAnswer>(auth, "intelligence", `/v2/Transcripts/${row.transcript_sid}`, { deadline: soon() });
    if (transcript.status !== "completed") failure = "TRANSCRIPT_NOT_COMPLETED";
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
 *  refused or unusable answer too). The summary or the code for none is stored once. Never throws; nothing is logged but codes. */
export async function summarizeCall(db: ScopedDb, callId: number, opts: { statusOnly: boolean; ai?: Anthropic }): Promise<void> {
  const skip = (reason: string) => db.update("call_transcripts", { summary_skip: safeCode(reason) }).eq("call_id", callId).eq("status", "done").is("summary", null).is("summary_skip", null);
  try {
    if (opts.statusOnly) return void (await skip("AI_PACK_EXCLUDED"));
    // only a stored transcript with no summary yet and no reason for none: a second run (a repeated callback) calls nothing
    const read = await db.select("call_transcripts", "body").eq("call_id", callId).eq("status", "done").is("summary", null).is("summary_skip", null).maybeSingle();
    if (read.error) throw new DbError("read the transcript", read.error.code);
    const body = (read.data as { body: string } | null)?.body;
    if (!body?.trim()) return;
    const facts = await db.rpc("ai_step_facts", {});
    if (facts.error) throw new DbError("read the AI add-on", facts.error.code);
    const ai = facts.data as AiFacts | null;
    const blocked = aiBlocked(false, ai);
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
    try {
      const out = await runAiStep({ kind: "call", input: { "call.transcript": body }, guardrails: ai!.never, facts: ai!.jobs, client: opts.ai });
      await spent(out);
      summary = out.output;
    } catch (failure) {
      if (!(failure instanceof AiError)) throw failure;
      if (failure.usage) await spent(failure.usage);
      console.error("call summary: not written", { code: failure.code, callId });
      return void (await skip(failure.code));
    }
    const saved = await db.update("call_transcripts", { summary }).eq("call_id", callId).eq("status", "done").is("summary", null).is("summary_skip", null);
    if (saved.error) throw new DbError("store the summary", saved.error.code);
  } catch (failure) {
    console.error("call summary: failed", { code: code(failure), callId });
  }
}
