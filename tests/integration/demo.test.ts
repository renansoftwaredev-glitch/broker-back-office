// The demo agency's clients run workflows for real (Task 19, EN85): the one demo mechanism is Task 9's, where runEngine reads
// agencies.is_demo for each claimed run's client (run.ts readClient, once per client per tick) and step.ts calls no sender and no executor
// for a demo client, recording each outside step with the provider reference "demo" (engine_finish stores a message as status demo, shown
// as "Demo: not sent"). These tests prove what that one path covers, through the real engine against the local Supabase: every send (email,
// text, a blocked text's email fallback), outbound webhooks (deps.post), and every connector executor in EXECUTORS. The send gate still
// runs first, so a demo client's messages show real holds and blocks. A real client in the same tick still reaches its provider.
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { describeEvent } from "@/lib/automation/describe";
import { EXECUTORS } from "@/lib/automation/executors";
import type { SafePost } from "@/lib/automation/net";
import type { Json, TablesInsert } from "@/lib/database.types";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { fakeEmail, fakeSms, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let demo: Fixture; // an agency flagged is_demo, as the demo seed's is
let real: Fixture; // an ordinary agency, for the test that runs both in one tick
let owner: Member; // the demo agency's owner (outbound endpoints are made by an owner)

const created = { id: "t_created1", kind: "contact.created", params: {} };
const flow = (nodes: WorkflowNode[]): WorkflowDefinition => ({
  schema: 1,
  triggers: [created],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});
const email = (id: string, body: string): WorkflowNode => ({ id, type: "action", kind: "send_email", params: { subject: "Your request", body }, purpose: "transactional" });
const text = (id: string, body: string, params: Record<string, Json> = {}): WorkflowNode => ({ id, type: "action", kind: "send_sms", params: { body, ...params }, purpose: "transactional" });
const tag = (id: string, value: string): WorkflowNode => ({ id, type: "action", kind: "add_tag", params: { tag: value } });

async function client(fx: Fixture, name: string) {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name }).select("id").single(), "make a client");
}
async function contact(clientId: number, values: Partial<TablesInsert<"contacts">> = {}): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", ...values }).select("id").single(), "make a contact").id;
}
async function consent(clientId: number, contactId: number, channel: "sms" | "email") {
  ok(await admin.from("consents").insert({ client_id: clientId, contact_id: contactId, channel, purpose: "transactional", status: "granted", source: "test" }).select("id"), "record consent");
}
// Texts need a provider with an approved A2P registration (send gate rule 5), demo or not: the gate runs before the demo path.
async function texting(clientId: number) {
  ok(await admin.from("messaging_settings").insert({ client_id: clientId, sms_provider: "twilio", a2p_status: "approved", a2p_provider: "twilio" }).select("client_id"), "text through Twilio");
}
async function runOf(workflowId: number) {
  return ok(await admin.from("enrollments").select("id, status, error_code").eq("workflow_id", workflowId).single(), "read the run");
}
async function history(runId: number) {
  return ok(await admin.from("enrollment_events").select("kind, reason_code, detail, node_id").eq("enrollment_id", runId).order("id"), "read the history");
}
const messages = async (clientId: number) =>
  ok(await admin.from("messages").select("id, channel, status, provider_id, sent_at, body").eq("client_id", clientId).order("id"), "read the messages");
const steps = async (clientId: number) => ok(await admin.from("step_runs").select("node_id, status, provider_ref").eq("client_id", clientId).order("id"), "read the steps");
const activities = async (clientId: number) => ok(await admin.from("activities").select("type, body").eq("client_id", clientId).order("id"), "read the timeline");
const tasks = async (clientId: number) => ok(await admin.from("tasks").select("title").eq("client_id", clientId), "read the tasks");

// The run log's words for a history line, with the message joined in as the run log joins it (load.ts).
function words(line: { kind: string; reason_code: string | null; detail: Json; node_id: string | null }, message?: { channel: string; status: string }) {
  const detail = { ...(line.detail as Record<string, unknown>), ...(message && { channel: message.channel, demo: message.status === "demo" }) };
  return describeEvent({ kind: line.kind, reason_code: line.reason_code, detail, node_id: line.node_id, created_at: new Date().toISOString(), test: false }, { stepLabel: () => "the step", zone: "America/Chicago" });
}

// A zone where the hour now is between `from` and `to` (a 7-hour span), from a list whose neighbours are at most 4 hours apart (São Paulo
// to London in British summer time; every other pair is 3 or less), so one of them is always in such a span.
const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
function zoneWhere(from: number, to: number): string {
  const zone = ZONES.find((z) => hourIn(z) >= from && hourIn(z) <= to);
  if (!zone) throw new Error(`no zone is between ${from}:00 and ${to}:59 now`);
  return zone;
}
const openZone = () => zoneWhere(12, 18); // the quiet window (09:00–20:00, Sundays from 12:00) is open
const nightZone = () => zoneWhere(0, 6); // texts are held until morning

// The engine's log lines during a test, captured instead of printed (the run stays quiet); each must hold codes and ids only, never a
// message, an address or a number (step.ts logs { code, runId, nodeId, clientId }).
let logged: unknown[][] = [];
const engineTick = (deps: Parameters<typeof tick>[0] = {}) => tick({ ...deps, log: { error: (...line: unknown[]) => void logged.push(line) } });

beforeAll(async () => {
  demo = await Fixture.create(admin);
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", demo.agencyId).select("id"), "make the agency a demo");
  real = await Fixture.create(admin);
  owner = await demo.owner();
  // Events left by earlier runs or the demo seed would fill the first ticks' matching (50 a tick): match them now, once.
  for (let i = 0; i < 100 && demo.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});

afterEach(async () => {
  for (const line of logged) {
    const [where, fields] = line as [string, Record<string, unknown>];
    expect(where).toMatch(/^engine: /);
    expect(Object.keys(fields).every((key) => ["code", "runId", "nodeId", "clientId"].includes(key))).toBe(true);
    expect(JSON.stringify(fields)).not.toMatch(/@|\+1\d{10}|visit|request/i);
  }
  logged = [];
  vi.restoreAllMocks();
  await demo.resetClients();
  await real.resetClients();
});

afterAll(async () => {
  await demo?.cleanup();
  await real?.cleanup();
});

test("a demo agency's send calls no provider and records Demo: not sent", async () => {
  const c = await client(demo, "Demo email");
  // no messaging settings at all: a demo client needs no sender connected (no CONNECTION_MISSING)
  const { workflowId } = await publishWorkflow(demo, c, flow([email("n_mail01", "Thanks for your request, {{contact.first_name}}.")]));
  const contactId = await contact(c.id, { email: "ana@example.test" });
  await consent(c.id, contactId, "email");
  const mail = fakeEmail();
  await engineTick({ providers: { email: mail.sender } });

  expect(mail.sent).toHaveLength(0);
  const [message] = await messages(c.id);
  expect(message).toMatchObject({ channel: "email", status: "demo", provider_id: null, body: "Thanks for your request, Ana." });
  expect(message!.sent_at).not.toBeNull();
  expect(await steps(c.id)).toEqual([{ node_id: "n_mail01", status: "done", provider_ref: "demo" }]);
  expect(await activities(c.id)).toEqual([{ type: "email", body: { message_id: message!.id } }]);
  const run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  const sent = (await history(run.id)).find((line) => line.kind === "step_done" && line.node_id === "n_mail01")!;
  expect(words(sent, message)).toBe("Demo: not sent");
});

test("a demo agency's text calls no provider and records Demo: not sent, with its first-text STOP line", async () => {
  const c = await client(demo, "Demo text");
  await texting(c.id);
  const { workflowId } = await publishWorkflow(demo, c, flow([text("n_text0001", "Your visit is set.")]));
  const contactId = await contact(c.id, { phone: "+12125550166", timezone: openZone() });
  await consent(c.id, contactId, "sms");
  const sms = fakeSms();
  await engineTick({ providers: { sms: sms.sender } });

  expect(sms.sent).toHaveLength(0);
  const [message] = await messages(c.id);
  expect(message).toMatchObject({ channel: "sms", status: "demo", provider_id: null, body: "Demo text: Your visit is set. Reply STOP to opt out." });
  expect(await steps(c.id)).toEqual([{ node_id: "n_text0001", status: "done", provider_ref: "demo" }]);
  expect(await activities(c.id)).toEqual([{ type: "sms", body: { message_id: message!.id } }]);
  expect((await runOf(workflowId)).status).toBe("completed");
});

test("a demo agency's outbound webhook posts nothing", async () => {
  const c = await client(demo, "Demo hand-off");
  const [endpoint] = ok(
    await owner.client.rpc("webhook_endpoint_create", { p_client_id: c.id, p_direction: "out", p_name: "Zapier", p_url: "https://hooks.example.test/catch/1", p_field_list: ["contact.first_name"] }),
    "make an endpoint",
  );
  const { workflowId } = await publishWorkflow(demo, c, flow([{ id: "n_hook0001", type: "action", kind: "webhook.send", params: { endpoint_id: endpoint!.id, fields: ["contact.first_name"] } }, tag("n_tag00001", "handed_off")]));
  const contactId = await contact(c.id);
  const posted: string[] = [];
  const post: SafePost = async (url) => {
    posted.push(url);
    return { status: 200 };
  };
  await engineTick({ post });

  expect(posted).toEqual([]);
  expect(await steps(c.id)).toEqual([
    { node_id: "n_hook0001", status: "done", provider_ref: "demo" },
    { node_id: "n_tag00001", status: "done", provider_ref: null },
  ]);
  // nothing was delivered, so the endpoint records no delivery
  expect(ok(await admin.from("webhook_endpoints").select("last_status, last_delivery_at").eq("id", endpoint!.id).single(), "read the endpoint")).toEqual({ last_status: null, last_delivery_at: null });
  expect(ok(await admin.from("contacts").select("tags").eq("id", contactId).single(), "read the contact").tags).toEqual(["handed_off"]);
  expect((await runOf(workflowId)).status).toBe("completed");
});

// One sample step per registered executor. A connector task that adds an executor adds its sample here, so this test covers it too.
const EXECUTOR_SAMPLES: Record<string, (clientId: number) => Promise<Record<string, Json>>> = {
  "webhook.send": async (clientId) => {
    const [endpoint] = ok(
      await owner.client.rpc("webhook_endpoint_create", { p_client_id: clientId, p_direction: "out", p_name: "Hook", p_url: "https://hooks.example.test/catch/2", p_field_list: ["contact.email"] }),
      "make an endpoint",
    );
    return { endpoint_id: endpoint!.id, fields: ["contact.email"] };
  },
  internal_notice: async () => ({ to: "owners_and_admins" }), // Task 21: its task and its email to the team
  "calendar.create_event": async () => ({}), // Task 22: the run's appointment into Google Calendar
  "gbp.reply": async () => ({ text: "Thank you for the review." }), // Task 31: a reply on Google (the demo never asks for the switch either)
  "digest.send": async () => ({ to: "owners_and_admins", skip_if_empty: false }), // Task 23: the daily summary to the team
  "signing.send": async () => ({ template_id: 1, expires_in_days: 30, remind_every_days: 3 }), // Task 85b: no request is made for a demo client
  "payment.create_link": async () => ({ amount: { cents: 12_550 }, description: "Tune-up" }), // Task 24: no link is made for a demo client
  "payment.refund": async () => ({}), // Task 24: nor a refund
  "stripe.invoice_pay_link": async () => ({}), // Task 25: no Stripe call for a demo client
  "payment.cancel_subscription": async () => ({ at_period_end: true, which: "this" }), // Task 37: no cancel at the provider
  "payment.retry": async () => ({ channel: "email" }), // Task 37: no charge (and no invoice here: it fails into its task)
};

// Task 21 (EN85): a demo client set up to send through Gmail (a Google connection with the Gmail permission and an account, Gmail chosen as
// its sender) never reaches Google: no token exchange, no send. The step is "Demo: not sent", as for any sender.
test("a demo agency's email through Gmail never reaches Google", async () => {
  const c = await client(demo, "Demo Gmail");
  ok(await admin.from("messaging_settings").insert({ client_id: c.id, email_provider: "gmail" }).select("client_id"), "send email through Gmail");
  ok(
    await admin
      .from("connections")
      .insert({ client_id: c.id, provider: "google", status: "connected", scopes: ["https://www.googleapis.com/auth/gmail.send"], account_ref: "demo@example.test" })
      .select("id"),
    "a Google connection",
  );
  const { workflowId } = await publishWorkflow(demo, c, flow([email("n_mail01", "Thanks for your request, {{contact.first_name}}.")]));
  await contact(c.id, { email: "ana@example.test" });
  const calls: string[] = [];
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    calls.push(String(input instanceof Request ? input.url : input));
    return realFetch(input, init);
  });
  await engineTick(); // no sender handed in: the client's own (Gmail) would be used
  expect(calls.filter((url) => /googleapis|\/gmail\/|\/token$|127\.0\.0\.1:9/.test(url))).toEqual([]);
  expect(await steps(c.id)).toEqual([{ node_id: "n_mail01", status: "done", provider_ref: "demo" }]);
  expect((await messages(c.id))[0]).toMatchObject({ status: "demo", provider_id: null });
  expect((await runOf(workflowId)).status).toBe("completed");
});

test("no connector executor runs for a demo agency's client", async () => {
  expect(Object.keys(EXECUTOR_SAMPLES).sort()).toEqual(Object.keys(EXECUTORS).sort());
  const c = await client(demo, "Demo executors");
  const kinds = Object.keys(EXECUTORS);
  const spies = kinds.map((kind) => vi.spyOn(EXECUTORS, kind).mockRejectedValue(new Error(`${kind} reached its provider`)));
  const nodes = await Promise.all(kinds.map(async (kind, i): Promise<WorkflowNode> => ({ id: `n_exec${String(i).padStart(4, "0")}`, type: "action", kind, params: await EXECUTOR_SAMPLES[kind]!(c.id) })));
  const { workflowId } = await publishWorkflow(demo, c, flow(nodes));
  await contact(c.id, { email: "ana@example.test" });
  for (let i = 0; i < kinds.length + 1; i++) await engineTick();

  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  // Task 37: "Try the payment again" here has no invoice to work from, so it fails into its task (a step with no provider reference);
  // nothing reaches a provider
  expect(await steps(c.id)).toEqual(nodes.map((node) => ({ node_id: node.id, status: "done", provider_ref: node.type === "action" && node.kind === "payment.retry" ? null : "demo" })));
  expect((await runOf(workflowId)).status).toBe("completed");
});

test("the send gate still runs for a demo agency: a text without consent is blocked with its task, and nothing is sent", async () => {
  const c = await client(demo, "Demo blocked");
  await texting(c.id);
  const { workflowId } = await publishWorkflow(demo, c, flow([text("n_text0001", "Your visit is set.")]));
  await contact(c.id, { phone: "+12125550167", timezone: openZone() }); // no text consent
  const sms = fakeSms();
  await engineTick({ providers: { sms: sms.sender } });

  expect(sms.sent).toHaveLength(0);
  expect(await messages(c.id)).toEqual([]);
  expect(await tasks(c.id)).toEqual([{ title: "Text not sent: no SMS consent. Contact them another way." }]);
  const run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  const blocked = (await history(run.id)).find((line) => line.kind === "blocked")!;
  expect(words(blocked)).toBe("Blocked: no SMS consent → task created");
  // the engine logged the failed step by its code and ids (captured, not printed)
  expect(logged).toContainEqual(["engine: a step failed", { code: "NO_CONSENT", runId: run.id, nodeId: "n_text0001", clientId: c.id }]);
});

test("the send gate still runs for a demo agency: a text at night waits for the morning, and nothing is sent", async () => {
  const c = await client(demo, "Demo quiet");
  await texting(c.id);
  const { workflowId } = await publishWorkflow(demo, c, flow([text("n_text0001", "Your visit is set.")]));
  const contactId = await contact(c.id, { phone: "+12125550168", timezone: nightZone() });
  await consent(c.id, contactId, "sms");
  const sms = fakeSms();
  await engineTick({ providers: { sms: sms.sender } });

  expect(sms.sent).toHaveLength(0);
  expect(await messages(c.id)).toEqual([]);
  const run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["active", "QUIET_HOURS"]);
  expect((await history(run.id)).map((line) => [line.kind, line.reason_code])).toEqual([
    ["started", null],
    ["held", "QUIET_HOURS"],
  ]);
});

test("a demo agency's blocked text takes its email fallback, recorded Demo: not sent", async () => {
  const c = await client(demo, "Demo fallback");
  await texting(c.id);
  const { workflowId } = await publishWorkflow(demo, c, flow([text("n_text0001", "Your visit is set.", { email_fallback: { subject: "Your visit", body: "Hi {{contact.first_name}}, your visit is set." } })]));
  const contactId = await contact(c.id, { email: "ana@example.test", phone: "+12125550169", timezone: openZone() }); // no text consent
  await consent(c.id, contactId, "email");
  const mail = fakeEmail();
  const sms = fakeSms();
  await engineTick({ providers: { email: mail.sender, sms: sms.sender } });

  expect(sms.sent).toHaveLength(0);
  expect(mail.sent).toHaveLength(0);
  expect(await messages(c.id)).toMatchObject([{ channel: "email", status: "demo", body: "Hi Ana, your visit is set." }]);
  const run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  const blocked = (await history(run.id)).find((line) => line.kind === "blocked")!;
  expect(words(blocked)).toBe("Blocked: no SMS consent → email instead");
});

test("in one tick a demo client's email is recorded and a real client's goes to its provider", async () => {
  const demoClient = await client(demo, "Demo side");
  const realClient = await client(real, "Real side");
  ok(await admin.from("messaging_settings").insert({ client_id: realClient.id, email_provider: "gmail" }).select("client_id"), "set the real client's email provider");
  for (const c of [demoClient, realClient]) {
    await publishWorkflow(c === demoClient ? demo : real, c, flow([email("n_mail01", "Thanks for your request.")]));
    await contact(c.id, { email: `ana.${c.id}@example.test` });
  }
  const mail = fakeEmail();
  await engineTick({ providers: { email: mail.sender } });

  expect(mail.sent).toEqual([{ to: `ana.${realClient.id}@example.test`, subject: "Your request", body: "Thanks for your request." }]);
  expect((await messages(demoClient.id)).map((m) => m.status)).toEqual(["demo"]);
  expect((await messages(realClient.id)).map((m) => m.status)).toEqual(["sent"]);
});
