// Send later end to end against the local Supabase and the Twilio mock (Task R4a-2): the owner schedules a text from one of the client's
// numbers with the composer's action (scheduleMessage, the member's own session), the time comes, and the engine's drain sends it once
// through the same one-off send as the composer's Send, keeping who scheduled it (sent_by) and the number; two drains at once send it once.
// A text the provider refuses records the provider's code on the row and on its message. Nothing reaches Twilio: TWILIO_BASE_URL points at
// the mock for the whole file.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // the composer's page refresh; no page here

import { CODE_MESSAGES } from "@/lib/actions/common";
import { attachTwilioNumbers, connectTwilio } from "@/lib/actions/connections";
import { recordConsent } from "@/lib/actions/consents";
import { scheduleMessage, sendContactMessage } from "@/lib/actions/messages";
import { drainScheduled } from "@/lib/conversations/drain";
import { deliveryWords, scheduledWords } from "@/lib/conversations/status";
import { isoToWallClock } from "@/lib/time";
import { asOwnAgency, Fixture, localAdmin, type Member, ok } from "./db";
import { type MockAccount, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const PHONE = "+12125550188";
let fx: Fixture;
let owner: Member;
let twilio: TwilioMock;

// a zone where texts may go now (the default sending rules: 09:00 to 19:59), from a list whose neighbours are at most 4 hours apart
const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
const openZone = () => {
  const zone = ZONES.find((z) => hourIn(z) >= 12 && hourIn(z) <= 18);
  if (!zone) throw new Error("no zone is open now");
  return zone;
};

// A client texting through its own Twilio account with one number on its service, A2P approved; a contact who agreed to texts and has a
// conversation (their text in).
async function texting(name: string, pack: string | null = null): Promise<{ clientId: number; contactId: number; account: MockAccount; number: string }> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, pack_key: pack }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(1000 + Math.random() * 9000))}`);
  session.client = owner.client;
  expect(await connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token })).toEqual({ ok: true, data: { client_id: clientId } });
  expect(await attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] })).toMatchObject({ ok: true });
  ok(await admin.from("messaging_settings").update({ a2p_status: "approved", a2p_provider: "twilio" }).eq("client_id", clientId).select("client_id"), "approve A2P");
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", phone: PHONE, timezone: openZone() }).select("id").single(), "make a contact").id;
  ok(
    await admin
      .from("consents")
      .insert({ client_id: clientId, contact_id: contactId, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() })
      .select("id"),
    "record consent",
  );
  ok(await admin.from("messages").insert({ client_id: clientId, contact_id: contactId, channel: "sms", direction: "in", status: "received", provider: "twilio", provider_id: `SM${randomUUID().replaceAll("-", "")}`, body: "Can you come Friday?" }).select("id"), "their text");
  return { clientId, contactId, account, number: number.phone_number };
}

// Schedules a text two minutes ahead in the client's zone, then makes it due (the time "comes").
async function scheduleDue(clientId: number, contactId: number, from: string, body: string): Promise<number> {
  const { timezone } = ok(await admin.from("clients").select("timezone").eq("id", clientId).single(), "read the zone");
  session.client = owner.client;
  const result = await scheduleMessage({ contact_id: contactId, channel: "sms", subject: "", body, from, at: isoToWallClock(new Date(Date.now() + 120_000).toISOString(), timezone) });
  if (!result.ok || !("id" in result.data)) throw new Error(`not scheduled: ${JSON.stringify(result)}`);
  ok(await admin.from("scheduled_messages").update({ send_at: new Date(Date.now() - 1_000).toISOString() }).eq("id", result.data.id).select("id"), "make it due");
  return result.data.id;
}
const drain = () => drainScheduled(admin, { providers: {}, deadline: Date.now() + 20_000, log: console });
const sendsOf = (account: MockAccount) => twilio.requests.filter((r) => r.method === "POST" && r.account === account.sid && /\/Messages\.json$/.test(r.path));

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  twilio = await startTwilioMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
});
beforeEach(() => {
  twilio.failSend = [];
});
afterEach(async () => {
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await twilio.close();
  vi.unstubAllEnvs();
});

test("a scheduled text goes once, from the chosen number, as the member who scheduled it; two drains at once send it once", async () => {
  const { clientId, contactId, account, number } = await texting("Send later");
  const id = await scheduleDue(clientId, contactId, number, "See you Friday, {{contact.first_name}}.");

  const [first, second] = await Promise.all([drain(), drain()]);
  expect(first + second).toBe(1);
  expect(sendsOf(account)).toHaveLength(1);
  expect(account.messages).toHaveLength(1);
  expect(account.messages[0]).toMatchObject({ to: PHONE, from: number });
  expect(account.messages[0]!.body).toContain("See you Friday, Ana.");

  const row = ok(await admin.from("scheduled_messages").select("status, error_code, sent_message_id, locked_until").eq("id", id).single(), "read the row");
  const message = ok(await admin.from("messages").select("id, status, sent_by, client_number, request_id").eq("client_id", clientId).eq("direction", "out").single(), "read the message");
  expect(row).toEqual({ status: "sent", error_code: null, sent_message_id: message.id, locked_until: null });
  expect(message).toMatchObject({ status: "sent", sent_by: owner.id, client_number: number });
  // the conversation's preview moved only now that it went
  const conversation = ok(await admin.from("conversations").select("last_direction, preview").eq("contact_id", contactId).single(), "read the conversation");
  expect(conversation.last_direction).toBe("out");
  expect(conversation.preview).toContain("See you Friday, Ana.");

  // later drains find nothing more to send
  expect(await drain()).toBe(0);
  expect(sendsOf(account)).toHaveLength(1);
});

// AIO-1 Part B fix round 2 (EN1016, security F2), narrowed in fix 2b: on our own funding client a row the money mask protects (amounts_kept)
// goes only to the address it was scheduled for; once the contact's phone changed it fails RECIPIENT_CHANGED and nothing goes. Any other
// client's figures go to the contact's number now, as before Part B.
test("Send later: on our funding client a figure never goes to a number the contact got after it was scheduled", async () => {
  const { clientId, contactId, account, number } = await texting("Send later moved", "funding");
  const { id: conversationId } = ok(await admin.from("conversations").select("id").eq("contact_id", contactId).single(), "find the conversation");
  // straight in (a funding text with a figure is refused when it is scheduled now; a row made before, or an email, holds one): flagged as stored
  const restore = asOwnAgency(fx.agencyId);
  let figure: number;
  try {
    figure = ok(
      await admin
        .from("scheduled_messages")
        .insert({ client_id: clientId, conversation_id: conversationId, contact_id: contactId, channel: "sms", from_number: number, body: "Your payment of $45.00 cleared.", send_at: new Date(Date.now() - 1_000).toISOString(), created_by: owner.id })
        .select("id, amounts_kept, recipient")
        .single(),
      "store the scheduled text",
    ).id;
  } finally {
    restore();
  }
  expect(ok(await admin.from("scheduled_messages").select("amounts_kept, recipient").eq("id", figure).single(), "read it")).toEqual({ amounts_kept: true, recipient: PHONE });
  ok(await admin.from("contacts").update({ phone: "+12125550199" }).eq("id", contactId).select("id"), "change the contact's phone");
  expect(await drain()).toBe(0);
  expect(sendsOf(account)).toHaveLength(0);
  const row = ok(await admin.from("scheduled_messages").select("send_at, status, error_code").eq("id", figure).single(), "read the row");
  expect([row.status, row.error_code]).toEqual(["failed", "RECIPIENT_CHANGED"]);
  expect(scheduledWords(row, new Date(), "America/Chicago")).toBe("Failed: the contact's address changed since this was scheduled; schedule it again");
});

test("Send later: another client's figure goes to the contact's number now, as before Part B (fix 2b)", async () => {
  const { clientId, contactId, account, number } = await texting("Send later moved hvac", "hvac");
  await scheduleDue(clientId, contactId, number, "Your invoice for $89.00 is due, {{contact.first_name}}.");
  ok(await admin.from("contacts").update({ phone: "+12125550199" }).eq("id", contactId).select("id"), "change the contact's phone");
  expect(await drain()).toBe(1);
  expect(account.messages.map((m) => [m.to, m.body.includes("Your invoice for $89.00 is due, Ana.")])).toEqual([["+12125550199", true]]);
});

// F2-N fix round 1 (Ruling EN968; Renan: "Yes i should be able to text call anyone i want"): a person's own text on a funding account goes
// through its Twilio, now and by Send later, to anyone who agreed to texts (Ana has no deal); one that reads as an offer is refused in words
// and nothing goes; to a contact with no text consent the refusal says so (consent: the composer's "They agreed to texts"), and once the
// consent is recorded through the existing path it goes
test("a funding account's own texts go through Twilio, now and later; an offer is refused; a missing consent is recorded, then it goes", async () => {
  const { clientId, contactId, account, number } = await texting("Funding typed", "funding");
  const text = (contact: number, body: string) => sendContactMessage({ contact_id: contact, channel: "sms", subject: "", body, from: number, request_id: randomUUID() });
  session.client = owner.client;
  expect(await text(contactId, "Got your statements, thanks")).toMatchObject({ ok: true });
  expect(account.messages.map((m) => m.body)).toEqual([expect.stringContaining("Got your statements, thanks")]);
  // fix round 2 (re-review M3): the refusal names what tripped it, the first match in the text
  expect(await text(contactId, "Your offer: $50,000 at a 1.35 factor")).toEqual({ ok: false, error: 'Send offers and amounts by email, not text. (It mentions "offer".)' });
  expect(account.messages).toHaveLength(1);
  // fix round 2 (re-review M6): Send later refuses an offer text when it is scheduled, in the same words, so it never fails later
  const { timezone } = ok(await admin.from("clients").select("timezone").eq("id", clientId).single(), "read the zone");
  const at = isoToWallClock(new Date(Date.now() + 120_000).toISOString(), timezone);
  expect(await scheduleMessage({ contact_id: contactId, channel: "sms", subject: "", body: "You qualify for 50 thousand", from: number, at })).toEqual({
    ok: false,
    error: expect.any(String),
    fieldErrors: { body: 'Send offers and amounts by email, not text. (It mentions "qualify".)' },
  });
  expect(ok(await admin.from("scheduled_messages").select("id").eq("client_id", clientId), "the scheduled rows")).toEqual([]);
  const later = await scheduleDue(clientId, contactId, number, "Can you send the June statement?");
  await drain();
  expect(ok(await admin.from("scheduled_messages").select("status").eq("id", later).single(), "read the row").status).toBe("sent");
  expect(account.messages).toHaveLength(2);

  const bea = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Bea", phone: "+12125550189", timezone: openZone() }).select("id").single(), "add Bea").id;
  session.client = owner.client;
  expect(await text(bea, "Thanks!")).toEqual({ ok: false, error: "This contact has not agreed to texts.", consent: true });
  expect(await recordConsent(bea, "sms", "transactional", "granted", "staff")).toMatchObject({ ok: true });
  expect(await text(bea, "Thanks!")).toMatchObject({ ok: true });
  expect(account.messages).toHaveLength(3);
});

test("a text the provider refuses records the provider's code, on the row and on its message", async () => {
  const { clientId, contactId, account, number } = await texting("Send later refused");
  const id = await scheduleDue(clientId, contactId, number, "Your visit is on Friday.");
  twilio.failSend = [{ status: 400, body: { code: 21211, message: "The 'To' number is not a valid phone number.", status: 400 } }];
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  expect(await drain()).toBe(0);
  logged.mockRestore();
  const message = ok(await admin.from("messages").select("id, status, error_code").eq("client_id", clientId).eq("direction", "out").single(), "read the message");
  expect(message).toMatchObject({ status: "failed", error_code: "TWILIO_21211" });
  expect(ok(await admin.from("scheduled_messages").select("status, error_code, sent_message_id").eq("id", id).single(), "read the row")).toEqual({
    status: "failed",
    error_code: "TWILIO_21211",
    sent_message_id: message.id,
  });
  expect(account.messages).toHaveLength(0);
  expect(await drain()).toBe(0); // never tried again
  expect(sendsOf(account)).toHaveLength(1);
});

// Fix round 1, EN279 and M2: a CC or BCC address that is a contact's follows that contact's email Do not disturb and opt-out, refused by
// name at Send now and at Send later; any other address goes, and the sent message keeps who it was copied to.
test("an email's copies: a contact's opt-out is refused by name; another address goes and is kept on the message", async () => {
  const { clientId, contactId } = await texting("Send later copies");
  ok(await admin.from("contacts").update({ email: "ana.copies@example.test" }).eq("id", contactId).select("id"), "give Ana an email");
  ok(await admin.from("messaging_settings").update({ email_provider: "resend" }).eq("client_id", clientId).select("client_id"), "email through Resend");
  const bea = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Bea", email: "bea.copies@example.test" }).select("id").single(), "add Bea").id;
  ok(await admin.from("contact_dnd").insert({ client_id: clientId, contact_id: bea, channel: "email", source: "manual" }).select("id"), "Bea: Do not disturb on email");
  const { timezone } = ok(await admin.from("clients").select("timezone").eq("id", clientId).single(), "read the zone");
  const at = isoToWallClock(new Date(Date.now() + 120_000).toISOString(), timezone);
  const refusedWords = "A copy goes to a contact with Do not disturb on for email: bea.copies@example.test. Take it out of CC and BCC.";
  session.client = owner.client;

  expect(await scheduleMessage({ contact_id: contactId, channel: "email", subject: "Visit", body: "See you Friday.", cc: "bea.copies@example.test", at })).toMatchObject({
    ok: false,
    fieldErrors: { cc: refusedWords },
  });
  // fix round 4, R5: an address in BCC is refused under BCC, not CC
  const inBcc = await scheduleMessage({ contact_id: contactId, channel: "email", subject: "Visit", body: "See you Friday.", cc: "boss@else.example.test", bcc: "BEA.copies@example.test", at });
  expect(inBcc).toMatchObject({ ok: false, fieldErrors: { bcc: refusedWords.replace("bea.copies", "BEA.copies") } });
  expect(inBcc.ok === false && inBcc.fieldErrors?.cc).toBeFalsy();
  expect(await sendContactMessage({ contact_id: contactId, channel: "email", subject: "Visit", body: "See you Friday.", bcc: "bea.copies@example.test", request_id: randomUUID() })).toEqual({
    ok: false,
    error: refusedWords,
  });
  expect(await admin.from("messages").select("id").eq("client_id", clientId).eq("direction", "out")).toMatchObject({ data: [] });

  const result = await scheduleMessage({ contact_id: contactId, channel: "email", subject: "Visit", body: "See you Friday.", cc: "boss@else.example.test", bcc: "files@else.example.test", at });
  if (!result.ok || !("id" in result.data)) throw new Error(`not scheduled: ${JSON.stringify(result)}`);
  ok(await admin.from("scheduled_messages").update({ send_at: new Date(Date.now() - 1_000).toISOString() }).eq("id", result.data.id).select("id"), "make it due");
  const sent: { to: string; cc?: string[]; bcc?: string[] }[] = [];
  const email = { send: async (input: { to: string; cc?: string[]; bcc?: string[] }) => (sent.push({ to: input.to, cc: input.cc, bcc: input.bcc }), { providerId: `fake-${randomUUID()}` }) };
  expect(await drainScheduled(admin, { providers: { email }, deadline: Date.now() + 20_000, log: console })).toBe(1);
  expect(sent).toEqual([{ to: "ana.copies@example.test", cc: ["boss@else.example.test"], bcc: ["files@else.example.test"] }]);
  expect(ok(await admin.from("messages").select("status, cc, bcc").eq("client_id", clientId).eq("direction", "out").single(), "read the message")).toEqual({
    status: "sent",
    cc: ["boss@else.example.test"],
    bcc: ["files@else.example.test"],
  });
});

// Fix round 2, Ruling EN283: a demo agency's sends, Send now and Send later alike, go through every gate and then reach no provider: each is
// recorded "Demo: not sent" (status demo), the same path the engine's tick takes for a demo client.
test("a demo agency's Send now and Send later call no provider and record Demo: not sent", async () => {
  const { clientId, contactId, account, number } = await texting("Send later demo");
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "make the agency a demo");
  try {
    session.client = owner.client;
    expect(await sendContactMessage({ contact_id: contactId, channel: "sms", subject: "", body: "Demo now.", from: number, request_id: randomUUID() })).toEqual({
      ok: true,
      data: { message_id: expect.any(Number), status: "demo" },
    });
    const id = await scheduleDue(clientId, contactId, number, "Demo later.");
    const asked: string[] = [];
    const sms = { send: async ({ body }: { body: string }) => (asked.push(body), { providerId: `fake-${randomUUID()}` }) };
    expect(await drainScheduled(admin, { providers: { sms }, deadline: Date.now() + 20_000, log: console })).toBe(1);
    expect(asked).toEqual([]); // no sender was called
    expect(sendsOf(account)).toHaveLength(0); // nothing reached Twilio
    const sent = ok(await admin.from("messages").select("id, status, error_code, provider_id, body").eq("client_id", clientId).eq("direction", "out").order("id"), "read the messages");
    expect(sent.map((m) => [m.status, m.provider_id, deliveryWords({ direction: "out", status: m.status, error_code: m.error_code })])).toEqual([
      ["demo", null, "Demo: not sent"],
      ["demo", null, "Demo: not sent"],
    ]);
    expect(ok(await admin.from("scheduled_messages").select("status, sent_message_id").eq("id", id).single(), "read the row")).toEqual({ status: "sent", sent_message_id: sent[1]!.id });
  } finally {
    ok(await admin.from("agencies").update({ is_demo: false }).eq("id", fx.agencyId).select("id"), "the agency is no demo again");
  }
});

// Fix round 4, R1 (M4): a time more than a year out is refused under the date field before the database is asked; the database's own CV003
// (a time it refuses) is shown there too, never as a form alert.
test("Send later past a year is refused on the date field, and so is the database's CV003", async () => {
  const { clientId, contactId, number } = await texting("Send later a year");
  const { timezone } = ok(await admin.from("clients").select("timezone").eq("id", clientId).single(), "read the zone");
  const asked: string[] = [];
  // the member's own session, with scheduled_message_add counted, or answered CV003 when `refuse` is on
  let refuse = false;
  const member = owner.client;
  session.client = new Proxy(member, {
    get(target, key, receiver) {
      if (key !== "rpc") return Reflect.get(target, key, receiver);
      return (name: string, args: unknown) => {
        if (name === "scheduled_message_add") {
          asked.push(name);
          if (refuse) return Promise.resolve({ data: null, error: { code: "CV003", message: "send_at is not in the next year" } });
        }
        return (target.rpc as (n: string, a: unknown) => unknown)(name, args);
      };
    },
  });
  const thirteenMonths = isoToWallClock(new Date(Date.now() + 395 * 86_400_000).toISOString(), timezone);
  expect(await scheduleMessage({ contact_id: contactId, channel: "sms", subject: "", body: "Next year.", from: number, at: thirteenMonths })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { at: CODE_MESSAGES.CV003 },
  });
  expect(asked).toEqual([]); // refused before the database was asked

  refuse = true;
  const soon = isoToWallClock(new Date(Date.now() + 120_000).toISOString(), timezone);
  expect(await scheduleMessage({ contact_id: contactId, channel: "sms", subject: "", body: "Soon.", from: number, at: soon })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { at: CODE_MESSAGES.CV003 },
  });
  expect(asked).toEqual(["scheduled_message_add"]);
});
