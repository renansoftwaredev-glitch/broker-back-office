// Task RXb-3 (spec rx-receptionist-spec.md revision 2.2, §8.4, §8.7, §10.10, §12; C288, NI2, NI5): the receptionist's live set_field and
// start_workflow end to end against the local Supabase: the call made by the voice route's `in` step (who the caller is, whether the call made
// the contact), the socket's claim (RXa-3b's call, made here through scopedDb), then each tool through runTool with the session's scopedDb
// and generation. Nothing reaches Twilio, and no socket opens. Fixtures write the receptionist's tables as the superuser (C296).
import { randomUUID } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { POST as voiceRoute } from "@/app/api/hooks/twilio/voice/[step]/route";
import { attachTwilioNumbers, connectTwilio, saveNumberCalls } from "@/lib/actions/connections";
import { twilioSignature } from "@/lib/connectors/twilio/signature";
import { fieldForbidden, runTool, type ToolRequest, type ToolSession } from "@/lib/receptionist/tools";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { type MockAccount, type MockNumber, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const CALLER = "+12125550188";
let fx: Fixture;
let owner: Member;
let twilio: TwilioMock;

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const callSid = () => `CA${randomUUID().replaceAll("-", "")}`;

type Rx = { clientId: number; account: MockAccount; number: MockNumber; workflow: number };
// A client with its own Twilio account and one number with calls on, the receptionist always answering and live (C296); its fields
// (service_address, equipment_brand) and one manual workflow on the receptionist's lists
async function receptionist(name: string): Promise<Rx> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: "America/Chicago" }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(1000 + Math.random() * 9000))}`);
  expect(await as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }))).toMatchObject({ ok: true });
  expect((await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }))).ok).toBe(true);
  const numberId = ok(await admin.from("phone_numbers").select("id").eq("client_id", clientId).single(), "read the number").id;
  expect(
    await as(owner, () =>
      saveNumberCalls({ client_id: clientId, phone_number_id: numberId, voice_on: true, ring_seconds: 20, voicemail_greeting: null, forward_to: [], record_calls: false, record_notice: "This call may be recorded." }),
    ),
  ).toMatchObject({ ok: true });
  ok(await admin.from("client_plans").insert({ client_id: clientId, plan_key: "starter" }).select("client_id").single(), "Starter");
  ok(
    await admin.from("field_definitions").insert([
      { client_id: clientId, object: "contact", key: "service_address", label: "Service address", type: "text" },
      { client_id: clientId, object: "contact", key: "equipment_brand", label: "Equipment brand", type: "dropdown", options: ["Trane", "Carrier"] },
    ]).select("id"),
    "the client's fields",
  );
  const def = `'{"schema": 1, "triggers": [{"kind": "manual"}], "settings": {"subject": "contact"}, "goals": [], "nodes": [{"id": "n_first1", "type": "exit"}]}'::jsonb`;
  superuserExec(`do $$ declare w bigint; v bigint; begin
    insert into public.workflows (client_id, name, draft) values (${clientId}, 'Estimate follow-up', ${def}) returning id into w;
    insert into public.workflow_versions (client_id, workflow_id, version, definition) values (${clientId}, w, 1, ${def}) returning id into v;
    update public.workflows set current_version_id = v, enabled = true, trigger_kinds = '{manual}' where id = w;
  end $$`);
  const workflow = Number((superuserQuery(`select id from public.workflows where client_id = ${clientId}`)[0] as { id: number }).id);
  superuserExec(`update public.phone_numbers set receptionist_mode = 'always' where id = ${numberId}`);
  superuserExec(
    `insert into public.receptionist_settings (client_id, status, record, allowed_fields, allowed_workflows)
     values (${clientId}, 'live', false, '{contact.first_name,contact.last_name,contact.service_address,contact.equipment_brand}', '{${workflow}}')`,
  );
  return { clientId, account, number, workflow };
}

// the caller's call in through the `in` step, then its socket's claim: the live session the tools run in, at its generation
async function liveCall(rx: Rx, verstat?: string): Promise<{ sid: string; tool: ToolSession; callId: number }> {
  const sid = callSid();
  const fields = { AccountSid: rx.account.sid, CallSid: sid, From: CALLER, To: rx.number.phone_number, Direction: "inbound", CallStatus: "in-progress", ApiVersion: "2010-04-01",
    ...(verstat ? { StirVerstat: verstat } : {}) };
  const url = `${APP}/api/hooks/twilio/voice/in`;
  const response = await voiceRoute(
    new Request(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(rx.account.token, url, fields) }, body: new URLSearchParams(fields).toString() }),
    { params: Promise.resolve({ step: "in" }) },
  );
  const body = await response.text();
  const stream = body.match(/receptionist\/([0-9a-f-]{36})"><Parameter name="k" value="([0-9a-f]{64})"\/>/);
  expect(stream, body).not.toBeNull();
  const db = scopedDb(admin, rx.clientId);
  const gen = (await db.rpc("receptionist_socket_claim", { p_session: stream![1]!, p_key: stream![2]!, p_call_sid: sid, p_account_sid: rx.account.sid })).data;
  expect(gen).toBe(0);
  const callId = ok(await admin.from("calls").select("id").eq("provider_call_id", sid).single(), "read the call").id;
  return { sid, callId, tool: { kind: "live", clientId: rx.clientId, sessionId: stream![1]!, gen: gen!, db, zone: "America/Chicago", now: new Date() } };
}
const set = (key: string, value: string): ToolRequest => ({ name: "set_field", input: { key, value } });
const contactOf = async (rx: Rx) =>
  (await admin.from("contacts").select("id, first_name, last_name, custom").eq("client_id", rx.clientId).eq("phone", CALLER).single()).data!;
const runsOf = async (rx: Rx) => (await admin.from("enrollments").select("workflow_id, contact_id, subject_type, subject_id, started_by").eq("client_id", rx.clientId)).data;
// the engine's matcher over the whole queue (other files leave events in it), as the tick does
const drain = async () => {
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) ok(await admin.rpc("engine_match_events", { p_limit: 50 }), "match the events");
};
const notesOf = async (contactId: number) => ((await admin.from("activities").select("body").eq("contact_id", contactId).eq("type", "note")).data ?? []).map((n) => (n.body as { text: string }).text);

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  twilio = await startTwilioMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  await drain();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await twilio.close();
  vi.unstubAllEnvs();
});

test("a new caller: the call made the contact, so any listed field is written, whoever calls; the address with its digits; a workflow starts through the engine", async () => {
  const rx = await receptionist("New caller");
  const call = await liveCall(rx); // no StirVerstat: unverified
  expect((await admin.from("calls").select("contact_new, caller_verified").eq("id", call.callId).single()).data).toEqual({ contact_new: true, caller_verified: false });
  for (const [key, value] of [["first_name", "Maria"], ["contact.last_name", "Núñez"], ["contact.service_address", "12345 67th Ave, Apt 4"], ["contact.equipment_brand", "Carrier"]])
    await expect(runTool(set(key!, value!), call.tool), key).resolves.toEqual({ ok: true });
  expect(await contactOf(rx)).toMatchObject({ first_name: "Maria", last_name: "Núñez", custom: { service_address: "12345 67th Ave, Apt 4", equipment_brand: "Carrier" } });
  // refused in code or by the database, and nothing written
  await expect(runTool(set("contact.equipment_brand", "Lennox"), call.tool)).resolves.toEqual({ ok: false, code: "RC022" });
  await expect(runTool(set("contact.email", "a@b.co"), call.tool)).resolves.toEqual({ ok: false, code: "RC012" });
  await expect(runTool({ name: "start_workflow", input: { id: rx.workflow + 1_000_000 } }, call.tool)).resolves.toEqual({ ok: false, code: "RC013" });

  await expect(runTool({ name: "start_workflow", input: { id: rx.workflow } }, call.tool)).resolves.toEqual({ ok: true });
  const contact = await contactOf(rx);
  await drain();
  expect(await runsOf(rx)).toEqual([{ workflow_id: rx.workflow, contact_id: contact.id, subject_type: "contact", subject_id: contact.id, started_by: null }]);
});

test("a returning caller Twilio attested (exactly TN-Validation-Passed-A): blank fields filled, a filled one a note for staff, never overwritten", async () => {
  const rx = await receptionist("Verified");
  const contactId = ok(await admin.from("contacts").insert({ client_id: rx.clientId, first_name: "Ann", phone: CALLER }).select("id").single(), "the contact").id;
  const call = await liveCall(rx, "TN-Validation-Passed-A");
  expect((await admin.from("calls").select("contact_new, caller_verified, contact_id").eq("id", call.callId).single()).data).toEqual({ contact_new: false, caller_verified: true, contact_id: contactId });
  await expect(runTool(set("contact.last_name", "Lee"), call.tool)).resolves.toEqual({ ok: true });
  await expect(runTool(set("contact.first_name", "Anna"), call.tool)).resolves.toEqual({ ok: true });
  expect(await contactOf(rx)).toMatchObject({ first_name: "Ann", last_name: "Lee" });
  expect(await notesOf(contactId)).toEqual(["On a call, the caller gave a different First name: Anna. The record was not changed."]);
  await expect(runTool({ name: "start_workflow", input: { id: rx.workflow } }, call.tool)).resolves.toEqual({ ok: true });
  await drain();
  expect(await runsOf(rx)).toEqual([{ workflow_id: rx.workflow, contact_id: contactId, subject_type: "contact", subject_id: contactId, started_by: null }]);
});

test("a returning caller not attested (-Diverted, NI2): no field written, and a workflow start is a note for staff instead", async () => {
  const rx = await receptionist("Unverified");
  const contactId = ok(await admin.from("contacts").insert({ client_id: rx.clientId, first_name: "Ann", phone: CALLER }).select("id").single(), "the contact").id;
  const call = await liveCall(rx, "TN-Validation-Passed-A-Diverted");
  await expect(runTool(set("contact.last_name", "Lee"), call.tool)).resolves.toEqual({ ok: false, code: "RC021" });
  await expect(runTool({ name: "start_workflow", input: { id: rx.workflow } }, call.tool)).resolves.toEqual({ ok: true });
  expect(await contactOf(rx)).toMatchObject({ first_name: "Ann", last_name: null });
  expect(await notesOf(contactId)).toEqual(['On a call, the caller asked for "Estimate follow-up". It was not started, because their number could not be confirmed.']);
  await drain();
  expect(await runsOf(rx)).toEqual([]);
});

test("a write from a socket the reconnect replaced is refused (C288, NI1)", async () => {
  const rx = await receptionist("Stale");
  const call = await liveCall(rx);
  expect((await call.tool.db.rpc("receptionist_key_rotate", { p_session: call.tool.sessionId })).data).toEqual(expect.any(String));
  await expect(runTool(set("contact.first_name", "Maria"), call.tool)).resolves.toEqual({ ok: false, code: "RC023" });
  await expect(runTool({ name: "start_workflow", input: { id: rx.workflow } }, call.tool)).resolves.toEqual({ ok: false, code: "RC023" });
  expect((await contactOf(rx)).first_name).toBeNull();
});

test("m6 (EN541): the code's forbidden-field list and the database's agree on every key: each contacts column, each pack field, and the edge cases", () => {
  const columns = (superuserQuery("select column_name as k from information_schema.columns where table_schema = 'public' and table_name = 'contacts'") as { k: string }[]).map((r) => r.k);
  const packs = globSync("packs/**/*.json").flatMap((file) => ((JSON.parse(readFileSync(file, "utf8")) as { fields?: { key?: string }[] }).fields ?? []).map((f) => f.key ?? ""));
  const edges = ["consent", "marketing_consent", "consented_at", "dnd", "sms_dnd", "dnc", "do_not_call", "do_not_text", "donotcall", "donottext", "donotemail", "donotcontact",
    "opt_in", "optin", "opt_out_reason", "opted_out", "unsubscribe", "unsubscribed", "unsub", "newsletter_subscribed", "no_texts", "no_calls", "no_email", "no_sms",
    "no_contact", "no_marketing", "no_messages", "consents", "optout", "stages", "lifecycle", "no_text", "no_call", "no_emails", "no_message", "no_of_units", "nonprofit_name", "sms_permission", "permissions", "stop", "stopped", "texts_stopped", "stopwatch",
    "stage", "lifecycle_stage", "client_status", "status_note", "owner", "owner_id", "owner_name", "owner_or_renter", "assigned_to", "tag", "tags_note", "optional_notes",
    "permit_number", "service_address", "gate_note", "first_name", "last_name"];
  const keys = [...new Set([...columns, ...packs, ...edges])].filter((k) => /^[a-z][a-z0-9_]{0,62}$/.test(k)).sort();
  expect(keys.length).toBeGreaterThan(100);
  const rows = superuserQuery(`select k, private.receptionist_field_forbidden(k) as f from unnest(array[${keys.map((k) => `'${k}'`).join(", ")}]::text[]) k`) as { k: string; f: boolean }[];
  expect(Object.fromEntries(rows.map((r) => [r.k, r.f]))).toEqual(Object.fromEntries(keys.map((k) => [k, fieldForbidden(`contact.${k}`)])));
});
