// Funding and credit-repair client messages end to end against the local Supabase and the GHL mock (engine Task 72): "Send a status update"
// on a funding deal queues F's status_update (queueClientMessage), and the engine's tick sends it: a text through the client's GoHighLevel
// account to a contact with a deal and SMS consent (gate 2a), else an email; a hold waits for the gate's time; a message that breaks F's
// copy rules becomes F's staff task; a lost send is never sent again. Nothing leaves: GHL_BASE_URL points at the mock, email and Twilio
// texts go to fake senders. The actions run as the signed-in owner (createServerSupabase is that member's client here).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { sendStatusUpdate } from "@/lib/actions/client-messages";
import { confirmGhlA2p, enableGhlTexting } from "@/lib/actions/connections";
import { queueClientMessage } from "@/lib/funding/templates";
import { GHL_MOCK_URL, type MockGhl, startMockGhl } from "../e2e/mock-ghl";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { fakeEmail, fakeSms, tick } from "./engine-fixture";

const admin = localAdmin();
const PHONE = "+12125550177";
let fx: Fixture;
let owner: Member;
let ghl: MockGhl;

const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string, at = new Date()) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(at));
// Ruling EN302: the first time a text may go after `at` in `timeZone`, by the send gate's default day rules (private.sms_open_at: Monday
// to Saturday from 09:00, Sunday from 12:00, until 20:00), as local "YYYY-MM-DD HH:MM". A night that wakes on a Sunday opens at noon.
const local = (at: Date, timeZone: string) =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
function firstOpening(at: Date, timeZone: string): string {
  const now = local(at, timeZone);
  let day = new Date(Date.UTC(Number(now.year), Number(now.month) - 1, Number(now.day)));
  if (Number(now.hour) >= 20) day = new Date(day.getTime() + 86_400_000);
  const start = day.getUTCDay() === 0 ? "12:00" : "09:00";
  return `${day.toISOString().slice(0, 10)} ${start}`;
}
const zone = (open: boolean) => {
  // texts go from 09:00 to 19:59 in the contact's zone (the default sending rules)
  const found = ZONES.find((z) => (open ? hourIn(z) >= 12 && hourIn(z) <= 18 : hourIn(z) < 8 || hourIn(z) >= 21));
  if (!found) throw new Error("no zone fits now");
  return found;
};

// A funding (or credit-repair) client that emails through Gmail and texts through its own GoHighLevel account, its campaign confirmed.
async function fundingClient(label: string, pack = "funding"): Promise<number> {
  const client = await fx.client(`${label.replaceAll(" ", "-")}-${randomUUID().slice(0, 6)}`);
  ok(await admin.from("clients").update({ pack_key: pack }).eq("id", client.id).select("id"), "set the pack");
  session.client = owner.client;
  expect(await enableGhlTexting({ client_id: client.id })).toEqual({ ok: true, data: { client_id: client.id } });
  expect(await confirmGhlA2p({ client_id: client.id, approved: true })).toEqual({ ok: true, data: { approved: true } });
  ok(await admin.from("messaging_settings").update({ email_provider: "gmail" }).eq("client_id", client.id).select("client_id"), "email through Gmail");
  return client.id;
}

// A contact with a deal; SMS consent unless told otherwise.
async function contactWithDeal(clientId: number, { consent = true, firstName = "Ana", timezone = zone(true) } = {}) {
  const contactId = ok(
    await admin.from("contacts").insert({ client_id: clientId, first_name: firstName, phone: PHONE, email: "ana.file@example.test", timezone }).select("id").single(),
    "make a contact",
  ).id;
  if (consent) {
    ok(
      await admin
        .from("consents")
        .insert({ client_id: clientId, contact_id: contactId, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() })
        .select("id"),
      "record consent",
    );
  }
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: `files_${randomUUID().slice(0, 6)}`, name: "Files" }).select("id").single(), "make a pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline, key: "new", name: "New" }).select("id").single(), "make a stage").id;
  const dealId = ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stage, contact_id: contactId, name: "File" }).select("id").single(), "make a deal").id;
  return { contactId, dealId };
}

const queuedOf = async (clientId: number) =>
  ok(await admin.from("client_messages").select("status, reason_code, message_id, task_id, due_at").eq("client_id", clientId).order("id"), "read the client messages");
const messagesOf = async (clientId: number) =>
  ok(await admin.from("messages").select("id, channel, status, provider, body").eq("client_id", clientId).order("id"), "read the messages");
const tasksOf = async (clientId: number) => ok(await admin.from("tasks").select("title, contact_id, opportunity_id").eq("client_id", clientId), "read the tasks");

beforeAll(async () => {
  ghl = await startMockGhl();
  vi.stubEnv("GHL_BASE_URL", GHL_MOCK_URL);
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  ghl.fail.length = 0;
  ghl.calls.length = 0;
  ghl.sent.length = 0;
  ghl.contacts.clear();
});
afterEach(async () => {
  await fx.resetClients();
});
afterAll(async () => {
  await fx?.cleanup();
  await ghl?.close();
  vi.unstubAllEnvs();
});

test("a funding status update goes by text through GHL to a contact with a deal and SMS consent", async () => {
  const c = await fundingClient("Funding text");
  const { dealId } = await contactWithDeal(c);
  const email = fakeEmail();
  expect(await sendStatusUpdate({ opportunity_id: dealId })).toEqual({ ok: true, data: { queued: true } });
  expect(await tasksOf(c)).toEqual([]); // no task while it can go

  await tick({ providers: { email: email.sender } });
  expect(ghl.sent).toHaveLength(1);
  expect(ghl.sent[0]!.message).toContain("Hi Ana, Funding-text");
  expect(ghl.sent[0]!.message).toContain("has an update on your file. Reply to this message or call us to go over it.");
  expect(email.sent).toEqual([]);
  const [message] = await messagesOf(c);
  expect(message).toMatchObject({ channel: "sms", status: "sent", provider: "ghl" });
  expect(await queuedOf(c)).toEqual([expect.objectContaining({ status: "sent", message_id: message!.id, task_id: null })]);
  // the deal's timeline shows it
  const lines = ok(await admin.from("activities").select("type, body").eq("client_id", c).eq("opportunity_id", dealId), "read the deal's timeline");
  expect(lines).toEqual([{ type: "sms", body: { message_id: message!.id } }]);

  await tick({ providers: { email: email.sender } });
  expect(ghl.sent).toHaveLength(1); // sent once
});

test("the same message to a contact without SMS consent goes by email", async () => {
  const c = await fundingClient("Funding email");
  const { dealId } = await contactWithDeal(c, { consent: false });
  const email = fakeEmail();
  expect(await sendStatusUpdate({ opportunity_id: dealId })).toEqual({ ok: true, data: { queued: true } });
  await tick({ providers: { email: email.sender } });
  expect(ghl.sent).toEqual([]);
  expect(email.sent).toEqual([{ to: "ana.file@example.test", subject: "An update on your file", body: expect.stringContaining("Hi Ana,") }]);
  expect((await queuedOf(c))[0]).toMatchObject({ status: "sent" });
  expect((await messagesOf(c)).map((m) => [m.channel, m.status])).toEqual([["email", "sent"]]);
});

// Task F1-1 (funding spec §9): every funding email ends with the broker profile's footer; with no address it still goes, without the line,
// and the owners get one alert a day
test("a funding email ends with the footer from the broker profile, in the email and its stored copy", async () => {
  const c = await fundingClient("Funding footer");
  ok(
    await admin.from("broker_profiles").insert({ client_id: c, legal_name: "Trifecta Funding LLC", address: "100 Example St, Orlando, FL 32801", phone: "+14075550100" }).select("id"),
    "save the broker profile",
  );
  const { dealId } = await contactWithDeal(c, { consent: false });
  const email = fakeEmail();
  expect(await sendStatusUpdate({ opportunity_id: dealId })).toEqual({ ok: true, data: { queued: true } });
  await tick({ providers: { email: email.sender } });
  const footer = "Trifecta Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0100";
  expect(email.sent).toHaveLength(1);
  expect(email.sent[0]!.body.endsWith(`go over it.\n\n${footer}`)).toBe(true);
  expect((await messagesOf(c))[0]!.body?.endsWith(footer)).toBe(true);
  expect(email.sent[0]!.body.split(footer)).toHaveLength(2); // Ruling EN650: once, though sendOneOff adds it (the client message adds none)
  expect(ok(await admin.from("notifications").select("id").eq("client_id", c), "read the alerts")).toEqual([]);
});

test("with no address on the broker profile the email still goes, and the owners get one alert a day", async () => {
  const c = await fundingClient("Funding no address");
  const { dealId } = await contactWithDeal(c, { consent: false });
  const email = fakeEmail();
  for (let i = 0; i < 2; i++) {
    expect(await sendStatusUpdate({ opportunity_id: dealId })).toEqual({ ok: true, data: { queued: true } });
    await tick({ providers: { email: email.sender } });
  }
  expect(email.sent.map((m) => m.body)).toEqual([
    expect.stringMatching(/go over it\.$/),
    expect.stringMatching(/go over it\.$/),
  ]);
  const alerts = ok(await admin.from("notifications").select("user_id, text, link, repeats").eq("client_id", c), "read the alerts");
  expect(alerts).toEqual([{ user_id: owner.id, text: "Add the business address in Broker profile: funding emails go without it.", link: `/clients/${c}/funding/profile`, repeats: 1 }]);
});

test("a credit-repair client set to Twilio texts nothing and emails instead", async () => {
  const c = await fundingClient("Credit text", "credit-repair");
  ok(await admin.from("messaging_settings").update({ sms_provider: "twilio", a2p_status: "approved", a2p_provider: "twilio" }).eq("client_id", c).select("client_id"), "text through Twilio");
  const { contactId, dealId } = await contactWithDeal(c);
  const [sms, email] = [fakeSms(), fakeEmail()];
  await queueClientMessage(owner.client as never, { client_id: c, contact_id: contactId, opportunity_id: dealId, template: "status_update", values: {}, due_at: new Date().toISOString(), assignee_user_id: owner.id });
  await tick({ providers: { sms: sms.sender, email: email.sender } });
  expect(sms.sent).toEqual([]);
  expect(ghl.sent).toEqual([]);
  expect(email.sent).toHaveLength(1);
  expect((await queuedOf(c))[0]).toMatchObject({ status: "sent" });
});

test("a message naming AI or the CRM becomes a staff task and nothing is sent", async () => {
  const c = await fundingClient("Funding claim");
  const { contactId, dealId } = await contactWithDeal(c);
  const email = fakeEmail();
  // words a member typed into a row (the seam refuses them; a row written another way is checked again before anything goes). Task F1-2b: a
  // {link} template (a stip) is no longer queued here at all (the table's FN003 check), so the typed words sit in a reminder's {when}
  ok(
    await admin
      .from("client_messages")
      .insert({ client_id: c, contact_id: contactId, opportunity_id: dealId, template: "appointment_reminder", content_class: "appointment", values: { when: "Your ChatGPT summary" },
                fallback_title: "Send the client: One more item", assignee_user_id: owner.id, due_at: new Date().toISOString() })
      .select("id"),
    "queue a message",
  );
  await tick({ providers: { email: email.sender } });
  expect(ghl.sent).toEqual([]);
  expect(email.sent).toEqual([]);
  expect(await messagesOf(c)).toEqual([]);
  expect(await queuedOf(c)).toEqual([expect.objectContaining({ status: "task", reason_code: "CLIENT_COPY_CLAIM", task_id: expect.any(Number) })]);
  expect(await tasksOf(c)).toEqual([{ title: "Send the client: One more item", contact_id: contactId, opportunity_id: dealId }]);
});

// EN302: the expected opening is the gate's own day rule, so the test passes on every day of the week; the clock is the database's (no
// fixed clock), so the rule is pinned here on a fixed date for each weekday
test("the first opening follows the gate's day rules on every day of the week", () => {
  // Monday 2026-10-12 to Sunday 2026-10-18, 21:30 and 05:00 in Chicago
  const at = (day: number, time: string) => new Date(`2026-10-${String(day).padStart(2, "0")}T${time}:00-05:00`);
  const late = [12, 13, 14, 15, 16, 17, 18].map((d) => firstOpening(at(d, "21:30"), "America/Chicago"));
  expect(late).toEqual(["2026-10-13 09:00", "2026-10-14 09:00", "2026-10-15 09:00", "2026-10-16 09:00", "2026-10-17 09:00", "2026-10-18 12:00", "2026-10-19 09:00"]);
  const early = [12, 13, 14, 15, 16, 17, 18].map((d) => firstOpening(at(d, "05:00"), "America/Chicago"));
  expect(early).toEqual(["2026-10-12 09:00", "2026-10-13 09:00", "2026-10-14 09:00", "2026-10-15 09:00", "2026-10-16 09:00", "2026-10-17 09:00", "2026-10-18 12:00"]);
});

test("a text due at 21:00 local waits for the next opening (09:00, or 12:00 on a Sunday)", async () => {
  const c = await fundingClient("Funding quiet");
  const timezone = zone(false);
  const { dealId } = await contactWithDeal(c, { timezone });
  const email = fakeEmail();
  expect(await sendStatusUpdate({ opportunity_id: dealId })).toEqual({ ok: true, data: { queued: true } });
  await tick({ providers: { email: email.sender } });
  expect(ghl.sent).toEqual([]);
  expect(email.sent).toEqual([]); // held, not sent another way
  const [row] = await queuedOf(c);
  expect(row).toMatchObject({ status: "queued", reason_code: "QUIET_HOURS" });
  const until = new Date(row!.due_at);
  expect(until.getTime()).toBeGreaterThan(Date.now());
  const shown = local(until, timezone);
  expect(`${shown.year}-${shown.month}-${shown.day} ${shown.hour}:${shown.minute}`).toBe(firstOpening(new Date(), timezone)); // 12:00 when it wakes on a Sunday (EN302)
  await tick({ providers: { email: email.sender } });
  expect(ghl.sent).toEqual([]); // not due again before then
});

test("a lost send is never re-sent", async () => {
  const c = await fundingClient("Funding lost");
  const { dealId } = await contactWithDeal(c);
  const email = fakeEmail();
  expect(await sendStatusUpdate({ opportunity_id: dealId })).toEqual({ ok: true, data: { queued: true } });
  ghl.fail.push({ match: /^POST \/conversations\/messages$/, status: "drop" });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await tick({ providers: { email: email.sender } });
  await tick({ providers: { email: email.sender } });
  log.mockRestore();
  expect(ghl.calls.filter((call) => call.method === "POST" && call.path === "/conversations/messages")).toHaveLength(1);
  expect(email.sent).toEqual([]);
  const [lost] = await messagesOf(c);
  expect([lost!.channel, lost!.status]).toEqual(["sms", "unknown"]);
  expect(await queuedOf(c)).toEqual([expect.objectContaining({ status: "sent", reason_code: "SEND_UNKNOWN", message_id: lost!.id })]); // review m2
  expect(await tasksOf(c)).toEqual([]);
});

test("a contact named Claude gets the status update", async () => {
  const c = await fundingClient("Funding Claude");
  const { dealId } = await contactWithDeal(c, { firstName: "Claude" });
  expect(await sendStatusUpdate({ opportunity_id: dealId })).toEqual({ ok: true, data: { queued: true } });
  await tick({ providers: { email: fakeEmail().sender } });
  expect(ghl.sent).toHaveLength(1);
  expect(ghl.sent[0]!.message).toContain("Hi Claude,");
  expect((await queuedOf(c))[0]).toMatchObject({ status: "sent" });
});

test("a status update is for funding deals with a contact", async () => {
  const c = await fx.client(`Plain-${randomUUID().slice(0, 6)}`);
  const { dealId } = await contactWithDeal(c.id);
  session.client = owner.client;
  expect(await sendStatusUpdate({ opportunity_id: dealId })).toEqual({ ok: false, error: "Status updates are for deals of clients on the funding pack." });
  expect(await queuedOf(c.id)).toEqual([]);
});

test("a second status update while one waits is refused in words (review m5)", async () => {
  const c = await fundingClient("Funding twice");
  const { dealId } = await contactWithDeal(c, { timezone: zone(false) }); // quiet hours: the first one waits
  expect(await sendStatusUpdate({ opportunity_id: dealId })).toEqual({ ok: true, data: { queued: true } });
  await tick({ providers: { email: fakeEmail().sender } });
  expect((await queuedOf(c))[0]).toMatchObject({ status: "queued", reason_code: "QUIET_HOURS" });
  expect(await sendStatusUpdate({ opportunity_id: dealId })).toEqual({ ok: false, error: "A status update is already waiting to go." });
  expect(await queuedOf(c)).toHaveLength(1);
});
