import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

// Google Ads lead forms (Task 47; developers.google.com/google-ads/webhook/docs/implementation, checked 2026-10-14): the key comes in the
// body as google_key, lead_id dedupes, names and addresses come from user_column_data by column_id, a 4xx is not retried by Google and
// a 5xx is. The kick is mocked (it needs a Next.js request scope); the test runs the tick itself.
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

async function googleHook() {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Google Ads leads" }).select("id").single(), "make a client");
  const p = PRESETS.google_ads!;
  const [made] = ok(
    await owner.client.rpc("webhook_endpoint_create", {
      p_client_id: c.id,
      p_direction: "in",
      p_name: p.label,
      p_preset: "google_ads",
      p_auth_mode: p.auth_mode,
      p_payload_key_path: p.payload_key_path,
    }),
    "make an endpoint",
  );
  return { id: made!.id, clientId: c.id, publicId: made!.public_id!, secret: made!.secret };
}

// Google's body for one lead, with this endpoint's key
const lead = (key: string | undefined, extra: Record<string, unknown> = {}) => ({ ...PRESETS.google_ads!.sample, google_key: key, ...extra });

async function post(publicId: string, body: unknown, headers: Record<string, string> = {}) {
  const request = new Request(`http://localhost/api/hooks/in/${publicId}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const response = await POST(request as never, { params: Promise.resolve({ publicId }) });
  return { status: response.status, json: (await response.json()) as unknown };
}

const contactsOf = async (clientId: number) =>
  ok(await admin.from("contacts").select("id, first_name, last_name, email, phone, source, tags, imported_at, custom").eq("client_id", clientId).order("id"), "read contacts");
const eventsOf = (clientId: number) => fx.automationEvents({ id: clientId } as TestClient);
const runsOf = async (workflowId: number) => ok(await admin.from("enrollments").select("status, contact_id").eq("workflow_id", workflowId), "read runs");
const speedToLead = {
  schema: 1 as const,
  triggers: [{ id: "t_trig0000", kind: "lead.received", params: { source: "google_ads" } }], // "Only leads from Google Ads lead forms"
  settings: { subject: "contact" as const, reentry: "after_end" as const, stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes: [{ id: "n_task0001", type: "action" as const, kind: "create_task", params: { title: "Call the new lead now" } }],
};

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
  expect(JSON.stringify(logged)).not.toMatch(/@example\.com|5550178|whsec_/); // codes and ids only
  vi.restoreAllMocks();
  await fx.resetClients();
});

test("a Google Ads lead creates a contact with source Google Ads and starts speed-to-lead", async () => {
  const h = await googleHook();
  const { workflowId } = await publishWorkflow(fx, { id: h.clientId }, speedToLead);
  expect(await post(h.publicId, lead(h.secret))).toEqual({ status: 200, json: { ok: true } });
  expect(kickEngine).toHaveBeenCalledTimes(1);
  const [contact, ...others] = await contactsOf(h.clientId);
  expect(others).toEqual([]);
  expect(contact).toMatchObject({ first_name: "Daniel", last_name: "Reyes", email: "daniel.reyes@example.com", phone: "+13125550178", source: "Google Ads", imported_at: null });
  expect(ok(await admin.from("consents").select("id").eq("client_id", h.clientId), "read consents")).toEqual([]); // no texting without consent
  await tick();
  expect(await runsOf(workflowId)).toEqual([{ status: "completed", contact_id: contact!.id }]);
});

test("a repeated lead_id makes one run", async () => {
  const h = await googleHook();
  const { workflowId } = await publishWorkflow(fx, { id: h.clientId }, speedToLead);
  expect((await post(h.publicId, lead(h.secret))).status).toBe(200);
  expect(await post(h.publicId, lead(h.secret, { gcl_id: "another" }))).toEqual({ status: 200, json: { ok: true, duplicate: true } });
  expect(eventsOf(h.clientId)).toBe(1);
  await tick();
  expect(await runsOf(workflowId)).toHaveLength(1);
});

test("a wrong google_key is refused with a 4xx (not retried by Google)", async () => {
  const h = await googleHook();
  for (const key of [`${h.secret}x`, "", undefined, h.secret.slice(0, -1)]) {
    const answer = await post(h.publicId, lead(key));
    expect(answer, String(key?.length)).toEqual({ status: 401, json: { error: "Unauthorized" } });
  }
  // only google_key in the body counts: the key in a header does not
  expect((await post(h.publicId, lead(undefined), { "x-trifecta-key": h.secret })).status).toBe(401);
  expect(await contactsOf(h.clientId)).toEqual([]);
  expect(kickEngine).not.toHaveBeenCalled();
});

test("test data is accepted and tagged test_lead", async () => {
  const h = await googleHook();
  const { workflowId } = await publishWorkflow(fx, { id: h.clientId }, speedToLead);
  expect(await post(h.publicId, lead(h.secret, { is_test: true, lead_id: "TeSter-1" }))).toEqual({ status: 200, json: { ok: true } });
  const [contact] = await contactsOf(h.clientId);
  expect(contact).toMatchObject({ first_name: "Daniel", source: "Google Ads", tags: ["test_lead"] });
  expect(contact!.imported_at, "a test lead is not counted as a new lead").not.toBeNull();
  expect(eventsOf(h.clientId), "and starts nothing").toBe(0);
  expect(kickEngine).not.toHaveBeenCalled();
  await tick();
  expect(await runsOf(workflowId)).toEqual([]);
  // the card shows that a test came through, not a live lead (fix round 2, N1)
  expect(ok(await admin.from("webhook_endpoints").select("last_status").eq("id", h.id).single(), "read the endpoint").last_status).toBe(202);
});

// fix round 1, I2: a business lead form asks for a work email and a work phone
test("a lead with only a work email and a work phone is saved with both", async () => {
  const h = await googleHook();
  const columns = [
    { column_id: "FULL_NAME", string_value: "Ann Lee" },
    { column_id: "WORK_EMAIL", string_value: "ann.lee@example.com" },
    { column_id: "WORK_PHONE", string_value: "+13125550111" },
    { column_id: "COMPANY_NAME", string_value: "Acme" },
  ];
  expect(await post(h.publicId, lead(h.secret, { lead_id: "LeAd-work", user_column_data: columns }))).toEqual({ status: 200, json: { ok: true } });
  expect(await contactsOf(h.clientId)).toMatchObject([{ first_name: "Ann", last_name: "Lee", email: "ann.lee@example.com", phone: "+13125550111", source: "Google Ads" }]);
  expect(eventsOf(h.clientId)).toBe(1);
});

test("a lead with no name, email or phone answers 422, so the card does not say it was saved", async () => {
  const h = await googleHook();
  const columns = [{ column_id: "COMPANY_NAME", string_value: "Acme" }];
  expect(await post(h.publicId, lead(h.secret, { lead_id: "LeAd-empty", user_column_data: columns }))).toEqual({ status: 422, json: { error: "No name, email or phone" } });
  expect(await contactsOf(h.clientId)).toEqual([]);
});

test("an unknown extra field is ignored", async () => {
  const h = await googleHook();
  const columns = [...(PRESETS.google_ads!.sample!.user_column_data as unknown[]), { column_id: "SOMETHING_NEW", string_value: "123-45-6789" }];
  const body = lead(h.secret, { lead_id: "LeAd-extra", lead_stage: "NEW", asset_group_id: 99, future_field: { nested: ["x"] }, user_column_data: columns });
  expect(await post(h.publicId, body)).toEqual({ status: 200, json: { ok: true } });
  const [contact, ...others] = await contactsOf(h.clientId);
  expect(others).toEqual([]);
  expect(contact).toMatchObject({ first_name: "Daniel", email: "daniel.reyes@example.com", source: "Google Ads", custom: {} });
  expect(JSON.stringify(contact)).not.toContain("123-45-6789");
});
