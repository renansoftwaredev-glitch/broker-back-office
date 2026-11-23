// Task R4b-3: a recorded call's or voicemail's transcript and its three-line AI summary, end to end against the local Supabase, the Twilio
// mock (its Intelligence Service, Transcripts and Sentences) and a fake Anthropic client. The recording callback asks the client's own Twilio
// to write the recording out (one Service per account, one Transcript per call); Twilio's signed callback brings the sentences, stored once,
// card numbers and SSNs removed; the summary is written under the AI guards. Nothing reaches Twilio or Anthropic; no log line holds the text,
// the summary or a token.
import type Anthropic from "@anthropic-ai/sdk";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { POST as transcriptRoute } from "@/app/api/hooks/twilio/transcript/route";
import { POST as voiceRoute } from "@/app/api/hooks/twilio/voice/[step]/route";
import { attachTwilioNumbers, connectTwilio, saveNumberCalls } from "@/lib/actions/connections";
import { SERVICE_NAME, summarizeCall, sweepTranscripts } from "@/lib/calls/transcripts";
import { twilioSignature } from "@/lib/connectors/twilio/signature";
import { scopedDb } from "@/lib/sync/scoped-db";
import { asOwnAgency, Fixture, localAdmin, type Member, ok, superuserExec } from "./db";
import { type MockAccount, type MockNumber, type MockSentence, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const CALLER = "+12125550177";
const CARD = "4111 1111 1111 1111";
const SECRET_WORDS = "the furnace bangs every time";
const SUMMARY = { wanted: "A visit for a furnace that bangs.", agreed: "A visit on Thursday morning.", next_step: "Text the booking." };
let fx: Fixture;
let owner: Member;
let twilio: TwilioMock;
let logged: unknown[][] = [];

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const hex = () => randomUUID().replaceAll("-", "");

// A client with its own connected Twilio account, one number with calls on and recording on.
async function recordingClient(name: string): Promise<{ clientId: number; account: MockAccount; number: MockNumber }> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: "America/Chicago" }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(1000 + Math.random() * 9000))}`);
  expect(await as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }))).toEqual({ ok: true, data: { client_id: clientId } });
  expect((await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }))).ok).toBe(true);
  const numberId = ok(await admin.from("phone_numbers").select("id").eq("client_id", clientId).single(), "read the number").id;
  const saved = await as(owner, () =>
    saveNumberCalls({ client_id: clientId, phone_number_id: numberId, ring_seconds: 20, voicemail_greeting: null, forward_to: ["+13125550190"], voice_on: true, record_calls: true, record_notice: "This call may be recorded." }),
  );
  expect(saved.ok).toBe(true);
  return { clientId, account, number };
}

async function voice(step: string, fields: Record<string, string>, token: string) {
  const url = `${APP}/api/hooks/twilio/voice/${step}`;
  const headers = { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(token, url, fields) };
  const response = await voiceRoute(new Request(url, { method: "POST", headers, body: new URLSearchParams(fields).toString() }), { params: Promise.resolve({ step }) });
  return response.status;
}
// a call in, answered and recorded (RecordingSource DialVerb), or a voicemail (RecordVerb): its call row and the recording callback
async function recorded(c: { account: MockAccount; number: MockNumber }, source: "DialVerb" | "RecordVerb" = "DialVerb", seconds = "245") {
  const sid = `CA${hex()}`;
  const recording = `RE${hex()}`;
  expect(await voice("in", { AccountSid: c.account.sid, CallSid: sid, From: CALLER, To: c.number.phone_number, Direction: "inbound", CallStatus: "ringing" }, c.account.token)).toBe(200);
  const fields = { AccountSid: c.account.sid, CallSid: sid, RecordingSid: recording, RecordingStatus: "completed", RecordingDuration: seconds, RecordingChannels: "2", RecordingSource: source };
  expect(await voice("recording", fields, c.account.token)).toBe(200);
  const callId = ok(await admin.from("calls").select("id").eq("provider_call_id", sid).single(), "read the call").id;
  return { sid, recording, callId, again: () => voice("recording", fields, c.account.token) };
}
const rowOf = async (callId: number) =>
  (await admin.from("call_transcripts").select("status, failure, transcript_sid, source_ref, body, summary, summary_skip").eq("call_id", callId).maybeSingle()).data;

// Twilio's transcript callback, form-encoded and signed (or JSON, signed over the address with bodySHA256)
async function hook(fields: Record<string, string>, token: string | null, shape: "form" | "json" = "form", tamper = false) {
  if (shape === "form") {
    const url = `${APP}/api/hooks/twilio/transcript`;
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    if (token) headers["x-twilio-signature"] = twilioSignature(token, url, fields);
    return (await transcriptRoute(new Request(url, { method: "POST", headers, body: new URLSearchParams(fields).toString() }))).status;
  }
  const body = JSON.stringify(fields);
  const url = `${APP}/api/hooks/twilio/transcript?bodySHA256=${createHash("sha256").update(body).digest("hex")}`;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers["x-twilio-signature"] = twilioSignature(token, url, {});
  return (await transcriptRoute(new Request(url, { method: "POST", headers, body: tamper ? body.replace("voice", "Voice") : body }))).status;
}
const ready = (account: MockAccount, gt: string) => ({ account_sid: account.sid, service_sid: account.intelligence[0]!.sid, transcript_sid: gt, customer_key: "1", event_type: "voice_intelligence_transcript_available" });
const sentences = (): MockSentence[] => [
  { sentence_index: 0, media_channel: 1, transcript: `Hi, ${SECRET_WORDS}.` },
  { sentence_index: 1, media_channel: 2, transcript: "We can come Thursday morning." },
  { sentence_index: 2, media_channel: 1, transcript: `Great. My card is ${CARD}.` },
];
function fakeAi(answer: Record<string, unknown> = SUMMARY) {
  const create = vi.fn(async (params: { model: string }) => ({ model: params.model, stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer) }], usage: { input_tokens: 900, output_tokens: 60, iterations: null } }));
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}
const withAddon = async (clientId: number) => ok(await admin.from("client_billing").upsert({ client_id: clientId, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "give the AI add-on");

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("ANTHROPIC_API_KEY", ""); // the route's own summary finds no key; the tests hand summarizeCall a fake client
  twilio = await startTwilioMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
});
beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  const text = JSON.stringify(logged);
  for (const account of twilio.accounts.values()) expect(text).not.toContain(account.token);
  for (const words of [SECRET_WORDS, CARD, SUMMARY.wanted, "Thursday", CALLER]) expect(text).not.toContain(words);
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await twilio.close();
  vi.unstubAllEnvs();
});

test("a recorded call is written out once by the client's own Twilio, read on its signed callback, masked, and summarized under the guards", async () => {
  const c = await recordingClient("Transcripts");
  const call = await recorded(c);
  // one Service in the client's account, made with this app's callback, auto-transcribe off and Twilio's redaction on
  expect(c.account.intelligence).toEqual([
    expect.objectContaining({ unique_name: SERVICE_NAME, webhook_url: `${APP}/api/hooks/twilio/transcript`, webhook_http_method: "POST", auto_transcribe: "false", auto_redaction: "true", language_code: "en-US" }),
  ]);
  expect(c.account.transcripts).toEqual([expect.objectContaining({ source_sid: call.recording, customer_key: String(call.callId), service_sid: c.account.intelligence[0]!.sid })]);
  const gt = c.account.transcripts[0]!.sid;
  expect(await rowOf(call.callId)).toMatchObject({ status: "requested", transcript_sid: gt, source_ref: call.recording, body: null });
  // a repeated recording callback asks nothing more
  expect(await call.again()).toBe(200);
  expect(c.account.transcripts).toHaveLength(1);

  // the callback: refused when not signed with the client's token; ignored for an unknown transcript or another account
  c.account.transcripts[0]!.status = "completed";
  c.account.transcripts[0]!.sentences = sentences();
  expect(await hook(ready(c.account, gt), "wrong-token")).toBe(403);
  expect(await hook(ready(c.account, gt), null)).toBe(403);
  expect(await hook(ready(c.account, `GT${hex()}`), c.account.token)).toBe(200);
  expect(await hook({ ...ready(c.account, gt), account_sid: `AC${hex()}` }, c.account.token)).toBe(200);
  expect(await hook({ transcript_sid: "junk" }, c.account.token)).toBe(403);
  expect((await rowOf(call.callId))?.status).toBe("requested");

  // signed: the sentences (redacted), stored once with who said what and the card number removed; the client has no AI: no summary, and why
  expect(await hook(ready(c.account, gt), c.account.token)).toBe(200);
  const row = await rowOf(call.callId);
  expect(row).toMatchObject({ status: "done", summary: null, summary_skip: "AI_ADDON_NEEDED" });
  expect(row?.body).toBe(`Contact: Hi, ${SECRET_WORDS}.\nTeam: We can come Thursday morning.\nContact: Great. My card is [removed].`);
  expect(c.account.transcripts[0]!.redacted).toEqual([true]);
  // a repeated callback reads nothing again and changes nothing
  expect(await hook(ready(c.account, gt), c.account.token)).toBe(200);
  expect(c.account.transcripts[0]!.redacted).toEqual([true]);

  // with the AI add-on: the summary on Haiku from the masked transcript only, its cost counted; written once
  await admin.from("call_transcripts").update({ summary_skip: null }).eq("call_id", call.callId);
  await withAddon(c.clientId);
  const ai = fakeAi();
  // AIO-1 B3: with AI turned off for the client nothing is called or written to the ledger, and the summary says why
  superuserExec(`insert into public.client_ai_off (client_id) values (${c.clientId})`);
  await summarizeCall(scopedDb(admin, c.clientId), call.callId, { statusOnly: false, funding: false, ai: ai.client });
  expect(ai.create).not.toHaveBeenCalled();
  expect(await rowOf(call.callId)).toMatchObject({ summary: null, summary_skip: "AI_OFF" });
  expect(ok(await admin.from("ai_runs").select("id").eq("client_id", c.clientId), "read the AI runs")).toEqual([]);
  superuserExec(`delete from public.client_ai_off where client_id = ${c.clientId}`);
  await admin.from("call_transcripts").update({ summary_skip: null }).eq("call_id", call.callId);
  await summarizeCall(scopedDb(admin, c.clientId), call.callId, { statusOnly: false, funding: false, ai: ai.client });
  expect(ai.create).toHaveBeenCalledTimes(1);
  // AIO-1 B4: one ledger row with its result, and the month's ai_usage agrees with the ledger's sum
  const runs = ok(await admin.from("ai_runs").select("door, model, status, input_tokens, output_tokens, cost_microcents, error_code, finished_at").eq("client_id", c.clientId), "read the AI runs");
  expect(runs).toEqual([{ door: "call_summary", model: "claude-haiku-5-5", status: "ok", input_tokens: 900, output_tokens: 60, cost_microcents: expect.any(Number), error_code: null, finished_at: expect.any(String) }]);
  expect(Number(ok(await admin.from("ai_usage").select("cost_microcents").eq("client_id", c.clientId).single(), "read the AI use").cost_microcents)).toBe(Number(runs[0]!.cost_microcents));
  const sent = ai.create.mock.calls[0]![0] as unknown as { model: string; messages: { content: string }[] };
  expect(sent.model).toBe("claude-haiku-5-5");
  expect(sent.messages[0]!.content).toContain(SECRET_WORDS);
  expect(sent.messages[0]!.content).not.toContain("4111");
  expect(await rowOf(call.callId)).toMatchObject({ summary: `${SUMMARY.wanted}\n${SUMMARY.agreed}\n${SUMMARY.next_step}`, summary_skip: null });
  expect(ok(await admin.from("ai_usage").select("calls").eq("client_id", c.clientId), "read the AI use")[0]?.calls).toBe(1);
  await summarizeCall(scopedDb(admin, c.clientId), call.callId, { statusOnly: false, funding: false, ai: ai.client });
  expect(ai.create).toHaveBeenCalledTimes(1);
});

test("a JSON callback is taken when its body hash and signature hold; a changed body is refused", async () => {
  const c = await recordingClient("Transcripts JSON");
  const call = await recorded(c);
  const gt = c.account.transcripts[0]!.sid;
  c.account.transcripts[0]!.status = "completed";
  c.account.transcripts[0]!.sentences = sentences();
  expect(await hook(ready(c.account, gt), c.account.token, "json", true)).toBe(403);
  expect(await hook(ready(c.account, gt), "wrong-token", "json")).toBe(403);
  expect(await hook(ready(c.account, gt), c.account.token, "json")).toBe(200);
  expect((await rowOf(call.callId))?.status).toBe("done");
});

test("many sentences come over pages; nobody speaking stores empty text and no summary; a failed transcript says so", async () => {
  const c = await recordingClient("Transcripts pages");
  twilio.sentencePage = 2;
  try {
    const call = await recorded(c);
    const t = c.account.transcripts[0]!;
    t.status = "completed";
    t.sentences = Array.from({ length: 5 }, (_, i) => ({ sentence_index: i, media_channel: 1, transcript: `Part ${i}.` }));
    expect(await hook(ready(c.account, t.sid), c.account.token)).toBe(200);
    expect((await rowOf(call.callId))?.body).toBe("Contact: Part 0. Part 1. Part 2. Part 3. Part 4.");
  } finally {
    twilio.sentencePage = 5000;
  }
  const silent = await recorded(c, "RecordVerb", "12");
  const s = c.account.transcripts.find((x) => x.source_sid === silent.recording)!;
  s.status = "completed";
  expect(await hook(ready(c.account, s.sid), c.account.token)).toBe(200);
  expect(await rowOf(silent.callId)).toMatchObject({ status: "done", body: "", summary_skip: "NO_SPEECH" });
  const lost = await recorded(c, "RecordVerb", "30");
  const l = c.account.transcripts.find((x) => x.source_sid === lost.recording)!;
  l.status = "failed";
  expect(await hook(ready(c.account, l.sid), c.account.token)).toBe(200);
  expect(await rowOf(lost.callId)).toMatchObject({ status: "failed", failure: "TRANSCRIPT_FAILED", body: null });
});

test("a voicemail under two seconds is not sent to Twilio; Twilio refusing the request is stored as a failure", async () => {
  const c = await recordingClient("Transcripts short");
  const short = await recorded(c, "RecordVerb", "1");
  expect(c.account.transcripts).toHaveLength(0);
  expect(await rowOf(short.callId)).toMatchObject({ status: "failed", failure: "TOO_SHORT" });
  twilio.failTranscript.push({ status: 400, body: { code: 20001, message: "Invalid", more_info: "", status: 400 } });
  const refused = await recorded(c, "RecordVerb", "40");
  expect(await rowOf(refused.callId)).toMatchObject({ status: "failed", failure: "TWILIO_20001", transcript_sid: null });
  // the next call finds the Service again by its name: one per account
  const again = await recorded(c, "DialVerb", "60");
  expect(c.account.intelligence).toHaveLength(1);
  expect((await rowOf(again.callId))?.status).toBe("requested");
});

// Task F2-P (Ruling EN970): our own agency's funding client gets the call summary, with no add-on, from a transcript with the birth date
// and the account number taken out
test("our own funding client's call is summarized from the transcript with what funding never sends to the model taken out", async () => {
  const restore = asOwnAgency(fx.agencyId);
  try {
    const c = await recordingClient("Transcripts ours");
    const call = await recorded(c, "RecordVerb", "30");
    const t = c.account.transcripts.find((x) => x.source_sid === call.recording)!;
    t.status = "completed";
    t.sentences = [{ sentence_index: 0, media_channel: 1, transcript: "My date of birth is March 3, 1975 and the account number 4421 is the business one." }];
    expect(await hook(ready(c.account, t.sid), c.account.token)).toBe(200);
    await admin.from("call_transcripts").update({ summary_skip: null }).eq("call_id", call.callId);
    const ai = fakeAi();
    await summarizeCall(scopedDb(admin, c.clientId), call.callId, { statusOnly: true, funding: true, ai: ai.client });
    expect((await rowOf(call.callId))?.summary).not.toBeNull();
    const sent = JSON.stringify(ai.create.mock.calls[0]![0]);
    expect(sent).not.toMatch(/1975|4421/);
    expect(sent).toContain("My date of birth is [removed] and the account number [removed] is the business one.");
  } finally {
    restore();
  }
});

test("no summary for a funding client (nothing read, nothing called), at the plan's limit, at the dollar cap; a refused answer is counted and says why", async () => {
  const c = await recordingClient("Transcripts guards");
  await withAddon(c.clientId);
  const done = async () => {
    const call = await recorded(c, "RecordVerb", "30");
    const t = c.account.transcripts.find((x) => x.source_sid === call.recording)!;
    t.status = "completed";
    t.sentences = sentences();
    expect(await hook(ready(c.account, t.sid), c.account.token)).toBe(200);
    await admin.from("call_transcripts").update({ summary_skip: null }).eq("call_id", call.callId); // the route's own try found no key
    return call.callId;
  };
  const db = scopedDb(admin, c.clientId);
  const ai = fakeAi();
  const funding = await done();
  await summarizeCall(db, funding, { statusOnly: true, funding: true, ai: ai.client });
  expect(await rowOf(funding)).toMatchObject({ body: expect.stringContaining("Contact:"), summary: null, summary_skip: "AI_PACK_EXCLUDED" });
  expect(ai.create).not.toHaveBeenCalled();
  // Task F2-P (Ruling EN970): a funding client of another agency (this one is not ours here) is still refused, said to be on funding
  const other = await done();
  await summarizeCall(db, other, { statusOnly: true, funding: true, ai: ai.client });
  expect((await rowOf(other))?.summary_skip).toBe("AI_PACK_EXCLUDED");
  expect(ai.create).not.toHaveBeenCalled();

  ok(await admin.from("messaging_settings").update({ ai_monthly_cap_cents: 0 }).eq("client_id", c.clientId).select("client_id"), "set the cap to nothing");
  const capped = await done();
  await summarizeCall(db, capped, { statusOnly: false, funding: false, ai: ai.client });
  expect((await rowOf(capped))?.summary_skip).toBe("AI_CAP_REACHED");
  expect(ai.create).not.toHaveBeenCalled();
  ok(await admin.from("messaging_settings").update({ ai_monthly_cap_cents: 2000 }).eq("client_id", c.clientId).select("client_id"), "put the cap back");

  const amount = fakeAi({ ...SUMMARY, agreed: "A visit for $89." });
  const priced = await done();
  await summarizeCall(db, priced, { statusOnly: false, funding: false, ai: amount.client });
  expect((await rowOf(priced))?.summary_skip).toBe("AI_AMOUNT");
  expect(ok(await admin.from("ai_usage").select("calls").eq("client_id", c.clientId), "read the AI use")[0]?.calls).toBe(1);

  // EN217: a plan with AI counts each summary against its written replies; at the limit nothing is called
  ok(await admin.from("client_plans").upsert({ client_id: c.clientId, plan_key: "starter" }, { onConflict: "client_id" }).select("client_id"), "put the client on Starter");
  const month = `${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit" }).format(new Date())}-01`;
  ok(await admin.from("usage_counters").upsert({ client_id: c.clientId, metric: "ai_messages", month, used: 1_500 }, { onConflict: "client_id,metric,month" }).select("client_id"), "use up the written replies");
  const limited = await done();
  await summarizeCall(db, limited, { statusOnly: false, funding: false, ai: ai.client });
  expect((await rowOf(limited))?.summary_skip).toBe("AI_REPLIES_USED_UP");
  expect(ai.create).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------- fix round 1

test("EN325: with the number's switch off, a recording is not written out: no Service, no Transcript, no row", async () => {
  const c = await recordingClient("Transcripts off");
  ok(await admin.from("phone_numbers").update({ transcribe_calls: false }).eq("client_id", c.clientId).select("id"), "turn writing out off");
  const call = await recorded(c);
  expect(c.account.intelligence).toHaveLength(0);
  expect(c.account.transcripts).toHaveLength(0);
  expect(await rowOf(call.callId)).toBeNull();
  // a call out on that number too: the call's own number decides
  ok(await admin.from("phone_numbers").update({ transcribe_calls: true }).eq("client_id", c.clientId).select("id"), "turn it back on");
  const again = await recorded(c);
  expect(c.account.transcripts).toHaveLength(1);
  expect((await rowOf(again.callId))?.status).toBe("requested");
});

test("M-1: a callback that reads the transcript still queued or in progress leaves it requested; M-2: a Service changed in the Console is put back", async () => {
  const c = await recordingClient("Transcripts M1");
  const call = await recorded(c);
  const t = c.account.transcripts[0]!;
  t.status = "in-progress";
  expect(await hook(ready(c.account, t.sid), c.account.token)).toBe(200);
  expect(await rowOf(call.callId)).toMatchObject({ status: "requested", failure: null });
  // someone turned auto-transcribe on and redaction off in the client's Console: the next request puts both back, with the webhook
  const service = c.account.intelligence[0]!;
  service.auto_transcribe = "true";
  service.auto_redaction = "false";
  await recorded(c);
  expect(service).toMatchObject({ auto_transcribe: "false", auto_redaction: "true", webhook_url: `${APP}/api/hooks/twilio/transcript`, webhook_http_method: "POST" });
});

test("I-1: the engine tick's sweep fetches a transcript whose callback never came, writes a lost summary, and calls nothing twice", async () => {
  const c = await recordingClient("Transcripts sweep");
  await withAddon(c.clientId);
  const lost = await recorded(c);
  const t = c.account.transcripts.find((x) => x.source_sid === lost.recording)!;
  t.status = "completed";
  t.sentences = sentences();
  const ai = fakeAi();
  const sweep = () => sweepTranscripts({ admin, ai: ai.client, deadline: Date.now() + 50_000 });
  // too new: the callback may still come (15 minutes [A])
  await sweep();
  expect((await rowOf(lost.callId))?.status).toBe("requested");
  await admin.from("call_transcripts").update({ created_at: new Date(Date.now() - 20 * 60_000).toISOString() }).eq("call_id", lost.callId);
  await sweep();
  expect(await rowOf(lost.callId)).toMatchObject({ status: "done", body: expect.stringContaining("Contact: Hi"), summary: `${SUMMARY.wanted}\n${SUMMARY.agreed}\n${SUMMARY.next_step}` });
  expect(ai.create).toHaveBeenCalledTimes(1);
  // a stored transcript whose summary was lost (after() cut off): written by the sweep after 10 minutes [A]
  const quiet = await recorded(c, "RecordVerb", "30");
  const q = c.account.transcripts.find((x) => x.source_sid === quiet.recording)!;
  q.status = "completed";
  q.sentences = sentences();
  expect(await hook(ready(c.account, q.sid), c.account.token)).toBe(200); // the route's own try finds no key
  // set_updated_at would put the time back to now: the change goes in with triggers off, as a lost after() leaves it
  superuserExec(`do $$ begin set local session_replication_role = replica; update public.call_transcripts set summary_skip = null, updated_at = now() - interval '15 minutes' where call_id = ${quiet.callId}; end $$`);
  await sweep();
  expect((await rowOf(quiet.callId))?.summary).toBe(`${SUMMARY.wanted}\n${SUMMARY.agreed}\n${SUMMARY.next_step}`);
  expect(ai.create).toHaveBeenCalledTimes(2);
  // a third sweep finds nothing to do; one still in progress at Twilio stays requested; one older than 24 hours [A] is left alone
  const slow = await recorded(c, "RecordVerb", "30");
  c.account.transcripts.find((x) => x.source_sid === slow.recording)!.status = "in-progress";
  const old = await recorded(c, "RecordVerb", "30");
  c.account.transcripts.find((x) => x.source_sid === old.recording)!.status = "completed";
  await admin.from("call_transcripts").update({ created_at: new Date(Date.now() - 20 * 60_000).toISOString() }).eq("call_id", slow.callId);
  await admin.from("call_transcripts").update({ created_at: new Date(Date.now() - 25 * 3_600_000).toISOString() }).eq("call_id", old.callId);
  await sweep();
  expect(ai.create).toHaveBeenCalledTimes(2);
  expect((await rowOf(slow.callId))?.status).toBe("requested");
  expect((await rowOf(old.callId))?.status).toBe("requested");
});

// ---------------------------------------------------------------- fix round 2

const backdate = (callIds: number[], minutes: { created: number; updated: number }) =>
  superuserExec(
    `do $$ begin set local session_replication_role = replica; update public.call_transcripts set created_at = now() - interval '${minutes.created} minutes', updated_at = now() - interval '${minutes.updated} minutes' where call_id in (${callIds.join(",")}); end $$`,
  );

test("R-1: rows that cannot finish never starve the sweep: a deleted client's are never picked, and stuck ones go to the back", async () => {
  // a deleted client with 11 transcripts whose callback never came, older than everything else
  const gone = await recordingClient("Transcripts gone");
  const goneCalls = [];
  for (let i = 0; i < 11; i++) goneCalls.push((await recorded(gone, "RecordVerb", "30")).callId);
  backdate(goneCalls, { created: 40, updated: 40 });
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", gone.clientId).select("id"), "delete the client");
  // a live client with 11 transcripts Twilio keeps in progress (older), and one that is ready (newest)
  const live = await recordingClient("Transcripts stuck");
  const stuck = [];
  for (let i = 0; i < 11; i++) stuck.push((await recorded(live, "RecordVerb", "30")).callId);
  for (const t of live.account.transcripts) t.status = "in-progress";
  backdate(stuck, { created: 30, updated: 30 });
  const ready = await recorded(live, "RecordVerb", "30");
  const r = live.account.transcripts.find((x) => x.source_sid === ready.recording)!;
  r.status = "completed";
  r.sentences = sentences();
  backdate([ready.callId], { created: 20, updated: 20 });
  const reads = () => live.account.transcripts.filter((t) => t.status === "in-progress").length;
  expect(reads()).toBe(11);
  const before = twilio.requests.length;
  await sweepTranscripts({ admin, deadline: Date.now() + 50_000 });
  // the deleted client's rows took no place (its account was never asked); ten stuck rows were read and went to the back
  expect(twilio.requests.slice(before).filter((q) => q.account === gone.account.sid)).toHaveLength(0);
  expect((await rowOf(ready.callId))?.status).toBe("requested");
  await sweepTranscripts({ admin, deadline: Date.now() + 50_000 });
  expect((await rowOf(ready.callId))?.status).toBe("done");
  for (const id of stuck) expect((await rowOf(id))?.status).toBe("requested");
});

test("R-3: two sweeps at once on a lost summary make one AI call; a summary row older than 24 hours [A] is left alone", async () => {
  const c = await recordingClient("Transcripts claim");
  await withAddon(c.clientId);
  const call = await recorded(c, "RecordVerb", "30");
  const t = c.account.transcripts.find((x) => x.source_sid === call.recording)!;
  t.status = "completed";
  t.sentences = sentences();
  expect(await hook(ready(c.account, t.sid), c.account.token)).toBe(200); // the route's own try finds no key
  superuserExec(`do $$ begin set local session_replication_role = replica; update public.call_transcripts set summary_skip = null, updated_at = now() - interval '15 minutes' where call_id = ${call.callId}; end $$`);
  // a slow AI, so both sweeps are in flight together
  const create = vi.fn(async (params: { model: string }) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { model: params.model, stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(SUMMARY) }], usage: { input_tokens: 900, output_tokens: 60, iterations: null } };
  });
  const ai = { beta: { messages: { create } } } as unknown as Anthropic;
  await Promise.all([sweepTranscripts({ admin, ai, deadline: Date.now() + 50_000 }), sweepTranscripts({ admin, ai, deadline: Date.now() + 50_000 })]);
  expect(create).toHaveBeenCalledTimes(1);
  expect((await rowOf(call.callId))?.summary).toBe(`${SUMMARY.wanted}\n${SUMMARY.agreed}\n${SUMMARY.next_step}`);
  // a transcript stored over a day ago whose summary keeps failing is not tried again
  const old = await recorded(c, "RecordVerb", "30");
  const o = c.account.transcripts.find((x) => x.source_sid === old.recording)!;
  o.status = "completed";
  o.sentences = sentences();
  expect(await hook(ready(c.account, o.sid), c.account.token)).toBe(200);
  superuserExec(
    `do $$ begin set local session_replication_role = replica; update public.call_transcripts set summary_skip = null, created_at = now() - interval '25 hours', updated_at = now() - interval '15 minutes' where call_id = ${old.callId}; end $$`,
  );
  await sweepTranscripts({ admin, ai, deadline: Date.now() + 50_000 });
  expect(create).toHaveBeenCalledTimes(1);
});

// AIO-1 Part B: B11 each summary also gives why they called, how urgent and whether to get back to them, each checked against its list (a
// value off its list is kept as none, the summary still written); B16 a quote the transcript does not hold word for word is dropped
test("the after-call fields are stored beside the summary, checked against their lists; a quote the transcript lacks is dropped", async () => {
  const c = await recordingClient("Transcripts fields");
  await withAddon(c.clientId);
  const write = async (answer: Record<string, unknown>) => {
    const call = await recorded(c, "RecordVerb", "30");
    const t = c.account.transcripts.find((x) => x.source_sid === call.recording)!;
    t.status = "completed";
    t.sentences = [{ sentence_index: 0, media_channel: 1, transcript: "Hi, my heater stopped and the house is freezing." }];
    expect(await hook(ready(c.account, t.sid), c.account.token)).toBe(200);
    await admin.from("call_transcripts").update({ summary_skip: null, summary: null }).eq("call_id", call.callId);
    await summarizeCall(scopedDb(admin, c.clientId), call.callId, { statusOnly: false, funding: false, ai: fakeAi(answer).client });
    return ok(await admin.from("call_transcripts").select("summary, intent, urgency, follow_up").eq("call_id", call.callId).single(), "read the summary");
  };
  expect(await write({ wanted: 'Said "my heater stopped".', agreed: 'They said "we come in an hour".', next_step: "Book a visit today.", intent: "book", urgency: "urgent", follow_up: true })).toEqual({
    summary: 'Said "my heater stopped".\nThey said.\nBook a visit today.',
    intent: "book",
    urgency: "urgent",
    follow_up: true,
  });
  expect(await write({ ...SUMMARY, intent: "emergency", urgency: "high", follow_up: "yes" })).toEqual({
    summary: `${SUMMARY.wanted}\n${SUMMARY.agreed}\n${SUMMARY.next_step}`,
    intent: null,
    urgency: null,
    follow_up: null,
  });
});
