// Task R5d-1 (D19; EN230) end to end against the local Supabase and the Stripe mock (nothing reaches Stripe): paid bookings and deposits.
// The deposit's math is one rule (the database's and deposit-caps.ts's). A booking of a service with a deposit is held as Pending payment;
// "Pay" makes one Stripe link for it however often it is pressed (two tabs at once too); the connected-accounts webhook delivered twice
// records one payment and confirms it once, and the normal flow follows (appointment.booked once: the confirmation, the team's alert).
// Unpaid, the tick releases it after its hold: the time frees, the link is void here and off at Stripe, the page says so and takes no
// payment. A late payment books it again while its time is free, else it is refunded through Stripe once and the booker told once (a second
// payment on one link is refunded by itself, under its own key, and the team told: EN505 (5)). Fix round 1: the team's cancel always
// refunds (EN505 (1)); a booker who booked again meanwhile gets the late payment back, never two bookings (I3); a released hold booked again
// by the team is heard and asked afresh with a new link (I2); a link is off only once Stripe confirms (M3); nothing left to refund is done
// (M5). A pending booking cancelled is void and its link turned off. After the visit is marked completed, the balance goes out once through the invoices
// path. Book from the record asks for the deposit through the send gate. Authorize.net's link is its own page, made once. A client whose
// provider stopped takes no deposit. Email goes to a fake sender; the page's posts carry mocked request headers.
import { randomBytes, randomUUID } from "node:crypto";
import Stripe from "stripe";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ client: null as unknown, headers: {} as Record<string, string>, email: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => state.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(state.headers) }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: () => undefined }));
vi.mock("@/lib/connectors/email", async (original) => ({ ...(await original<object>()), emailSenderFor: () => state.email }));

import { POST } from "@/app/api/hooks/stripe/connect/[hookKey]/route";
import { markAppointment } from "@/lib/actions/appointments";
import { bookAppointment, cancelAppointment, saveCalendar, saveSchedule, saveService, sendDepositLink, setCalendarMembers } from "@/lib/actions/calendars";
import { CODE_MESSAGES } from "@/lib/actions/common";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { issueChangeToken, issuePayLink, payToken } from "@/lib/booking/links";
import { payNow, payView } from "@/lib/booking/pay";
import { bookOnPage, cancelOnPage, loadStamp } from "@/lib/booking/server";
import { PAY_WORDS } from "@/lib/booking/words";
import { STRIPE_API_VERSION } from "@/lib/connectors/stripe/spec";
import { bookingDepositCents } from "@/lib/payments/deposit-caps";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";
import { startStripeMock, type StripeMock } from "./mocks/stripe";

const admin = localAdmin();
const APP = "http://app.example.test";
const ZONE = "America/Chicago";
const SECRET = `whsec_${randomBytes(16).toString("hex")}`;
const PATH_KEY = randomBytes(24).toString("base64url");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ALL_WEEK = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opens: "00:00", closes: "24:00" }));
const signer = new Stripe("sk_test_signer_only", { apiVersion: STRIPE_API_VERSION }); // signs test events; makes no request
const quiet = { error: () => {} };
const ANA = { name: "Ana Lopez", phone: "+13125550101", email: "ana@example.test" };
const BEN = { name: "Ben Ito", phone: "+13125550102", email: "ben@example.test" };
const CY = { name: "Cy Moe", phone: "+13125550103", email: "cy@example.test" };
let stripe: StripeMock;
let fx: Fixture;
let owner: Member;

const iso = (ms: number) => new Date(ms).toISOString();
const hourAhead = (days: number) => Math.floor((Date.now() + days * DAY) / HOUR) * HOUR;
const sid = (prefix: string) => `${prefix}_${randomBytes(8).toString("hex")}`;
const must = <T>(result: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`the action failed: ${result.error}`);
  return result.data;
};

// A workflow of the business's own: the confirmation it sends when a booking is made (appointment.booked)
const confirmation = {
  schema: 1, triggers: [{ id: "t_paidbk01", kind: "appointment.booked", params: {} }],
  settings: { subject: "appointment", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false }, goals: [],
  nodes: [{ id: "n_paidcf01", type: "action", kind: "send_email", purpose: "transactional", params: { subject: "Your booking is confirmed", body: "See you then. {{business.name}}" } }],
} as unknown as WorkflowDefinition;

type Shop = { clientId: number; account: string; calendarId: number; link: { client: string; calendar: string } };
// A client with Stripe (or Authorize.net) connected and chosen, its deposits' state Texas (no cap), and the owner's calendar for "Repair":
// $100 with a 25% deposit, 60 minutes every hour all week, no notice, the default 24-hour change window.
async function shop(name: string, provider: "stripe" | "authorize_net" = "stripe"): Promise<Shop> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE }).select("id").single(), "make a client").id;
  ok(await admin.from("locations").insert({ client_id: clientId, name: "Main office", phone: "+13125550100" }).select("id"), "add the location");
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "send email");
  const account = sid("acct");
  if (provider === "stripe") stripe.connected.add(account);
  ok(await admin.from("connections").insert({ client_id: clientId, provider, status: "connected", account_ref: provider === "stripe" ? account : "anet-login" }).select("id"), "connect the provider");
  ok(await admin.from("payment_settings").upsert({ client_id: clientId, default_provider: provider, deposit_state: "TX" }, { onConflict: "client_id" }).select("client_id"), "choose it");
  const service = ok(await admin.from("services").insert({ client_id: clientId, name: "Repair", duration_min: 60, price_cents: 10_000, deposit_percent_bp: 2500 }).select("id").single(), "make the service").id;
  state.client = owner.client;
  const schedule = must(await saveSchedule({ clientId, name: "Week", timeZone: ZONE, ownerUserId: owner.id, rules: ALL_WEEK }));
  const calendar = must(
    await saveCalendar({
      clientId, name: "Repair visit", slug: "repair", type: "personal", ownerUserId: owner.id, serviceId: service, durationMin: 60, slotIntervalMin: 60, bufferBeforeMin: 0,
      bufferAfterMin: 0, minNoticeMin: 0, maxDaysAhead: 30, locationKind: "in_person", locationText: "12 Main St", active: true, color: "blue",
    }),
  );
  must(await setCalendarMembers({ calendarId: calendar.id, members: [{ userId: owner.id, scheduleId: schedule.id }] }));
  const slug = ok(await admin.from("clients").select("booking_slug").eq("id", clientId).single(), "read the link").booking_slug;
  return { clientId, account, calendarId: calendar.id, link: { client: slug, calendar: "repair" } };
}
const booker = (s: Shop, startsAt: number, who: typeof ANA) => ({
  ...s.link, startsAt: iso(startsAt), timeZone: "America/New_York", ...who, stamp: loadStamp(s.calendarId, Date.now() - 4_000)!,
});
// Books on the page; answers the pay page's token and the booking's id
async function book(s: Shop, startsAt: number, who: typeof ANA): Promise<{ token: string; id: number; change: string | null }> {
  const answer = await bookOnPage(booker(s, startsAt, who));
  if (!answer.ok) throw new Error(`the booking failed: ${answer.error}`);
  const token = /^\/b\/pay\/([A-Za-z0-9_.-]+)$/.exec(answer.booked.pay ?? "")?.[1];
  if (!token) throw new Error("the booking took no payment");
  return { token, id: (await payView(token))!.appointmentId, change: answer.booked.change };
}
async function payLink(token: string): Promise<string> {
  const made = await payNow(token);
  if (!("url" in made)) throw new Error(`no pay link: ${made.error}`);
  return made.url;
}
const linksOf = (s: Shop) => [...stripe.links.values()].filter((l) => l.account === s.account);
const refundsOf = (s: Shop) => stripe.requests.filter((r) => r.method === "POST" && r.path === "/v1/refunds" && r.account === s.account);
const paymentId = async (pi: string) => ok(await admin.from("payments").select("id").eq("provider_payment_id", pi).single(), "read the payment").id;
const bookingRow = async (id: number) =>
  ok(await admin.from("booking_payments").select("state, held, hold_until, invoice_id, balance_invoice_id, refund_reason, link_off").eq("appointment_id", id).single(), "read the deposit");
const apptRow = async (id: number) => ok(await admin.from("appointments").select("status, cancel_reason").eq("id", id).single(), "read the booking");
const invoiceRow = async (id: number) => ok(await admin.from("invoices").select("kind, status, total_cents, deposit, provider, provider_invoice_id, sent_at").eq("id", id).single(), "read the invoice");
const alerts = async (clientId: number) => ok(await admin.from("notifications").select("text").eq("client_id", clientId).order("id"), "read the alerts").map((n) => n.text);
const tasksOf = async (clientId: number) => ok(await admin.from("tasks").select("title").eq("client_id", clientId).order("id"), "read the tasks").map((t) => t.title);
const events = (kind: string, id: number) =>
  (superuserQuery(`select count(*)::int as n from private.automation_events where kind = '${kind}' and subject_type = 'appointment' and subject_id = ${Number(id)}`) as { n: number }[])[0]!.n;
// The hold's 30 minutes ran out
const expire = (id: number) => superuserExec(`update public.booking_payments set hold_until = now() - interval '1 minute' where appointment_id = ${Number(id)}`);

// The connected-accounts webhook as Stripe sends it (signed), and a paid Checkout Session of a payment link with its event
const event = (type: string, object: Record<string, unknown>, account: string) => ({
  id: sid("evt"), object: "event", api_version: STRIPE_API_VERSION, created: Math.floor(Date.now() / 1000), livemode: false, pending_webhooks: 1, request: null, type, data: { object }, account,
});
const deliver = (e: object) => {
  const payload = JSON.stringify(e);
  return POST(
    new Request(`${APP}/api/hooks/stripe/connect/${PATH_KEY}`, { method: "POST", body: payload, headers: { "content-type": "application/json", "stripe-signature": signer.webhooks.generateTestHeaderString({ payload, secret: SECRET }) } }),
    { params: Promise.resolve({ hookKey: PATH_KEY }) },
  );
};
function paidSession(s: Shop, link: string, cents = 2500) {
  const cs = sid("cs_test");
  const pi = sid("pi");
  stripe.sessions.set(cs, { id: cs, object: "checkout.session", payment_status: "paid", status: "complete", amount_total: cents, metadata: {}, payment_link: link, payment_intent: pi, account: s.account });
  return { pi, event: event("checkout.session.completed", { id: cs, object: "checkout.session" }, s.account) };
}
async function pay(s: Shop, link: string) {
  const paid = paidSession(s, link);
  expect((await deliver(paid.event)).status).toBe(200);
  return paid.pi;
}

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("LINK_TOKEN_SECRET", "integration-booking-pay-secret-0123456789");
  vi.stubEnv("STRIPE_CONNECT_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("STRIPE_WEBHOOK_PATH_KEY", PATH_KEY);
  stripe = await startStripeMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  // the owner's own alerts by email are off here (these tests count the bookers' emails; the in-app alerts are counted)
  ok(await admin.from("user_alert_settings").upsert({ user_id: owner.id, email_kinds: [] }, { onConflict: "user_id" }).select("user_id"), "no alert emails");
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  state.email = null;
  state.headers = { origin: APP, "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}, 10.0.0.1`, "user-agent": "Integration browser" };
});
afterEach(async () => {
  await fx.resetClients();
});
afterAll(async () => {
  await fx?.cleanup();
  await stripe?.close();
  vi.unstubAllEnvs();
});

test("the deposit is one rule: the database's equals deposit-caps.ts's (a fixed amount or a percent of the price, under the state's cap)", () => {
  const cases: [number | null, number | null, number | null, string | null][] = [];
  for (const price of [null, 0, 1, 999, 10_000, 999_995, 2_000_000])
    for (const st of [null, "CA", "MD", "PA", "TX"]) {
      for (const bp of [1, 2500, 5000, 10_000]) cases.push([price, null, bp, st]);
      for (const fixed of [1, 4000, 10_000, 3_000_000]) cases.push([price, fixed, null, st]);
      cases.push([price, null, null, st]);
    }
  const lit = (v: number | string | null) => (v === null ? "null" : typeof v === "number" ? String(v) : `'${v}'`);
  const values = cases.map((c, n) => `(${n}, ${c.map(lit).join(", ")})`).join(", ");
  const rows = superuserQuery(
    `select n, private.booking_deposit_cents(p::bigint, f::bigint, b::int, s::text) as cents from (values ${values}) v (n, p, f, b, s) order by n`,
  ) as { n: number; cents: number | string }[];
  expect(rows.map((r) => Number(r.cents))).toEqual(cases.map(([p, f, b, s]) => bookingDepositCents(p, f, b, s)));
});

// Task SEC-1 (M1): a booking's pay link is the server's HMAC of its ids and the appointment's own key (the database keeps its hash), the
// same link every time it is given; an old-style link (the ids signed with the secret alone) opens only a booking made before SEC-1.
test("SEC-1: the pay link is the booking's own key's, the same each time; an old-style one opens only a booking made before SEC-1", async () => {
  const s = await shop("Keyed");
  const { token, id } = await book(s, hourAhead(9), ANA);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(await issuePayLink(scopedDb(admin, s.clientId), s.clientId, id)).toBe(`${APP}/b/pay/${token}`);
  const old = payToken(s.clientId, id);
  expect(await payView(old)).toBeNull();
  superuserExec(`update public.appointments set created_at = now() - interval '1 year' where id = ${id}`);
  expect((await payView(old))?.appointmentId).toBe(id);
  expect((await payView(token))?.appointmentId).toBe(id);
});

test("a paid booking: Pending payment with its time held, one Stripe link however often Pay is pressed, the webhook twice records once, then confirmed with the normal flow", { timeout: 120_000 }, async () => {
  const s = await shop("Paid");
  await publishWorkflow(fx, { id: s.clientId }, confirmation);
  const { token, id, change } = await book(s, hourAhead(7), ANA);
  expect(change).toBeNull(); // its change links come with the confirmation
  const { view } = (await payView(token))!;
  expect(view).toMatchObject({ state: "pending", priceCents: 10_000, depositCents: 2500, balanceCents: 7500, changeHours: 24, url: null });
  expect(Date.parse(view.holdUntil!) - Date.now()).toBeGreaterThan(29 * 60_000);
  expect(Date.parse(view.holdUntil!) - Date.now()).toBeLessThanOrEqual(30 * 60_000);
  expect(await apptRow(id)).toMatchObject({ status: "booked" }); // its time is reserved
  expect(events("appointment.booked", id)).toBe(0); // nothing fires, nobody is told, until it is paid
  expect((await alerts(s.clientId)).filter((t) => t.startsWith("New booking: "))).toEqual([]);

  // two tabs at once, then a third press: one link at Stripe under the booking's own key, the same answer each time
  const [one, two] = await Promise.all([payLink(token), payLink(token)]);
  expect(two).toBe(one);
  expect(await payLink(token)).toBe(one);
  const links = linksOf(s);
  expect(links).toHaveLength(1);
  expect(links[0]!.url).toBe(one);
  expect(links[0]!.form).toMatchObject({
    "line_items[0][price_data][unit_amount]": "2500", "restrictions[completed_sessions][limit]": "1", "after_completion[redirect][url]": `${APP}/b/pay/${token}?back=1`,
  });
  const made = stripe.requests.filter((r) => r.method === "POST" && r.path === "/v1/payment_links" && r.account === s.account);
  expect(new Set(made.map((r) => r.idempotencyKey))).toEqual(new Set([`booking-pay:${s.clientId}:${id}:${view.round}:link`]));
  expect(view.round).toBeGreaterThan(0);
  expect(made.length).toBeLessThanOrEqual(2); // the two tabs at most; the third press reads the kept link
  expect(await invoiceRow((await bookingRow(id)).invoice_id!)).toMatchObject({ kind: "payment_link", status: "open", total_cents: 2500, deposit: true, provider_invoice_id: links[0]!.id });
  expect((await payView(token))!.view.url).toBe(one);

  // paid: Stripe delivers the event twice, and a second event of the same session
  const paid = paidSession(s, links[0]!.id);
  expect((await deliver(paid.event)).status).toBe(200);
  expect((await deliver(paid.event)).status).toBe(200);
  expect((await deliver({ ...paid.event, id: sid("evt") })).status).toBe(200);
  expect(ok(await admin.from("payments").select("id, amount_cents").eq("provider_payment_id", paid.pi), "read the payments")).toEqual([{ id: expect.any(Number), amount_cents: 2500 }]);
  expect(await apptRow(id)).toMatchObject({ status: "confirmed" });
  expect(await bookingRow(id)).toMatchObject({ state: "paid", held: false, hold_until: null });
  expect(events("appointment.booked", id)).toBe(1);
  expect((await alerts(s.clientId)).filter((t) => t.startsWith("New booking: "))).toHaveLength(1);
  expect((await payView(token))!.view.state).toBe("paid");
  expect(await payNow(token)).toEqual({ error: "closed" });
  expect(linksOf(s)).toHaveLength(1);

  // the normal flow: the business's own confirmation goes, once
  const email = fakeEmail();
  await tick({ providers: { email: email.sender }, log: quiet });
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(email.sent.filter((m) => m.to === ANA.email).map((m) => m.subject)).toEqual(["Your booking is confirmed"]);

  // EN505 (5): a second payment on the link (another session) is refunded by itself under its own key, the team and the booker told; the
  // booking keeps the first
  const second = paidSession(s, links[0]!.id);
  expect((await deliver(second.event)).status).toBe(200);
  expect(await bookingRow(id)).toMatchObject({ state: "paid" });
  expect((await alerts(s.clientId)).filter((t) => /^A second deposit payment for ".+" came in\. It is being refunded in full$/.test(t))).toHaveLength(1);
  expect(await tasksOf(s.clientId)).toEqual([]); // no "above the amount due" task: it is refunded by itself
  await tick({ providers: { email: email.sender }, log: quiet });
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(refundsOf(s).map((r) => [r.form.payment_intent, r.form.amount, r.idempotencyKey])).toEqual([
    [second.pi, "2500", `booking-refund:${s.clientId}:${await paymentId(second.pi)}:refund`],
  ]);
  expect(email.sent.filter((m) => m.to === ANA.email && /twice, so we refunded the second payment in full/.test(m.body))).toHaveLength(1);
  expect(await bookingRow(id)).toMatchObject({ state: "paid" });
});

test("unpaid: the tick releases the hold after its 30 minutes: the time frees, the link is void here and off at Stripe, and the page says so", { timeout: 120_000 }, async () => {
  const s = await shop("Unpaid");
  const at = hourAhead(7);
  const { token, id } = await book(s, at, BEN);
  const url = await payLink(token);
  const email = fakeEmail();
  await tick({ providers: { email: email.sender }, log: quiet }); // still in time: nothing changes
  expect(await bookingRow(id)).toMatchObject({ state: "pending", held: true });
  expect(linksOf(s)[0]!.active).toBe(true);

  expire(id);
  // M3: Stripe failing the first time: the link is named again on the next tick, and counts as off only once Stripe confirms
  stripe.failOn.push({ path: /^\/v1\/payment_links\/plink_/, times: 2, answer: { status: 500, body: { error: { type: "api_error", message: "down" } } } });
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(await bookingRow(id)).toMatchObject({ state: "expired", link_off: false });
  expect(linksOf(s)[0]!.active).toBe(true);
  stripe.failOn.length = 0;
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(await apptRow(id)).toEqual({ status: "cancelled", cancel_reason: "Payment not received" });
  expect(await bookingRow(id)).toMatchObject({ state: "expired", link_off: true });
  expect(ok(await admin.from("invoices").select("status").eq("client_id", s.clientId).eq("hosted_url", url).single(), "read the link").status).toBe("void");
  expect(linksOf(s)[0]!.active).toBe(false);
  const offs = stripe.requests.filter((r) => r.path === `/v1/payment_links/${linksOf(s)[0]!.id}` && r.method === "POST").length;
  expect((await payView(token))!.view).toMatchObject({ state: "expired", url: null });
  const asked = stripe.requests.length;
  expect(await payNow(token)).toEqual({ error: "closed" });
  expect(stripe.requests).toHaveLength(asked); // nothing asked of Stripe for a booking that takes no payment
  expect(linksOf(s)).toHaveLength(1);
  expect(events("appointment.cancelled", id)).toBe(0); // nobody was told of it, so nobody is told of its release
  expect((await alerts(s.clientId)).filter((t) => t.startsWith("Appointment cancelled"))).toEqual([]);
  expect(email.sent.filter((m) => m.to === BEN.email)).toEqual([]);

  // a later tick turns nothing off again, and the time is free for the next booker
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(stripe.requests.filter((r) => r.path === `/v1/payment_links/${linksOf(s)[0]!.id}` && r.method === "POST")).toHaveLength(offs);
  expect((await book(s, at, CY)).id).not.toBe(id);
});

test("a late payment books it again while its time is free; once the time is taken it is refunded through Stripe once and the booker told once", { timeout: 120_000 }, async () => {
  const s = await shop("Late");
  const email = fakeEmail();
  const run = () => tick({ providers: { email: email.sender }, log: quiet });

  // released, then paid with its time still free: booked again and confirmed, the normal flow once
  const a = await book(s, hourAhead(7), ANA);
  await payLink(a.token);
  const linkA = linksOf(s)[0]!;
  expire(a.id);
  await run();
  expect(await apptRow(a.id)).toMatchObject({ status: "cancelled" });
  await pay(s, linkA.id);
  expect(await apptRow(a.id)).toEqual({ status: "confirmed", cancel_reason: null });
  expect(await bookingRow(a.id)).toMatchObject({ state: "paid", held: false });
  expect(await invoiceRow((await bookingRow(a.id)).invoice_id!)).toMatchObject({ status: "paid" });
  expect(events("appointment.booked", a.id)).toBe(1);
  expect((await payView(a.token))!.view.state).toBe("paid");

  // released, its time taken by another booker meanwhile, then paid: refunded in full through Stripe, once
  const at = hourAhead(8);
  const b = await book(s, at, BEN);
  await payLink(b.token);
  const linkB = linksOf(s).find((l) => l.id !== linkA.id)!;
  expire(b.id);
  await run();
  await book(s, at, CY);
  const pi = await pay(s, linkB.id);
  expect(await apptRow(b.id)).toMatchObject({ status: "cancelled" });
  expect(await bookingRow(b.id)).toMatchObject({ state: "refund_due", refund_reason: "late" });
  expect((await payView(b.token))!.view).toMatchObject({ state: "refund_due", refundReason: "late" });
  expect(await tasksOf(s.clientId)).toEqual([]); // nothing for the team to do: it is refunded by itself
  await run();
  expect(refundsOf(s).map((r) => [r.form.payment_intent, r.form.amount, r.idempotencyKey])).toEqual([[pi, "2500", `booking-refund:${s.clientId}:${await paymentId(pi)}:refund`]]);
  expect(await bookingRow(b.id)).toMatchObject({ state: "refunded" });
  await run();
  expect(refundsOf(s)).toHaveLength(1);
  const told = email.sent.filter((m) => m.to === BEN.email);
  expect(told.map((m) => m.subject)).toEqual([expect.stringMatching(/^Your refund from Late /)]);
  expect(told[0]!.body).toContain("came after the time was released, so we did not book it again and refunded it in full"); // M4
  expect((await payView(b.token))!.view.state).toBe("refunded");

  // a second payment on that released link is never lost: refunded by itself too, under its own key, and the team told (EN505 (5))
  const pi2 = await pay(s, linkB.id);
  expect(await tasksOf(s.clientId)).toEqual([]);
  expect((await alerts(s.clientId)).filter((t) => /^A second deposit payment for ".+" came in\. It is being refunded in full$/.test(t))).toHaveLength(1);
  await run();
  expect(refundsOf(s).map((r) => [r.form.payment_intent, r.idempotencyKey])).toEqual([
    [pi, `booking-refund:${s.clientId}:${await paymentId(pi)}:refund`],
    [pi2, `booking-refund:${s.clientId}:${await paymentId(pi2)}:refund`],
  ]);
  expect(await bookingRow(b.id)).toMatchObject({ state: "refunded" });
  expect(email.sent.filter((m) => m.to === BEN.email && /^Your refund from /.test(m.subject))).toHaveLength(2); // one email per refunded payment
});

test("I3: two bookings, two deposits: the booker who booked again after a released hold keeps the new one, and the late payment comes back", { timeout: 120_000 }, async () => {
  const s = await shop("Twice");
  const email = fakeEmail();
  const run = () => tick({ providers: { email: email.sender }, log: quiet });
  // her hold ends while she is on the payment page; back, she books 2 hours later and pays; then her first payment lands
  const first = await book(s, hourAhead(7), ANA);
  await payLink(first.token);
  const linkA = linksOf(s)[0]!;
  expire(first.id);
  await run();
  expect((await payView(first.token))!.view.state).toBe("expired");
  const again = await book(s, hourAhead(7) + 2 * HOUR, ANA);
  await payLink(again.token);
  await pay(s, linksOf(s).find((l) => l.id !== linkA.id)!.id);
  const late = await pay(s, linkA.id);
  expect(await apptRow(first.id)).toMatchObject({ status: "cancelled" });
  expect(await bookingRow(first.id)).toMatchObject({ state: "refund_due", refund_reason: "late" });
  expect(await apptRow(again.id)).toMatchObject({ status: "confirmed" });
  expect(await bookingRow(again.id)).toMatchObject({ state: "paid" });
  await run();
  expect(refundsOf(s).map((r) => r.form.payment_intent)).toEqual([late]);
  expect(await bookingRow(first.id)).toMatchObject({ state: "refunded" });
  expect(email.sent.filter((m) => m.to === ANA.email && /Your refund from/.test(m.subject))).toHaveLength(1);
  expect(ok(await admin.from("appointments").select("id").eq("client_id", s.clientId).in("status", ["booked", "confirmed"]), "read the bookings")).toHaveLength(1);
});

test("I2: a released hold the team books again is heard, and its deposit asked afresh gets a new link; a payment on the old link goes back", { timeout: 120_000 }, async () => {
  const s = await shop("Again");
  const { token, id } = await book(s, hourAhead(7), BEN);
  await payLink(token);
  const old = linksOf(s)[0]!;
  expire(id);
  await tick({ providers: { email: fakeEmail().sender }, log: quiet });
  expect(await bookingRow(id)).toMatchObject({ state: "expired", held: false });
  state.client = owner.client;
  must(await markAppointment({ id, status: "booked" }));
  expect(events("appointment.booked", id)).toBe(1); // its confirmation and reminders start
  const mail = fakeEmail();
  state.email = mail.sender;
  must(await sendDepositLink({ appointmentId: id, channel: "email", requestId: randomUUID() }));
  expect(await bookingRow(id)).toMatchObject({ state: "pending", invoice_id: null });
  const round = (await payView(token))!.view.round;
  const fresh = await payLink(token);
  expect(fresh).not.toBe(old.url);
  expect(linksOf(s)).toHaveLength(2);
  expect(stripe.requests.filter((r) => r.path === "/v1/payment_links" && r.account === s.account).at(-1)!.idempotencyKey).toBe(`booking-pay:${s.clientId}:${id}:${round}:link`);
  // a payment on the old link: refunded by itself, the team told; the booking waits for its new one
  const pi = await pay(s, old.id);
  expect(await bookingRow(id)).toMatchObject({ state: "pending" });
  expect(await alerts(s.clientId)).toContain("A payment came in on an old deposit link. It is being refunded in full");
  await tick({ providers: { email: fakeEmail().sender }, log: quiet });
  expect(refundsOf(s).map((r) => r.form.payment_intent)).toEqual([pi]);
  // the new link's payment confirms it
  await pay(s, linksOf(s).find((l) => l.url === fresh)!.id);
  expect(await bookingRow(id)).toMatchObject({ state: "paid" });
  expect(await apptRow(id)).toMatchObject({ status: "confirmed" });
});

test("the cancel rule: the booker's cancel link before the window refunds the deposit; the team's cancel always refunds it (EN505 (1)); a pending booking cancelled is void, its link off", { timeout: 120_000 }, async () => {
  const s = await shop("Cancel");
  const email = fakeEmail();
  const run = () => tick({ providers: { email: email.sender }, log: quiet });

  // paid, then cancelled by the booker a week ahead: refunded in full, the booker told
  const early = await book(s, hourAhead(7), ANA);
  await payLink(early.token);
  const pi = await pay(s, linksOf(s)[0]!.id);
  const change = await issueChangeToken(scopedDb(admin, s.clientId), s.clientId, early.id);
  expect(await cancelOnPage(change)).toBe("cancelled");
  expect(await bookingRow(early.id)).toMatchObject({ state: "refund_due", refund_reason: "cancelled" });
  await run();
  expect(refundsOf(s).map((r) => [r.form.payment_intent, r.form.amount])).toEqual([[pi, "2500"]]);
  expect(await bookingRow(early.id)).toMatchObject({ state: "refunded" });
  expect(email.sent.filter((m) => m.to === ANA.email).map((m) => m.body)).toEqual([expect.stringContaining("is cancelled, and we refunded your deposit in full")]);

  // paid, then the team cancels it 2 to 3 hours ahead (inside the 24-hour window): the booker did nothing wrong, so it is refunded
  // (EN505 (1)); the payment was refunded by hand meanwhile, so nothing is asked of Stripe and it is recorded done (M5)
  const late = await book(s, hourAhead(0) + 3 * HOUR, BEN);
  await payLink(late.token);
  const piLate = await pay(s, linksOf(s)[1]!.id);
  state.client = owner.client;
  must(await cancelAppointment({ id: late.id }));
  expect(await bookingRow(late.id)).toMatchObject({ state: "refund_due", refund_reason: "cancelled" });
  superuserExec(`update public.payments set refunded_cents = amount_cents, status = 'refunded' where provider_payment_id = '${piLate}'`);
  await run();
  expect(refundsOf(s)).toHaveLength(1);
  expect(await bookingRow(late.id)).toMatchObject({ state: "refunded" });
  expect((await payView(late.token))!.view.state).toBe("refunded");
  expect(email.sent.filter((m) => m.to === BEN.email).map((m) => m.body)).toEqual([expect.stringContaining("is cancelled, and we refunded your deposit in full")]);

  // cancelled before it was paid: void, and its Stripe link turned off at the next tick
  const pending = await book(s, hourAhead(9), CY);
  const url = await payLink(pending.token);
  must(await cancelAppointment({ id: pending.id }));
  expect(await bookingRow(pending.id)).toMatchObject({ state: "void" });
  expect(linksOf(s).find((l) => l.url === url)!.active).toBe(true);
  await run();
  expect(linksOf(s).find((l) => l.url === url)!.active).toBe(false);
  expect((await payView(pending.token))!.view).toMatchObject({ state: "void", url: null });
  expect(refundsOf(s)).toHaveLength(1);
});

test("a refund Stripe refuses for good stops at once and the team is told; one that keeps failing is tried on each lease, then the team is told after 5 tries", { timeout: 180_000 }, async () => {
  const s = await shop("Refund stop");
  const email = fakeEmail();
  const run = () => tick({ providers: { email: email.sender }, log: quiet });
  const refusedAlerts = async () => (await alerts(s.clientId)).filter((t) => /^A deposit payment for ".*" was not refunded\. Refund it in your payment provider$/.test(t));
  const paidThenCancelled = async (at: number, who: typeof ANA) => {
    const b = await book(s, at, who);
    await payLink(b.token);
    await pay(s, linksOf(s).at(-1)!.id);
    state.client = owner.client;
    must(await cancelAppointment({ id: b.id }));
    expect(await bookingRow(b.id)).toMatchObject({ state: "refund_due", refund_reason: "cancelled" });
    return b;
  };
  const codeOf = async (id: number) => ok(await admin.from("booking_payments").select("refund_code").eq("appointment_id", id).single(), "read the refund").refund_code;
  try {
    // refused for good (a 400 that is not a key in use): stopped at the first try, the team told once, the booker told nothing
    const a = await paidThenCancelled(hourAhead(7), ANA);
    stripe.failOn.push({ path: /^\/v1\/refunds$/, times: 1, answer: { status: 400, body: { error: { type: "invalid_request_error", code: "charge_already_refunded", message: "refunded" } } } });
    await run();
    expect(await codeOf(a.id)).not.toBeNull();
    expect(await refusedAlerts()).toHaveLength(1);
    superuserExec(`update private.booking_refunds set lease_until = null where appointment_id = ${Number(a.id)}`);
    await run();
    expect(refundsOf(s)).toHaveLength(1); // never tried again
    expect(await refusedAlerts()).toHaveLength(1);
    expect(email.sent.filter((m) => m.to === ANA.email)).toEqual([]);

    // Stripe failing (5xx): tried again on each new lease, then the team told after the 5th try [A]
    const b = await paidThenCancelled(hourAhead(8), BEN);
    stripe.failOn.push({ path: /^\/v1\/refunds$/, times: 100, answer: { status: 500, body: { error: { type: "api_error", message: "down" } } } });
    for (let i = 1; i <= 5; i++) {
      superuserExec(`update private.booking_refunds set lease_until = null where appointment_id = ${Number(b.id)}`);
      await run();
      expect(await codeOf(b.id), `try ${i}`).toEqual(i < 5 ? null : expect.any(String));
    }
    expect(await refusedAlerts()).toHaveLength(2);
    expect(await bookingRow(b.id)).toMatchObject({ state: "refund_due" });
    expect(email.sent.filter((m) => m.to === BEN.email)).toEqual([]);
  } finally {
    stripe.failOn.length = 0;
  }
});

test("the balance: once the visit is marked completed, it goes out once as an invoice through the invoices path", { timeout: 120_000 }, async () => {
  const s = await shop("Balance");
  const { token, id } = await book(s, hourAhead(7), ANA);
  await payLink(token);
  await pay(s, linksOf(s)[0]!.id);
  superuserExec(`update public.appointments set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = ${Number(id)}`);
  state.client = owner.client;
  must(await markAppointment({ id, status: "completed" }));
  const balanceId = (await bookingRow(id)).balance_invoice_id!;
  expect(balanceId).not.toBeNull();
  const email = fakeEmail();
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(await invoiceRow(balanceId)).toMatchObject({ kind: "invoice", status: "open", total_cents: 7500, deposit: false, provider: "stripe", sent_at: expect.any(String) });
  const onStripe = () => [...stripe.invoices.values()].filter((i) => i.account === s.account);
  expect(onStripe()).toHaveLength(1);
  const sent = () => email.sent.filter((m) => m.to === ANA.email);
  expect(sent()).toHaveLength(1);
  expect(sent()[0]!.body).toMatch(/\/i\/[A-Za-z0-9_-]{43}/);

  // marked again: no second invoice, no second email
  must(await markAppointment({ id, status: "booked" }));
  must(await markAppointment({ id, status: "completed" }));
  await tick({ providers: { email: email.sender }, log: quiet });
  expect(ok(await admin.from("invoices").select("id").eq("client_id", s.clientId).eq("kind", "invoice"), "read the invoices")).toHaveLength(1);
  expect(onStripe()).toHaveLength(1);
  expect(sent()).toHaveLength(1);
});

test("Book from the record: the team asks for the deposit by email through the send gate; Pending payment, never released by itself", { timeout: 120_000 }, async () => {
  const s = await shop("Record");
  state.client = owner.client;
  const id = must(await bookAppointment({ calendarId: s.calendarId, startsAt: iso(hourAhead(7)), newContact: { name: "Dee Ray", phone: "+13125550104", email: "dee@example.test" }, timeZone: ZONE })).id;
  expect(events("appointment.booked", id)).toBe(1); // a booking the team made goes on as usual
  const mail = fakeEmail();
  state.email = mail.sender;
  const requestId = randomUUID();
  must(await sendDepositLink({ appointmentId: id, channel: "email", requestId }));
  must(await sendDepositLink({ appointmentId: id, channel: "email", requestId })); // the same request again: sent once
  expect(mail.sent).toHaveLength(1);
  expect(mail.sent[0]).toMatchObject({ to: "dee@example.test", subject: expect.stringMatching(/^Your deposit for Record /) });
  const token = /http:\/\/app\.example\.test\/b\/pay\/([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/.exec(mail.sent[0]!.body)?.[1]; // SEC-1: the booking's keyed pay link
  expect(token).toBeDefined();
  const stored = ok(await admin.from("messages").select("body").eq("client_id", s.clientId).eq("channel", "email"), "read the message");
  expect(stored).toHaveLength(1);
  expect(stored[0]!.body).toContain("[pay link]");
  expect(stored[0]!.body).not.toContain(token!);
  expect((await payView(token!))!.view).toMatchObject({ state: "pending", holdUntil: null, depositCents: 2500 });
  expect(await bookingRow(id)).toMatchObject({ state: "pending", held: false, hold_until: null });

  // never released by itself; its link once, and its payment confirms it
  await tick({ providers: { email: fakeEmail().sender }, log: quiet });
  expect(await bookingRow(id)).toMatchObject({ state: "pending" });
  const url = await payLink(token!);
  expect(await payLink(token!)).toBe(url);
  await pay(s, linksOf(s)[0]!.id);
  expect(await bookingRow(id)).toMatchObject({ state: "paid" });
  expect(await apptRow(id)).toMatchObject({ status: "confirmed" });
  expect(events("appointment.booked", id)).toBe(1);
});

test("Authorize.net: the pay link is the app's own pay page, made once for the booking; released, it is void at once", { timeout: 120_000 }, async () => {
  vi.stubEnv("APP_URL", "https://app.example.test"); // a customer's pay link is https only
  state.headers.origin = "https://app.example.test";
  try {
    const s = await shop("Anet", "authorize_net");
    const { token, id } = await book(s, hourAhead(7), ANA);
    const [one, two] = await Promise.all([payLink(token), payLink(token)]);
    expect(one).toMatch(/^https:\/\/app\.example\.test\/pay\/[A-Za-z0-9_.-]+$/);
    expect(two).toBe(one);
    expect(await payLink(token)).toBe(one);
    const invoiceId = (await bookingRow(id)).invoice_id!;
    expect(await invoiceRow(invoiceId)).toMatchObject({ provider: "authorize_net", kind: "payment_link", total_cents: 2500, deposit: true, status: "open" });
    expect(ok(await admin.from("invoices").select("id").eq("client_id", s.clientId), "read the invoices")).toHaveLength(1);
    expire(id);
    await tick({ providers: { email: fakeEmail().sender }, log: quiet });
    expect(await bookingRow(id)).toMatchObject({ state: "expired" });
    expect(await invoiceRow(invoiceId)).toMatchObject({ status: "void" });
  } finally {
    vi.stubEnv("APP_URL", APP);
  }
});

test("a provider that stopped: Pay says to call the business, the page books nothing, and Settings refuses a new deposit rule with why", { timeout: 120_000 }, async () => {
  const s = await shop("Stopped");
  const { token } = await book(s, hourAhead(7), ANA);
  ok(await admin.from("payment_settings").update({ default_provider: "manual" }).eq("client_id", s.clientId).select("client_id"), "choose Manual");
  expect(await payNow(token)).toEqual({ error: "no_provider" }); // Manual takes no payment online
  ok(await admin.from("payment_settings").update({ default_provider: "stripe" }).eq("client_id", s.clientId).select("client_id"), "choose Stripe again");
  ok(await admin.from("connections").update({ status: "pending" }).eq("client_id", s.clientId).eq("provider", "stripe").select("id"), "stop Stripe");
  expect(await payNow(token)).toEqual({ error: "no_provider" });
  expect(linksOf(s)).toEqual([]);
  expect(await bookOnPage(booker(s, hourAhead(8), BEN))).toMatchObject({ ok: false, error: PAY_WORDS.noPay });
  expect(ok(await admin.from("appointments").select("id").eq("client_id", s.clientId), "read the bookings")).toHaveLength(1);
  state.client = owner.client;
  expect(await saveService({ clientId: s.clientId, id: null, name: "Install", durationMin: 60, price: "200", active: true, sort: 1, depositKind: "fixed", deposit: "50" })).toMatchObject({
    ok: false,
    error: CODE_MESSAGES.BK028,
  });
  // EN505 (2): with its provider back but no state known, a deposit rule waits for the state (Settings says why)
  ok(await admin.from("connections").update({ status: "connected" }).eq("client_id", s.clientId).eq("provider", "stripe").select("id"), "Stripe back");
  ok(await admin.from("payment_settings").update({ deposit_state: null }).eq("client_id", s.clientId).select("client_id"), "no state");
  expect(await saveService({ clientId: s.clientId, id: null, name: "Install", durationMin: 60, price: "200", active: true, sort: 1, depositKind: "fixed", deposit: "50" })).toMatchObject({
    ok: false,
    error: CODE_MESSAGES.BK031,
  });
});
