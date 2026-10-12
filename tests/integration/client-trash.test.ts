import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

// Ruling EN100 against the local database: a client in Deleted is out of reach of the service-role paths too. The riskiest two run here
// end to end: a webhook delivery (the route answers the same 404 as for an unknown address and saves nothing) and an engine tick (a lead
// queued just before the delete starts nothing until the client is restored). The kick is mocked (it needs a Next.js request scope).
vi.mock("@/lib/automation/kick", () => ({ kickEngine: vi.fn() }));

import { POST } from "@/app/api/hooks/in/[publicId]/route";
import { kickEngine } from "@/lib/automation/kick";
import { signStandardWebhook } from "@/lib/automation/webhooks";
import type { Json } from "@/lib/database.types";
import { newLinkToken } from "@/lib/proposals/token";
import { resolveDocumentLink } from "@/lib/vault/link";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
let fx: Fixture;
let owner: Member;

type Hook = { id: number; clientId: number; publicId: string; secret: string };

// A client with one inbound endpoint made by its owner, mapped for a lead.
async function hook(name: string): Promise<Hook> {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name }).select("id").single(), "make a client");
  const [made] = ok(await owner.client.rpc("webhook_endpoint_create", { p_client_id: c.id, p_direction: "in", p_name: "Site form", p_preset: "generic" }), "make an endpoint");
  const mapping = { fields: { first_name: "first_name", email: "email" } };
  ok(await admin.from("webhook_endpoints").update({ mapping: mapping as unknown as NonNullable<Json> }).eq("id", made!.id).select("id"), "map the endpoint");
  return { id: made!.id, clientId: c.id, publicId: made!.public_id!, secret: made!.secret };
}

async function deliver(h: Hook, id: string, body = JSON.stringify({ first_name: "Ana", email: "ana.trash@example.com" })) {
  const ts = Math.floor(Date.now() / 1000);
  const request = new Request(`http://localhost/api/hooks/in/${h.publicId}`, {
    method: "POST",
    headers: { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": signStandardWebhook(h.secret, id, ts, body) },
    body,
  });
  const response = await POST(request as never, { params: Promise.resolve({ publicId: h.publicId }) });
  return { status: response.status, json: (await response.json()) as unknown, cache: response.headers.get("cache-control") };
}

// the owner's own calls, as the app makes them (both return nothing)
async function done(call: PromiseLike<{ error: { code?: string } | null }>, what: string) {
  const { error } = await call;
  if (error) throw new Error(`could not ${what}: ${error.code}`);
}
const remove = (clientId: number, name: string) => done(owner.client.rpc("client_delete", { p_client_id: clientId, p_name: name }), "delete the client");
const restore = (clientId: number) => done(owner.client.rpc("client_restore", { p_client_id: clientId }), "restore the client");
const contactsOf = async (clientId: number) => ok(await admin.from("contacts").select("id, tags").eq("client_id", clientId), "read contacts");
const runsOf = async (workflowId: number) => ok(await admin.from("enrollments").select("status").eq("workflow_id", workflowId), "read runs");

const lead = {
  schema: 1 as const,
  triggers: [{ id: "t_trig0001", kind: "lead.received", params: {} }],
  settings: { subject: "contact" as const, reentry: "after_end" as const, stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes: [{ id: "n_tag0001", type: "action" as const, kind: "add_tag", params: { tag: "speed_to_lead" } }],
};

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
});

test("a webhook delivery to a client in Deleted is the 404 of an unknown address and saves nothing; after Restore it is delivered", async () => {
  const h = await hook("Trash hook");
  await remove(h.clientId, "Trash hook");
  const unknown = await deliver({ ...h, publicId: "AAAAAAAAAAAAAAAAAAAAAAAA" }, "msg_unknown");
  const deleted = await deliver(h, "msg_deleted");
  expect(deleted).toEqual(unknown);
  expect(deleted).toEqual({ status: 404, json: { error: "Not found" }, cache: "no-store" });
  expect(await contactsOf(h.clientId)).toEqual([]);
  expect(fx.automationEvents({ id: h.clientId })).toBe(0);
  expect(ok(await admin.from("webhook_endpoints").select("last_status").eq("id", h.id).single(), "read the endpoint").last_status).toBeNull();
  expect(kickEngine).not.toHaveBeenCalled();

  await restore(h.clientId);
  expect(await deliver(h, "msg_restored")).toEqual({ status: 200, json: { ok: true }, cache: "no-store" });
  expect(await contactsOf(h.clientId)).toHaveLength(1);
});

test("an engine tick starts nothing for a client in Deleted; its waiting lead starts once it is restored", async () => {
  const h = await hook("Trash tick");
  const { workflowId } = await publishWorkflow(fx, { id: h.clientId }, lead);
  expect((await deliver(h, "msg_lead")).status).toBe(200); // the lead and its event, queued
  await remove(h.clientId, "Trash tick");

  await tick();
  expect(await runsOf(workflowId)).toEqual([]);
  expect((await contactsOf(h.clientId))[0]!.tags).toEqual([]);

  await restore(h.clientId);
  await tick();
  expect(await runsOf(workflowId)).toEqual([{ status: "completed" }]);
  expect((await contactsOf(h.clientId))[0]!.tags).toEqual(["speed_to_lead"]);
});

test("a document link of a client in Deleted is a dead link until the client is restored", async () => {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trash link" }).select("id").single(), "make a client");
  const contact = ok(await admin.from("contacts").insert({ client_id: c.id, first_name: "Robin" }).select("id").single(), "make a contact");
  const { token, hash } = newLinkToken();
  const expires = new Date(Date.now() + 86_400_000).toISOString();
  ok(await admin.from("document_links").insert({ client_id: c.id, contact_id: contact.id, token_hash: hash, expires_at: expires }).select("id").single(), "make the link");
  expect(await resolveDocumentLink(admin, token)).toMatchObject({ clientId: c.id, business: "Trash link" });
  await remove(c.id, "Trash link");
  expect(await resolveDocumentLink(admin, token)).toBeNull();
  await restore(c.id);
  expect(await resolveDocumentLink(admin, token)).toMatchObject({ clientId: c.id });
});
