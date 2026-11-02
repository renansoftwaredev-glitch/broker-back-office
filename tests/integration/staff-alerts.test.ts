// Task R5c-4 (C201; EN368 amendment 3) end to end against the local Supabase: staff alerts by email and by text. A booking, a move, a cancel,
// the customer's confirmation and a no-show reach the assigned person by email and by text as they ticked (the engine tick, through the
// client's own senders: stand-ins here), never the person who made the change; a text waits through the person's quiet hours, the email does
// not; the calendar's other people only when they opt in; no checked cell means no text. GHL-PARITY D17 (notifications to staff on booking,
// cancel and reschedule by email and SMS): the same, and better: per person and per kind, quiet hours, a texted cell checked by a code,
// never the customer's details in a text. The cell's code goes through the client's own Twilio account (the stand-in): nothing reaches
// Twilio, TWILIO_BASE_URL points at the mock for the whole file.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { markAppointment } from "@/lib/actions/appointments";
import { checkCellCode, saveMyAlerts, sendCellCode } from "@/lib/actions/my-alerts";
import { bookAppointment, cancelAppointment, moveAppointment } from "@/lib/actions/calendars";
import { saveMyCalls } from "@/lib/actions/calls";
import { attachTwilioNumbers, connectTwilio } from "@/lib/actions/connections";
import { ProviderError } from "@/lib/automation/errors";
import { handleInboundSms } from "@/lib/connectors/sms-inbound";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { fakeEmail, fakeSms, tick } from "./engine-fixture";
import { startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const S_CELL = "+13125550190";
const T_CELL = "+13125550191";
let fx: Fixture;
let owner: Member;
let s: Member;
let t: Member;
let sEmail: string;
let tEmail: string;
let twilio: TwilioMock;

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const must = <T>(result: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`the action failed: ${result.error}`);
  return result.data;
};
const iso = (ms: number) => new Date(ms).toISOString();
const hourAhead = (days: number) => Math.floor((Date.now() + days * DAY) / HOUR) * HOUR;
const hourIn = (zone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
// whole-hour offsets only (a calendar's slots start on the hour in its zone)
const ZONES = ["Pacific/Kiritimati", "Pacific/Auckland", "Asia/Tokyo", "Asia/Dubai", "Europe/Berlin", "America/Sao_Paulo", "America/Chicago", "America/Los_Angeles", "Pacific/Honolulu"];
const dayZone = () => ZONES.find((z) => hourIn(z) >= 9 && hourIn(z) <= 19)!;
const nightZone = () => ZONES.find((z) => hourIn(z) >= 22 || hourIn(z) <= 5)!;
const emailOf = async (member: Member) => (await admin.auth.admin.getUserById(member.id)).data.user!.email!.toLowerCase();

type Team = { clientId: number; visit: number; team: number; kim: number; name: string };
// A client (texts by its own Twilio, approved; email by Gmail) with S's personal calendar "Visit" and the round robin "Team" of S and T,
// each person's hours all week in `zone`, and Kim Avery with a phone and an email.
async function teamClient(label: string, zone: string): Promise<Team> {
  const name = `${label} ${randomUUID().slice(0, 6)}`;
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name, timezone: "America/Chicago" }).select("id").single(), "make a client").id;
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail", sms_provider: "twilio", a2p_status: "approved", a2p_provider: "twilio" }, { onConflict: "client_id" }).select("client_id"), "texting and email");
  for (const member of [s, t]) ok(await admin.from("client_assignments").insert({ agency_id: fx.agencyId, client_id: clientId, user_id: member.id }).select("client_id"), "assign");
  const schedule = async (member: Member) => {
    const id = ok(await admin.from("availability_schedules").insert({ client_id: clientId, owner_user_id: member.id, name: "Week", timezone: zone }).select("id").single(), "a schedule").id;
    ok(await admin.from("availability_rules").insert(Array.from({ length: 7 }, (_, weekday) => ({ client_id: clientId, schedule_id: id, weekday, opens: "00:00", closes: "24:00" }))).select("id"), "its hours");
    return id;
  };
  const [sHours, tHours] = [await schedule(s), await schedule(t)];
  const calendar = async (slug: string, type: string, ownerUserId: string | null) =>
    ok(await admin.from("calendars").insert({ client_id: clientId, name: slug === "visit" ? "Visit" : "Team", slug, type, owner_user_id: ownerUserId, duration_min: 60, slot_interval_min: 60, min_notice_min: 0, max_days_ahead: 60 }).select("id").single(), "a calendar").id;
  const visit = await calendar("visit", "personal", s.id);
  const team = await calendar("team", "round_robin", null);
  ok(await admin.from("calendar_members").insert([
    { client_id: clientId, calendar_id: visit, user_id: s.id, schedule_id: sHours },
    { client_id: clientId, calendar_id: team, user_id: s.id, schedule_id: sHours },
    { client_id: clientId, calendar_id: team, user_id: t.id, schedule_id: tHours },
  ]).select("id"), "the calendars' people");
  const kim = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Kim", last_name: "Avery", phone: "+13125550101", email: "kim@example.test" }).select("id").single(), "Kim").id;
  return { clientId, visit, team, kim, name };
}
// the person's cell on My calls, checked as a code would (the code itself is tested below)
async function checkedCell(member: Member, cell: string) {
  ok(await admin.from("user_call_settings").upsert({ user_id: member.id, mode: "phone", cell_e164: cell }, { onConflict: "user_id" }).select("user_id"), "the cell");
  ok(await admin.from("user_alert_settings").upsert({ user_id: member.id, verified_cell: cell, verified_at: new Date().toISOString() }, { onConflict: "user_id" }).select("user_id"), "checked");
}
const ALL = ["booked", "cancelled", "moved", "confirmed", "no_show"] as const;
const staffMessages = async (clientId: number) =>
  ok(await admin.from("messages").select("channel, purpose, contact_id, kind, status").eq("client_id", clientId).eq("purpose", "internal").order("id"), "the staff messages");

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  twilio = await startTwilioMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  s = await fx.member("staff");
  t = await fx.member("staff");
  [sEmail, tEmail] = [await emailOf(s), await emailOf(t)];
}, 60_000);
beforeEach(async () => {
  for (const member of [s, t]) {
    ok(await admin.from("user_alert_settings").delete().eq("user_id", member.id).select("user_id"), "no alert settings");
    ok(await admin.from("user_call_settings").delete().eq("user_id", member.id).select("user_id"), "no cell");
  }
  superuserQuery("update private.staff_alert_jobs set done_at = now() where done_at is null returning id"); // another file's left-overs never go here
});
afterAll(async () => {
  await fx?.cleanup();
  await twilio?.close();
  vi.unstubAllEnvs();
});

test("GHL D17: a booking, a move, the customer's confirmation, a no-show and a cancel reach the assigned person by email and by text as ticked", { timeout: 120_000 }, async () => {
  const c = await teamClient("Alerts kinds", dayZone());
  await checkedCell(s, S_CELL);
  expect(await as(s, () => saveMyAlerts({ email: [...ALL], sms: [...ALL], others: false }))).toEqual({ ok: true, data: true });
  const email = fakeEmail();
  const sms = fakeSms();
  const run = () => tick({ providers: { email: email.sender, sms: sms.sender } });
  const at = hourAhead(2);
  const { id } = must(await as(owner, () => bookAppointment({ calendarId: c.visit, startsAt: iso(at), contactId: c.kim })));
  await run();
  must(await as(owner, () => moveAppointment({ id, startsAt: iso(at + HOUR) })));
  await run();
  ok(await admin.from("appointments").update({ status: "confirmed" }).eq("id", id).select("id"), "the customer confirms (their link, nobody signed in)");
  await run();
  must(await as(owner, () => markAppointment({ id, status: "no_show" })));
  await run();
  must(await as(owner, () => markAppointment({ id, status: "booked" })));
  must(await as(owner, () => cancelAppointment({ id })));
  await run();
  expect(email.sent.map((m) => [m.to, m.subject.split(":")[0]])).toEqual(
    ["New booking", "Rescheduled", "Confirmed by the customer", "Marked no-show", "Cancelled"].map((head) => [sEmail, head]),
  );
  expect(sms.sent.map((m) => [m.to, m.body.split(": ")[1]])).toEqual(
    ["New booking", "Rescheduled", "Confirmed by the customer", "Marked no-show", "Cancelled"].map((head) => [S_CELL, head]),
  );
  expect(email.sent[0]!.body).toContain("Customer: Kim Avery");
  expect(email.sent[0]!.body).toContain(`${APP}/clients/${c.clientId}/calendar?view=day&date=`);
  expect(email.sent[0]!.body).toContain(`&open=${id}`);
  expect(email.sent[0]!.body).toContain(`${APP}/clients/${c.clientId}/settings/my-alerts`);
  for (const text of sms.sent) {
    expect(text.body).toMatch(new RegExp(`^${c.name}: `));
    expect(text.body).not.toMatch(/Kim|Avery|555|kim@/); // never the customer
    expect(text.body).toContain(`Open it: ${APP}/clients/${c.clientId}/calendar?`);
  }
  expect(await staffMessages(c.clientId)).toEqual(Array.from({ length: 10 }, (_, i) => ({ channel: i % 2 ? "sms" : "email", purpose: "internal", contact_id: null, kind: "staff_alert", status: "sent" })));
  // EN494 M5: the copy every member of the client can read leaves out the customer; the email sent named them
  const copies = ok(await admin.from("messages").select("body").eq("client_id", c.clientId).eq("kind", "staff_alert").eq("channel", "email"), "the stored copies");
  expect(copies.map((m) => m.body).filter((body) => /Kim|Avery/.test(body ?? ""))).toEqual([]);
  // the owner made every change but the confirmation: the owner is never told, by any way
  expect(email.sent.some((m) => m.to === (owner as unknown as { email?: string }).email)).toBe(false);
  // the team's own "confirmed" is no customer's confirmation: nothing goes
  const again = must(await as(owner, () => bookAppointment({ calendarId: c.visit, startsAt: iso(at + 3 * HOUR), contactId: c.kim }))).id;
  await run();
  const sent = email.sent.length;
  must(await as(owner, () => markAppointment({ id: again, status: "confirmed" })));
  await run();
  expect(email.sent.length).toBe(sent);
});

// Task R5d-4 fix round 1 (m4): a no-show in the client's words, by email and by text: its name for No-show, or the custom status it was
// marked with (read when the alert goes)
test("R5d-4: a no-show alert says it as the client does", { timeout: 90_000 }, async () => {
  const c = await teamClient("Alerts names", dayZone());
  await checkedCell(s, S_CELL);
  expect(await as(s, () => saveMyAlerts({ email: ["no_show"], sms: ["no_show"], others: false }))).toEqual({ ok: true, data: true });
  const names = ok(
    await admin.from("appointment_statuses").insert([
      { client_id: c.clientId, status: "no_show", custom: false, key: "no_show", name: "Missed" },
      { client_id: c.clientId, status: "no_show", custom: true, key: "no_answer", name: "No answer", color: "rose" },
    ]).select("id, key"),
    "the client's names",
  );
  const noAnswer = names.find((n) => n.key === "no_answer")!.id;
  const email = fakeEmail();
  const sms = fakeSms();
  const run = () => tick({ providers: { email: email.sender, sms: sms.sender } });
  const { id } = must(await as(owner, () => bookAppointment({ calendarId: c.visit, startsAt: iso(hourAhead(2)), contactId: c.kim })));
  await run();
  must(await as(owner, () => markAppointment({ id, status: "no_show" })));
  await run();
  must(await as(owner, () => markAppointment({ id, status: "booked" })));
  must(await as(owner, () => markAppointment({ id, status: "no_show", customId: noAnswer })));
  await run();
  expect(email.sent.map((m) => m.subject.split(":")[0])).toEqual(["Marked Missed", "Marked No answer"]);
  expect(sms.sent.map((m) => m.body.split(": ")[1])).toEqual(["Marked Missed", "Marked No answer"]);
});

test("quiet hours: the text waits until 8 AM in the person's zone, then goes; the email goes at once", { timeout: 90_000 }, async () => {
  const zone = nightZone();
  const c = await teamClient("Alerts night", zone);
  await checkedCell(s, S_CELL);
  must(await as(s, () => saveMyAlerts({ email: ["booked"], sms: ["booked"], others: false })));
  const email = fakeEmail();
  const sms = fakeSms();
  must(await as(owner, () => bookAppointment({ calendarId: c.visit, startsAt: iso(hourAhead(2)), contactId: c.kim })));
  await tick({ providers: { email: email.sender, sms: sms.sender } });
  expect([email.sent.length, sms.sent.length]).toEqual([1, 0]);
  const [waiting] = superuserQuery(`select to_char(due_at at time zone '${zone}', 'HH24:MI') as at from private.staff_alert_jobs j
                                    where j.client_id = ${c.clientId} and j.channel = 'sms' and j.done_at is null`) as { at: string }[];
  expect(waiting).toEqual({ at: "08:00" });
  // 8 AM comes (and the person's zone with it)
  superuserQuery(`update private.staff_alert_jobs set due_at = now(), zone = '${dayZone()}' where client_id = ${c.clientId} and done_at is null returning id`);
  await tick({ providers: { email: email.sender, sms: sms.sender } });
  expect(sms.sent.map((m) => m.to)).toEqual([S_CELL]);
});

test("the assigned person only; the calendar's other people when they opt in; no checked cell, no text", { timeout: 90_000 }, async () => {
  const c = await teamClient("Alerts others", dayZone());
  const email = fakeEmail();
  const sms = fakeSms();
  const run = () => tick({ providers: { email: email.sender, sms: sms.sender } });
  // T is on the round robin; a booking given to S tells T nothing by default
  must(await as(owner, () => bookAppointment({ calendarId: c.team, startsAt: iso(hourAhead(2)), contactId: c.kim, memberId: s.id })));
  await run();
  expect(email.sent.map((m) => m.to)).toEqual([sEmail]); // S by the default email, nobody by text
  expect(sms.sent).toEqual([]);
  // T opts in and ticks texts, with a cell on My calls that no code checked
  ok(await admin.from("user_call_settings").upsert({ user_id: t.id, mode: "phone", cell_e164: T_CELL }, { onConflict: "user_id" }).select("user_id"), "T's cell");
  must(await as(t, () => saveMyAlerts({ email: ["booked"], sms: ["booked"], others: true })));
  must(await as(owner, () => bookAppointment({ calendarId: c.team, startsAt: iso(hourAhead(3)), contactId: c.kim, memberId: s.id })));
  await run();
  expect(email.sent.map((m) => m.to).sort()).toEqual([sEmail, sEmail, tEmail].sort());
  expect(sms.sent).toEqual([]); // T's cell is not checked
  const { data: view } = await t.client.rpc("my_alerts", { p_client_id: c.clientId });
  expect(view).toMatchObject({ cell: T_CELL, verified: false, others: true, sms: ["booked"] });
  // checked, T gets the text too
  await checkedCell(t, T_CELL);
  must(await as(owner, () => bookAppointment({ calendarId: c.team, startsAt: iso(hourAhead(4)), contactId: c.kim, memberId: s.id })));
  await run();
  expect(sms.sent.map((m) => m.to)).toEqual([T_CELL]);
});

test("checking a cell: a code from the client's own number, kept without the code; the right code checks it; a new cell on My calls does not", { timeout: 90_000 }, async () => {
  const c = await teamClient("Alerts code", dayZone());
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(2000 + Math.random() * 7000))}`);
  must(await as(owner, () => connectTwilio({ client_id: c.clientId, account_sid: account.sid, auth_token: account.token })));
  must(await as(owner, () => attachTwilioNumbers({ client_id: c.clientId, provider_refs: [number.sid] })));
  ok(await admin.from("messaging_settings").update({ a2p_status: "approved", a2p_provider: "twilio", sms_provider: "twilio" }).eq("client_id", c.clientId).select("client_id"), "approved");
  expect(await as(s, () => sendCellCode({ clientId: c.clientId }))).toEqual({ ok: false, error: "Texts need your cell number. Add it in Settings, My calls, then check it here." });
  must(await as(s, () => saveMyCalls({ cell: "(312) 555-0190" })));
  expect(await as(s, () => sendCellCode({ clientId: c.clientId }))).toEqual({ ok: true, data: { ending: "0190" } });
  expect(account.messages.map((m) => m.to)).toEqual([S_CELL]);
  const code = /is (\d{6})\./.exec(account.messages[0]!.body)![1]!;
  expect(account.messages[0]!.body).toBe(`${c.name}: your code to get appointment texts is ${code}. It works for 10 minutes. If you did not ask for it, ignore this text.`);
  const stored = ok(await admin.from("messages").select("body, status, contact_id, kind").eq("client_id", c.clientId).eq("kind", "staff_code").single(), "the stored copy");
  expect(stored).toEqual({ body: `${c.name}: your code to get appointment texts is [code]. It works for 10 minutes. If you did not ask for it, ignore this text.`, status: "sent", contact_id: null, kind: "staff_code" });
  expect(await as(s, () => sendCellCode({ clientId: c.clientId }))).toEqual({ ok: false, error: "A code was just sent. Wait a minute before asking for another." });
  const wrong = code === "000000" ? "111111" : "000000";
  expect(await as(s, () => checkCellCode({ code: wrong }))).toEqual({ ok: false, error: "That code is not right or has expired. Text yourself a new one.", fieldErrors: { code: "That code is not right or has expired. Text yourself a new one." } });
  expect(await as(s, () => checkCellCode({ code: "12 34" }))).toMatchObject({ ok: false, fieldErrors: { code: "Enter the 6 digits from the text." } });
  expect(await as(s, () => checkCellCode({ code }))).toEqual({ ok: true, data: true });
  expect((await s.client.rpc("my_alerts", { p_client_id: c.clientId })).data).toMatchObject({ cell: S_CELL, verified: true, texts_off: null });
  must(await as(s, () => saveMyCalls({ cell: "(312) 555-0199" })));
  expect((await s.client.rpc("my_alerts", { p_client_id: c.clientId })).data).toMatchObject({ verified: false });
});

// Fix round (EN494 I1): a reply from a checked cell of someone on the client records its opt-out or opt-in and nothing else; M2: a staff
// text Twilio refuses with 21610 records the opt-out; M3: Settings then says so.
const inbound = (c: Team, from: string, body: string) =>
  handleInboundSms(scopedDb(admin, c.clientId), { provider: "twilio", from, body, providerId: `SM${randomBytes(16).toString("hex")}`, receivedAt: new Date().toISOString() },
    { id: c.clientId, name: c.name, deleted: false });
const leftovers = async (c: Team, phone: string) => ({
  contacts: ok(await admin.from("contacts").select("id").eq("client_id", c.clientId).eq("phone", phone), "contacts with the cell").length,
  texts_in: ok(await admin.from("messages").select("id").eq("client_id", c.clientId).eq("direction", "in"), "texts in").length,
  replied: (superuserQuery(`select count(*)::int as n from private.automation_events where client_id = ${c.clientId} and kind = 'message.replied'`) as { n: number }[])[0]!.n,
  ai: (superuserQuery(`select count(*)::int as n from private.ai_reply_queue where client_id = ${c.clientId}`) as { n: number }[])[0]!.n,
});
const suppressed = (c: Team, phone: string) =>
  (superuserQuery(`select count(*)::int as n from private.sms_suppressions where client_id = ${c.clientId} and phone_sha256 = private.phone_hash('${phone}') and lifted_at is null`) as { n: number }[])[0]!.n;

test("I1: a reply from a person's checked cell makes no contact, no event and no AI reply; STOP still stops their texts", { timeout: 90_000 }, async () => {
  const c = await teamClient("Alerts reply", dayZone());
  await checkedCell(s, S_CELL);
  must(await as(s, () => saveMyAlerts({ email: [], sms: ["booked"], others: false })));
  expect(await inbound(c, S_CELL, "ok")).toBe("reply");
  expect(await leftovers(c, S_CELL)).toEqual({ contacts: 0, texts_in: 0, replied: 0, ai: 0 });
  expect(await inbound(c, S_CELL, "STOP")).toBe("opt_out");
  expect(await leftovers(c, S_CELL)).toEqual({ contacts: 0, texts_in: 0, replied: 0, ai: 0 });
  expect(suppressed(c, S_CELL)).toBe(1);
  const sms = fakeSms();
  must(await as(owner, () => bookAppointment({ calendarId: c.visit, startsAt: iso(hourAhead(2)), contactId: c.kim })));
  await tick({ providers: { email: fakeEmail().sender, sms: sms.sender } });
  expect(sms.sent).toEqual([]);
  expect(superuserQuery(`select code from private.staff_alert_jobs where client_id = ${c.clientId} and channel = 'sms'`)).toEqual([{ code: "OPTED_OUT" }]);
  expect((await s.client.rpc("my_alerts", { p_client_id: c.clientId })).data).toMatchObject({ verified: true, opted_out: true });
  // START lifts it, and is no reply either
  expect(await inbound(c, S_CELL, "START")).toBe("opt_in");
  expect(suppressed(c, S_CELL)).toBe(0);
  expect(await leftovers(c, S_CELL)).toEqual({ contacts: 0, texts_in: 0, replied: 0, ai: 0 });
  // a customer's reply is read as before
  expect(await inbound(c, "+13125550177", "ok")).toBe("reply");
  expect((await leftovers(c, "+13125550177")).contacts).toBe(1);
});

test("M2: a staff text the carrier refuses as opted out (21610) records the opt-out, and Settings says so", { timeout: 90_000 }, async () => {
  const c = await teamClient("Alerts 21610", dayZone());
  await checkedCell(s, S_CELL);
  must(await as(s, () => saveMyAlerts({ email: [], sms: ["booked"], others: false })));
  const refusing = { send: async () => { throw new ProviderError("TWILIO_21610", 400, true, null); } };
  must(await as(owner, () => bookAppointment({ calendarId: c.visit, startsAt: iso(hourAhead(2)), contactId: c.kim })));
  await tick({ providers: { email: fakeEmail().sender, sms: refusing } });
  expect(superuserQuery(`select code from private.staff_alert_jobs where client_id = ${c.clientId} and channel = 'sms'`)).toEqual([{ code: "TWILIO_21610" }]);
  expect(suppressed(c, S_CELL)).toBe(1);
  expect((await s.client.rpc("my_alerts", { p_client_id: c.clientId })).data).toMatchObject({ opted_out: true });
});

test("EN496 R2: a team member's checked cell that is also a customer's (an owner's own booking) is read as the customer: C confirms the booking", { timeout: 90_000 }, async () => {
  const c = await teamClient("Alerts own booking", dayZone());
  const OWNER_CELL = "+13125550196";
  await checkedCell(owner, OWNER_CELL);
  try {
    const me = ok(await admin.from("contacts").insert({ client_id: c.clientId, first_name: "Oona", last_name: "Owner", phone: OWNER_CELL }).select("id").single(), "the owner as a customer").id;
    const { id } = must(await as(owner, () => bookAppointment({ calendarId: c.visit, startsAt: iso(hourAhead(2)), contactId: me })));
    expect(await inbound(c, OWNER_CELL, "C")).toBe("reply");
    expect(ok(await admin.from("appointments").select("status").eq("id", id).single(), "the booking").status).toBe("confirmed");
    expect(await leftovers(c, OWNER_CELL)).toMatchObject({ contacts: 1, texts_in: 1, replied: 1 }); // stored on that contact; no new lead
    // STOP from it is still the client's opt-out of that number
    expect(await inbound(c, OWNER_CELL, "STOP")).toBe("opt_out");
    expect(suppressed(c, OWNER_CELL)).toBe(1);
  } finally {
    ok(await admin.from("user_alert_settings").delete().eq("user_id", owner.id).select("user_id"), "the owner's settings as they were");
    ok(await admin.from("user_call_settings").delete().eq("user_id", owner.id).select("user_id"), "and their cell");
  }
});
