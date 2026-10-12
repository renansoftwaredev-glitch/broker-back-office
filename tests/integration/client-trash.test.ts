import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

// Ruling EN100 against the local database: a client in Deleted is out of reach of the service-role paths too. The riskiest run here end to
// end: a webhook delivery (the route answers the same 404 as for an unknown address and saves nothing) and engine ticks. EN102: nothing
// that waited reaches a customer late after a Restore: a lead queued before the delete starts nothing, a run waiting at the delete stays
// paused until the owner resumes it, and a schedule that came due meanwhile does not fire at once. The kick is mocked (it needs a Next.js
// request scope).
vi.mock("@/lib/automation/kick", () => ({ kickEngine: vi.fn() }));

import { GET as reviewGet } from "@/app/(public)/r/[token]/route";
import { GET as unsubscribeGet, POST as unsubscribePost } from "@/app/(public)/u/[token]/route";
import { POST } from "@/app/api/hooks/in/[publicId]/route";
import { kickEngine } from "@/lib/automation/kick";
import { linkToken } from "@/lib/automation/links";
import { signStandardWebhook } from "@/lib/automation/webhooks";
import type { Json } from "@/lib/database.types";
import { newLinkToken } from "@/lib/proposals/token";
import { resolveDocumentLink } from "@/lib/vault/link";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";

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

test("a lead queued just before the delete starts nothing, not even after the restore (EN102)", async () => {
  const h = await hook("Trash tick");
  const { workflowId } = await publishWorkflow(fx, { id: h.clientId }, lead);
  expect((await deliver(h, "msg_lead")).status).toBe(200); // the lead and its event, queued
  await remove(h.clientId, "Trash tick");

  await tick();
  expect(await runsOf(workflowId)).toEqual([]);
  await restore(h.clientId);
  await tick();
  expect(await runsOf(workflowId)).toEqual([]);
  expect((await contactsOf(h.clientId))[0]!.tags).toEqual([]);
});

test("a run waiting at the delete does not send after the restore; the owner resumes it from the run log (EN102)", async () => {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trash wait" }).select("id").single(), "make a client");
  ok(await admin.from("messaging_settings").insert({ client_id: c.id, email_provider: "gmail" }).select("client_id"), "set the email provider");
  const { workflowId } = await publishWorkflow(fx, c, {
    ...lead,
    triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
    nodes: [
      { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 60 }, max_days: 90 },
      { id: "n_mail0001", type: "action", kind: "send_email", params: { subject: "Your request", body: "Thanks." }, purpose: "transactional" },
    ],
  });
  ok(await admin.from("contacts").insert({ client_id: c.id, first_name: "Ana", email: "ana.wait@example.test" }).select("id").single(), "make a contact");
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  const [run] = ok(await admin.from("enrollments").select("id, status, node_id").eq("workflow_id", workflowId), "read the run");
  expect(run).toMatchObject({ status: "active", node_id: "n_wait0001" }); // waiting its hour

  await remove(c.id, "Trash wait");
  await restore(c.id);
  // the hour passes
  const past = new Date(Date.now() - 1_000).toISOString();
  const { wait } = ok(await admin.from("enrollments").select("wait").eq("id", run!.id).single(), "read the wait");
  const moved = { ...(wait as Record<string, Json>), ...("until" in (wait as object) ? { until: past } : {}) };
  ok(await admin.from("enrollments").update({ next_run_at: past, wait: moved }).eq("id", run!.id).select("id"), "make the run due");
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toEqual([]);
  expect(ok(await admin.from("enrollments").select("status, error_code").eq("id", run!.id).single(), "read the run")).toEqual({ status: "paused", error_code: "CLIENT_DELETED" });

  // the owner resumes it from the run log (Skip moves past the wait), and only then it sends
  await done(owner.client.rpc("enrollment_skip", { p_ids: [run!.id] }), "skip the wait");
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toEqual([{ to: "ana.wait@example.test", subject: "Your request", body: "Thanks." }]);
});

test("a schedule that came due while the client was in Deleted does not fire on the restore (EN102)", async () => {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trash schedule" }).select("id").single(), "make a client");
  const { workflowId } = await publishWorkflow(fx, c, {
    ...lead,
    triggers: [{ id: "t_daily001", kind: "schedule", params: { daily_at: "07:00" } }],
    settings: { ...lead.settings, subject: "client" },
  });
  await remove(c.id, "Trash schedule");
  ok(await admin.from("workflows").update({ next_fire_at: new Date(Date.now() - 60_000).toISOString() }).eq("id", workflowId).select("id"), "the schedule comes due");
  await tick();
  await restore(c.id);
  await tick();
  expect(await runsOf(workflowId)).toEqual([]);
  const { next_fire_at } = ok(await admin.from("workflows").select("next_fire_at").eq("id", workflowId).single(), "read the schedule");
  expect(Date.parse(next_fire_at!)).toBeGreaterThan(Date.now()); // its next occurrence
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

// Merge of main 4 (engine Task 21's links against EN100) and ruling EN109: the review link of a client in Deleted answers as an unknown
// link (the same 404 words) and records no click; the unsubscribe link keeps working (an opt-out is always honoured): its page shows and
// its POST records the revoked email marketing consent exactly as for any client. After the Restore the review link works again.
test("a client in Deleted: the review link is dead until the Restore, the unsubscribe link still records the opt-out (EN109)", async () => {
  vi.stubEnv("LINK_TOKEN_SECRET", "integration-client-trash-link-secret-0123");
  try {
    const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trash mail", review_url: "https://g.page/r/trash-review" }).select("id").single(), "make a client");
    const contact = ok(await admin.from("contacts").insert({ client_id: c.id, first_name: "Robin" }).select("id").single(), "make a contact");
    const u = linkToken("u", { c: c.id, k: contact.id });
    const r = linkToken("r", { c: c.id, k: contact.id });
    const args = (token: string) => ({ params: Promise.resolve({ token }) });
    const review = async () => {
      const answer = await reviewGet(new Request(`http://localhost/r/${r}`), args(r));
      return [answer.status, await answer.text(), answer.headers.get("location")];
    };
    const consents = async () =>
      ok(await admin.from("consents").select("channel, purpose, status, source").eq("contact_id", contact.id), "read consents");
    await remove(c.id, "Trash mail"); // sets aside the contact's queued contact.created, so the count is taken after it
    const clicks = fx.pendingEvents();
    expect(await review()).toEqual([404, "This link is no longer active.", null]);
    expect(fx.pendingEvents()).toBe(clicks); // no click recorded

    const page = await unsubscribeGet(new Request(`http://localhost/u/${u}`), args(u));
    expect([page.status, (await page.text()).includes("Stop marketing email from Trash mail?")]).toEqual([200, true]);
    expect(await consents()).toEqual([]); // a GET changes nothing
    const post = await unsubscribePost(new Request(`http://localhost/u/${u}`, { method: "POST" }), args(u));
    expect([post.status, (await post.text()).includes("You are unsubscribed.")]).toEqual([200, true]);
    expect(await consents()).toEqual([{ channel: "email", purpose: "marketing", status: "revoked", source: "unsubscribe_link" }]);

    await restore(c.id);
    expect(await review()).toEqual([302, "", "https://g.page/r/trash-review"]);
    expect(await consents()).toHaveLength(1); // the opt-out stays after the Restore
  } finally {
    vi.unstubAllEnvs();
  }
});
