// Text-to-pay and one-off messages end to end against the local Supabase (engine Task 38): "Request a payment" and "Send a message" on the
// contact page go through message_begin, the send gate and message_finish with no run. A text before A2P approval is refused in words and
// offers email; after approval the text carries the link; a double click makes one link and one message; credit repair calls no provider
// (EN7); Manual has no link to send (EF35); a member's message ends a wait for a team reply. Nothing leaves: fake senders and a fake
// payment provider only.
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
const fakes = vi.hoisted(() => ({ sms: null as unknown, email: null as unknown, registry: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("@/lib/connectors/sms", async (original) => ({ ...(await original<object>()), smsSenderFor: () => fakes.sms }));
vi.mock("@/lib/connectors/email", async (original) => ({ ...(await original<object>()), emailSenderFor: () => fakes.email }));
vi.mock("@/lib/payments/provider", async (original) => {
  const real = await original<typeof import("@/lib/payments/provider")>();
  return { ...real, paymentRegistry: { forClient: (...args: Parameters<typeof real.paymentRegistry.forClient>) => ((fakes.registry as typeof real.paymentRegistry | null) ?? real.paymentRegistry).forClient(...args) } };
});

import { randomUUID } from "node:crypto";
import { sendContactMessage } from "@/lib/actions/messages";
import { requestPayment } from "@/lib/actions/payments";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import type { PaymentProvider, PaymentRegistry } from "@/lib/payments/provider";
import { asOwnAgency, Fixture, localAdmin, type Member, ok } from "./db";
import { fakeEmail, fakeSms, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
const PHONE = "+12125550188";
let fx: Fixture;
let owner: Member;

// A zone where it is now between 12:00 and 18:59, so quiet hours never hold a text
const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
function openZone(): string {
  const hour = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const zone = ZONES.find((z) => hour(z) >= 12 && hour(z) <= 18);
  if (!zone) throw new Error("no zone is between 12:00 and 18:59 now");
  return zone;
}

// A client that texts through Twilio (A2P as given) and emails through Gmail.
async function client(name: string, { a2p = "approved", pack = null as string | null } = {}): Promise<number> {
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name, pack_key: pack }).select("id").single(), "make a client").id;
  ok(
    await admin.from("messaging_settings").insert({ client_id: id, sms_provider: "twilio", a2p_status: a2p, a2p_provider: "twilio", email_provider: "gmail" }).select("client_id"),
    "set the senders",
  );
  return id;
}
// A zone where it is now before 08:00 or from 21:00, so quiet hours hold a text
function quietZone(): string {
  const hour = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const zone = ZONES.find((z) => hour(z) < 8 || hour(z) >= 21);
  if (!zone) throw new Error("no zone is in quiet hours now");
  return zone;
}

async function contact(clientId: number, timezone = openZone()): Promise<number> {
  const id = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", phone: PHONE, email: "ana.pay@example.test", timezone }).select("id").single(), "make a contact").id;
  ok(
    await admin
      .from("consents")
      .insert({ client_id: clientId, contact_id: id, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() })
      .select("id"),
    "record consent",
  );
  return id;
}

// A provider that records each call's idempotency key and answers the same link for the same key.
function fakePayments() {
  const calls: string[] = [];
  const links = new Map<string, string>();
  const provider: PaymentProvider = {
    key: "stripe",
    async createLink(_ctx, _input, key) {
      calls.push(key);
      const id = links.get(key) ?? `plink_${randomUUID().slice(0, 8)}`;
      links.set(key, id);
      return { providerInvoiceId: id, url: `https://pay.example.test/${id}` };
    },
    async parseWebhook() {
      return null;
    },
  };
  const registry: PaymentRegistry = { forClient: async () => provider };
  return { calls, registry };
}

const messagesOf = async (clientId: number) =>
  ok(await admin.from("messages").select("channel, status, body, request_id, sent_by, enrollment_id").eq("client_id", clientId).order("id"), "read the messages");
const linksOf = async (clientId: number) => ok(await admin.from("invoices").select("kind, status, total_cents, hosted_url, contact_id").eq("client_id", clientId), "read the links");
const pay = (contactId: number, channel: "sms" | "email", request_id = randomUUID()) => requestPayment({ contact_id: contactId, amount: "125.50", description: "Furnace tune-up", channel, request_id });

beforeAll(async () => {
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  session.client = owner.client;
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
afterEach(async () => {
  fakes.sms = fakes.email = fakes.registry = null;
  await fx.resetClients();
});
afterAll(async () => {
  await fx?.cleanup();
});

test("a text-to-pay before A2P approval is refused with the reason and offers email", async () => {
  const c = await client("Pay before A2P", { a2p: "submitted" });
  const k = await contact(c);
  const [sms, email, payments] = [fakeSms(), fakeEmail(), fakePayments()];
  Object.assign(fakes, { sms: sms.sender, email: email.sender, registry: payments.registry });
  const request = randomUUID();

  expect(await pay(k, "sms", request)).toEqual({ ok: false, error: "Texts wait until the texting registration is approved. Send it by email instead?", emailInstead: true });
  expect(sms.sent).toEqual([]);
  expect(await messagesOf(c)).toEqual([]);

  // one click on "Send it by email": the same request, so the same link
  const sent = await pay(k, "email", request);
  expect(sent).toMatchObject({ ok: true, data: { status: "sent" } });
  expect(email.sent).toHaveLength(1);
  expect(email.sent[0]!.to).toBe("ana.pay@example.test");
  const [link] = await linksOf(c);
  expect(link).toMatchObject({ kind: "payment_link", status: "open", total_cents: 12_550, contact_id: k });
  expect(email.sent[0]!.body).toContain(link!.hosted_url!);
  expect(email.sent[0]!.body).toContain("$125.50");
  expect(new Set(payments.calls).size).toBe(1);
  expect(await linksOf(c)).toHaveLength(1);
});

test("after approval the text goes with the link", async () => {
  const c = await client("Pay by text");
  const k = await contact(c);
  const [sms, payments] = [fakeSms(), fakePayments()];
  Object.assign(fakes, { sms: sms.sender, registry: payments.registry });

  const sent = await pay(k, "sms");
  expect(sent).toMatchObject({ ok: true, data: { status: "sent" } });
  const [link] = await linksOf(c);
  expect(sms.sent).toHaveLength(1);
  expect(sms.sent[0]!.to).toBe(PHONE);
  expect(sms.sent[0]!.body).toContain(link!.hosted_url!);
  expect(sms.sent[0]!.body).toContain("Furnace tune-up");
  expect(sms.sent[0]!.body).toMatch(/Reply STOP to opt out\.$/); // the contact's first text
  const [message] = await messagesOf(c);
  expect(message).toMatchObject({ channel: "sms", status: "sent", sent_by: owner.id, enrollment_id: null });
  expect(message!.body).toBe(sms.sent[0]!.body);
  const timeline = ok(await admin.from("activities").select("type, body").eq("contact_id", k), "read the timeline");
  expect(timeline).toEqual([{ type: "sms", body: { message_id: expect.any(Number) } }]);
});

test("a double click makes one link and one message", async () => {
  const c = await client("Pay twice");
  const k = await contact(c);
  const [email, payments] = [fakeEmail(), fakePayments()];
  Object.assign(fakes, { email: email.sender, registry: payments.registry });
  const request = randomUUID();

  const [first, second] = await Promise.all([pay(k, "email", request), pay(k, "email", request)]);
  expect(first.ok && second.ok).toBe(true);
  expect(new Set(payments.calls).size).toBe(1); // one key: the provider makes one link
  expect(await linksOf(c)).toHaveLength(1);
  expect(await messagesOf(c)).toHaveLength(1);
  expect(email.sent).toHaveLength(1);
  expect(await pay(k, "email", request)).toMatchObject({ ok: true }); // a third press later: still the one message
  expect(email.sent).toHaveLength(1);
});

test("a credit-repair client's text-to-pay is refused and calls no provider", async () => {
  const c = await client("Credit repair pay", { pack: "credit-repair" });
  const k = await contact(c);
  const [sms, payments] = [fakeSms(), fakePayments()];
  Object.assign(fakes, { sms: sms.sender, registry: payments.registry });

  expect(await pay(k, "sms")).toEqual({ ok: false, error: "Credit repair billing is not available yet." });
  expect(payments.calls).toEqual([]);
  expect(sms.sent).toEqual([]);
  expect(await linksOf(c)).toEqual([]);
});

test("with Manual as the default provider there is no link to send", async () => {
  const c = await client("Manual pay");
  const k = await contact(c);
  const sms = fakeSms();
  fakes.sms = sms.sender; // the real registry: no payment settings, so Manual

  expect(await pay(k, "sms")).toEqual({ ok: false, error: "Connect a payment provider to send a payment link." });
  expect(sms.sent).toEqual([]);
  expect(await linksOf(c)).toEqual([]);
});

test("a one-off message from a member ends a wait for a team reply", async () => {
  const c = await client("Team reply");
  const k = await contact(c);
  const tag = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: value } });
  const def: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_ask00001", kind: "contact.tag_added", params: { tag: "asked" } }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_wait0001", type: "wait", wait: { kind: "event", event: "team.replied", on_timeout: [] }, max_days: 90 }, tag("n_tag00001", "answered")],
  };
  const { workflowId } = await publishWorkflow(fx, { id: c }, def);
  ok(await admin.from("contacts").update({ tags: ["asked"] }).eq("id", k).select("id"), "tag the contact");
  await tick();
  expect(ok(await admin.from("enrollments").select("status").eq("workflow_id", workflowId).single(), "read the run").status).toBe("active");

  const sms = fakeSms();
  fakes.sms = sms.sender;
  const sent = await sendContactMessage({ contact_id: k, channel: "sms", subject: "", body: "Hi {{contact.first_name}}, we are on our way.", request_id: randomUUID() });
  expect(sent).toMatchObject({ ok: true, data: { status: "sent" } });
  expect(sms.sent[0]!.body).toContain("Hi Ana, we are on our way.");

  await tick();
  await tick();
  expect(ok(await admin.from("enrollments").select("status").eq("workflow_id", workflowId).single(), "read the run").status).toBe("completed");
  expect(ok(await admin.from("contacts").select("tags").eq("id", k).single(), "read the contact").tags).toEqual(["asked", "answered"]);
});

test("a message naming AI to a funding client's customer is refused before anything is sent", async () => {
  const c = await client("Funding words", { pack: "funding" });
  const k = await contact(c);
  const email = fakeEmail();
  fakes.email = email.sender;

  const refused = await sendContactMessage({ contact_id: k, channel: "email", subject: "Your file", body: "Our AI reviewed your file.", request_id: randomUUID() });
  expect(refused).toEqual({ ok: false, error: "The message breaks the funding copy rules." });
  expect(email.sent).toEqual([]);
  expect(await messagesOf(c)).toEqual([]);
});

test("a funding client's payment request keeps neither the link nor the amount in the stored copy (EN10)", async () => {
  const c = await client("Funding pay", { pack: "funding" });
  const k = await contact(c);
  const [email, payments] = [fakeEmail(), fakePayments()];
  Object.assign(fakes, { email: email.sender, registry: payments.registry });

  expect(await pay(k, "email")).toMatchObject({ ok: true, data: { status: "sent" } });
  const [link] = await linksOf(c);
  expect(email.sent[0]!.body).toContain(link!.hosted_url!);
  expect(email.sent[0]!.body).toContain("$125.50");
  const [message] = await messagesOf(c);
  expect(message!.body).toContain("Pay here: [payment link]");
  expect(message!.body).toContain("[amount]");
  expect(message!.body).not.toContain(link!.hosted_url!);
  expect(message!.body).not.toContain("125.50");
});

// Task F2-P (Ruling EN970): our own agency's funding client keeps the real amount in the stored copy; the link stays masked
test("our own funding client's payment request keeps the amount in the stored copy, never the link", async () => {
  const restore = asOwnAgency(fx.agencyId);
  try {
    const c = await client("Our funding pay", { pack: "funding" });
    const k = await contact(c);
    const [email, payments] = [fakeEmail(), fakePayments()];
    Object.assign(fakes, { email: email.sender, registry: payments.registry });
    expect(await pay(k, "email")).toMatchObject({ ok: true, data: { status: "sent" } });
    const [link] = await linksOf(c);
    const [message] = await messagesOf(c);
    expect(message!.body).toContain("Pay here: [payment link]");
    expect(message!.body).toContain("$125.50");
    expect(message!.body).not.toContain("[amount]");
    expect(message!.body).not.toContain(link!.hosted_url!);
  } finally {
    restore();
  }
});

// Fix round 1 (review M1, M3, M7; ruling EN187)

test("a payment request refused for its words makes no payment link (M1)", async () => {
  const c = await client("Pay words");
  const k = await contact(c);
  const [email, payments] = [fakeEmail(), fakePayments()];
  Object.assign(fakes, { email: email.sender, registry: payments.registry });

  const promise = await requestPayment({ contact_id: k, amount: "100", description: "Tune-up, guaranteed revenue for you", channel: "email", request_id: randomUUID() });
  expect(promise).toEqual({ ok: false, error: "The message promises results." });
  const braces = await requestPayment({ contact_id: k, amount: "100", description: "Tune-up {{", channel: "email", request_id: randomUUID() });
  expect(braces).toMatchObject({ ok: false });
  expect(payments.calls).toEqual([]);
  expect(await linksOf(c)).toEqual([]);
  expect(email.sent).toEqual([]);
});

test("a repeated request whose first send was lost says it is not known, never Sent (M3)", async () => {
  const c = await client("Lost send");
  const k = await contact(c);
  const email = fakeEmail();
  fakes.email = email.sender;
  const request = randomUUID();
  ok(
    await admin.from("messages").insert({ client_id: c, contact_id: k, channel: "email", direction: "out", purpose: "transactional", status: "unknown", provider: "gmail", request_id: request }).select("id"),
    "a message whose outcome was lost",
  );
  const again = await sendContactMessage({ contact_id: k, channel: "email", subject: "Hello", body: "See you Friday.", request_id: request });
  expect(again).toEqual({ ok: false, error: "It is not known whether the email was sent. Ask the contact before you send it again." });
  expect(email.sent).toEqual([]);
});

test("a member's message goes on a closed day, and quiet hours still hold a text (M7)", async () => {
  const c = await client("Closed today");
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  ok(await admin.from("client_closed_days").insert({ client_id: c, label: "Closed", starts_on: day(-1), ends_on: day(1) }).select("id"), "close the client");
  const open = await contact(c);
  const [sms, email] = [fakeSms(), fakeEmail()];
  Object.assign(fakes, { sms: sms.sender, email: email.sender });

  expect(await sendContactMessage({ contact_id: open, channel: "email", subject: "Hello", body: "See you Friday.", request_id: randomUUID() })).toMatchObject({ ok: true, data: { status: "sent" } });
  expect(await sendContactMessage({ contact_id: open, channel: "sms", subject: "", body: "See you Friday.", request_id: randomUUID() })).toMatchObject({ ok: true, data: { status: "sent" } });
  expect(email.sent).toHaveLength(1);
  expect(sms.sent).toHaveLength(1);

  ok(await admin.from("contacts").update({ timezone: quietZone() }).eq("id", open).select("id"), "move the contact to a zone in quiet hours");
  const held = await sendContactMessage({ contact_id: open, channel: "sms", subject: "", body: "See you Friday.", request_id: randomUUID() });
  expect(held).toMatchObject({ ok: false, emailInstead: true });
  expect((held as { error: string }).error).toMatch(/^Quiet hours, so it cannot go now\. It can go .+\. Send it by email instead\?$/);
  expect(sms.sent).toHaveLength(1);
});

// Task 34a (Task 38 carries): a link whose message cannot go and offers no email is turned off and its invoice voided, so no live link is
// left; a request can be made for one of the contact's deals, so its payment moves that deal; a changed amount gets a fresh provider key.
test("an unsent request's link is turned off and voided; a request names the contact's deal; a changed amount gets a fresh key", async () => {
  const c = await client("Pay carries");
  const k = await contact(c);
  const [email, payments] = [fakeEmail(), fakePayments()];
  const turnedOff: string[] = [];
  const provider = await payments.registry.forClient(null as never, null);
  provider!.deactivateLink = async (_ctx, id) => void turnedOff.push(id);
  Object.assign(fakes, { email: email.sender, registry: payments.registry });

  // no email address: the gate refuses the email (NO_EMAIL), with nothing to offer instead
  ok(await admin.from("contacts").update({ email: null }).eq("id", k).select("id"), "remove the email address");
  const refused = await pay(k, "email");
  expect(refused).toMatchObject({ ok: false });
  expect(refused).not.toHaveProperty("emailInstead");
  expect(turnedOff).toHaveLength(1);
  expect((await linksOf(c)).map((l) => l.status)).toEqual(["void"]);

  // a deal of this contact: the link's invoice is on it; another contact's deal is refused
  ok(await admin.from("contacts").update({ email: "ana.pay@example.test" }).eq("id", k).select("id"), "put the email back");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c, key: "sales", name: "Sales" }).select("id").single(), "make a pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: c, pipeline_id: pipeline, key: "new", name: "New", kind: "open", position: 1 }).select("id").single(), "make a stage").id;
  const deal = ok(await admin.from("opportunities").insert({ client_id: c, pipeline_id: pipeline, stage_id: stage, contact_id: k, name: "Tune-up" }).select("id").single(), "make a deal").id;
  const request = randomUUID();
  expect(await requestPayment({ contact_id: k, opportunity_id: deal, amount: "125.50", description: "Furnace tune-up", channel: "email", request_id: request })).toMatchObject({ ok: true });
  expect(ok(await admin.from("invoices").select("opportunity_id").eq("client_id", c).eq("status", "open"), "read the open link")).toEqual([{ opportunity_id: deal }]);
  const someoneElse = await contact(c);
  expect(await requestPayment({ contact_id: someoneElse, opportunity_id: deal, amount: "10", description: "x", channel: "email", request_id: randomUUID() })).toMatchObject({
    ok: false,
    fieldErrors: { opportunity_id: "Choose one of this contact's deals" },
  });

  // the same request with another amount: a fresh provider key, never Stripe's refusal of a reused key with other values
  await requestPayment({ contact_id: k, opportunity_id: deal, amount: "130", description: "Furnace tune-up", channel: "email", request_id: request });
  expect(new Set(payments.calls.filter((key) => key.includes(request))).size).toBe(2);
});
