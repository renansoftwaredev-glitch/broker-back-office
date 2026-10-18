// Calls in the browser (Task R4b-2) end to end against the local Supabase and the Twilio mock: the first token for a client makes one API
// key and one TwiML App in the client's own account (once, even when two people ask at once), kept in Vault; each person's token is an
// HS256 JWT signed with that key, naming them on that client; a key Twilio says is gone is made again; the browser's call comes to
// voice/out through the app with the call's id and key in its form, and dials the contact once (a replay, another key, another person or a
// To never dial); its end comes to the status step; a call in rings the browser of each person who takes calls there, and the leg that
// answers names who took it; Disconnect deletes the key and app at Twilio and their secret. Nothing reaches Twilio: TWILIO_BASE_URL points
// at the mock for the whole file.
import { createHmac, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // the page refresh; no page here
vi.mock("@/lib/automation/kick", () => ({ kickEngine: () => undefined }));

import { POST as stepRoute } from "@/app/api/hooks/twilio/voice/[step]/route";
import { POST as outRoute } from "@/app/api/hooks/twilio/voice/out/route";
import { browserCallFailed, incomingCaller, saveMyCalls, startCall, voiceToken } from "@/lib/actions/calls";
import { attachTwilioNumbers, connectTwilio, disconnectProvider, saveNumberCalls } from "@/lib/actions/connections";
import { MY_CALLS_WORDS } from "@/lib/calls/words";
import { twilioSignature } from "@/lib/connectors/twilio/signature";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { type MockAccount, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const ANN = "+13125550111";
const FORWARD = "+13125550199";
let fx: Fixture;
let owner: Member;
let twilio: TwilioMock;
let logged: unknown[][] = [];
const tokens: string[] = [];
const keys: string[] = [];

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const sid = (prefix: string) => `${prefix}${randomUUID().replaceAll("-", "")}`;
const decode = (token: string) => JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8"));
const mode = (member: Member, way: "phone" | "browser" | "both") => as(member, () => saveMyCalls({ mode: way, cell: way === "browser" ? "" : "(312) 555-0190" }));
const token = async (member: Member, clientId: number) => {
  const answer = await as(member, () => voiceToken({ clientId }));
  if (!answer.ok) throw new Error(`no token: ${answer.error}`);
  tokens.push(answer.data.token);
  return answer.data.token;
};
const secretOf = async (clientId: number) => {
  const read = await admin.rpc("connection_secret_read", { p_client_id: clientId, p_name: `conn_twilio_voice_${clientId}` });
  expect(read.error).toBeNull();
  return read.data as string | null;
};

// A client with its own connected Twilio account and one number, calls on with one forward number, and Ann where it is afternoon now.
async function callingClient(name: string) {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}` }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(2000 + Math.random() * 7000))}`);
  expect(await as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }))).toEqual({ ok: true, data: { client_id: clientId } });
  expect((await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }))).ok).toBe(true);
  const numberId = ok(await admin.from("phone_numbers").select("id").eq("client_id", clientId).single(), "read the number").id;
  const saved = await as(owner, () =>
    saveNumberCalls({ client_id: clientId, phone_number_id: numberId, voice_on: true, ring_seconds: 20, voicemail_greeting: null, forward_to: [FORWARD], record_calls: false, record_notice: "" }),
  );
  expect(saved.ok).toBe(true);
  const hours = (z: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: z, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const zone = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"].find((z) => hours(z) >= 12 && hours(z) <= 17)!;
  const ann = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ann", last_name: "Lee", phone: ANN, timezone: zone }).select("id").single(), "add Ann").id;
  return { clientId, account, number, numberId, ann };
}

// Twilio's request to an address it was given, signed with `token` over that address and every field
async function post(route: (request: Request, context: never) => Promise<Response>, url: string, fields: Record<string, string>, token: string | null, step?: string) {
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (token) headers["x-twilio-signature"] = twilioSignature(token, url, fields);
  const response = await route(new Request(url, { method: "POST", headers, body: new URLSearchParams(fields).toString() }), { params: Promise.resolve({ step }) } as never);
  return { status: response.status, body: await response.text() };
}
// the identity a person rings as: u<user id without hyphens>_c<client id> (Twilio allows letters, digits and _ only)
const ident = (m: { id: string }, clientId: number) => `u${m.id.replaceAll("-", "")}_c${clientId}`;
const VOICE_URL = `${APP}/api/hooks/twilio/voice/out`;
// The TwiML App's request for a call the browser made (device.connect({ params: { call, k } })): From is the person's client address, To
// is empty (no To param was given), and the params come in the form
const browserFields = (account: MockAccount, member: Member, clientId: number, call: number, key: string, extra: Record<string, string> = {}) => ({
  AccountSid: account.sid,
  ApiVersion: "2010-04-01",
  ApplicationSid: account.apps[0]?.sid ?? "",
  CallSid: sid("CA"),
  CallStatus: "ringing",
  Called: "",
  Caller: `client:${ident(member, clientId)}`,
  Direction: "inbound",
  From: `client:${ident(member, clientId)}`,
  To: "",
  call: String(call),
  k: key,
  ...extra,
});
const callRow = async (id: number) => ok(await admin.from("calls").select("*").eq("id", id).single(), "read the call");

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  twilio = await startTwilioMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
});
beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // no log line holds an Auth Token, a key's secret, a token or a call's key
  const text = JSON.stringify(logged);
  for (const account of twilio.accounts.values()) {
    expect(text).not.toContain(account.token);
    for (const key of account.keys) expect(text).not.toContain(key.secret);
  }
  for (const t of tokens) expect(text).not.toContain(t);
  for (const k of keys) expect(text).not.toContain(k);
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await twilio.close();
  vi.unstubAllEnvs();
});

test("two people asking at once on a new client make one key and one app in its own account, and each gets a token of their own", async () => {
  const { clientId, account } = await callingClient("Browser Keys");
  const staff = await fx.member("staff", [clientId]);
  await mode(owner, "both");
  await mode(staff, "browser");
  const [mine, theirs] = await Promise.all([token(owner, clientId), token(staff, clientId)]);

  expect(account.keys).toHaveLength(1);
  expect(account.apps).toHaveLength(1);
  expect(twilio.requests.filter((r) => r.method === "POST" && /\/(Keys|Applications)\.json$/.test(r.path)).map((r) => r.account)).toEqual([account.sid, account.sid]);
  const [key, app] = [account.keys[0]!, account.apps[0]!];
  expect(app).toEqual({
    sid: expect.stringMatching(/^AP[0-9a-f]{32}$/),
    friendly_name: expect.any(String),
    voice_url: `${APP}/api/hooks/twilio/voice/out`,
    voice_method: "POST",
    status_callback: `${APP}/api/hooks/twilio/voice/status?way=browser`,
    status_callback_method: "POST",
  });
  expect(JSON.parse((await secretOf(clientId))!)).toEqual({ api_key_sid: key.sid, api_key_secret: key.secret, app_sid: app.sid });

  for (const [t, member] of [[mine, owner], [theirs, staff]] as const) {
    const [header, payload, signature] = t.split(".");
    expect(signature).toBe(createHmac("sha256", key.secret).update(`${header}.${payload}`).digest("base64url")); // signed with the client's key
    expect(decode(t)).toMatchObject({ iss: key.sid, sub: account.sid, grants: { identity: ident(member, clientId), voice: { incoming: { allow: true }, outgoing: { application_sid: app.sid } } } });
  }
  // later tokens read Vault and check the key and app are still there; nothing new is made
  await token(owner, clientId);
  expect([account.keys.length, account.apps.length]).toEqual([1, 1]);
});

test("a token is refused to someone on My phone, someone who does not reach the client and a demo agency, and none of them reaches Twilio", async () => {
  const { clientId } = await callingClient("Browser Refusals");
  const staff = await fx.member("staff", [clientId]);
  const outsider = await fx.member("staff");
  await mode(staff, "phone");
  await mode(outsider, "browser");
  const before = twilio.requests.length;
  expect(await as(staff, () => voiceToken({ clientId }))).toEqual({ ok: false, error: MY_CALLS_WORDS.browserOff });
  expect(await as(outsider, () => voiceToken({ clientId }))).toEqual({ ok: false, error: MY_CALLS_WORDS.notFound });
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "make the agency a demo");
  try {
    await mode(owner, "browser");
    expect(await as(owner, () => voiceToken({ clientId }))).toEqual({ ok: false, error: MY_CALLS_WORDS.demoBrowser });
  } finally {
    ok(await admin.from("agencies").update({ is_demo: false }).eq("id", fx.agencyId).select("id"), "the agency back");
  }
  expect(twilio.requests.length).toBe(before);
  expect(await secretOf(clientId)).toBeNull();
});

test("a key or app Twilio says is gone is made again, and what is left of the old pair is deleted there", async () => {
  const { clientId, account } = await callingClient("Browser Gone");
  await mode(owner, "browser");
  await token(owner, clientId);
  const old = { key: account.keys[0]!.sid, app: account.apps[0]!.sid };
  account.keys.splice(0); // deleted in the Twilio Console
  const t = await token(owner, clientId);
  expect(account.keys.map((k) => k.sid)).not.toContain(old.key);
  expect(account.apps.map((a) => a.sid)).toEqual([expect.not.stringMatching(old.app)]); // the old app deleted, one new
  expect(decode(t).iss).toBe(account.keys[0]!.sid);
  expect(JSON.parse((await secretOf(clientId))!).api_key_sid).toBe(account.keys[0]!.sid);
});

test("N-4: a request that failed to make the key and app lets its turn go, so the next token makes them at once", async () => {
  const { clientId, account } = await callingClient("Browser Make Fails");
  await mode(owner, "browser");
  twilio.failApp.push({ status: 500, body: { code: 20500, message: "Internal Server Error", status: 500 } });
  expect(await as(owner, () => voiceToken({ clientId }))).toEqual({ ok: false, error: MY_CALLS_WORDS.browserFailed });
  expect([account.keys.length, account.apps.length]).toEqual([0, 0]); // no key without its app
  const started = Date.now();
  await token(owner, clientId);
  expect(Date.now() - started).toBeLessThan(5000); // not the 10 s [A] a held lease would cost
  expect([account.keys.length, account.apps.length]).toEqual([1, 1]);
});

test("M-3: a token puts the app's addresses right when the app's address has changed since it was made", async () => {
  const { clientId, account } = await callingClient("Browser Moved");
  await mode(owner, "browser");
  await token(owner, clientId);
  const before = twilio.requests.filter((r) => r.method === "POST" && /\/Applications\/AP[0-9a-f]{32}\.json$/.test(r.path)).length;
  await token(owner, clientId);
  expect(twilio.requests.filter((r) => r.method === "POST" && /\/Applications\/AP[0-9a-f]{32}\.json$/.test(r.path))).toHaveLength(before); // unchanged: no update
  vi.stubEnv("APP_URL", "https://new.example.com");
  try {
    await token(owner, clientId);
    expect(account.apps[0]).toMatchObject({
      voice_url: "https://new.example.com/api/hooks/twilio/voice/out",
      voice_method: "POST",
      status_callback: "https://new.example.com/api/hooks/twilio/voice/status?way=browser",
      status_callback_method: "POST",
    });
    expect([account.keys.length, account.apps.length]).toEqual([1, 1]);
  } finally {
    vi.stubEnv("APP_URL", APP);
  }
});

test("a browser call: voice/out checks the call's key, the person and Twilio's signature, then dials the contact once; its end comes to the status step", async () => {
  const { clientId, account, number, ann } = await callingClient("Browser Call");
  await mode(owner, "browser");
  await token(owner, clientId);
  const started = await as(owner, () => startCall({ clientId, contactId: ann, way: "browser" }));
  expect(started).toMatchObject({ ok: true, data: { demo: false, cellEnding: null, key: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/) } });
  const { callId, key } = (started as { data: { callId: number; key: string } }).data;
  keys.push(key);
  expect(account.calls).toHaveLength(0); // the browser connects it; no call is placed through the API
  expect(await callRow(callId)).toMatchObject({ way: "browser", status: "ringing_agent", placed_by: owner.id, direction: "out" });

  const fields = browserFields(account, owner, clientId, callId, key);
  expect((await post(outRoute, VOICE_URL, fields, "not-the-token")).status).toBe(403);
  expect((await post(outRoute, VOICE_URL, { ...fields, To: ANN }, account.token)).status).toBe(404); // a To is never dialled
  expect((await post(outRoute, VOICE_URL, { ...fields, k: key.replace(/.$/, key.endsWith("A") ? "B" : "A") }, account.token)).status).toBe(404);
  const staff = await fx.member("staff", [clientId]);
  const someoneElse = browserFields(account, staff, clientId, callId, key);
  expect((await post(outRoute, VOICE_URL, someoneElse, account.token)).status).toBe(404); // the person who started it, only
  expect((await post(outRoute, VOICE_URL, { ...fields, call: "999999999" }, account.token)).status).toBe(404);
  expect((await callRow(callId)).status).toBe("ringing_agent"); // none of them dialled

  const answer = await post(outRoute, VOICE_URL, fields, account.token);
  expect(answer).toEqual({
    status: 200,
    body: `<?xml version="1.0" encoding="UTF-8"?><Response><Dial callerId="${number.phone_number}"><Number statusCallbackEvent="answered" statusCallback="${APP}/api/hooks/twilio/voice/leg">${ANN}</Number></Dial></Response>`,
  });
  expect(await callRow(callId)).toMatchObject({ status: "connecting", provider_call_id: fields.CallSid });
  expect((await post(outRoute, VOICE_URL, fields, account.token)).status).toBe(404); // a replay never dials again

  // Ann answers (the Number's leg), then the browser's call ends (the app's StatusCallback)
  const leg = { AccountSid: account.sid, CallSid: sid("CA"), ParentCallSid: fields.CallSid, CallStatus: "in-progress", From: number.phone_number, To: ANN, Direction: "outbound-dial", ApiVersion: "2010-04-01" };
  expect((await post(stepRoute, `${APP}/api/hooks/twilio/voice/leg`, leg, account.token, "leg")).status).toBe(200);
  const end = { AccountSid: account.sid, CallSid: fields.CallSid, CallStatus: "completed", CallDuration: "95", From: fields.From, To: "", Direction: "inbound", ApiVersion: "2010-04-01" };
  const STATUS = `${APP}/api/hooks/twilio/voice/status?way=browser`;
  expect((await post(stepRoute, STATUS, end, "not-the-token", "status")).status).toBe(403);
  expect((await post(stepRoute, STATUS, end, account.token, "status")).status).toBe(200);
  expect(await callRow(callId)).toMatchObject({ status: "ended", answered: true, duration_seconds: 95 });
});

test("a browser call's key never connects a call made by phone, and a call the browser could not connect is closed", async () => {
  const { clientId, account, ann } = await callingClient("Browser Ways");
  await mode(owner, "both");
  await token(owner, clientId);
  const phone = await as(owner, () => startCall({ clientId, contactId: ann }));
  expect(phone).toMatchObject({ ok: true, data: { cellEnding: "0190" } });
  const placed = account.calls[0]!;
  const phoneKey = new URL(placed.url).searchParams.get("k")!;
  keys.push(phoneKey);
  const phoneCall = (phone as { data: { callId: number } }).data.callId;
  expect((await post(outRoute, VOICE_URL, browserFields(account, owner, clientId, phoneCall, phoneKey), account.token)).status).toBe(404);
  ok(await admin.from("calls").update({ status: "ended" }).eq("id", phoneCall).select("id"), "end it");

  const browser = await as(owner, () => startCall({ clientId, contactId: ann, way: "browser" }));
  const { callId, key } = (browser as { data: { callId: number; key: string } }).data;
  keys.push(key);
  expect(await as(owner, () => browserCallFailed({ callId }))).toEqual({ ok: true, data: null });
  expect(await callRow(callId)).toMatchObject({ status: "not_connected", answered: false });
  expect((await post(outRoute, VOICE_URL, browserFields(account, owner, clientId, callId, key), account.token)).status).toBe(404); // too late
  const staff = await fx.member("staff", [clientId]);
  expect(await as(staff, () => browserCallFailed({ callId: phoneCall }))).toEqual({ ok: true, data: null }); // not theirs: nothing changes
  expect((await callRow(phoneCall)).status).toBe("ended");
});

test("a call in rings the browser of each person who takes calls there, and the browser that answers names who took it", async () => {
  const { clientId, account, number, ann } = await callingClient("Browser In");
  const staffPhone = await fx.member("staff", [clientId]);
  const adminBoth = await fx.member("admin");
  await mode(owner, "browser");
  await mode(staffPhone, "phone");
  await mode(adminBoth, "both");
  const callSid = sid("CA");
  const ring = await post(stepRoute, `${APP}/api/hooks/twilio/voice/in`, { AccountSid: account.sid, CallSid: callSid, From: ANN, To: number.phone_number, Direction: "inbound", CallStatus: "ringing", ApiVersion: "2010-04-01" }, account.token, "in");
  expect(ring.status).toBe(200);
  const leg = `statusCallbackEvent="answered" statusCallback="${APP}/api/hooks/twilio/voice/leg"`;
  const client = (m: Member) => `<Client ${leg}><Identity>${ident(m, clientId)}</Identity><Parameter name="contact" value="${ann}"/></Client>`;
  const people = [adminBoth, owner]; // EN316: neither is assigned, so the most recently signed in first
  expect(ring.body).toBe(
    `<?xml version="1.0" encoding="UTF-8"?><Response><Dial timeout="20" action="${APP}/api/hooks/twilio/voice/after"><Number ${leg}>${FORWARD}</Number>${people.map(client).join("")}</Dial></Response>`,
  );

  // the pop-up's card: the caller, their open deal and its stage, read with the member's own session
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "sales", name: "Sales" }).select("id").single(), "a pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline, key: "quoted", name: "Quoted", kind: "open", position: 1 }).select("id").single(), "a stage").id;
  ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stage, contact_id: ann, name: "New furnace" }).select("id"), "a deal");
  expect(await as(adminBoth, () => incomingCaller({ clientId, contactId: ann }))).toEqual({
    ok: true,
    data: { name: "Ann Lee", phone: ANN, contactId: ann, deal: { id: expect.any(Number), name: "New furnace", stage: "Quoted" } },
  });
  const outsider = await fx.member("staff");
  expect((await as(outsider, () => incomingCaller({ clientId, contactId: ann }))).ok).toBe(false);

  const answered = { AccountSid: account.sid, CallSid: sid("CA"), ParentCallSid: callSid, CallStatus: "in-progress", From: ANN, To: `client:${ident(adminBoth, clientId)}`, Direction: "outbound-dial", ApiVersion: "2010-04-01" };
  expect((await post(stepRoute, `${APP}/api/hooks/twilio/voice/leg`, answered, account.token, "leg")).status).toBe(200);
  expect(ok(await admin.from("calls").select("answered, answered_by").eq("provider_call_id", callSid).single(), "the call")).toEqual({ answered: true, answered_by: adminBoth.id });
});

test("Disconnect deletes the calling key and app in the client's account, and their secret", async () => {
  const { clientId, account } = await callingClient("Browser Disconnect");
  await mode(owner, "browser");
  await token(owner, clientId);
  expect([account.keys.length, account.apps.length]).toEqual([1, 1]);
  const answer = await as(owner, () => disconnectProvider({ client_id: clientId, provider: "twilio" }));
  expect(answer).toMatchObject({ ok: true, data: { message: expect.stringContaining("calls in the browser") } });
  expect([account.keys.length, account.apps.length]).toEqual([0, 0]);
  expect(twilio.requests.filter((r) => r.method === "DELETE").map((r) => r.path.replace(/(SK|AP)[0-9a-f]{32}/, "$1"))).toEqual(
    expect.arrayContaining([`/2010-04-01/Accounts/${account.sid}/Keys/SK.json`, `/2010-04-01/Accounts/${account.sid}/Applications/AP.json`]),
  );
  expect(await secretOf(clientId)).toBeNull();
});

test("an inbound number with nobody in the browser and no forward number still goes to the voicemail", async () => {
  const { clientId, account, number, numberId } = await callingClient("Browser Nobody");
  // everyone in the agency (the owners and admins reach this client too) takes calls by phone now
  const people = ok(await admin.from("agency_members").select("user_id").eq("agency_id", fx.agencyId), "the agency's people").map((m) => m.user_id);
  ok(await admin.from("user_call_settings").update({ mode: "phone" }).in("user_id", people).select("user_id"), "all by phone");
  const saved = await as(owner, () =>
    saveNumberCalls({ client_id: clientId, phone_number_id: numberId, voice_on: true, ring_seconds: 20, voicemail_greeting: null, forward_to: [], record_calls: false, record_notice: "" }),
  );
  expect(saved.ok).toBe(true);
  const ring = await post(stepRoute, `${APP}/api/hooks/twilio/voice/in`, { AccountSid: account.sid, CallSid: sid("CA"), From: ANN, To: number.phone_number, Direction: "inbound", CallStatus: "ringing", ApiVersion: "2010-04-01" }, account.token, "in");
  expect(ring.body).not.toContain("<Dial");
  expect(ring.body).toContain("<Record");
});
