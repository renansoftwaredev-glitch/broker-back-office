import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

// POST /api/hooks/in/[publicId] (Task 11): signed inbound webhooks against the local database. The kick is mocked (it needs a Next.js
// request scope); a test that needs the engine runs one tick itself, as the kick would right after the answer.
vi.mock("@/lib/automation/kick", () => ({ kickEngine: vi.fn() }));

import { POST } from "@/app/api/hooks/in/[publicId]/route";
import { kickEngine } from "@/lib/automation/kick";
import { signStandardWebhook } from "@/lib/automation/webhooks";
import type { Json, TablesUpdate } from "@/lib/database.types";
import { clearWebhookFailures, dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, type TestClient, trackTestTrigger, webhookFailureProblems } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;
let owner: Member;
let logged: unknown[][] = [];

type Hook = { id: number; clientId: number; publicId: string; secret: string };

const LEAD_MAPPING = {
  fields: { first_name: "first_name", last_name: "last_name", email: "email", phone: "phone", source: "source", custom: { notes: "notes", budget: "budget" } },
  consent: { sms: "marketing", evidence_path: "consent" },
};

// A client with one inbound endpoint made by its owner (webhook_endpoint_create), then set up as the service role where members cannot.
async function hook(name: string, changes: TablesUpdate<"webhook_endpoints"> = {}): Promise<Hook> {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name }).select("id").single(), "make a client");
  const [made] = ok(await owner.client.rpc("webhook_endpoint_create", { p_client_id: c.id, p_direction: "in", p_name: "Site form", p_preset: "generic" }), "make an endpoint");
  ok(await admin.from("webhook_endpoints").update({ mapping: LEAD_MAPPING as unknown as NonNullable<Json>, ...changes }).eq("id", made!.id).select("id"), "set up the endpoint");
  return { id: made!.id, clientId: c.id, publicId: made!.public_id!, secret: made!.secret };
}

const now = () => Math.floor(Date.now() / 1000);
const signed = (secret: string, id: string, body: string, ts = now()) => ({
  "webhook-id": id,
  "webhook-timestamp": String(ts),
  "webhook-signature": signStandardWebhook(secret, id, ts, body),
});

async function deliver(publicId: string, body: string | ReadableStream, headers: Record<string, string> = {}) {
  const request = new Request(`http://localhost/api/hooks/in/${publicId}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
    ...(typeof body === "string" ? {} : { duplex: "half" }),
  } as RequestInit);
  const response = await POST(request as never, { params: Promise.resolve({ publicId }) });
  expect(response.headers.get("cache-control"), "every answer is no-store").toBe("no-store");
  return { status: response.status, json: (await response.json()) as unknown };
}

const lead = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ first_name: "Ana", last_name: "Lima", email: "ana.lima@example.com", phone: "(212) 555-0123", source: "Website form", consent: "Yes", ...extra });

const contactsOf = async (clientId: number) =>
  ok(await admin.from("contacts").select("id, first_name, email, phone, source, imported_at, custom, tags").eq("client_id", clientId).order("id"), "read contacts");
const consentsOf = async (clientId: number) =>
  ok(await admin.from("consents").select("channel, purpose, status, source, evidence").eq("client_id", clientId).order("id"), "read consents");
const eventsOf = (clientId: number) => fx.automationEvents({ id: clientId } as TestClient);
const endpointRow = async (id: number) => ok(await admin.from("webhook_endpoints").select("last_status, last_delivery_at").eq("id", id).single(), "read the endpoint");
const runsOf = async (workflowId: number) => ok(await admin.from("enrollments").select("status, contact_id").eq("workflow_id", workflowId), "read runs");

const speedToLead = (kinds: string[] = ["lead.received"]) => ({
  schema: 1 as const,
  triggers: kinds.map((kind, i) => ({ id: `t_trig000${i}`, kind, params: {} })),
  settings: { subject: "contact" as const, reentry: "after_end" as const, stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes: [
    { id: "n_tag0001", type: "action" as const, kind: "add_tag", params: { tag: "speed_to_lead" } },
    { id: "n_task0001", type: "action" as const, kind: "create_task", params: { title: "Call the new lead now" } },
  ],
});

beforeAll(async () => {
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  // Events left by earlier runs or the demo seed would take the first rounds of a tick: match them now, once.
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
afterAll(async () => {
  await fx?.cleanup();
});
beforeEach(() => {
  vi.mocked(kickEngine).mockClear();
  logged = [];
  for (const level of ["error", "warn", "log", "info"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  dropTestTriggers(); // fix round 3 (R1-m3): even after a test that timed out
  // carry 3: logs carry codes and ids only, never a body, an email, a phone or a secret
  expect(JSON.stringify(logged)).not.toMatch(/@example\.com|555-0123|5550123|whsec_|123-45-6789|4111/);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fx.resetClients();
});

test("a signed lead creates a contact with source and consent evidence and starts speed-to-lead", async () => {
  const h = await hook("Signed");
  const { workflowId } = await publishWorkflow(fx, { id: h.clientId }, speedToLead()); // on before the delivery (EN39)
  const body = lead();
  expect(await deliver(h.publicId, body, signed(h.secret, "msg_lead_1", body))).toEqual({ status: 200, json: { ok: true } });
  expect(kickEngine).toHaveBeenCalledTimes(1);

  const [contact, ...others] = await contactsOf(h.clientId);
  expect(others).toEqual([]);
  expect(contact).toMatchObject({ first_name: "Ana", email: "ana.lima@example.com", phone: "+12125550123", source: "Website form", imported_at: null });
  expect(await consentsOf(h.clientId)).toEqual([
    { channel: "sms", purpose: "marketing", status: "granted", source: "webhook:Site form", evidence: "Yes" },
  ]);
  expect(eventsOf(h.clientId)).toBe(1);
  const row = await endpointRow(h.id);
  expect(row.last_status).toBe(200);
  expect(Date.now() - Date.parse(row.last_delivery_at!)).toBeLessThan(60_000);

  // the kick's tick: the lead's first steps run in it (CW-2.2)
  const counts = await tick();
  expect(counts).toMatchObject({ events: 1, started: 1 });
  expect(await runsOf(workflowId)).toEqual([{ status: "completed", contact_id: contact!.id }]);
  expect((await contactsOf(h.clientId))[0]!.tags).toEqual(["speed_to_lead"]);
  expect(ok(await admin.from("tasks").select("title").eq("client_id", h.clientId), "read tasks")).toEqual([{ title: "Call the new lead now" }]);
});

test("one delivery is one event: a workflow on contact.created and New lead starts once, and a contact.created workflow starts too (EN35, EN51)", async () => {
  const h = await hook("One start");
  const both = await publishWorkflow(fx, { id: h.clientId }, speedToLead(["contact.created", "lead.received"]));
  const createdOnly = await publishWorkflow(fx, { id: h.clientId }, speedToLead(["contact.created"]));
  const body = lead();
  expect((await deliver(h.publicId, body, signed(h.secret, "msg_once", body))).status).toBe(200);
  expect(eventsOf(h.clientId)).toBe(1); // lead.received only: import_contacts is a bulk write (EN35), and resetting imported_at is not an insert
  await tick();
  expect(await runsOf(both.workflowId)).toHaveLength(1);
  // the delivery made the contact, so its one event also starts "Contact created" (EN51, Task 17), as GoHighLevel does
  expect(await runsOf(createdOnly.workflowId)).toHaveLength(1);
});

test("a duplicate delivery makes one run", async () => {
  const h = await hook("Twice");
  const { workflowId } = await publishWorkflow(fx, { id: h.clientId }, speedToLead());
  const body = lead();
  expect(await deliver(h.publicId, body, signed(h.secret, "msg_dup", body))).toEqual({ status: 200, json: { ok: true } });
  expect(await deliver(h.publicId, body, signed(h.secret, "msg_dup", body, now() + 5))).toEqual({ status: 200, json: { ok: true, duplicate: true } });
  expect(kickEngine).toHaveBeenCalledTimes(1);
  expect(eventsOf(h.clientId)).toBe(1);
  expect(await contactsOf(h.clientId)).toHaveLength(1);
  await tick();
  expect(await runsOf(workflowId)).toHaveLength(1);
  expect((await endpointRow(h.id)).last_status).toBe(200);
});

test("a redelivery after a member revoked consent leaves the revoke in force and creates nothing (EN47)", async () => {
  const h = await hook("Revoked");
  const body = lead();
  expect((await deliver(h.publicId, body, signed(h.secret, "msg_revoke", body))).status).toBe(200);
  const [contact] = await contactsOf(h.clientId);
  // the owner records the opt-out and clears the source the lead sent
  ok(
    await owner.client.from("consents").insert({ client_id: h.clientId, contact_id: contact!.id, channel: "sms", purpose: "marketing", status: "revoked", source: "staff" }).select("id"),
    "record the opt-out",
  );
  ok(await owner.client.from("contacts").update({ source: null }).eq("id", contact!.id).select("id"), "clear the source");
  vi.mocked(kickEngine).mockClear();
  expect(await deliver(h.publicId, body, signed(h.secret, "msg_revoke", body, now() + 10))).toEqual({ status: 200, json: { ok: true, duplicate: true } });
  expect(await consentsOf(h.clientId)).toEqual([
    { channel: "sms", purpose: "marketing", status: "granted", source: "webhook:Site form", evidence: "Yes" },
    { channel: "sms", purpose: "marketing", status: "revoked", source: "staff", evidence: null },
  ]);
  expect(await contactsOf(h.clientId)).toMatchObject([{ id: contact!.id, source: null }]);
  expect(eventsOf(h.clientId)).toBe(1);
  expect(kickEngine).not.toHaveBeenCalled();
  expect((await endpointRow(h.id)).last_status).toBe(200);

  // a lead with no email or phone cannot be matched again, so only the dedupe keeps it single
  const nameOnly = JSON.stringify({ first_name: "Nobody" });
  for (let i = 0; i < 2; i++) expect((await deliver(h.publicId, nameOnly, signed(h.secret, "msg_nobody", nameOnly, now() + i))).status).toBe(200);
  expect((await contactsOf(h.clientId)).filter((c) => c.first_name === "Nobody")).toHaveLength(1);
});

test("consent goes only to the number the lead gave (EN48)", async () => {
  const h = await hook("Other number");
  ok(await admin.from("contacts").insert({ client_id: h.clientId, first_name: "Ana", email: "ana.lima@example.com", phone: "+12125550188" }).select("id"), "make the contact");
  const before = eventsOf(h.clientId); // the contact made by hand has its own contact.created
  const body = lead(); // the same email, another number
  expect(await deliver(h.publicId, body, signed(h.secret, "msg_other_number", body))).toEqual({ status: 200, json: { ok: true } });
  expect(await contactsOf(h.clientId)).toMatchObject([{ email: "ana.lima@example.com", phone: "+12125550188" }]); // fill-only keeps the stored number
  expect(await consentsOf(h.clientId)).toEqual([]); // the lead never gave +12125550188
  expect(eventsOf(h.clientId)).toBe(before + 1);
});

test("a stored mapping of {} uses the preset; one that does not read uses the generic mapping with no consent, and says so by code (M5)", async () => {
  const empty = await hook("Empty mapping", { mapping: {} });
  const body = lead();
  expect((await deliver(empty.publicId, body, signed(empty.secret, "msg_empty", body))).status).toBe(200);
  expect(await contactsOf(empty.clientId)).toMatchObject([{ first_name: "Ana", email: "ana.lima@example.com", source: "Website form" }]);
  expect(logged).toEqual([]);

  const broken = await hook("Broken mapping", { mapping: { fields: { nickname: "first_name" }, consent: { sms: "marketing" } } });
  expect((await deliver(broken.publicId, body, signed(broken.secret, "msg_broken_mapping", body))).status).toBe(200);
  expect(await contactsOf(broken.clientId)).toMatchObject([{ first_name: "Ana", email: "ana.lima@example.com" }]);
  expect(await consentsOf(broken.clientId)).toEqual([]);
  expect(logged).toEqual([["webhook mapping invalid", { code: "MAPPING_INVALID", endpointId: broken.id }]]);
});

test("consent counts only on a yes at the evidence path, and transactional consent needs no proof (EN52, EN52b)", async () => {
  const h = await hook("Consent words");
  for (const [i, answer] of ["unchecked", "n", "declined", "I agree to texts"].entries()) {
    const body = lead({ email: `no.${i}@example.com`, phone: `(212) 555-014${i}`, consent: answer });
    expect((await deliver(h.publicId, body, signed(h.secret, `msg_no_${i}`, body))).status).toBe(200);
  }
  expect(await contactsOf(h.clientId)).toHaveLength(4);
  expect(await consentsOf(h.clientId)).toEqual([]);

  // marketing consent without an evidence path never saves through the editor (mappingSchema); transactional consent may go without one
  const t = await hook("Transactional", { mapping: { fields: { email: "email" }, consent: { email: "transactional" } } });
  const body = lead();
  expect((await deliver(t.publicId, body, signed(t.secret, "msg_tx", body))).status).toBe(200);
  expect(await consentsOf(t.clientId)).toEqual([{ channel: "email", purpose: "transactional", status: "granted", source: "webhook:Site form", evidence: null }]);
});

test("a delivery with nothing to save answers 200, adds no event and does not kick the engine (M6)", async () => {
  const h = await hook("Nothing");
  const body = JSON.stringify({ utm_campaign: "spring" });
  expect(await deliver(h.publicId, body, signed(h.secret, "msg_nothing", body))).toEqual({ status: 200, json: { ok: true } });
  expect(await contactsOf(h.clientId)).toEqual([]);
  // a signed sender retries anything but a 2xx, so it gets 200; the card still shows that nothing came through (fix round 1, I3)
  expect((await endpointRow(h.id)).last_status).toBe(422);
  expect(eventsOf(h.clientId)).toBe(0);
  expect(kickEngine).not.toHaveBeenCalled();
});

test("client A's signature on client B's endpoint is refused", async () => {
  const a = await hook("Client A");
  const b = await hook("Client B");
  const body = lead();
  expect(await deliver(b.publicId, body, signed(a.secret, "msg_cross", body))).toEqual({ status: 401, json: { error: "Unauthorized" } });
  expect(await contactsOf(b.clientId)).toEqual([]);
  expect(await consentsOf(b.clientId)).toEqual([]);
  expect(eventsOf(b.clientId)).toBe(0);
  expect(kickEngine).not.toHaveBeenCalled();
  expect((await endpointRow(b.id)).last_status).toBe(401); // the endpoint's own status line, so the owner sees the failed delivery
});

test("an old timestamp is refused, and so is an unsigned delivery", async () => {
  const h = await hook("Stale");
  const body = lead();
  expect(await deliver(h.publicId, body, signed(h.secret, "msg_old", body, now() - 310))).toEqual({ status: 401, json: { error: "Unauthorized" } });
  expect(await deliver(h.publicId, body, signed(h.secret, "msg_ahead", body, now() + 310))).toEqual({ status: 401, json: { error: "Unauthorized" } });
  expect(await deliver(h.publicId, body)).toEqual({ status: 401, json: { error: "Unauthorized" } });
  expect(await contactsOf(h.clientId)).toEqual([]);
  expect(eventsOf(h.clientId)).toBe(0);
});

test("a body over 256 KB is refused with 413 before verification", async () => {
  const h = await hook("Big");
  const tooBig = JSON.stringify({ email: "big@example.com", pad: "x".repeat(262_145) });
  expect(await deliver(h.publicId, tooBig, signed(h.secret, "msg_big", tooBig))).toEqual({ status: 413, json: { error: "Too large" } });
  // the declared length alone is enough, and a stream with no length is cut off as it is read
  expect(await deliver(h.publicId, "{}", { "content-length": "262145" })).toEqual({ status: 413, json: { error: "Too large" } });
  const stream = new ReadableStream({
    start(controller) {
      for (let i = 0; i < 70; i++) controller.enqueue(new Uint8Array(4096).fill(32));
      controller.close();
    },
  });
  expect(await deliver(h.publicId, stream)).toEqual({ status: 413, json: { error: "Too large" } });
  // the same answer for an endpoint that does not exist: the size is checked first
  expect(await deliver("AAAAAAAAAAAAAAAAAAAAAAAA", tooBig)).toEqual({ status: 413, json: { error: "Too large" } });
  expect((await endpointRow(h.id)).last_status).toBeNull();
  expect(await contactsOf(h.clientId)).toEqual([]);

  // exactly 262,144 bytes is taken
  const fits = JSON.stringify({ email: "fits@example.com", pad: "" });
  const padded = JSON.stringify({ email: "fits@example.com", pad: "x".repeat(262_144 - Buffer.byteLength(fits)) });
  expect(Buffer.byteLength(padded)).toBe(262_144);
  expect((await deliver(h.publicId, padded, signed(h.secret, "msg_fits", padded))).status).toBe(200);
});

test("a disabled or unknown endpoint answers 404", async () => {
  const h = await hook("Disabled");
  ok(await owner.client.from("webhook_endpoints").update({ enabled: false }).eq("id", h.id).select("id"), "switch the endpoint off"); // an owner's column grant
  const body = lead();
  const answers = [
    await deliver(h.publicId, body, signed(h.secret, "msg_off", body)),
    await deliver("AAAAAAAAAAAAAAAAAAAAAAAA", body, signed(h.secret, "msg_off", body)),
    await deliver("short", body),
    await deliver("A".repeat(25), body),
    await deliver("AAAAAAAAAAAAAAAAAAAAAAA$", body),
  ];
  for (const answer of answers) expect(answer).toEqual({ status: 404, json: { error: "Not found" } }); // the same answer, whichever it is
  expect(await contactsOf(h.clientId)).toEqual([]);
  expect((await endpointRow(h.id)).last_status).toBeNull();
});

// Task 92 (no oracle): an endpoint whose secret is gone, and one of a client in Deleted, answer as an unknown one does, signed or not, and
// count nothing toward the address's lockout
test("an endpoint with no secret, or of a client in Deleted, answers 404 as an unknown one does", async () => {
  const keyless = await hook("Keyless");
  superuserExec(`delete from vault.secrets where name = 'conn_hook_${keyless.id}'`);
  const gone = await hook("Deleted");
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", gone.clientId).select("id"), "move the client to Deleted");
  const body = lead();
  for (const h of [keyless, gone]) {
    for (const headers of [signed(h.secret, "msg_gone", body), signed("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "msg_gone", body), {}]) {
      expect(await deliver(h.publicId, body, headers)).toEqual({ status: 404, json: { error: "Not found" } });
    }
    expect(await contactsOf(h.clientId)).toEqual([]);
  }
  for (let i = 0; i < 125; i++) expect((await deliver(keyless.publicId, body)).status).toBe(404); // never locked out: nothing is refused
  expect((await endpointRow(keyless.id)).last_status).toBe(404); // review m7: its own card records the delivery; no sender sees that
});

test("payload_key mode accepts the right key and refuses another", async () => {
  const h = await hook("Payload key", { auth_mode: "payload_key", payload_key_path: "google_key", id_path: "lead_id" });
  const body = (key: unknown, id = "L-1") => JSON.stringify({ google_key: key, lead_id: id, email: "key.lead@example.com", first_name: "Kay" });
  expect(await deliver(h.publicId, body("wrong"))).toEqual({ status: 401, json: { error: "Unauthorized" } });
  expect(await deliver(h.publicId, body(undefined))).toEqual({ status: 401, json: { error: "Unauthorized" } });
  expect(await deliver(h.publicId, body(h.secret + "x"))).toEqual({ status: 401, json: { error: "Unauthorized" } });
  expect(await contactsOf(h.clientId)).toEqual([]);
  expect(await deliver(h.publicId, body(h.secret))).toEqual({ status: 200, json: { ok: true } });
  expect(await contactsOf(h.clientId)).toMatchObject([{ email: "key.lead@example.com" }]);
  // the external id comes from id_path: the same lead id again is a duplicate
  expect(await deliver(h.publicId, body(h.secret))).toEqual({ status: 200, json: { ok: true, duplicate: true } });
  expect(eventsOf(h.clientId)).toBe(1);
});

test("header_key mode accepts the right header and refuses another", async () => {
  const h = await hook("Header key", { auth_mode: "header_key", header_name: "x-trifecta-key" });
  const body = lead({ email: "header.lead@example.com" });
  expect(await deliver(h.publicId, body, { "x-trifecta-key": "nope" })).toEqual({ status: 401, json: { error: "Unauthorized" } });
  expect(await deliver(h.publicId, body)).toEqual({ status: 401, json: { error: "Unauthorized" } });
  expect(await deliver(h.publicId, body, { "x-trifecta-key": h.secret })).toEqual({ status: 200, json: { ok: true } });
  // no webhook-id and no id path: the body's SHA-256 is the delivery's id, so the same body again is a duplicate
  expect(await deliver(h.publicId, body, { "x-trifecta-key": h.secret })).toEqual({ status: 200, json: { ok: true, duplicate: true } });
});

test("a contact made by intake counts as a lead", async () => {
  const h = await hook("Leads");
  const body = lead();
  expect((await deliver(h.publicId, body, signed(h.secret, "msg_new", body))).status).toBe(200);
  expect((await contactsOf(h.clientId))[0]!.imported_at).toBeNull(); // the dashboard and HQ count it as a new lead

  // a contact a CSV import made stays imported when a delivery fills it
  const imported = ok(
    await admin.from("contacts").insert({ client_id: h.clientId, email: "old.import@example.com", imported_at: new Date().toISOString() }).select("id").single(),
    "make an imported contact",
  );
  const again = lead({ email: "old.import@example.com", phone: null });
  expect((await deliver(h.publicId, again, signed(h.secret, "msg_old_contact", again))).status).toBe(200);
  const filled = (await contactsOf(h.clientId)).find((c) => c.id === imported.id)!;
  expect(filled.imported_at).not.toBeNull();
  expect(filled.first_name).toBe("Ana"); // filled, never overwritten (R42)
});

test("an endpoint that is not a lead source emits Webhook received, and its contacts are not counted as leads", async () => {
  const h = await hook("Not leads", { lead_source: false });
  const onLead = await publishWorkflow(fx, { id: h.clientId }, speedToLead(["lead.received"]));
  const onHook = await publishWorkflow(fx, { id: h.clientId }, speedToLead(["webhook.received"]));
  const body = lead();
  expect((await deliver(h.publicId, body, signed(h.secret, "msg_hook", body))).status).toBe(200);
  expect((await contactsOf(h.clientId))[0]!.imported_at).not.toBeNull();
  await tick();
  expect(await runsOf(onLead.workflowId)).toEqual([]);
  expect(await runsOf(onHook.workflowId)).toHaveLength(1);
});

test("a lead whose custom field holds an SSN is created without it and answers 200", async () => {
  const h = await hook("Sensitive");
  ok(
    await admin.from("field_definitions").insert([
      { client_id: h.clientId, object: "contact", key: "notes", label: "Notes", type: "text" },
      { client_id: h.clientId, object: "contact", key: "budget", label: "Budget", type: "number" },
    ]).select("id"),
    "add custom fields",
  );
  const body = lead({ first_name: "Ana 123-45-6789", notes: "SSN 123-45-6789, call after 5", budget: "4111 1111 1111 1111" });
  expect(await deliver(h.publicId, body, signed(h.secret, "msg_ssn", body))).toEqual({ status: 200, json: { ok: true } });
  const [contact] = await contactsOf(h.clientId);
  expect(contact).toMatchObject({ first_name: "Ana [removed]", custom: { notes: "SSN [removed], call after 5" } });
  expect(JSON.stringify(contact)).not.toMatch(/123-45-6789|4111/);
});

test("a custom value the field refuses is left out and the lead is still created", async () => {
  const h = await hook("Bad value");
  ok(await admin.from("field_definitions").insert({ client_id: h.clientId, object: "contact", key: "budget", label: "Budget", type: "number" }).select("id"), "add a field");
  const body = lead({ budget: "lots", notes: "no such field" });
  expect((await deliver(h.publicId, body, signed(h.secret, "msg_bad_value", body))).status).toBe(200);
  expect(await contactsOf(h.clientId)).toMatchObject([{ email: "ana.lima@example.com", custom: {} }]);
});

// C576 fix round 1 (EN900 item 3): a long note is cut as a CSV row's is; a ZIP that is not one is left out, logged by field and reason only
test("a long custom note is cut to 5000 characters and a bad ZIP is left out with a logged reason; the lead is created", async () => {
  const h = await hook("Bounds", { mapping: { ...LEAD_MAPPING, fields: { ...LEAD_MAPPING.fields, custom: { notes: "notes", home_zip: "zip" } } } as unknown as NonNullable<Json> });
  ok(
    await admin.from("field_definitions").insert([
      { client_id: h.clientId, object: "contact", key: "notes", label: "Notes", type: "text" },
      { client_id: h.clientId, object: "contact", key: "home_zip", label: "Home ZIP code", type: "text" },
    ]).select("id"),
    "add custom fields",
  );
  const body = lead({ notes: "n".repeat(6000), zip: "ABCDE" });
  expect((await deliver(h.publicId, body, signed(h.secret, "msg_bounds", body))).status).toBe(200);
  expect(await contactsOf(h.clientId)).toMatchObject([{ email: "ana.lima@example.com", custom: { notes: "n".repeat(5000) } }]);
  const lines = JSON.stringify(logged);
  expect(lines).toContain("custom.home_zip: not a 5-digit ZIP code, left out");
  expect(lines).toContain("custom.notes: cut to 5000 characters");
  expect(lines).not.toContain("ABCDE");
});

test("a body that is not JSON answers 400 and writes nothing", async () => {
  const h = await hook("Not JSON");
  const body = "first_name=Ana&email=ana%40example.com";
  expect(await deliver(h.publicId, body, signed(h.secret, "msg_form", body))).toEqual({ status: 400, json: { error: "Invalid JSON" } });
  expect(await contactsOf(h.clientId)).toEqual([]);
  expect(eventsOf(h.clientId)).toBe(0);
  expect((await endpointRow(h.id)).last_status).toBe(400);
});

test("a failure answers 500 and logs a code only", async () => {
  const h = await hook("Broken");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  const body = lead();
  expect(await deliver(h.publicId, body, signed(h.secret, "msg_broken", body))).toEqual({ status: 500, json: { error: "Failed" } });
  expect(logged).toEqual([["webhook failed", { code: "UNEXPECTED" }]]);
  vi.unstubAllEnvs();
  expect(await contactsOf(h.clientId)).toEqual([]);
});

// Task 92 (C81, Task 48 review M4): a failure every retry repeats (SQLSTATE class 22 or 23) answers 200, so the sender does not retry it
// forever; the endpoint still shows it failed (500) and the log has its code. Contention still answers 500 and the sender tries again.
test("a delivery that fails the same way on every retry answers 200 and shows as failed; contention answers 500", async () => {
  const h = await hook("Settled failure");
  const fn = `test_hook_fail_${h.clientId}`;
  trackTestTrigger(fn, "contacts");
  const fail = (state: string) => superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '${state}'; end $f$`);
  fail("40001");
  superuserExec(`create trigger ${fn} before insert on public.contacts for each row when (new.client_id = ${h.clientId}) execute function public.${fn}()`);
  try {
    const body = lead();
    expect(await deliver(h.publicId, body, signed(h.secret, "msg_settled", body))).toEqual({ status: 500, json: { error: "Failed" } });
    fail("23514");
    clearWebhookFailures();
    expect(await deliver(h.publicId, body, signed(h.secret, "msg_settled", body))).toEqual({ status: 200, json: { error: "Failed" } });
    expect((await endpointRow(h.id)).last_status).toBe(500);
    expect(logged).toContainEqual(["webhook failed", { code: "DB_23514", endpointId: h.id }]);
    expect(await contactsOf(h.clientId)).toEqual([]);
    // fix round 2 (EN240): not money, so a Health problem only when the same code repeats more than 3 times within the hour
    for (let i = 0; i < 2; i++) expect((await deliver(h.publicId, body, signed(h.secret, "msg_settled", body))).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await webhookFailureProblems()).toEqual([]);
    expect((await deliver(h.publicId, body, signed(h.secret, "msg_settled", body))).status).toBe(200);
    expect((await webhookFailureProblems(1)).map((p) => p.words)).toEqual(["Incoming webhooks could not be saved 4 times within an hour, the same way each time (code 23514)."]);
  } finally {
    clearWebhookFailures();
    superuserExec(`drop trigger if exists ${fn} on public.contacts`);
    superuserExec(`drop function if exists public.${fn}()`);
  }
});
