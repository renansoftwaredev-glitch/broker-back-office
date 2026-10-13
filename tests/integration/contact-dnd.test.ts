// Do not disturb end to end against the local Supabase (engine Task 28b, rulings EN127 and EN128): STOP turning texts on and a queued text
// blocked with DND, a member turning email on and an email step blocked, a member turning off a STOP's switch only once confirmed (audited,
// texts still blocked by the opt-out until START, review M2), the STOP note's source (review M1), the workflow step, the unsubscribe link
// that turns no switch on (EN129) and the GHL import's switches. Nothing leaves: fake senders only.
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { POST as unsubscribePost } from "@/app/(public)/u/[token]/route";
import { setDnd } from "@/lib/actions/dnd";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { linkToken } from "@/lib/automation/links";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { createSyncStore } from "@/lib/sync/store";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { fakeEmail, fakeSms, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
const LINK_SECRET = "integration-dnd-link-secret-0123456789abcdef";
const PHONE = "+12125550177";
let fx: Fixture;
let owner: Member;

const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
function openZone(): string {
  const hour = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const zone = ZONES.find((z) => hour(z) >= 12 && hour(z) <= 18);
  if (!zone) throw new Error("no zone is between 12:00 and 18:59 now");
  return zone;
}

const flow = (nodes: WorkflowNode[]): WorkflowDefinition => ({
  schema: 1,
  triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});
const pause: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 60 }, max_days: 90 };
const text: WorkflowNode = { id: "n_text0001", type: "action", kind: "send_sms", params: { body: "Your visit is confirmed." }, purpose: "transactional" };
const mail: WorkflowNode = { id: "n_mail0001", type: "action", kind: "send_email", params: { subject: "Your visit", body: "See you soon." }, purpose: "transactional" };
const dndStep = (id: string, channels: string[], on: boolean): WorkflowNode => ({ id, type: "action", kind: "contact.set_dnd", params: { channels, on } });

// A client that texts through Twilio (A2P approved) and emails through Gmail, with fake senders in the tick.
async function client(name: string): Promise<number> {
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name }).select("id").single(), "make a client").id;
  ok(
    await admin.from("messaging_settings").insert({ client_id: id, sms_provider: "twilio", a2p_status: "approved", a2p_provider: "twilio", email_provider: "gmail" }).select("client_id"),
    "set the senders",
  );
  return id;
}
async function contact(clientId: number): Promise<number> {
  const id = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", phone: PHONE, email: "ana.dnd@example.test", timezone: openZone() }).select("id").single(), "make a contact").id;
  ok(
    await admin
      .from("consents")
      .insert({ client_id: clientId, contact_id: id, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() })
      .select("id"),
    "record consent",
  );
  return id;
}
const dnd = async (contactId: number) =>
  ok(await admin.from("contact_dnd").select("channel, source, set_by").eq("contact_id", contactId).order("channel"), "read the switches");
const runOf = async (workflowId: number) => ok(await admin.from("enrollments").select("id, status").eq("workflow_id", workflowId).single(), "read the run");
const history = async (runId: number) =>
  ok(await admin.from("enrollment_events").select("kind, reason_code, detail").eq("enrollment_id", runId).order("id"), "read the history").map((e) => ({
    kind: e.kind,
    reason: e.reason_code,
    detail: e.detail as Record<string, Json>,
  }));
const audit = async (clientId: number) =>
  ok(await admin.from("audit_log").select("action, actor_user_id, before, after").eq("client_id", clientId).like("action", "contact.dnd%").order("id"), "read the audit");
async function due(workflowId: number) {
  const past = new Date(Date.now() - 1_000).toISOString();
  for (const run of ok(await admin.from("enrollments").select("id, wait").eq("workflow_id", workflowId), "read the runs")) {
    const wait = { ...(run.wait as Record<string, Json>) };
    for (const key of ["until", "timeout_at"]) if (key in wait) wait[key] = past;
    ok(await admin.from("enrollments").update({ next_run_at: past, wait }).eq("id", run.id).select("id"), "make the run due");
  }
}
const optOut = async (clientId: number) => ok(await admin.rpc("sms_opt_out", { p_client_id: clientId, p_phone: PHONE, p_source: "stop" }), "record a STOP");

beforeAll(async () => {
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
});

test("STOP turns texts on, and a queued text is blocked with DND; the run goes on", async () => {
  const c = await client("DND STOP");
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([pause, text]));
  const k = await contact(c);
  const sms = fakeSms();
  await tick({ providers: { sms: sms.sender } });
  expect((await runOf(workflowId)).status).toBe("active");

  await optOut(c);
  expect(await dnd(k)).toEqual([{ channel: "sms", source: "sms_stop", set_by: null }]);
  await due(workflowId);
  await tick({ providers: { sms: sms.sender } });
  const run = await runOf(workflowId);
  expect((await history(run.id)).filter((e) => e.kind === "blocked")).toEqual([{ kind: "blocked", reason: "DND", detail: expect.objectContaining({ then: "none" }) }]);
  expect(run.status).toBe("completed");
  expect(sms.sent).toEqual([]);
});

test("staff turn email on from the contact page: an email step is blocked with DND, and the change is audited", async () => {
  const c = await client("DND email");
  const staff = await fx.member("staff", [c]);
  const k = await contact(c);
  session.client = staff.client;
  expect(await setDnd(k, ["email"], true)).toEqual({ ok: true, data: "done" });
  expect(await dnd(k)).toEqual([{ channel: "email", source: "manual", set_by: staff.id }]);
  expect(await audit(c)).toEqual([{ action: "contact.dnd_on", actor_user_id: staff.id, before: null, after: { channel: "email", source: "manual" } }]);

  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([mail]));
  const k2 = ok(await admin.from("contacts").insert({ client_id: c, first_name: "Bo", email: "bo.dnd@example.test" }).select("id").single(), "make a second contact").id;
  session.client = staff.client;
  expect((await setDnd(k2, ["email"], true)).ok).toBe(true);
  const email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  const run = await runOf(workflowId);
  expect((await history(run.id)).filter((e) => e.kind === "blocked").map((e) => e.reason)).toEqual(["DND"]);
  expect(email.sent).toEqual([]);

  // a staff member not assigned to the client cannot reach it
  const outsider = await fx.member("staff", []);
  session.client = outsider.client;
  expect(await setDnd(k2, ["email"], false)).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
  expect(await dnd(k2)).toHaveLength(1);
});

test("a member can turn off a STOP's switch only once confirmed; the audit names the source; texts stay blocked by the opt-out until START", async () => {
  const c = await client("DND override");
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([pause, text]));
  const k = await contact(c);
  const sms = fakeSms();
  await tick({ providers: { sms: sms.sender } });
  await optOut(c);
  session.client = owner.client;
  // the page did not know about the STOP (review M2): the database asks for the confirm, and nothing is removed
  expect(await setDnd(k, ["sms"], false)).toEqual({ ok: true, data: "confirm" });
  expect(await dnd(k)).toEqual([{ channel: "sms", source: "sms_stop", set_by: null }]);
  expect(await setDnd(k, ["sms"], false, true)).toEqual({ ok: true, data: "done" });
  expect(await dnd(k)).toEqual([]);
  expect(await audit(c)).toEqual([{ action: "contact.dnd_off", actor_user_id: owner.id, before: { channel: "sms", source: "sms_stop" }, after: null }]);
  // the legal record stays: the suppression and the revoked consents
  expect(fx.suppressions(c, PHONE)).toEqual([{ source: "stop", lifted: false }]);

  await due(workflowId);
  await tick({ providers: { sms: sms.sender } });
  expect((await history((await runOf(workflowId)).id)).filter((e) => e.kind === "blocked").map((e) => e.reason)).toEqual(["OPTED_OUT"]);
  expect(sms.sent).toEqual([]);

  // the card's note comes from the suppression, not the consents (review M1): a new consent a member records does not end it, START does
  const stopped = async () => ok(await owner.client.rpc("contact_texts_stopped", { p_contact_id: k }), "read the STOP in force").map((r) => r.source);
  ok(await owner.client.from("consents").insert({ client_id: c, contact_id: k, channel: "sms", purpose: "marketing", status: "granted", source: "phone" }).select("id"), "record a consent");
  expect(await stopped()).toEqual(["sms_stop"]);
  expect(ok(await admin.rpc("sms_opt_in", { p_client_id: c, p_phone: PHONE }), "record a START")).toBe(true);
  expect(await stopped()).toEqual([]);
  // and the kind of text they had agreed to comes back, so the gate lets a text go again
  const gate = ok(await owner.client.rpc("send_gate_preview", { p_client_id: c, p_contact_id: k, p_channel: "sms", p_purpose: "transactional", p_workflow_id: workflowId, p_content_class: null as unknown as string }), "ask the gate");
  expect(gate).toMatchObject({ decision: "send" });
});

test("the workflow step turns switches on and off, an opt-out's too, and the run log names the one it removed", async () => {
  const c = await client("DND step");
  const k = await contact(c);
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([dndStep("n_dndon001", ["email", "voice"], true), dndStep("n_dndoff01", ["sms", "voice"], false)]));
  const k2 = ok(await admin.from("contacts").insert({ client_id: c, first_name: "Bo", phone: "+12125550179" }).select("id").single(), "a contact to start a run").id;
  ok(await admin.rpc("sms_opt_out", { p_client_id: c, p_phone: "+12125550179", p_source: "stop" }), "they text STOP");
  await tick();
  const run = await runOf(workflowId);
  expect(run.status).toBe("completed");
  expect(await dnd(k2)).toEqual([{ channel: "email", source: "workflow", set_by: null }]);
  expect((await history(run.id)).filter((e) => e.kind === "step_done").map((e) => e.detail.dnd_removed ?? null)).toEqual([null, "sms_stop"]);
  expect((await audit(c)).map((a) => [a.action, a.actor_user_id, a.before, a.after])).toEqual([
    ["contact.dnd_on", null, null, { channel: "email", source: "workflow" }],
    ["contact.dnd_on", null, null, { channel: "voice", source: "workflow" }],
    ["contact.dnd_off", null, { channel: "sms", source: "sms_stop" }, null],
    ["contact.dnd_off", null, { channel: "voice", source: "workflow" }, null],
  ]);
  expect(await dnd(k)).toEqual([]); // only the run's own contact
});

test("the unsubscribe link turns no switch on: the marketing consent is revoked and a transactional email still goes (EN129)", async () => {
  vi.stubEnv("LINK_TOKEN_SECRET", LINK_SECRET);
  const c = await client("DND link");
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([pause, mail]));
  const k = await contact(c);
  const email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  const token = linkToken("u", { c, k });
  for (let i = 0; i < 2; i++) {
    const answer = await unsubscribePost(new Request(`http://app.example.test/u/${token}`, { method: "POST" }), { params: Promise.resolve({ token }) });
    expect(answer.status).toBe(200);
  }
  expect(await dnd(k)).toEqual([]);
  expect(ok(await admin.from("consents").select("channel, purpose, status, source").eq("contact_id", k).eq("channel", "email"), "read consents")).toEqual([
    { channel: "email", purpose: "marketing", status: "revoked", source: "unsubscribe_link" },
  ]);
  await due(workflowId);
  await tick({ providers: { email: email.sender } });
  expect(email.sent.map((m) => m.subject)).toEqual(["Your visit"]); // the transactional email
  expect((await runOf(workflowId)).status).toBe("completed");
});

test("a GHL import's switches never take over a STOP's row, and a STOP never takes over the import's (EN130)", async () => {
  const c = await client("DND import");
  const k = await contact(c);
  await createSyncStore(scopedDb(admin, c), 0).turnOnDnd(k, ["email", "voice"]);
  await optOut(c);
  await createSyncStore(scopedDb(admin, c), 0).turnOnDnd(k, ["sms", "email", "voice"]);
  expect(await dnd(k)).toEqual([
    { channel: "email", source: "ghl", set_by: null },
    { channel: "sms", source: "sms_stop", set_by: null },
    { channel: "voice", source: "ghl", set_by: null },
  ]);
  expect(await audit(c)).toEqual([]); // the STOP's and the import's own records say it (consents); no member or workflow acted
});
