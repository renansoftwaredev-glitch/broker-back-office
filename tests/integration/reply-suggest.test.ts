// Task R4c-1: "Suggest reply" end to end against the local Supabase, the Claude mock (tests/integration/mocks/anthropic.ts, through
// ANTHROPIC_BASE_URL as the e2e run uses it) and the Twilio mock. The action takes the conversation and the channel only and reads the rest
// under the member's own session: the newest messages masked, never a note. A funding or credit client, a healthcare pack and a client with
// no AI get no suggestion and no AI call; past the month's AI the member reads the plain words; another client's conversation answers as one
// that does not exist. A message sent from the suggestion records `suggested`, or `edited` once its words changed. No log holds the words.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // the composer's page refresh; no page here
// the real AI step, watched: what the action hands it
vi.mock("@/lib/ai/step", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/ai/step")>();
  return { ...real, runAiStep: vi.fn(real.runAiStep) };
});

import { CODE_MESSAGES } from "@/lib/actions/common";
import { addAiRule } from "@/lib/actions/ai-rules";
import { suggestReply } from "@/lib/actions/conversations";
import { attachTwilioNumbers, connectTwilio } from "@/lib/actions/connections";
import { editScheduledMessage, scheduleMessage, sendContactMessage } from "@/lib/actions/messages";
import { runAiStep } from "@/lib/ai/step";
import { drainScheduled } from "@/lib/conversations/drain";
import { SUGGEST_WORDS } from "@/lib/conversations/suggest";
import { isoToWallClock } from "@/lib/time";
import { asOwnAgency, Fixture, localAdmin, type Member, ok } from "./db";
import { type AnthropicMock, startAnthropicMock } from "./mocks/anthropic";
import { startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const PHONE = "+12125550199";
const CARD = "4111 1111 1111 1111";
const NOTE = "internal: she is a slow payer";
// fix round 1, I1: a phone number and an email address written in a message
const BODY_PHONE = "(212) 555-0199";
const BODY_EMAIL = "ana.silva@example.com";
const REPLY = "Yes, Friday works. We will text you the time.";
let fx: Fixture;
let other: Fixture;
let owner: Member;
let claude: AnthropicMock;
let twilio: TwilioMock;
let logged: unknown[][] = [];
const HIPAA_PACK = `r4c1-med-${randomUUID().slice(0, 6)}`;

const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
// R6a-6 review M5: up to 17:59, so a time an hour on stays before 20:00 there even when seconds pass before it is taken (as calls-outbound.test.ts)
const openZone = () => ZONES.find((z) => hourIn(z) >= 12 && hourIn(z) <= 17) ?? "America/Chicago";

type Thread = { clientId: number; contactId: number; conversationId: number; number: string };
// A client texting through its own Twilio (mock) account, a contact who agreed to texts, their text in (with a card number), a failed text
// out, and an internal note. `ai`: the AI add-on; `pack`: the client's pack.
async function thread(name: string, { ai = true, pack = null as { key: string; version: number } | null, fixture = fx } = {}): Promise<Thread> {
  const clientId = ok(
    await admin.from("clients").insert({ agency_id: fixture.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, pack_key: pack?.key ?? null, pack_version: pack?.version ?? null }).select("id").single(),
    "make a client",
  ).id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(1000 + Math.random() * 9000))}`);
  if (fixture === fx && !pack) { // a funding client texts through GoHighLevel; the guards need no sending
    session.client = owner.client;
    expect(await connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token })).toEqual({ ok: true, data: { client_id: clientId } });
    expect(await attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] })).toMatchObject({ ok: true });
    ok(await admin.from("messaging_settings").update({ a2p_status: "approved", a2p_provider: "twilio" }).eq("client_id", clientId).select("client_id"), "approve A2P");
  }
  if (ai) ok(await admin.from("client_billing").upsert({ client_id: clientId, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "give the AI add-on");
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", last_name: "Silva", phone: PHONE, timezone: openZone() }).select("id").single(), "make a contact").id;
  ok(
    await admin
      .from("consents")
      .insert({ client_id: clientId, contact_id: contactId, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() })
      .select("id"),
    "record consent",
  );
  ok(
    await admin
      .from("messages")
      .insert([
        { client_id: clientId, contact_id: contactId, channel: "sms", direction: "in", status: "received", provider: "twilio", body: `Hi, my card is ${CARD}. Can you come Friday? Call ${BODY_PHONE} or email ${BODY_EMAIL}`, created_at: new Date(Date.now() - 120_000).toISOString() },
        { client_id: clientId, contact_id: contactId, channel: "sms", direction: "out", purpose: "transactional", status: "failed", provider: "twilio", body: "A text that never went", created_at: new Date(Date.now() - 60_000).toISOString() },
      ])
      .select("id"),
    "their text, and ours that failed",
  );
  const conversationId = ok(await admin.from("conversations").select("id").eq("contact_id", contactId).single(), "find the conversation").id;
  ok(await admin.from("conversation_notes").insert({ client_id: clientId, conversation_id: conversationId, author_user_id: owner.id, body: NOTE }).select("id"), "an internal note");
  return { clientId, contactId, conversationId, number: number.phone_number };
}

const aiCalls = () => claude.requests.length;
const assists = async (clientId: number) =>
  ok(await admin.from("messages").select("body, ai_assist").eq("client_id", clientId).eq("direction", "out").neq("status", "failed").order("id"), "read the sent messages");

beforeAll(async () => {
  claude = await startAnthropicMock({ keepBodies: true });
  claude.answer = { text: REPLY };
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "int-anthropic-mock-only");
  vi.stubEnv("LINK_TOKEN_SECRET", "r4c1-integration-secret-of-32-bytes!");
  twilio = await startTwilioMock();
  fx = await Fixture.create(admin);
  other = await Fixture.create(admin);
  owner = await fx.owner();
  // The flag is added once a client is on the pack (below): the healthcare guard refuses a client on a hipaa pack (BA006) until the cell exists.
  ok(await admin.from("packs").insert({ key: HIPAA_PACK, version: 1, name: "R4c-1 medical", archetype: "visit", definition: { compliance_flags: [], extensions: {} } }).select("id"), "a pack");
});
beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
  vi.mocked(runAiStep).mockClear();
});
afterEach(async () => {
  vi.mocked(console.error).mockRestore();
  const text = JSON.stringify(logged);
  for (const words of [REPLY, CARD, NOTE, "Friday", PHONE, BODY_PHONE, BODY_EMAIL]) expect(text).not.toContain(words);
  await fx.resetClients();
  await other.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await other.cleanup();
  await admin.from("packs").delete().eq("key", HIPAA_PACK);
  await claude.close();
  await twilio.close();
  vi.unstubAllEnvs();
});

test("a client with AI gets a reply on Haiku from the masked thread only; sent as given it is suggested, changed it is edited", async () => {
  const t = await thread("Suggest");
  session.client = owner.client;
  // Task R4c-2: the business's hours go with it (every day, all day, so the words are known whatever the time)
  const allWeek = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "23:59" }));
  expect((await owner.client.rpc("business_hours_set", { p_client_id: t.clientId, p_hours: allWeek })).error).toBeNull();
  const before = aiCalls();
  const result = await suggestReply({ conversationId: t.conversationId, channel: "sms" });
  expect(result).toEqual({ ok: true, data: { text: REPLY, proof: expect.stringMatching(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/) } });
  expect(aiCalls()).toBe(before + 1);
  expect(claude.requests.at(-1)).toEqual({ model: "claude-haiku-5-5" });
  // what the AI read: the thread masked, oldest first; the failed text, the note, the phone and the last name never
  const step = vi.mocked(runAiStep).mock.calls[0]![0];
  expect(step).toMatchObject({ kind: "reply", channel: "sms" });
  expect(step.input).toEqual({
    "thread.messages": "Contact: Hi, my card is [number removed]. Can you come Friday? Call [removed] or email [removed]",
    "contact.first_name": "Ana",
    "business.name": expect.stringMatching(/^Suggest /),
    "business.hours": expect.stringMatching(/^Open now, until 11:59 PM today\. Hours \(UTC\): Monday 12:00 AM to 11:59 PM;/),
  });
  expect(JSON.stringify(step)).not.toMatch(/4111|never went|slow payer|Silva|2125550199/);
  // what reached the model: no card, phone number or email address from the thread
  const sent = claude.bodies.at(-1)!;
  for (const words of ["4111", "555-0199", "5550199", BODY_EMAIL, "example.com", NOTE]) expect(sent).not.toContain(words);
  expect(sent).toContain("Can you come Friday?");
  // its cost is counted with the client's AI use
  expect(ok(await admin.from("ai_usage").select("calls").eq("client_id", t.clientId), "read the AI use")[0]?.calls).toBe(1);

  const { text, proof } = (result as { data: { text: string; proof: string } }).data;
  const send = (body: string, suggestion: { text: string; proof: string } | null) =>
    sendContactMessage({ contact_id: t.contactId, channel: "sms", subject: "", body, from: t.number, request_id: randomUUID(), suggestion });
  expect(await send(text, { text, proof })).toMatchObject({ ok: true });
  // Task R4c-2 (EN339): one suggestion marks one message; the same proof again marks nothing (the send still goes)
  expect(await send(`${text} Again.`, { text, proof })).toMatchObject({ ok: true });
  const again = await suggestReply({ conversationId: t.conversationId, channel: "sms" });
  const second = (again as { data: { text: string; proof: string } }).data;
  expect(await send(`${text} Thanks, Ana!`, second)).toMatchObject({ ok: true });
  expect(await send("Written by hand.", null)).toMatchObject({ ok: true });
  expect(await send("Forged.", { text: "Forged.", proof: `${randomUUID()}.${"x".repeat(43)}` })).toMatchObject({ ok: true });
  expect((await assists(t.clientId)).map((m) => m.ai_assist)).toEqual(["suggested", null, "edited", null, null]);
  // review m10 (T9): the reused proof's message still records the number it went from (the 23505 fallback writes the rest without the mark)
  const numbers = ok(await admin.from("messages").select("client_number").eq("client_id", t.clientId).eq("direction", "out").not("request_id", "is", null).order("id"), "read the numbers");
  expect(numbers.map((m) => m.client_number)).toEqual(Array(5).fill(t.number));
  const nonces = ok(await admin.from("messages").select("ai_nonce").eq("client_id", t.clientId).not("ai_nonce", "is", null).order("id"), "read the nonces").map((m) => m.ai_nonce);
  expect(nonces).toEqual([proof.slice(0, 36), second.proof.slice(0, 36)]);
});

// Task R4c-2 review n1: a send that fails gives its suggestion's nonce back, so sending the same words again is still marked (and counted)
test("a suggestion whose send fails is marked when it is sent again", async () => {
  const t = await thread("Suggest retry");
  session.client = owner.client;
  const { text, proof } = ((await suggestReply({ conversationId: t.conversationId, channel: "sms" })) as { data: { text: string; proof: string } }).data;
  const send = () => sendContactMessage({ contact_id: t.contactId, channel: "sms", subject: "", body: text, from: t.number, request_id: randomUUID(), suggestion: { text, proof } });
  twilio.failSend = [{ status: 400, body: { code: 21211, message: "The 'To' number is not a valid phone number.", status: 400 } }];
  try {
    expect(await send()).toMatchObject({ ok: false });
  } finally {
    twilio.failSend = [];
  }
  expect(await send()).toMatchObject({ ok: true });
  const sent = ok(await admin.from("messages").select("status, ai_assist, ai_nonce").eq("client_id", t.clientId).eq("direction", "out").not("request_id", "is", null).order("id"), "read the messages");
  expect(sent).toEqual([
    { status: "failed", ai_assist: "suggested", ai_nonce: null },
    { status: "sent", ai_assist: "suggested", ai_nonce: proof.slice(0, 36) },
  ]);
});

// Task R4c-2 (EN339): Send later keeps the suggestion's mark and nonce, and the message it becomes carries them
test("a suggestion sent later is marked when it goes", async () => {
  const t = await thread("Suggest later");
  session.client = owner.client;
  const { text, proof } = ((await suggestReply({ conversationId: t.conversationId, channel: "sms" })) as { data: { text: string; proof: string } }).data;
  const at = isoToWallClock(new Date(Date.now() + 3_600_000).toISOString(), "UTC");
  const scheduled = await scheduleMessage({ contact_id: t.contactId, channel: "sms", subject: "", body: `${text} See you.`, from: t.number, at, suggestion: { text, proof } });
  expect(scheduled).toMatchObject({ ok: true, data: { id: expect.any(Number) } });
  const id = (scheduled as { data: { id: number } }).data.id;
  expect(ok(await admin.from("scheduled_messages").select("ai_assist, ai_nonce").eq("id", id), "read the scheduled message")[0]).toEqual({ ai_assist: "edited", ai_nonce: proof.slice(0, 36) });
  ok(await admin.from("scheduled_messages").update({ send_at: new Date(Date.now() - 1_000).toISOString() }).eq("id", id).select("id"), "make it due");
  expect(await drainScheduled(admin, { providers: {}, deadline: Date.now() + 20_000, log: console })).toBe(1);
  expect(ok(await admin.from("messages").select("ai_assist, ai_nonce").eq("client_id", t.clientId).eq("direction", "out").neq("status", "failed"), "read the message")).toEqual([{ ai_assist: "edited", ai_nonce: proof.slice(0, 36) }]);
});

// Task R4c-2 review m6: a scheduled suggestion whose words are edited is "edited", not "suggested"; an edit of the time alone keeps it
test("editing a suggestion sent later: new words make it edited; a new time alone keeps it suggested", async () => {
  const t = await thread("Suggest edit");
  session.client = owner.client;
  const { text, proof } = ((await suggestReply({ conversationId: t.conversationId, channel: "sms" })) as { data: { text: string; proof: string } }).data;
  // C184: both times inside the contact's open hours. openZone() puts the contact where it is 12:00-17:59 now, so an hour on is at most
  // 18:59 there and half an hour on at most 18:29, inside 09:00-20:00 (and after Sunday's 12:00). Two hours on, as before, reached 20:xx
  // when the contact's zone was at 18:xx (Honolulu, from about 11 PM Chicago), the edit got its quiet-hours answer and nothing was saved.
  const at = isoToWallClock(new Date(Date.now() + 3_600_000).toISOString(), "UTC");
  const later = isoToWallClock(new Date(Date.now() + 1_800_000).toISOString(), "UTC");
  const id = ((await scheduleMessage({ contact_id: t.contactId, channel: "sms", subject: "", body: text, from: t.number, at, suggestion: { text, proof } })) as { data: { id: number } }).data.id;
  const mark = async () => ok(await admin.from("scheduled_messages").select("ai_assist").eq("id", id), "read the scheduled message")[0]!.ai_assist;
  expect(await mark()).toBe("suggested");
  expect(await editScheduledMessage({ id, subject: "", body: ` ${text} `, at: later })).toMatchObject({ ok: true });
  expect(await mark()).toBe("suggested");
  expect(await editScheduledMessage({ id, subject: "", body: `${text} See you.`, at: later })).toMatchObject({ ok: true });
  expect(await mark()).toBe("edited");
});

test("an email reply is written for email", async () => {
  const t = await thread("Suggest email");
  session.client = owner.client;
  expect(await suggestReply({ conversationId: t.conversationId, channel: "email" })).toMatchObject({ ok: true, data: { text: REPLY } });
  expect(vi.mocked(runAiStep).mock.calls[0]![0]).toMatchObject({ kind: "reply", channel: "email" });
});

test("no suggestion and no AI call for a funding client, a healthcare pack, a client without AI; past the month's AI, the plain words", async () => {
  const member = await fx.member("admin"); // its own count of suggestions a minute
  const funding = ok(await admin.from("packs").select("key, version").eq("key", "funding").order("version", { ascending: false }).limit(1).single(), "the funding pack");
  const cases = [await thread("Funding", { pack: funding }), await thread("Medical", { pack: { key: HIPAA_PACK, version: 1 } }), await thread("No AI", { ai: false })];
  ok(await admin.from("packs").update({ definition: { compliance_flags: ["hipaa"], extensions: {} } }).eq("key", HIPAA_PACK).select("id"), "the pack becomes a healthcare pack");
  session.client = member.client;
  const before = aiCalls();
  for (const t of cases) expect(await suggestReply({ conversationId: t.conversationId, channel: "sms" })).toEqual({ ok: false, error: SUGGEST_WORDS.off });

  const capped = await thread("Capped");
  ok(await admin.from("messaging_settings").update({ ai_monthly_cap_cents: 0 }).eq("client_id", capped.clientId).select("client_id"), "set the cap to nothing");
  expect(await suggestReply({ conversationId: capped.conversationId, channel: "sms" })).toEqual({ ok: false, error: SUGGEST_WORDS.usedUp });
  expect(SUGGEST_WORDS.usedUp).toBe("Your plan's AI replies for this month are used up.");

  // a plan with AI counts each suggestion against its written replies; at the limit nothing is called
  const limited = await thread("Limited", { ai: false });
  ok(await admin.from("client_plans").upsert({ client_id: limited.clientId, plan_key: "starter" }, { onConflict: "client_id" }).select("client_id"), "put the client on Starter");
  const month = `${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit" }).format(new Date())}-01`;
  ok(await admin.from("usage_counters").upsert({ client_id: limited.clientId, metric: "ai_messages", month, used: 1_500 }, { onConflict: "client_id,metric,month" }).select("client_id"), "use up the written replies");
  session.client = member.client;
  expect(await suggestReply({ conversationId: limited.conversationId, channel: "sms" })).toEqual({ ok: false, error: SUGGEST_WORDS.usedUp });

  // fix round 1, m2: a demo agency never spends on Trifecta's key
  const demo = await thread("Demo");
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "make the agency a demo");
  try {
    expect(await suggestReply({ conversationId: demo.conversationId, channel: "sms" })).toEqual({ ok: false, error: SUGGEST_WORDS.off });
  } finally {
    ok(await admin.from("agencies").update({ is_demo: false }).eq("id", fx.agencyId).select("id"), "the agency is no demo again");
  }

  expect(aiCalls()).toBe(before);
  expect(runAiStep).not.toHaveBeenCalled();
});

// Task F2-P (Ruling EN970): our own agency's funding client gets a suggestion, written from a thread with the EIN taken out; sent, it is the
// person's own text (EN968): one that reads as an offer is refused, the suggestion as written goes, marked suggested
test("our own funding client gets a suggestion from a stripped thread, and sending it is the person's own text", async () => {
  const restore = asOwnAgency(fx.agencyId);
  try {
    const t = await thread("Our funding");
    ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", t.clientId).select("id"), "make it a funding client");
    ok(await admin.from("messages").insert({ client_id: t.clientId, contact_id: t.contactId, channel: "sms", direction: "in", status: "received", provider: "twilio", body: "Our EIN is 12-3456789" }).select("id"), "the EIN in a text");
    session.client = owner.client;
    const asked = await suggestReply({ conversationId: t.conversationId, channel: "sms" });
    expect(asked).toMatchObject({ ok: true, data: { text: REPLY } });
    expect(vi.mocked(runAiStep).mock.calls.at(-1)![0]).toMatchObject({ kind: "reply", funding: true });
    expect(claude.bodies.at(-1)).not.toContain("3456789");
    const { proof } = (asked as { data: { text: string; proof: string } }).data;
    const offer = await sendContactMessage({ contact_id: t.contactId, channel: "sms", subject: "", body: "Your offer is ready", request_id: randomUUID(), suggestion: { text: REPLY, proof } });
    expect(offer).toMatchObject({ ok: false, error: expect.stringContaining("Send offers and amounts by email, not text.") });
    expect(await sendContactMessage({ contact_id: t.contactId, channel: "sms", subject: "", body: REPLY, request_id: randomUUID(), suggestion: { text: REPLY, proof } })).toMatchObject({ ok: true });
    expect(ok(await admin.from("messages").select("ai_assist").eq("contact_id", t.contactId).eq("direction", "out").like("body", `%${REPLY}%`), "read the sent text")).toEqual([{ ai_assist: "suggested" }]);
  } finally {
    restore();
  }
});

// C600 (rulings EN994, EN998): the thread reaches the AI as the member reads it: [amount] for staff without the money grant on our own
// funding client, the figure for staff with it
test("our funding client's thread reaches the AI with [amount] for staff without the money grant, and the figure with it", async () => {
  const restore = asOwnAgency(fx.agencyId);
  try {
    const t = await thread("Our funding amounts");
    ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", t.clientId).select("id"), "make it a funding client");
    ok(
      await admin
        .from("messages")
        .insert({ client_id: t.clientId, contact_id: t.contactId, channel: "email", direction: "out", purpose: "transactional", status: "sent", provider: "resend", subject: "Invoice", body: "Your invoice for $1,200.00 is due." })
        .select("id"),
      "the invoice email, as our funding client's copy keeps it",
    );
    const plain = await fx.member("staff", [t.clientId]);
    const granted = await fx.member("staff", [t.clientId]);
    ok(await admin.from("client_grants").insert({ client_id: t.clientId, user_id: granted.id, kind: "money" }).select("client_id"), "give the money grant");
    session.client = plain.client;
    expect(await suggestReply({ conversationId: t.conversationId, channel: "sms" })).toMatchObject({ ok: true, data: { text: REPLY } });
    expect(claude.bodies.at(-1)).toContain("Your invoice for [amount] is due.");
    expect(claude.bodies.at(-1)).not.toContain("1,200.00");
    session.client = granted.client;
    expect(await suggestReply({ conversationId: t.conversationId, channel: "sms" })).toMatchObject({ ok: true, data: { text: REPLY } });
    expect(claude.bodies.at(-1)).toContain("Your invoice for $1,200.00 is due.");
  } finally {
    restore();
  }
});

test("another client's conversation answers as one that does not exist; staff reach only their clients; 10 a minute per member", async () => {
  const mine = await thread("Mine", { ai: false });
  const theirs = await thread("Theirs", { fixture: other });
  const staff = await fx.member("staff");
  const notFound = { ok: false, error: CODE_MESSAGES.CV001 };
  session.client = owner.client;
  const before = aiCalls();
  expect(await suggestReply({ conversationId: theirs.conversationId, channel: "sms" })).toEqual(notFound);
  expect(await suggestReply({ conversationId: 999_999_999, channel: "sms" })).toEqual(notFound);
  session.client = staff.client; // assigned to no client
  expect(await suggestReply({ conversationId: mine.conversationId, channel: "sms" })).toEqual(notFound);
  expect(aiCalls()).toBe(before);

  const member = await fx.member("admin");
  session.client = member.client;
  for (let n = 0; n < 10; n++) expect(await suggestReply({ conversationId: mine.conversationId, channel: "sms" })).toEqual({ ok: false, error: SUGGEST_WORDS.off });
  expect(await suggestReply({ conversationId: mine.conversationId, channel: "sms" })).toEqual({ ok: false, error: SUGGEST_WORDS.busy });
});

// Task AIO-1 Part A (B3, B4): with AI turned off for the client Suggest reply calls nothing and says so; back on, its ledger row
test("with AI turned off Suggest reply calls nothing and says AI is off; back on, the call has its ledger row", async () => {
  const t = await thread("Suggest off");
  session.client = owner.client;
  expect((await owner.client.rpc("ai_switch_set", { p_client_id: t.clientId, p_on: false })).error).toBeNull();
  const before = aiCalls();
  expect(await suggestReply({ conversationId: t.conversationId, channel: "sms" })).toEqual({ ok: false, error: "AI is off for this client. An owner or admin can turn it back on in Settings, AI." });
  expect(aiCalls()).toBe(before);
  expect(ok(await admin.from("ai_runs").select("id").eq("client_id", t.clientId), "read the AI runs")).toEqual([]);
  expect((await owner.client.rpc("ai_switch_set", { p_client_id: t.clientId, p_on: true })).error).toBeNull();
  expect(await suggestReply({ conversationId: t.conversationId, channel: "sms" })).toMatchObject({ ok: true });
  expect(ok(await admin.from("ai_runs").select("door, status").eq("client_id", t.clientId), "read the AI runs")).toEqual([{ door: "suggest", status: "ok" }]);
});

// AIO-1 Part B (B2): a rule saved from an edit (the composer's "Save this as a rule?"): a staff member's waits, an owner's is used; one that
// names a tool is refused; Suggest reply then reads the confirmed one first
test("a rule saved from an edit: staff propose, an admin's is used at once and Suggest reply reads it first; a tool word is refused", async () => {
  const t = await thread("Rules");
  const staff = await fx.member("staff", [t.clientId]);
  const admin_ = await fx.member("admin"); // a member of its own: Suggest reply allows 10 a minute per member
  session.client = staff.client;
  expect(await addAiRule({ clientId: t.clientId, body: "Offer a morning visit first.", fromEdit: true })).toEqual({ ok: true, data: { status: "proposed" } });
  session.client = admin_.client;
  expect(await addAiRule({ clientId: t.clientId, body: "Say the AI can help.", fromEdit: true })).toEqual({ ok: false, error: expect.any(String), fieldErrors: { body: "A rule cannot name AI or a tool, or promise a result. Reword it." } });
  expect(await addAiRule({ clientId: t.clientId, body: "Call it a visit, never an appointment.", fromEdit: true })).toEqual({ ok: true, data: { status: "confirmed" } });
  expect(ok(await admin.from("ai_rules").select("body, status, from_edit, proposed_by").eq("client_id", t.clientId).order("id"), "read the rules")).toEqual([
    { body: "Offer a morning visit first.", status: "proposed", from_edit: true, proposed_by: staff.id },
    { body: "Call it a visit, never an appointment.", status: "confirmed", from_edit: true, proposed_by: admin_.id },
  ]);
  expect(await suggestReply({ conversationId: t.conversationId, channel: "sms" })).toMatchObject({ ok: true });
  const system = (JSON.parse(claude.bodies.at(-1)!) as { system: string }).system;
  expect(system).toContain("- Call it a visit, never an appointment.");
  expect(system).not.toContain("Offer a morning visit first.");
  expect(system.indexOf("Call it a visit")).toBeLessThan(system.indexOf("The input holds"));
});
