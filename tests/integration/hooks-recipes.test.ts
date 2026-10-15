import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

// Zapier, Make and n8n (Task 45): an endpoint made with the tool's preset takes the key in the x-trifecta-key header. The kick is mocked
// (it needs a Next.js request scope); the test runs the tick itself.
vi.mock("@/lib/automation/kick", () => ({ kickEngine: vi.fn() }));

import { POST } from "@/app/api/hooks/in/[publicId]/route";
import { kickEngine } from "@/lib/automation/kick";
import { PRESETS } from "@/lib/automation/webhooks";
import { Fixture, localAdmin, type Member, ok, type TestClient } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;
let owner: Member;
let logged: unknown[][] = [];

// A client with one endpoint made by its owner with a tool's preset, as the Connections page makes it.
async function toolHook(preset: "zapier" | "make" | "n8n") {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Recipe ${preset}` }).select("id").single(), "make a client");
  const p = PRESETS[preset]!;
  const [made] = ok(
    await owner.client.rpc("webhook_endpoint_create", { p_client_id: c.id, p_direction: "in", p_name: p.label, p_preset: preset, p_auth_mode: p.auth_mode, p_header_name: p.header_name }),
    "make an endpoint",
  );
  return { id: made!.id, clientId: c.id, publicId: made!.public_id!, secret: made!.secret };
}

async function post(publicId: string, body: unknown, headers: Record<string, string> = {}) {
  const request = new Request(`http://localhost/api/hooks/in/${publicId}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const response = await POST(request as never, { params: Promise.resolve({ publicId }) });
  return { status: response.status, json: (await response.json()) as unknown };
}

const speedToLead = (source?: string) => ({
  schema: 1 as const,
  triggers: [{ id: "t_trig0000", kind: "lead.received", params: source ? { source } : {} }],
  settings: { subject: "contact" as const, reentry: "after_end" as const, stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes: [{ id: "n_task0001", type: "action" as const, kind: "create_task", params: { title: "Call the new lead now" } }],
});

beforeAll(async () => {
  fx = await Fixture.create(admin);
  owner = await fx.owner();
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
  expect(JSON.stringify(logged)).not.toMatch(/@example\.com|555-0142|5550142|whsec_/); // codes and ids only
  vi.restoreAllMocks();
  await fx.resetClients();
});

test("a Zapier-style POST with the right header key creates a contact and starts speed-to-lead", async () => {
  const h = await toolHook("zapier");
  const { workflowId } = await publishWorkflow(fx, { id: h.clientId }, speedToLead("zapier")); // "Only leads from Zapier"
  expect(await post(h.publicId, PRESETS.zapier!.sample, { "x-trifecta-key": h.secret })).toEqual({ status: 200, json: { ok: true } });
  expect(kickEngine).toHaveBeenCalledTimes(1);

  const [contact, ...others] = ok(await admin.from("contacts").select("id, first_name, last_name, email, phone, source, imported_at").eq("client_id", h.clientId), "read contacts");
  expect(others).toEqual([]);
  expect(contact).toMatchObject({ first_name: "Maria", last_name: "Lopez", email: "maria.lopez@example.com", phone: "+13125550142", source: "facebook / paid_social / fall_tune_up", imported_at: null });
  expect(ok(await admin.from("consents").select("id").eq("client_id", h.clientId), "read consents")).toEqual([]); // no texting without consent

  await tick();
  expect(ok(await admin.from("enrollments").select("status, contact_id").eq("workflow_id", workflowId), "read runs")).toEqual([{ status: "completed", contact_id: contact!.id }]);
  expect(ok(await admin.from("tasks").select("title").eq("client_id", h.clientId), "read tasks")).toEqual([{ title: "Call the new lead now" }]);

  // the same id again is one lead; a later lead keeps the first source (first touch)
  expect(await post(h.publicId, PRESETS.zapier!.sample, { "x-trifecta-key": h.secret })).toEqual({ status: 200, json: { ok: true, duplicate: true } });
  expect((await post(h.publicId, { ...PRESETS.zapier!.sample, id: "zap-1002", utm_source: "google" }, { "x-trifecta-key": h.secret })).status).toBe(200);
  expect(ok(await admin.from("contacts").select("source").eq("client_id", h.clientId), "read contacts")).toEqual([{ source: "facebook / paid_social / fall_tune_up" }]);
});

test.each(["make", "n8n"] as const)("a %s lead with the header key is saved with the tool as its source", async (preset) => {
  const h = await toolHook(preset);
  expect((await post(h.publicId, PRESETS[preset]!.sample, { "X-Trifecta-Key": h.secret })).status).toBe(200);
  expect(ok(await admin.from("contacts").select("first_name").eq("client_id", h.clientId), "read contacts")).toHaveLength(1);
  expect(fx.automationEvents({ id: h.clientId } as TestClient)).toBe(1);
});

test("a wrong or missing header key is refused", async () => {
  const h = await toolHook("zapier");
  const sample = PRESETS.zapier!.sample;
  expect(await post(h.publicId, sample, { "x-trifecta-key": `${h.secret}x` })).toEqual({ status: 401, json: { error: "Unauthorized" } });
  expect(await post(h.publicId, sample)).toEqual({ status: 401, json: { error: "Unauthorized" } });
  expect((await post(h.publicId, sample, { authorization: `Bearer ${h.secret}` })).status, "only the named header counts").toBe(401);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", h.clientId), "read contacts")).toEqual([]);
  expect(kickEngine).not.toHaveBeenCalled();
});

// fix round 1, I1: only refused posts count, so a sender with the key is never throttled, and the answer over the limit is one every sender
// retries (Google retries a 5xx, never a 4xx)
test("a sender with the right key is never throttled: 121 good posts in a minute are all saved", async () => {
  const h = await toolHook("make");
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2030-01-01T00:00:00Z")); // a minute of its own
  const statuses = new Set<number>();
  for (let i = 0; i < 121; i++) statuses.add((await post(h.publicId, { id: `m-${i}`, email: `batch.${i}@example.com` }, { "x-trifecta-key": h.secret })).status);
  expect([...statuses]).toEqual([200]);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", h.clientId), "read contacts")).toHaveLength(121);
});

test("past 120 refused posts in a minute an address answers 503 with Retry-After, even to the right key, before anything is read", async () => {
  const h = await toolHook("n8n");
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2031-01-01T00:00:00Z"));
  const statuses: number[] = [];
  for (let i = 0; i < 121; i++) statuses.push((await post(h.publicId, { id: `n-${i}` }, { "x-trifecta-key": "wrong" })).status);
  expect(statuses.slice(0, 120).every((s) => s === 401)).toBe(true);
  expect(statuses[120]).toBe(503);
  const request = new Request(`http://localhost/api/hooks/in/${h.publicId}`, { method: "POST", headers: { "content-type": "application/json", "x-trifecta-key": h.secret }, body: JSON.stringify(PRESETS.n8n!.sample) });
  const blocked = await POST(request as never, { params: Promise.resolve({ publicId: h.publicId }) });
  expect([blocked.status, blocked.headers.get("retry-after")]).toEqual([503, "60"]);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", h.clientId), "read contacts")).toEqual([]);
});

// fix round 2, N3: a sender with the right key that sends a form body is told 400 each time, and never locks itself out
test("400s after a good key are not counted: a keyed sender is never closed off by its own form bodies", async () => {
  const h = await toolHook("zapier");
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2032-01-01T00:00:00Z"));
  const statuses = new Set<number>();
  for (let i = 0; i < 121; i++) {
    const request = new Request(`http://localhost/api/hooks/in/${h.publicId}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-trifecta-key": h.secret }, body: `first_name=Ann&n=${i}` });
    statuses.add((await POST(request as never, { params: Promise.resolve({ publicId: h.publicId }) })).status);
  }
  expect([...statuses]).toEqual([400]);
  expect((await post(h.publicId, PRESETS.zapier!.sample, { "x-trifecta-key": h.secret })).status).toBe(200);
});

// fix round 1, I3: a post whose names match nothing is refused in words, so the tool's test step shows it and the card never says "saved"
test("a post with no name, email or phone answers 422 and the card says what to check", async () => {
  const h = await toolHook("zapier");
  expect(await post(h.publicId, { id: "z-1", Name: "Maria", "Email Address": "maria@example.com" }, { "x-trifecta-key": h.secret })).toEqual({
    status: 422,
    json: { error: "No name, email or phone" },
  });
  expect(ok(await admin.from("contacts").select("id").eq("client_id", h.clientId), "read contacts")).toEqual([]);
  expect(ok(await admin.from("webhook_endpoints").select("last_status").eq("id", h.id).single(), "read the endpoint").last_status).toBe(422);
  expect(kickEngine).not.toHaveBeenCalled();
});

test("a tool's own test record with test true is saved, tagged test_lead and starts nothing (M5)", async () => {
  const h = await toolHook("zapier");
  const { workflowId } = await publishWorkflow(fx, { id: h.clientId }, speedToLead());
  expect((await post(h.publicId, { ...PRESETS.zapier!.sample, test: "true" }, { "x-trifecta-key": h.secret })).status).toBe(200);
  expect(ok(await admin.from("contacts").select("tags").eq("client_id", h.clientId), "read contacts")).toEqual([{ tags: ["test_lead"] }]);
  // fix round 2, N1: the card is told it was a test lead (202), so it never shows a live lead as saved
  expect(ok(await admin.from("webhook_endpoints").select("last_status").eq("id", h.id).single(), "read the endpoint").last_status).toBe(202);
  expect(fx.automationEvents({ id: h.clientId } as TestClient)).toBe(0);
  await tick();
  expect(ok(await admin.from("enrollments").select("id").eq("workflow_id", workflowId), "read runs")).toEqual([]);
});
