// Task DS-9 (C541, Ruling EN843): a typed demo client (one with a demo prospect) calls and messages no one, for every role, even when the
// page is bypassed. Every send and call action refuses it first in the same words (refuseDemo, as the member: client_is_demo), so nothing is
// made or sent; a send that comes through no action (the engine's, Auto-pilot's) meets the send gate's own block (DEMO_CLIENT). A plain
// client's sends still go. Against the local Supabase as signed-in members; a fake text sender (no email sender) and a fake payment provider
// only, so nothing leaves.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
const fakes = vi.hoisted(() => ({ sms: null as unknown, registry: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("@/lib/connectors/sms", async (original) => ({ ...(await original<object>()), smsSenderFor: () => fakes.sms }));
vi.mock("@/lib/connectors/email", async (original) => ({ ...(await original<object>()), emailSenderFor: () => null }));
vi.mock("@/lib/payments/provider", async (original) => {
  const real = await original<typeof import("@/lib/payments/provider")>();
  return { ...real, paymentRegistry: { forClient: (...args: Parameters<typeof real.paymentRegistry.forClient>) => ((fakes.registry as typeof real.paymentRegistry | null) ?? real.paymentRegistry).forClient(...args) } };
});

import { sendDepositLink, sendOnceLink } from "@/lib/actions/calendars";
import { startCall } from "@/lib/actions/calls";
import { scheduleMessage, sendContactMessage } from "@/lib/actions/messages";
import { requestPayment, sendEstimate, sendInvoice } from "@/lib/actions/payments";
import { sendForSignature, sendFromTemplate, startBulkSend } from "@/lib/actions/signing";
import { startWinbackAction } from "@/lib/actions/winback";
import { oneOffWords, readRecipient, sendOneOff } from "@/lib/automation/one-off";
import { DEMO_WORDS } from "@/lib/demo/words";
import type { PaymentProvider, PaymentRegistry } from "@/lib/payments/provider";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { fakeSms } from "./engine-fixture";

const admin = localAdmin();
const REFUSED = "This is a typed demo client, so no calls or messages go out.";
let fx: Fixture;

// a zone where it is now between 12:00 and 18:59, so quiet hours never hold a text
const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
function openZone(): string {
  const hour = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const zone = ZONES.find((z) => hour(z) >= 12 && hour(z) <= 18);
  if (!zone) throw new Error("no zone is between 12:00 and 18:59 now");
  return zone;
}

// A client that texts through Twilio (approved) and emails through Gmail, with one contact who agreed to texts; `demo`: a demo prospect's
// (only definers write demo_prospects: the superuser stands in for DS-4's Save)
async function client(name: string, demo: boolean): Promise<{ id: number; contact: number }> {
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}` }).select("id").single(), "make a client").id;
  ok(
    await admin.from("messaging_settings").insert({ client_id: id, sms_provider: "twilio", a2p_status: "approved", a2p_provider: "twilio", email_provider: "gmail" }).select("client_id"),
    "set the senders",
  );
  const contact = ok(await admin.from("contacts").insert({ client_id: id, first_name: "Dana", phone: "+16105550142", email: "dana.ds9@example.test", timezone: openZone() }).select("id").single(), "make a contact").id;
  ok(
    await admin.from("consents").insert({ client_id: id, contact_id: contact, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() }).select("id"),
    "record consent",
  );
  if (demo) superuserExec(`insert into public.demo_prospects (agency_id, client_id, business_name, trade) values (${fx.agencyId}, ${id}, 'Comfort Air', 'hvac')`);
  return { id, contact };
}

// a provider that makes a link for each request and counts them
function fakePayments() {
  const calls: string[] = [];
  const provider: PaymentProvider = {
    key: "stripe",
    async createLink(_ctx, _input, key) {
      calls.push(key);
      return { providerInvoiceId: `plink_${randomUUID().slice(0, 8)}`, url: `https://pay.example.test/${calls.length}` };
    },
    async parseWebhook() {
      return null;
    },
  };
  const registry: PaymentRegistry = { forClient: async () => provider };
  return { calls, registry };
}

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const count = async (table: "messages" | "calls" | "signing_requests" | "scheduled_messages" | "vault_documents" | "booking_payments", clientId: number) =>
  (await admin.from(table).select("client_id", { count: "exact", head: true }).eq("client_id", clientId)).count;

beforeAll(async () => {
  fx = await Fixture.create(admin);
});
afterEach(async () => {
  fakes.sms = fakes.registry = null;
  await fx.resetClients();
});
afterAll(async () => {
  await fx?.cleanup();
});

test("the refusal names the demo, no vendor and no promise", () => {
  expect(DEMO_WORDS.refused).toBe(REFUSED);
});

// DS-9 fix round 1 (EN846 I2): a calendar whose page books (personal, one member), so Send a one-time link would make its link
function bookingCalendar(clientId: number, ownerId: string): number {
  superuserExec(`do $$ declare wk bigint; begin
    insert into public.availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${ownerId}', 'Week', 'America/New_York') returning id into wk;
    insert into public.calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind)
    values (${clientId}, 'Visits', 'visits', 'personal', '${ownerId}', 60, 60, 0, 60, 'phone');
    insert into public.calendar_members (client_id, calendar_id, user_id, schedule_id) select k.client_id, k.id, '${ownerId}', wk from public.calendars k where k.client_id = ${clientId};
  end $$`);
  return (superuserQuery(`select id from public.calendars where client_id = ${clientId}`) as { id: number }[])[0]!.id;
}

test("the owner, an admin and a staff member on a demo client: every send and call is refused in the same words, and nothing is made or sent", async () => {
  const demo = await client("DS-9 demo", true);
  const invoice = ok(await admin.from("invoices").insert({ client_id: demo.id, contact_id: demo.contact, provider: "manual", kind: "invoice", status: "draft", total_cents: 9_000, description: "Diagnostic visit" }).select("id").single(), "an invoice").id;
  const estimate = ok(await admin.from("invoices").insert({ client_id: demo.id, contact_id: demo.contact, provider: "manual", kind: "estimate", status: "draft", total_cents: 9_000, description: "AC tune-up" }).select("id").single(), "an estimate").id;
  // no sender is connected, so a call or send that got past its refusal would fail in other words; the payment provider counts its links
  const payments = fakePayments();
  fakes.registry = payments.registry;
  const people = { owner: await fx.member("owner"), admin: await fx.member("admin"), staff: await fx.member("staff", [demo.id]) };
  const calendar = bookingCalendar(demo.id, people.owner.id);
  const visit = ok(await admin.from("appointments").insert({ client_id: demo.id, contact_id: demo.contact, title: "Diagnostic visit", starts_at: new Date(Date.now() + 86_400_000).toISOString(), ends_at: new Date(Date.now() + 90_000_000).toISOString() }).select("id, status").single(), "a visit");

  for (const [role, member] of Object.entries(people)) {
    const tries = await as(member, async () => ({
      call: await startCall({ clientId: demo.id, contactId: demo.contact }),
      browserCall: await startCall({ clientId: demo.id, contactId: demo.contact, way: "browser" }),
      message: await sendContactMessage({ contact_id: demo.contact, channel: "sms", subject: "", body: "Hi Dana", request_id: randomUUID() }),
      email: await sendContactMessage({ contact_id: demo.contact, channel: "email", subject: "Your visit", body: "Hi Dana", request_id: randomUUID() }),
      later: await scheduleMessage({ contact_id: demo.contact, channel: "sms", subject: "", body: "Hi Dana", at: "2027-01-05T10:00" }),
      payment: await requestPayment({ contact_id: demo.contact, amount: "89", description: "Diagnostic visit", channel: "sms", request_id: randomUUID() }),
      invoice: await sendInvoice({ invoice_id: invoice, channel: "email", request_id: randomUUID() }),
      estimate: await sendEstimate({ invoice_id: estimate, channel: "email", request_id: randomUUID() }),
      signature: await sendForSignature({ client_id: demo.id, contact_id: demo.contact, opportunity_id: null, title: "Service agreement", source: "text", body: "We agree.", expires_in_days: 7, remind_every_days: 0, not_excluded: true }),
      template: await sendFromTemplate({ client_id: demo.id, template_id: 1, contact_id: demo.contact, opportunity_id: null }),
      bulk: await startBulkSend({ client_id: demo.id, template_id: 1, selection: { ids: [demo.contact] }, send_window: null }),
      // EN846 I2: the Book dialog's sends, refused before the link is made or the visit waits for a deposit
      onceLink: await sendOnceLink({ clientId: demo.id, calendarId: calendar, contactId: demo.contact, channel: "sms", requestId: randomUUID() }),
      deposit: await sendDepositLink({ appointmentId: visit.id, channel: "sms", requestId: randomUUID() }),
    }));
    for (const [what, result] of Object.entries(tries)) expect(result, `${role}: ${what}`).toEqual({ ok: false, error: REFUSED });
  }

  expect(payments.calls).toEqual([]); // no live payment link was made
  for (const table of ["messages", "calls", "signing_requests", "scheduled_messages", "vault_documents"] as const) expect(await count(table, demo.id), table).toBe(0);
  expect(superuserQuery(`select count(*)::int as n from private.booking_once where client_id = ${demo.id}`)).toEqual([{ n: 0 }]); // no one-time link
  expect(await count("booking_payments", demo.id)).toBe(0); // no deposit asked
  expect(ok(await admin.from("appointments").select("status").eq("id", visit.id).single(), "read the visit").status).toBe(visit.status);
  const left = ok(await admin.from("invoices").select("kind, status, sent_at, claim_request_id, link_issued_at").eq("client_id", demo.id).order("id"), "read the invoices");
  expect(left).toEqual([
    { kind: "invoice", status: "draft", sent_at: null, claim_request_id: null, link_issued_at: null },
    { kind: "estimate", status: "draft", sent_at: null, claim_request_id: null, link_issued_at: null },
  ]);
});

// EN846 I2: every one-off send (the engine's, Auto-pilot's, a moved series' Tell) is refused first, so the demo words show with no account
// connected too, never "No account is connected" (an invitation to connect a live account to a demo client); nothing is recorded
test("a send that comes through no action (the engine's, Auto-pilot's, a series' Tell) is refused first, connected or not, with no email offer", async () => {
  const demo = await client("DS-9 one-off", true);
  const sms = fakeSms();
  const to = await readRecipient(admin, demo.contact);
  const send = (senders: Parameters<typeof sendOneOff>[3]) =>
    sendOneOff(scopedDb(admin, demo.id), to!, { channel: "sms", subject: "", body: "Your visit is confirmed.", requestId: randomUUID(), userId: null }, senders);
  for (const [what, senders] of [["a sender connected", { sms: sms.sender }], ["no sender connected", {}]] as const) {
    const result = await send(senders);
    expect(result, what).toMatchObject({ ok: false, code: "DEMO_CLIENT", emailInstead: false });
    if (result.ok) throw new Error("sent");
    expect(oneOffWords(result, "sms", "America/New_York"), what).toBe(REFUSED);
  }
  expect(sms.sent).toEqual([]);
  expect(await count("messages", demo.id)).toBe(0);
});

// Task DS-10 (C551): Start win-back on a demo client is refused first, for every role, so no workflow is made and no contact enrolled (the
// gate would block each email, but the start itself would already have run). The client has the campaigns module and a customer to email.
test("Start win-back on a demo client is refused for the owner, an admin and a staff member: no workflow, no enrollment", async () => {
  const demo = await client("DS-10 win-back", true);
  await fx.ownAccount(demo.id); // the campaigns module
  ok(await admin.from("consents").insert({ client_id: demo.id, contact_id: demo.contact, channel: "email", purpose: "marketing", status: "granted", source: "test" }).select("id"), "marketing consent");
  const people = { owner: await fx.member("owner"), admin: await fx.member("admin"), staff: await fx.member("staff", [demo.id]) };
  for (const [role, member] of Object.entries(people)) {
    expect(await as(member, () => startWinbackAction({ client_id: demo.id, filter: { all: [] } })), role).toEqual({ ok: false, error: REFUSED });
  }
  for (const table of ["workflows", "enrollments"] as const) {
    expect((await admin.from(table).select("id", { count: "exact", head: true }).eq("client_id", demo.id)).count, table).toBe(0);
  }
});

test("a plain client's sends still go, for the same staff member", async () => {
  const plain = await client("DS-9 plain", false);
  const [sms, payments] = [fakeSms(), fakePayments()];
  Object.assign(fakes, { sms: sms.sender, registry: payments.registry });
  const staff = await fx.member("staff", [plain.id]);

  const sent = await as(staff, () => sendContactMessage({ contact_id: plain.contact, channel: "sms", subject: "", body: "Hi Dana", request_id: randomUUID() }));
  expect(sent).toMatchObject({ ok: true, data: { status: "sent" } });
  const paid = await as(staff, () => requestPayment({ contact_id: plain.contact, amount: "89", description: "Diagnostic visit", channel: "sms", request_id: randomUUID() }));
  expect(paid).toMatchObject({ ok: true, data: { status: "sent" } });
  expect(sms.sent).toHaveLength(2);
  expect(payments.calls).toHaveLength(1);
});
