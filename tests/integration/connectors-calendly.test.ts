// Calendly (engine Task 48), end to end against the local Supabase and the Calendly mock (tests/integration/mocks/calendly.ts; nothing
// reaches Calendly): Connect (the token checked, kept in Vault only, one webhook subscription with our own signing key), signed
// invitee.created / invitee.canceled deliveries into appointments and the reminders template (packs/shared/workflows.json), a reschedule
// as Calendly sends it (a cancel marked rescheduled plus a create naming the old invitee, in either order), refusals, a repeat, and
// Disconnect. Email goes to a fake sender. Logs carry codes and ids only, never the token or the signing key.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("@/lib/automation/kick", () => ({ kickEngine: vi.fn() }));

import { POST as hook } from "@/app/api/hooks/calendly/[hookKey]/route";
import { connectCalendly, disconnectProvider } from "@/lib/actions/connections";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { kickEngine } from "@/lib/automation/kick";
import { CALENDLY_EVENTS, CALENDLY_INVALID_WORDS, calendlyCard } from "@/lib/connectors/calendly/spec";
import { loadAllPacks } from "@/lib/packs/load";
import { clearWebhookFailures, dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, trackTestTrigger } from "./db";
import { clockDays, fakeEmail, publishWorkflow, tick } from "./engine-fixture";
import { type CalendlyMock, inviteeUri, startCalendlyMock } from "./mocks/calendly";

const admin = localAdmin();
const APP = "https://app.example.test";
const ZONE = "America/Chicago";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
const reminders = hvac.workflows!.appointment_reminders!.definition as WorkflowDefinition;
let calendly: CalendlyMock;
let fx: Fixture;
let owner: Member;
let logged: unknown[][] = [];

const iso = (ms: number) => new Date(ms).toISOString();
const minute = (ms: number) => Math.floor(ms / MINUTE) * MINUTE;
async function client(name: string): Promise<number> {
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE }).select("id").single(), "make a client").id;
  ok(await admin.from("locations").insert({ client_id: id, name: "Main office", phone: "+13125550100" }).select("id"), "add the location");
  ok(await admin.from("messaging_settings").upsert({ client_id: id, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "send email through Gmail");
  return id;
}
const connect = (clientId: number, token: string, member = owner) => {
  session.client = member.client;
  return connectCalendly({ client_id: clientId, token });
};
const connectionOf = async (clientId: number) =>
  (await admin.from("connections").select("id, status, account_ref, last_error_code, vault_secret_name, hook_key, next_poll_at").eq("client_id", clientId).eq("provider", "calendly").maybeSingle()).data;
const secretOf = async (clientId: number) => (await admin.rpc("connection_secret_read", { p_client_id: clientId, p_name: `conn_calendly_${clientId}` })).data;
async function shop(name: string) {
  const c = await client(name);
  const account = calendly.addAccount();
  expect(await connect(c, account.token)).toEqual({ ok: true, data: { message: "Calendly connected. New bookings come in within a minute." } });
  return { c, account, hookKey: (await connectionOf(c))!.hook_key! };
}
const post = (hookKey: string, d: { raw: string; headers: Record<string, string> }) =>
  hook(new Request(`${APP}/api/hooks/calendly/${hookKey}`, { method: "POST", headers: d.headers, body: d.raw }), { params: Promise.resolve({ hookKey }) });
const appointmentsOf = async (clientId: number) =>
  ok(await admin.from("appointments").select("id, contact_id, title, starts_at, ends_at, status, source, external_id").eq("client_id", clientId).order("id"), "read the appointments");
const runOf = async (workflowId: number) =>
  ok(await admin.from("enrollments").select("id, status, node_id, error_code, next_run_at").eq("workflow_id", workflowId).order("id").limit(1).single(), "read the run");

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  calendly = await startCalendlyMock();
  vi.stubEnv("CALENDLY_BASE_URL", calendly.url);
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
  vi.mocked(kickEngine).mockClear();
});
afterEach(async () => {
  dropTestTriggers(); // fix round 3 (R1-m3): even after a test that timed out
  vi.restoreAllMocks();
  const text = JSON.stringify(logged);
  for (const account of calendly.accounts.values()) {
    expect(text).not.toContain(account.token);
    for (const w of account.webhooks) if (w.signing_key) expect(text).not.toContain(w.signing_key);
  }
  await fx.resetClients();
});
afterAll(async () => {
  await fx?.cleanup();
  await calendly?.close();
  vi.unstubAllEnvs();
});

test("connecting creates one webhook subscription with our signing key", async () => {
  const s = await shop("Calendly shop");
  const connection = (await connectionOf(s.c))!;
  expect(connection).toMatchObject({ status: "connected", account_ref: s.account.user, last_error_code: null, vault_secret_name: `conn_calendly_${s.c}` });
  expect(s.account.webhooks).toHaveLength(1);
  const w = s.account.webhooks[0]!;
  expect(w).toMatchObject({ callback_url: `${APP}/api/hooks/calendly/${s.hookKey}`, events: [...CALENDLY_EVENTS], scope: "user", user: s.account.user, organization: s.account.organization });
  expect(w.signing_key).toMatch(/^[A-Za-z0-9_-]{43}$/);
  // fix round 1, I1: the address is a random key of 24 bytes, not the connection's number; I2: the daily check is due in about a day
  expect(s.hookKey).toMatch(/^[A-Za-z0-9_-]{32}$/);
  expect(Date.parse(connection.next_poll_at!) - Date.now()).toBeGreaterThan(23 * HOUR);
  // the token and our key live in Vault only, never in the row
  expect(JSON.parse((await secretOf(s.c))!)).toEqual({ token: s.account.token, signingKey: w.signing_key, webhook: w.uri });
  expect(JSON.stringify(await admin.from("connections").select("*").eq("client_id", s.c))).not.toContain(s.account.token);

  // connecting again: one subscription still, with a new key, at the same address (I1: the key is kept)
  expect(await connect(s.c, s.account.token)).toMatchObject({ ok: true });
  expect(s.account.webhooks).toHaveLength(1);
  expect(s.account.webhooks[0]!.signing_key).not.toBe(w.signing_key);
  expect((await connectionOf(s.c))!.hook_key).toBe(s.hookKey);
  expect(s.account.webhooks[0]!.callback_url).toBe(`${APP}/api/hooks/calendly/${s.hookKey}`);

  // one left behind with our address (a lost answer): Calendly says 409, it is replaced, still one
  const before = s.account.webhooks[0]!;
  ok(await admin.rpc("connection_secret_store", { p_client_id: s.c, p_name: `conn_calendly_${s.c}`, p_secret: JSON.stringify({ token: s.account.token, signingKey: "old", webhook: null }) }), "forget the webhook");
  expect(await connect(s.c, s.account.token)).toMatchObject({ ok: true });
  expect(s.account.webhooks).toHaveLength(1);
  expect(s.account.webhooks[0]!.uuid).not.toBe(before.uuid);
});

test("a token Calendly refuses, a Free plan and staff each get their own answer", async () => {
  const c = await client("Calendly refusals");
  expect(await connect(c, `eyJ${"a".repeat(40)}.bbbb.cccc`)).toEqual({ ok: false, error: "Calendly did not accept this token. Make a new personal access token in Calendly and paste it again." });
  expect(await connect(c, "has spaces in it")).toMatchObject({ ok: false, fieldErrors: { token: expect.any(String) } });
  expect(await connectionOf(c)).toBeNull();
  const staff = await fx.member("staff", [c]);
  const account = calendly.addAccount();
  expect(await connect(c, account.token, staff)).toMatchObject({ ok: false });
  expect(await connectionOf(c)).toBeNull();
  expect(account.webhooks).toEqual([]);

  const free = calendly.addAccount({ paid: false });
  expect(await connect(c, free.token)).toEqual({ ok: false, error: "Calendly would not add the webhook. Webhooks need a paid Calendly plan: check it, then connect again." });
  expect(await connectionOf(c)).toMatchObject({ status: "invalid", last_error_code: "CALENDLY_WEBHOOK_REFUSED" });
});

test("a signed invitee.created makes a contact and an appointment and starts the reminders", async () => {
  const s = await shop("Calendly booked");
  const { workflowId } = await publishWorkflow(fx, { id: s.c }, reminders);
  const email = fakeEmail();
  const T0 = minute(Date.now());
  const start = T0 + 3 * DAY - 2 * HOUR; // Task 100c: inside the 3-day reminder's time (C238: by 2 hours, so a clock change leaves it passed)
  const uri = inviteeUri();
  const d = calendly.deliver(s.account, "invitee.created", { uri, name: "Ana Lopez", email: "Ana@Example.test", text_reminder_number: "+1 312-555-0142", start: iso(start), end: iso(start + HOUR), event_name: "Estimate 123-45-6789" });
  const response = await post(s.hookKey, d);
  expect(response.status).toBe(200);
  expect(vi.mocked(kickEngine)).toHaveBeenCalledTimes(1);

  const [a] = await appointmentsOf(s.c);
  expect(a).toMatchObject({ source: "calendly", external_id: uri, status: "booked", title: expect.not.stringContaining("6789") });
  expect([Date.parse(a!.starts_at), Date.parse(a!.ends_at)]).toEqual([start, start + HOUR]);
  const contact = ok(await admin.from("contacts").select("first_name, last_name, email, phone, source, imported_at").eq("id", a!.contact_id).single(), "read the contact");
  // fix round 1, I3: an invitee with an email is matched and kept by email only; the number typed on the booking page goes nowhere
  expect(contact).toEqual({ first_name: "Ana", last_name: "Lopez", email: "Ana@Example.test", phone: null, source: "Calendly", imported_at: null });
  // and no consent is recorded: no workflow texts them until they agree
  expect(ok(await admin.from("consents").select("id").eq("contact_id", a!.contact_id), "read the consents")).toEqual([]);

  // the reminders template: the confirmation now, then the wait for the day before
  await tick({ now: () => T0, providers: { email: email.sender } });
  expect(email.sent.map((m) => m.to)).toEqual(["Ana@Example.test"]);
  const run = await runOf(workflowId);
  expect([run.status, Date.parse(run.next_run_at!)]).toEqual(["active", clockDays(start, -1, ZONE)]); // C238: days on the client's clock

  // a second booking by the same person finds the contact by email (any case), and changes nothing on it
  const again = calendly.deliver(s.account, "invitee.created", { name: "Someone Else", email: "ana@example.test", start: iso(start + DAY), end: iso(start + DAY + HOUR) });
  expect((await post(s.hookKey, again)).status).toBe(200);
  const both = await appointmentsOf(s.c);
  expect(both.map((x) => x.contact_id)).toEqual([a!.contact_id, a!.contact_id]);
});

// Task R5c-3 (C258, the C241 pattern): a new booker's contact is a lead in the one import that makes it (its row's `lead`), so no write after
// the import can fail and leave it an import, which Calendly's retry would then find by its address and never mark (here every change of
// imported_at fails)
test("a new booker's contact is a lead from the one import, with no write after it", async () => {
  const s = await shop("Calendly lead");
  const fn = `test_lead_fail_${s.c}`;
  trackTestTrigger(fn, "contacts");
  superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '40001'; end $f$`);
  superuserExec(`create trigger ${fn} before update of imported_at on public.contacts for each row when (new.client_id = ${s.c}) execute function public.${fn}()`);
  try {
    const start = minute(Date.now()) + 3 * DAY;
    const d = calendly.deliver(s.account, "invitee.created", { uri: inviteeUri(), name: "Bo Ray", email: "bo.lead@example.test", start: iso(start), end: iso(start + HOUR) });
    expect((await post(s.hookKey, d)).status).toBe(200);
    expect(ok(await admin.from("contacts").select("email, source, imported_at").eq("client_id", s.c), "read contacts")).toEqual([
      { email: "bo.lead@example.test", source: "Calendly", imported_at: null },
    ]);
    expect(await appointmentsOf(s.c)).toHaveLength(1);
  } finally {
    dropTestTriggers();
  }
});

test("a cancel cancels the appointment and ends its reminders", async () => {
  const s = await shop("Calendly cancel");
  const { workflowId } = await publishWorkflow(fx, { id: s.c }, reminders);
  const email = fakeEmail();
  const start = minute(Date.now()) + 3 * DAY - 2 * HOUR; // Task 100c: inside the 3-day reminder's time (C238: by 2 hours, so a clock change leaves it passed)
  const uri = inviteeUri();
  expect((await post(s.hookKey, calendly.deliver(s.account, "invitee.created", { uri, start: iso(start), end: iso(start + HOUR) }))).status).toBe(200);
  await tick({ providers: { email: email.sender } });
  expect(email.sent).toHaveLength(1);
  expect((await post(s.hookKey, calendly.deliver(s.account, "invitee.canceled", { uri, start: iso(start), end: iso(start + HOUR) }))).status).toBe(200);
  expect((await appointmentsOf(s.c)).map((a) => a.status)).toEqual(["cancelled"]);
  await tick({ providers: { email: email.sender } });
  const run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["exited", "GOAL"]);
  expect(email.sent).toHaveLength(1);
  // a cancel of a booking never seen changes nothing
  expect((await post(s.hookKey, calendly.deliver(s.account, "invitee.canceled", { start: iso(start), end: iso(start + HOUR) }))).status).toBe(200);
  expect(await appointmentsOf(s.c)).toHaveLength(1);
});

test("a reschedule moves the appointment and its reminders", async () => {
  const s = await shop("Calendly move");
  const { workflowId } = await publishWorkflow(fx, { id: s.c }, reminders);
  const email = fakeEmail();
  const T0 = minute(Date.now());
  const start = T0 + 3 * DAY - 2 * HOUR; // Task 100c: inside the 3-day reminder's time (C238: by 2 hours, so a clock change leaves it passed)
  const oldUri = inviteeUri();
  expect((await post(s.hookKey, calendly.deliver(s.account, "invitee.created", { uri: oldUri, start: iso(start), end: iso(start + HOUR) }))).status).toBe(200);
  await tick({ now: () => T0, providers: { email: email.sender } });
  const [before] = await appointmentsOf(s.c);

  // Calendly sends both, in no set order: here the cancel (rescheduled) first, which leaves the appointment alone, then the new invitee
  const later = start + DAY;
  const newUri = inviteeUri();
  expect((await post(s.hookKey, calendly.deliver(s.account, "invitee.canceled", { uri: oldUri, rescheduled: true, start: iso(start), end: iso(start + HOUR) }))).status).toBe(200);
  expect((await appointmentsOf(s.c)).map((a) => a.status)).toEqual(["booked"]);
  expect((await post(s.hookKey, calendly.deliver(s.account, "invitee.created", { uri: newUri, old_invitee: oldUri, start: iso(later), end: iso(later + HOUR) }))).status).toBe(200);
  const after = await appointmentsOf(s.c);
  expect(after).toHaveLength(1);
  expect(after[0]).toMatchObject({ id: before!.id, status: "booked", external_id: newUri });
  expect(Date.parse(after[0]!.starts_at)).toBe(later);

  // the reminders move with it, and nothing more goes out
  await tick({ now: () => T0 + MINUTE, providers: { email: email.sender } });
  const run = await runOf(workflowId);
  expect([run.status, Date.parse(run.next_run_at!)]).toEqual(["active", clockDays(later, -1, ZONE)]);
  expect(email.sent).toHaveLength(1);

  // the other order: the new invitee first, then the cancel marked rescheduled; still one appointment, at the new time
  const third = inviteeUri();
  const latest = later + DAY;
  expect((await post(s.hookKey, calendly.deliver(s.account, "invitee.created", { uri: third, old_invitee: newUri, start: iso(latest), end: iso(latest + HOUR) }))).status).toBe(200);
  expect((await post(s.hookKey, calendly.deliver(s.account, "invitee.canceled", { uri: newUri, rescheduled: true, start: iso(later), end: iso(later + HOUR) }))).status).toBe(200);
  const last = await appointmentsOf(s.c);
  expect(last.map((a) => [a.id, a.status, a.external_id])).toEqual([[before!.id, "booked", third]]);
});

test("a bad signature or a stale timestamp is refused", async () => {
  const s = await shop("Calendly refused");
  const start = minute(Date.now()) + 3 * DAY;
  const booking = { start: iso(start), end: iso(start + HOUR) };
  const now = Math.floor(Date.now() / 1000);
  // another key, a time 4 minutes old, one 4 minutes ahead, no header, a header of the wrong shape, a body changed after signing
  expect((await post(s.hookKey, calendly.deliver(s.account, "invitee.created", booking, { key: "not-our-key" }))).status).toBe(401);
  expect((await post(s.hookKey, calendly.deliver(s.account, "invitee.created", booking, { t: now - 240 }))).status).toBe(401);
  expect((await post(s.hookKey, calendly.deliver(s.account, "invitee.created", booking, { t: now + 240 }))).status).toBe(401);
  const good = calendly.deliver(s.account, "invitee.created", booking);
  expect((await post(s.hookKey, { raw: good.raw, headers: { "content-type": "application/json" } })).status).toBe(401);
  expect((await post(s.hookKey, { raw: good.raw, headers: { "calendly-webhook-signature": "v1=abc" } })).status).toBe(401);
  expect((await post(s.hookKey, { raw: good.raw.replace("Kitchen estimate", "Kitchen estimatf"), headers: good.headers })).status).toBe(401);
  expect(await appointmentsOf(s.c)).toEqual([]);
  // another client's connection: its own key only
  const other = await shop("Calendly other");
  expect((await post(other.hookKey, good)).status).toBe(401);
  // not a Calendly connection, an id of the wrong shape: the one answer of an address that reaches nothing (Task 92: 200); a body over the cap
  expect((await post("999999999", good)).status).toBe(200);
  expect((await post("abc", good)).status).toBe(200);
  expect((await post(s.hookKey, { raw: "x".repeat(300_000), headers: good.headers })).status).toBe(413);
  // a 3-minute-old one is still on time, and only now is anything saved
  const onTime = calendly.deliver(s.account, "invitee.created", booking, { t: now - 170 });
  expect((await post(s.hookKey, onTime)).status).toBe(200);
  expect(await appointmentsOf(s.c)).toHaveLength(1);
});

test("the same invitee event twice makes one appointment", async () => {
  const s = await shop("Calendly twice");
  const start = minute(Date.now()) + 3 * DAY;
  const d = calendly.deliver(s.account, "invitee.created", { start: iso(start), end: iso(start + HOUR), email: "twice@example.test" });
  const [first, second] = await Promise.all([post(s.hookKey, d), post(s.hookKey, d)]);
  expect([first.status, second.status]).toEqual([200, 200]);
  expect((await post(s.hookKey, d)).status).toBe(200);
  expect(await appointmentsOf(s.c)).toHaveLength(1);
  expect(ok(await admin.from("contacts").select("id").eq("client_id", s.c), "read the contacts")).toHaveLength(1);
});

test("Disconnect removes our webhook at Calendly and deletes the saved token", async () => {
  const s = await shop("Calendly disconnect");
  session.client = owner.client;
  expect(await disconnectProvider({ client_id: s.c, provider: "calendly" })).toEqual({ ok: true, data: { message: calendlyCard.afterDisconnect } });
  expect(s.account.webhooks).toEqual([]);
  expect(await connectionOf(s.c)).toBeNull();
  expect(await secretOf(s.c)).toBeNull();
  const start = minute(Date.now()) + DAY;
  expect((await post(s.hookKey, calendly.deliver(s.account, "invitee.created", { start: iso(start), end: iso(start + HOUR) }, { key: "gone" }))).status).toBe(200);
});

test("a client in Deleted answers 200 and saves nothing", async () => {
  const s = await shop("Calendly deleted");
  const start = minute(Date.now()) + DAY;
  const d = calendly.deliver(s.account, "invitee.created", { start: iso(start), end: iso(start + HOUR) });
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", s.c).select("id"), "move the client to Deleted");
  expect((await post(s.hookKey, d)).status).toBe(200);
  expect(await appointmentsOf(s.c)).toEqual([]);
});

// Task 92 (no oracle): every address that reaches no live connection gets the one answer a client in Deleted gets (200, EN100), whatever
// the post holds, and nothing is read, written or counted toward the address's lockout: a key of the wrong shape, an unknown key, a connect
// still in progress (pending), a connection with no keys, and a client in Deleted.
test("one answer for an unknown, pending, keyless or deleted connection's address", async () => {
  const start = minute(Date.now()) + 3 * DAY;
  const booking = { start: iso(start), end: iso(start + HOUR) };
  const gone = await shop("Calendly one answer deleted");
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", gone.c).select("id"), "move the client to Deleted");
  const pending = await client("Calendly one answer pending");
  const pendingKey = randomBytes(24).toString("base64url");
  ok(await admin.from("connections").insert({ client_id: pending, provider: "calendly", status: "pending", vault_secret_name: `conn_calendly_${pending}`, hook_key: pendingKey }).select("id"), "add the pending connection");
  const keyless = await client("Calendly one answer keyless");
  const keylessKey = randomBytes(24).toString("base64url");
  ok(await admin.from("connections").insert({ client_id: keyless, provider: "calendly", status: "connected", account_ref: gone.account.user, hook_key: keylessKey }).select("id"), "add the keyless connection");
  const signed = calendly.deliver(gone.account, "invitee.created", booking);
  const forged = calendly.deliver(gone.account, "invitee.created", booking, { key: "not-ours" });
  const unsigned = { raw: signed.raw, headers: { "content-type": "application/json" } };
  for (const key of ["abc", "999999999", randomBytes(24).toString("base64url"), pendingKey, keylessKey, gone.hookKey]) {
    for (const d of [signed, forged, unsigned]) {
      const answer = await post(key, d);
      expect([answer.status, await answer.text(), answer.headers.get("cache-control")], key).toEqual([200, "", "no-store"]);
    }
  }
  // never counted toward the address's lockout
  for (let i = 0; i < 125; i++) expect((await post(pendingKey, forged)).status).toBe(200);
  for (const c of [gone.c, pending, keyless]) expect(await appointmentsOf(c)).toEqual([]);

  // review m5 (M13): a connection whose token is gone from Vault (its row still names it): a right-shaped signature reads Vault, finds
  // nothing and gets the same answer, never a refusal counted toward the lockout
  const vanished = await shop("Calendly one answer vanished");
  superuserExec(`delete from vault.secrets where name = 'conn_calendly_${vanished.c}'`);
  const shaped = calendly.deliver(vanished.account, "invitee.created", booking, { key: "not-ours" });
  for (let i = 0; i < 125; i++) {
    const answer = await post(vanished.hookKey, shaped);
    expect([answer.status, await answer.text()]).toEqual([200, ""]);
  }
  expect(await appointmentsOf(vanished.c)).toEqual([]);
});

// Fix round 1, I1: the address cannot be guessed from the connection's number, and only posts to the real address count toward its lockout
test("the address is a random key: a numeric id reaches nothing and is not counted, and only the real address locks out", async () => {
  const s = await shop("Calendly address");
  const { id } = (await connectionOf(s.c))!;
  const start = minute(Date.now()) + 3 * DAY;
  const booking = { start: iso(start), end: iso(start + HOUR) };
  const forged = calendly.deliver(s.account, "invitee.created", booking, { key: "not-ours" });
  for (let i = 0; i < 130; i++) expect((await post(String(id), forged)).status).toBe(200); // Task 92: the one answer of an unknown address
  expect((await post(s.hookKey, calendly.deliver(s.account, "invitee.created", booking))).status).toBe(200); // not locked by the 404s
  for (let i = 0; i < 120; i++) expect((await post(s.hookKey, forged)).status).toBe(401);
  const locked = await post(s.hookKey, calendly.deliver(s.account, "invitee.created", booking));
  expect([locked.status, locked.headers.get("retry-after")]).toEqual([503, "60"]);
});

// Fix round 1, I2: the daily check of our webhook. A connection only polls while connected, so each case connects again first.
test("the daily check marks a webhook Calendly disabled or deleted, and a token it no longer takes", async () => {
  const s = await shop("Calendly check");
  const due = async () => ok(await admin.from("connections").update({ next_poll_at: iso(Date.now() - 1_000) }).eq("client_id", s.c).eq("provider", "calendly").select("id"), "make the check due");
  // all is well: still connected, next check in about a day
  await due();
  await tick();
  expect(await connectionOf(s.c)).toMatchObject({ status: "connected", last_error_code: null });
  expect(Date.parse((await connectionOf(s.c))!.next_poll_at!) - Date.now()).toBeGreaterThan(23 * HOUR);

  s.account.webhooks[0]!.state = "disabled";
  await due();
  await tick();
  expect(await connectionOf(s.c)).toMatchObject({ status: "invalid", last_error_code: "CALENDLY_WEBHOOK_DISABLED" });
  expect(CALENDLY_INVALID_WORDS.CALENDLY_WEBHOOK_DISABLED).toBe("Calendly stopped sending bookings to us. Connect again to turn it back on.");

  expect(await connect(s.c, s.account.token)).toMatchObject({ ok: true });
  s.account.webhooks.splice(0); // deleted in Calendly
  await due();
  await tick();
  expect(await connectionOf(s.c)).toMatchObject({ status: "invalid", last_error_code: "CALENDLY_WEBHOOK_DISABLED" });

  expect(await connect(s.c, s.account.token)).toMatchObject({ ok: true });
  calendly.accounts.delete(s.account.token); // the token was deleted in Calendly
  await due();
  await tick();
  expect(await connectionOf(s.c)).toMatchObject({ status: "invalid", last_error_code: "CALENDLY_TOKEN_REVOKED" });
  expect(CALENDLY_INVALID_WORDS.CALENDLY_TOKEN_REVOKED).toBe("Calendly no longer accepts the saved token. Make a new one and connect again.");
  calendly.accounts.set(s.account.token, s.account);

  // re-review N2: a 403 (the token lost its permission) is read the same way
  expect(await connect(s.c, s.account.token)).toMatchObject({ ok: true });
  await due();
  calendly.failNext.push(403);
  await tick();
  expect(await connectionOf(s.c)).toMatchObject({ status: "invalid", last_error_code: "CALENDLY_TOKEN_REVOKED" });
});

// Fix round 1, I3: Calendly always gives an email; the number is anyone's typing on a public page, so it never picks the contact
test("an invitee with an email never lands on another contact by phone", async () => {
  const s = await shop("Calendly shared phone");
  const alice = ok(await admin.from("contacts").insert({ client_id: s.c, first_name: "Alice", email: "alice@example.test", phone: "+13125550142" }).select("id").single(), "make Alice").id;
  const noEmail = ok(await admin.from("contacts").insert({ client_id: s.c, first_name: "Carol", phone: "+13125550199" }).select("id").single(), "make Carol").id;
  const start = minute(Date.now()) + 3 * DAY;
  const bob = calendly.deliver(s.account, "invitee.created", { name: "Bob Smith", email: "bob@example.test", text_reminder_number: "+1 312-555-0142", start: iso(start), end: iso(start + HOUR) });
  expect((await post(s.hookKey, bob)).status).toBe(200);
  const dave = calendly.deliver(s.account, "invitee.created", { name: "Dave Jones", email: "dave@example.test", text_reminder_number: "+1 312-555-0199", start: iso(start + DAY), end: iso(start + DAY + HOUR) });
  expect((await post(s.hookKey, dave)).status).toBe(200);
  const [a, b] = await appointmentsOf(s.c);
  expect([a!.contact_id, b!.contact_id]).not.toContain(alice);
  expect([a!.contact_id, b!.contact_id]).not.toContain(noEmail);
  const people = ok(await admin.from("contacts").select("id, first_name, email, phone").eq("client_id", s.c).order("id"), "read the contacts");
  expect(people).toEqual([
    { id: alice, first_name: "Alice", email: "alice@example.test", phone: "+13125550142" },
    { id: noEmail, first_name: "Carol", email: null, phone: "+13125550199" },
    { id: a!.contact_id, first_name: "Bob", email: "bob@example.test", phone: null },
    { id: b!.contact_id, first_name: "Dave", email: "dave@example.test", phone: null },
  ]);
});

// Fix round 1, M1: the working webhook is removed only after the new one is made and saved
test("a reconnect that Calendly refuses leaves the working webhook in place", async () => {
  const s = await shop("Calendly keep");
  const working = s.account.webhooks[0]!;
  const free = calendly.addAccount({ paid: false });
  expect(await connect(s.c, free.token)).toMatchObject({ ok: false });
  expect(s.account.webhooks).toEqual([working]);
  expect(await connectionOf(s.c)).toMatchObject({ status: "connected", last_error_code: null }); // still working, so not marked
  // re-review N1: the daily check runs within a minute, to confirm the webhook kept is still active
  expect(Date.parse((await connectionOf(s.c))!.next_poll_at!)).toBeLessThanOrEqual(Date.now());
  // another paid account: the new webhook is made, and only then is the old one removed
  const other = calendly.addAccount();
  expect(await connect(s.c, other.token)).toMatchObject({ ok: true });
  expect(s.account.webhooks).toEqual([]);
  expect(other.webhooks.map((w) => w.callback_url)).toEqual([`${APP}/api/hooks/calendly/${s.hookKey}`]);
});

// Task 92 (C79, Task 48 review M2): two Connect presses at once (two tabs, two admins) could leave Vault with a signing key that no live
// subscription uses. A connect holds the connection's lease (the poll's, so a check never runs mid-connect) and a second one is refused
// before it reaches Calendly; the lease goes when the connect ends, whatever the outcome.
test("a second connect while one is in progress is refused before it reaches Calendly, and the lease is let go after", async () => {
  const s = await shop("Calendly busy");
  const leaseOf = async () => (await admin.from("connections").select("poll_locked_until").eq("client_id", s.c).eq("provider", "calendly").single()).data!.poll_locked_until;
  expect(await leaseOf()).toBeNull();
  const held = new Date(Date.now() + 60_000).toISOString();
  ok(await admin.from("connections").update({ poll_locked_until: held }).eq("client_id", s.c).eq("provider", "calendly").select("id"), "hold the lease");
  const webhook = s.account.webhooks[0]!;
  const asked = calendly.requests.length;
  expect(await connect(s.c, s.account.token)).toEqual({ ok: false, error: "Calendly is being connected or checked right now. Try again in a minute." });
  expect(calendly.requests.slice(asked).filter((r) => r.path.startsWith("/webhook_subscriptions"))).toEqual([]);
  expect(s.account.webhooks).toEqual([webhook]);
  expect(Date.parse((await leaseOf())!)).toBe(Date.parse(held)); // the other holder's lease is left alone

  // a lease that has run out is taken; the connect lets it go when it ends, after a success and after a refusal
  ok(await admin.from("connections").update({ poll_locked_until: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", s.c).eq("provider", "calendly").select("id"), "let the lease run out");
  expect(await connect(s.c, s.account.token)).toMatchObject({ ok: true });
  expect(await leaseOf()).toBeNull();
  const free = calendly.addAccount({ paid: false });
  expect(await connect(s.c, free.token)).toMatchObject({ ok: false });
  expect(await leaseOf()).toBeNull();
  // the first connect of a client makes its row and takes the lease the same way
  const c = await client("Calendly first");
  const account = calendly.addAccount();
  expect(await connect(c, account.token)).toMatchObject({ ok: true });
  expect((await admin.from("connections").select("poll_locked_until").eq("client_id", c).eq("provider", "calendly").single()).data!.poll_locked_until).toBeNull();
});

// Task 92-1 review m8: a Disconnect in another tab between the connect's lease and its first write deletes the row; the connect stops
// with the busy words before anything reaches Calendly or Vault (the trigger below plays the Disconnect at that moment)
test("a connect whose row is deleted after it took the lease stops before reaching Calendly", async () => {
  const c = await client("Calendly disconnected meanwhile");
  const account = calendly.addAccount();
  const fn = `test_calendly_gone_${c}`;
  trackTestTrigger(fn, "connections");
  superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin delete from public.connections where id = new.id; return null; end $f$`);
  superuserExec(`create trigger ${fn} after update of poll_locked_until on public.connections for each row when (new.client_id = ${c} and new.poll_locked_until is not null) execute function public.${fn}()`);
  try {
    const asked = calendly.requests.length;
    expect(await connect(c, account.token)).toEqual({ ok: false, error: "Calendly is being connected or checked right now. Try again in a minute." });
    expect(calendly.requests.slice(asked).filter((r) => r.path.startsWith("/webhook_subscriptions"))).toEqual([]);
    expect(account.webhooks).toEqual([]);
    expect(await connectionOf(c)).toBeNull();
    expect(await secretOf(c)).toBeNull();
  } finally {
    superuserExec(`drop trigger if exists ${fn} on public.connections`);
    superuserExec(`drop function if exists public.${fn}()`);
    superuserExec(`delete from vault.secrets where name = 'conn_calendly_${c}'`); // an unfixed connect leaves its token with no row
  }
});

// Fix round 3 (re-review R1-m2): Disconnect takes the same lease as Connect, so it is refused with the busy words while a connect (or the
// daily check) holds it, and goes through once the lease is free; nothing changes at Calendly while refused
test("Disconnect is refused while a connect holds the lease, and goes through once it is free", async () => {
  const s = await shop("Calendly disconnect busy");
  const held = new Date(Date.now() + 60_000).toISOString();
  ok(await admin.from("connections").update({ poll_locked_until: held }).eq("client_id", s.c).eq("provider", "calendly").select("id"), "hold the lease");
  session.client = owner.client;
  expect(await disconnectProvider({ client_id: s.c, provider: "calendly" })).toEqual({ ok: false, error: "Calendly is being connected or checked right now. Try again in a minute." });
  expect(await connectionOf(s.c)).not.toBeNull();
  expect(await secretOf(s.c)).not.toBeNull();
  expect(s.account.webhooks).toHaveLength(1);
  ok(await admin.from("connections").update({ poll_locked_until: null }).eq("client_id", s.c).eq("provider", "calendly").select("id"), "let the lease go");
  expect(await disconnectProvider({ client_id: s.c, provider: "calendly" })).toEqual({ ok: true, data: { message: calendlyCard.afterDisconnect } });
  expect(await connectionOf(s.c)).toBeNull();
});

// Fix round 3 (re-review R1-m2): the row goes while Calendly answers (a Disconnect that found the lease run out; the trigger below plays it
// right after the connect names the row's key): the connect stores nothing that stays, removes the webhook it made, and says to connect again
test("a connect whose row was disconnected while Calendly answered leaves no token and says to connect again", async () => {
  const c = await client("Calendly disconnected mid-connect");
  const account = calendly.addAccount();
  const fn = `test_calendly_race_${c}`;
  trackTestTrigger(fn, "connections");
  superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin delete from public.connections where id = new.id; return null; end $f$`);
  superuserExec(`create trigger ${fn} after update of hook_key on public.connections for each row when (new.client_id = ${c} and new.hook_key is not null) execute function public.${fn}()`);
  try {
    expect(await connect(c, account.token)).toEqual({ ok: false, error: "Calendly was disconnected while it was being connected. Press Connect again." });
    expect(await connectionOf(c)).toBeNull();
    expect(await secretOf(c)).toBeNull(); // the token it stored is gone
    expect(account.webhooks).toEqual([]); // and so is the webhook it made
  } finally {
    superuserExec(`drop trigger if exists ${fn} on public.connections`);
    superuserExec(`drop function if exists public.${fn}()`);
    superuserExec(`delete from vault.secrets where name = 'conn_calendly_${c}'`);
  }
  // the next connect works
  expect(await connect(c, account.token)).toEqual({ ok: true, data: { message: "Calendly connected. New bookings come in within a minute." } });
});

// Task 92 (C81, Task 48 review M4): a failure every retry repeats (SQLSTATE class 22 or 23) answers 200 with a logged code, so Calendly
// does not retry it for 24 hours and then disable the webhook; contention still answers 500 and Calendly tries again.
test("a delivery that fails the same way on every retry answers 200 with a logged code; contention answers 500", async () => {
  const s = await shop("Calendly settled failure");
  const fn = `test_calendly_fail_${s.c}`;
  trackTestTrigger(fn, "appointments");
  const fail = (state: string) => superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '${state}'; end $f$`);
  fail("40001");
  superuserExec(`create trigger ${fn} before insert on public.appointments for each row when (new.client_id = ${s.c}) execute function public.${fn}()`);
  try {
    const start = minute(Date.now()) + 3 * DAY;
    const d = calendly.deliver(s.account, "invitee.created", { start: iso(start), end: iso(start + HOUR) });
    expect((await post(s.hookKey, d)).status).toBe(500);
    fail("23514");
    expect((await post(s.hookKey, d)).status).toBe(200);
    expect(JSON.stringify(logged)).toContain("DB_23514");
    expect(await appointmentsOf(s.c)).toEqual([]);
  } finally {
    clearWebhookFailures();
    superuserExec(`drop trigger if exists ${fn} on public.appointments`);
    superuserExec(`drop function if exists public.${fn}()`);
  }
});
