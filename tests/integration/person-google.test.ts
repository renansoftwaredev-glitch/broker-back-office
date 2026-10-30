// Task R5c-3 end to end against the local Supabase and a mock of Google (sign-in, tokens, Calendar, Meet's conferenceData): each person's own
// Google from Settings → My calendar. Their busy times block only their own slots (a round robin skips them), the client's connection never
// asks about them; their bookings go to their own calendar; a video booking gets one Google Meet link, kept through a move and removed with
// a cancel, carried by the confirmation, the reminders (email and text), the booked step and the team's alert email; a prospecting
// calendar's reminders add "or call us at" (C245). A token Google stops reads broken and its person is emailed; Disconnect revokes it.
// Nothing reaches Google: GOOGLE_BASE_URL points at the mock for the whole file.
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown, redirectedTo: null as string | null, headers: {} as Record<string, string>, afters: [] as (() => unknown)[] }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(session.headers) }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => unknown) => void session.afters.push(run) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    session.redirectedTo = url;
    throw new Error("NEXT_REDIRECT");
  },
}));

import { GET as googleCallback } from "@/app/api/oauth/google/callback/route";
import { bookAppointment, cancelAppointment, moveAppointment, saveCalendar, saveSchedule, setCalendarMembers } from "@/lib/actions/calendars";
import { startGoogleConnect } from "@/lib/actions/connections";
import { disconnectMyGoogle, startMyGoogleConnect } from "@/lib/actions/my-calendar";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { bookOnPage, loadStamp, moveOnPage } from "@/lib/booking/server";
import { isZone } from "@/lib/booking/words";
import { writtenId } from "@/lib/connectors/google/calendar";
import { loadAllPacks } from "@/lib/packs/load";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { fakeEmail, fakeSms, publishWorkflow, tick } from "./engine-fixture";
import { type CalendarMock, startCalendarMock } from "./mocks/calendar";

const admin = localAdmin();
const CLIENT_ID = "integration-person-client";
const CLIENT_SECRET = "integration-person-secret";
const ZONE = "America/Chicago";
const APP = "http://app.example.test";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MINE = "sam.own@gmail.example.test"; // the staff member's own Google account
const MEET = /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
let fx: Fixture;
let owner: Member;
let staff: Member;
let ownerEmail: string;
let staffEmail: string;
let calendar: CalendarMock;

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const must = <T>(result: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`the action failed: ${result.error}`);
  return result.data;
};
const iso = (ms: number) => new Date(ms).toISOString();
const hourAhead = (days: number, hour = 0) => Math.floor((Date.now() + days * DAY) / DAY) * DAY + hour * HOUR;
const ALL_WEEK = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opens: "00:00", closes: "24:00" }));
const emailOf = async (member: Member) => (await admin.auth.admin.getUserById(member.id)).data.user!.email!.toLowerCase();

// Google's sign-in as the mock answers it, back to the callback the app named
async function followSignIn() {
  const back = (await fetch(session.redirectedTo!, { redirect: "manual" })).headers.get("location")!;
  return googleCallback(new NextRequest(back));
}
const redirected = async (start: () => Promise<unknown>) => {
  session.redirectedTo = null;
  const refused = await start().catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
    return null;
  });
  if (refused) throw new Error(`Connect was refused: ${JSON.stringify(refused)}`);
};
// The owner connects the client's own Google (calendar and busy times), as before; its poll put a day off
async function connectClient(clientId: number) {
  calendar.accountEmail = ownerEmail;
  await as(owner, () => redirected(() => startGoogleConnect({ client_id: clientId, scopes: ["calendar", "busy"] })));
  await followSignIn();
  ok(await admin.from("connections").update({ next_poll_at: iso(Date.now() + DAY) }).eq("client_id", clientId).select("id"), "put the poll off");
}
// The staff member connects their own Google from Settings → My calendar
async function connectMine(clientId: number, who: Member = staff, account = MINE) {
  calendar.accountEmail = account;
  calendar.newAccount();
  await as(who, () => redirected(() => startMyGoogleConnect({ client_id: clientId })));
  const back = await followSignIn();
  calendar.accountEmail = ownerEmail;
  return back.headers.get("location");
}

type Team = { clientId: number; staffCalendar: number; ownerCalendar: number; roundRobin: number; ana: number };
// A client (a location with its phone) with the staff member assigned; personal calendars for both (the staff member's a video call), and a
// round robin "Consult" (staff first), 60 minutes every hour all week, no notice; a contact Ana with an email and a cell.
async function team(name: string, video: { locationText?: string } | null = {}): Promise<Team> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE }).select("id").single(), "make a client").id;
  ok(await admin.from("client_assignments").insert({ agency_id: fx.agencyId, client_id: clientId, user_id: staff.id }).select("client_id"), "assign the staff member");
  ok(await admin.from("locations").insert({ client_id: clientId, name: "Main office", phone: "+13125550100" }).select("id"), "add the location");
  ok(
    await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail", sms_provider: "twilio", a2p_status: "approved", a2p_provider: "twilio" }, { onConflict: "client_id" }).select("client_id"),
    "send texts and email",
  );
  const ana = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", last_name: "Lopez", phone: "+17735550142", email: "ana@example.test" }).select("id").single(), "Ana").id;
  return as(owner, async () => {
    const week = async (person: Member) => must(await saveSchedule({ clientId, name: `Week ${person.id.slice(0, 4)}`, timeZone: ZONE, ownerUserId: person.id, rules: ALL_WEEK })).id;
    const staffWeek = await week(staff);
    const ownerWeek = await week(owner);
    const base = { clientId, durationMin: 60, slotIntervalMin: 60, bufferBeforeMin: 0, bufferAfterMin: 0, minNoticeMin: 0, maxDaysAhead: 30, active: true, color: "blue" } as const;
    const place = video ? { locationKind: "video" as const, locationText: video.locationText ?? null } : { locationKind: "in_person" as const, locationText: "12 Main St" };
    const staffCalendar = must(await saveCalendar({ ...base, name: "Video consult", slug: "video-consult", type: "personal", ownerUserId: staff.id, ...place })).id;
    must(await setCalendarMembers({ calendarId: staffCalendar, members: [{ userId: staff.id, scheduleId: staffWeek }] }));
    const ownerCalendar = must(await saveCalendar({ ...base, name: "Owner visit", slug: "owner-visit", type: "personal", ownerUserId: owner.id, locationKind: "in_person", locationText: "12 Main St" })).id;
    must(await setCalendarMembers({ calendarId: ownerCalendar, members: [{ userId: owner.id, scheduleId: ownerWeek }] }));
    const roundRobin = must(await saveCalendar({ ...base, name: "Consult", slug: "consult", type: "round_robin", locationKind: "in_person", locationText: "12 Main St" })).id;
    must(await setCalendarMembers({ calendarId: roundRobin, members: [{ userId: staff.id, scheduleId: staffWeek, priority: 1 }, { userId: owner.id, scheduleId: ownerWeek, priority: 2 }] }));
    return { clientId, staffCalendar, ownerCalendar, roundRobin, ana };
  });
}
const startsOn = async (member: Member, calendarId: number, day: number) =>
  ok(await member.client.rpc("calendar_slots", { p_calendar: calendarId, p_from: iso(day), p_to: iso(day + DAY), p_tz: ZONE }), "read the slots")
    .flatMap((s) => (s.starts_at ? [Date.parse(s.starts_at)] : []));
const appointmentOf = async (id: number) =>
  ok(await admin.from("appointments").select("assigned_user_id, google_event_id, google_event_user, google_sync, meeting_url").eq("id", id).single(), "read the appointment");
const mineOf = () => calendar.personal.get(MINE)!;
// a zone the page offers where it is afternoon now, so a text goes at once (texts keep to 9 AM to 8 PM there)
const ZONES = ["Pacific/Kiritimati", "Pacific/Auckland", "Australia/Sydney", "Asia/Tokyo", "Asia/Shanghai", "Asia/Dubai", "Europe/Moscow", "Europe/Berlin", "Europe/London",
  "Atlantic/Azores", "America/Sao_Paulo", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"].filter(isZone);
const hourIn = (zone: string) => Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: zone }).format(new Date()));
const dayZone = () => ZONES.find((z) => hourIn(z) >= 13 && hourIn(z) < 18)!;

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", CLIENT_SECRET);
  vi.stubEnv("LINK_TOKEN_SECRET", "integration-person-google-secret-0123456789");
  calendar = await startCalendarMock({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  staff = await fx.member("staff");
  ownerEmail = await emailOf(owner);
  staffEmail = await emailOf(staff);
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  for (const log of [calendar.lists, calendar.inserts, calendar.patches, calendar.deletes, calendar.freeBusyQueries, calendar.failNext]) log.length = 0;
  calendar.events.clear();
  calendar.busy.clear();
  calendar.personal.clear();
  calendar.personal.set(MINE, new Map());
  calendar.meetPending = 0;
  calendar.insertDelayMs = 0;
  session.afters = [];
  session.headers = { origin: APP, "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}`, "user-agent": "Integration browser" };
  // the team's own alert emails are off unless a test turns them on
  return Promise.all([owner, staff].map(async (m) => ok(await admin.from("user_alert_settings").upsert({ user_id: m.id, email_kinds: [] }, { onConflict: "user_id" }).select("user_id"), "no alert emails")));
});
afterEach(async () => {
  await fx.resetClients();
});
afterAll(async () => {
  await fx?.cleanup();
  await calendar?.close();
  vi.unstubAllEnvs();
});

test("GHL D20 (per person, same or better): My calendar: a person's own Google; their busy times block their own slots only, a round robin skips them, the client's Google never asks about them", { timeout: 90_000 }, async () => {
  const t = await team("Own busy", null);
  await connectClient(t.clientId);
  const day = hourAhead(2);
  const back = await connectMine(t.clientId);
  expect(back).toBe(`${APP}/clients/${t.clientId}/settings/my-calendar?connected=google`);
  expect(ok(await admin.from("person_google").select("status, account_ref").eq("client_id", t.clientId), "read the row")).toEqual([{ status: "connected", account_ref: MINE }]);
  // the staff member reads their own row; the owner nothing of it
  expect(ok(await staff.client.from("person_google").select("account_ref").eq("client_id", t.clientId), "staff read")).toEqual([{ account_ref: MINE }]);
  expect(ok(await owner.client.from("person_google").select("account_ref").eq("client_id", t.clientId), "owner read")).toEqual([]);

  // busy 14:00 to 15:00 in the staff member's own Google, read by the engine's own poll through their own token
  mineOf().set("personal1", { id: "personal1", status: "confirmed", start: { dateTime: iso(day + 14 * HOUR) }, end: { dateTime: iso(day + 15 * HOUR) } });
  ok(await admin.from("connections").update({ next_poll_at: iso(Date.now() - 1_000) }).eq("client_id", t.clientId).select("id"), "the client's poll is due");
  await tick();
  expect(calendar.lists.some((q) => q.timeMin !== undefined)).toBe(true);
  expect(calendar.freeBusyQueries.flatMap((q) => (q.items as { id: string }[]).map((i) => i.id))).not.toContain(staffEmail); // never asked through the client's
  expect(await startsOn(owner, t.staffCalendar, day)).not.toContain(day + 14 * HOUR);
  expect(await startsOn(owner, t.ownerCalendar, day)).toContain(day + 14 * HOUR);

  // the round robin: the staff member is first in line, busy at 14:00, so the owner takes it; at 16:00 the staff member does
  const at14 = must(await as(owner, () => bookAppointment({ calendarId: t.roundRobin, startsAt: iso(day + 14 * HOUR), contactId: t.ana }))).id;
  const at16 = must(await as(owner, () => bookAppointment({ calendarId: t.roundRobin, startsAt: iso(day + 16 * HOUR), contactId: t.ana }))).id;
  expect((await appointmentOf(at14)).assigned_user_id).toBe(owner.id);
  expect((await appointmentOf(at16)).assigned_user_id).toBe(staff.id);
  // busy at 12:00 in their own Google since the last read: the booking reads their day again first, through their own Google
  mineOf().set("personal2", { id: "personal2", status: "confirmed", start: { dateTime: iso(day + 12 * HOUR) }, end: { dateTime: iso(day + 13 * HOUR) } });
  const at12 = must(await as(owner, () => bookAppointment({ calendarId: t.roundRobin, startsAt: iso(day + 12 * HOUR), contactId: t.ana }))).id;
  expect((await appointmentOf(at12)).assigned_user_id).toBe(owner.id);

  // C209: the staff member's own booking at 16:00, in their own Google (our event, and a busy copy under another id), never counts twice
  await tick(); // written to their own calendar
  mineOf().set("copy16", { ...mineOf().get(writtenId(t.clientId, at16))!, id: "copy16" });
  ok(await admin.from("person_google").update({ next_poll_at: iso(Date.now() - 1_000) }).eq("client_id", t.clientId).select("user_id"), "the own poll is due");
  await tick();
  const held = superuserQuery(`select lower(r)::text as s, upper(r)::text as e from public.calendar_busy b, unnest(b.busy) r where b.client_id = ${t.clientId} and b.user_id = '${staff.id}'`) as { s: string; e: string }[];
  // 12:00 and 14:00 kept, the copy of 16:00 left out
  expect(held.map((r) => [Date.parse(r.s), Date.parse(r.e)]).sort((a, b) => a[0]! - b[0]!)).toEqual([[day + 12 * HOUR, day + 13 * HOUR], [day + 14 * HOUR, day + 15 * HOUR]]);
});

test("My calendar: calendar access unticked on Google's page saves nothing and says so", async () => {
  const t = await team("Own scopes", null);
  calendar.grant = ["openid", "email"]; // the person unticks calendar access
  try {
    expect(await connectMine(t.clientId)).toBe(`${APP}/clients/${t.clientId}/settings/my-calendar?error=scopes`);
  } finally {
    calendar.grant = null;
  }
  expect(ok(await admin.from("person_google").select("user_id").eq("client_id", t.clientId), "read the rows")).toEqual([]);
});

test("GHL D20 and D22 (same): bookings go to the person's own calendar; a video booking gets one Google Meet link, kept through a move, gone with a cancel", { timeout: 90_000 }, async () => {
  const t = await team("Own meet"); // no Google of the client's at all
  await connectMine(t.clientId);
  const start = hourAhead(3, 15);
  const id = must(await as(owner, () => bookAppointment({ calendarId: t.staffCalendar, startsAt: iso(start), contactId: t.ana }))).id;
  expect((await appointmentOf(id)).google_sync).toBe("pending");
  await tick();
  const eventId = writtenId(t.clientId, id);
  expect(calendar.inserts).toHaveLength(1);
  expect(calendar.inserts[0]!.query).toEqual({ sendUpdates: "none", conferenceDataVersion: "1" });
  expect(calendar.inserts[0]!.account).toBe(MINE);
  expect(calendar.inserts[0]!.body).toMatchObject({
    id: eventId,
    summary: "Video consult — Ana", // their own calendar: their name is left out
    transparency: "opaque",
    conferenceData: { createRequest: { requestId: eventId, conferenceSolutionKey: { type: "hangoutsMeet" } } },
  });
  expect([...calendar.events.keys()]).toEqual([]); // nothing in a calendar of the client's
  const written = await appointmentOf(id);
  expect(written).toMatchObject({ google_sync: "synced", google_event_id: eventId, google_event_user: staff.id });
  expect(written.meeting_url).toMatch(MEET);
  expect(written.meeting_url).toBe((mineOf().get(eventId) as { hangoutLink?: string }).hangoutLink);

  await tick();
  expect(calendar.inserts).toHaveLength(1); // once

  expect(await as(owner, () => moveAppointment({ id, startsAt: iso(start + HOUR) }))).toEqual({ ok: true, data: true });
  await tick();
  expect(calendar.patches.map((p) => [p.id, p.account, "conferenceData" in p.body])).toEqual([[eventId, MINE, false]]);
  expect((await appointmentOf(id)).meeting_url).toBe(written.meeting_url); // the same link

  expect(await as(owner, () => cancelAppointment({ id }))).toEqual({ ok: true, data: true });
  await tick();
  expect(calendar.deletes.map((d) => [d.id, d.account])).toEqual([[eventId, MINE]]);
});

test("a Meet link Google is still making is read again; a booking moved off its person's own Google leaves their calendar", { timeout: 90_000 }, async () => {
  const t = await team("Own pending");
  await connectClient(t.clientId);
  await connectMine(t.clientId);
  calendar.meetPending = 1; // Google answers the insert with the conference still pending
  const start = hourAhead(4, 15);
  const id = must(await as(owner, () => bookAppointment({ calendarId: t.staffCalendar, startsAt: iso(start), contactId: t.ana }))).id;
  await tick();
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "pending", meeting_url: null });
  superuserQuery(`update private.google_event_jobs set due_at = now() - interval '1 second', locked_until = null where appointment_id = ${id} returning 1`); // its retry, now
  await tick();
  expect((await appointmentOf(id)).meeting_url).toMatch(MEET);
  expect(calendar.inserts).toHaveLength(1);

  // given to the owner (no Google of their own): it leaves the staff member's own calendar for the client's, with the same Meet link copied
  const link = (await appointmentOf(id)).meeting_url!;
  ok(await admin.from("appointments").update({ assigned_user_id: owner.id }).eq("id", id).select("id"), "given to the owner");
  await tick();
  expect(calendar.deletes.map((d) => [d.id, d.account])).toEqual([[writtenId(t.clientId, id), MINE]]);
  const moved = calendar.inserts.at(-1)!;
  expect(moved.account).toBeUndefined(); // the client's own calendar
  expect(calendar.events.has(writtenId(t.clientId, id))).toBe(true);
  expect(moved.body).toMatchObject({ conferenceData: { entryPoints: [{ entryPointType: "video", uri: link }] } });
  expect(await appointmentOf(id)).toMatchObject({ google_event_user: null, meeting_url: link, google_sync: "synced" });
});

test("GHL D22 (better): the Meet link reaches the booked step, the confirmation and the reminders by email and text, and the team's alert email", { timeout: 180_000 }, async () => {
  const t = await team("Own reminders");
  await connectMine(t.clientId);
  const reminders = loadAllPacks().find((p) => p.key === "hvac")!.workflows!.appointment_reminders!.definition as WorkflowDefinition;
  const { workflowId } = await publishWorkflow(fx, { id: t.clientId }, reminders);
  ok(await admin.from("user_alert_settings").upsert({ user_id: staff.id, email_kinds: ["booked"] }, { onConflict: "user_id" }).select("user_id"), "the staff member's new booking emails");
  const slug = ok(await admin.from("clients").select("booking_slug").eq("id", t.clientId).single(), "read the link").booking_slug!;
  const start = hourAhead(5, 15);
  const zone = dayZone();
  const answer = await bookOnPage({
    client: slug, calendar: "video-consult", startsAt: iso(start), timeZone: zone, name: "Bo Ray", phone: "(773) 555-0143", email: "bo@example.test",
    reminders: true, stamp: loadStamp(t.staffCalendar, Date.now() - 4_000)!,
  });
  if (!answer.ok) throw new Error(`the booking failed: ${answer.error}`);
  const link = answer.booked.meeting!;
  expect(link).toMatch(MEET); // made before the booked step answered
  const email = fakeEmail();
  const sms = fakeSms();
  const T0 = Date.now();
  await tick({ now: () => T0, providers: { email: email.sender, sms: sms.sender } });
  const line = `Google Meet: ${link}`;
  const toBo = email.sent.filter((s) => s.to === "bo@example.test");
  expect(toBo.map((s) => s.subject)).toEqual([expect.stringMatching(/^Your appointment with /)]);
  expect(toBo[0]!.body).toContain(line);
  const staffAlert = email.sent.filter((s) => s.to === staffEmail);
  expect(staffAlert).toHaveLength(1);
  expect(staffAlert[0]!.body).toContain(line);
  // the confirmation text, in the booker's day (a zone where it is afternoon now), carries it too
  expect(sms.sent.filter((s) => s.to === "+17735550143").map((s) => s.body.includes(line))).toEqual([true]);
  // 3 days before, in the booker's afternoon: the reminder's text carries it
  const run = ok(await admin.from("enrollments").select("id, node_id").eq("workflow_id", workflowId).single(), "read the run");
  expect(run.node_id).toBe("n_wait72h1");
  ok(await admin.from("enrollments").update({ next_run_at: iso(Date.now() - 1_000) }).eq("id", run.id).select("id"), "make the run due");
  const base = start - 3 * DAY;
  const later = Array.from({ length: 24 }, (_, i) => base + i * HOUR).find((at) => {
    const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: zone }).format(at));
    return hour >= 13 && hour < 18;
  })!;
  await tick({ now: () => later, providers: { email: email.sender, sms: sms.sender } });
  const reminder = sms.sent.filter((s) => s.to === "+17735550143").slice(1);
  expect(reminder.map((s) => s.body.includes(line))).toEqual([true]);
  // the stored copies keep the link (it is the customer's own meeting, not a token)
  const kept = ok(await admin.from("messages").select("body").eq("client_id", t.clientId).eq("contact_id", ok(await admin.from("contacts").select("id").eq("client_id", t.clientId).eq("email", "bo@example.test").single(), "Bo").id), "Bo's messages");
  expect(kept.every((m) => m.body?.includes(line))).toBe(true);
});

test("a booking made in the app: its confirmation waits for the Meet link Google is making, then carries it", { timeout: 120_000 }, async () => {
  const t = await team("Own wait");
  await connectMine(t.clientId);
  const reminders = loadAllPacks().find((p) => p.key === "hvac")!.workflows!.appointment_reminders!.definition as WorkflowDefinition;
  const { workflowId } = await publishWorkflow(fx, { id: t.clientId }, reminders);
  const email = fakeEmail();
  const sms = fakeSms();
  const id = must(await as(owner, () => bookAppointment({ calendarId: t.staffCalendar, startsAt: iso(hourAhead(5, 15)), contactId: t.ana }))).id;
  calendar.meetPending = 1; // the first write finds Google still making it
  await tick({ providers: { email: email.sender, sms: sms.sender } });
  expect(email.sent).toEqual([]); // held for the link
  const held = ok(await admin.from("enrollment_events").select("reason_code").eq("workflow_id", workflowId), "read the run's history").map((e) => e.reason_code);
  expect(held).toContain("MEET_LINK_PENDING");
  superuserQuery(`update private.google_event_jobs set due_at = now() - interval '1 second', locked_until = null where appointment_id = ${id} returning 1`);
  await tick({ providers: { email: email.sender, sms: sms.sender } }); // the write reads the link Google made
  const link = (await appointmentOf(id)).meeting_url!;
  expect(link).toMatch(MEET);
  ok(await admin.from("enrollments").update({ next_run_at: iso(Date.now() - 1_000) }).eq("workflow_id", workflowId).select("id"), "make the run due");
  await tick({ providers: { email: email.sender, sms: sms.sender } });
  expect(email.sent.filter((s) => s.to === "ana@example.test").map((s) => s.body.includes(`Google Meet: ${link}`))).toEqual([true]);
});

test("C245: a prospecting calendar's reminders carry its video link and \"or call us at\" the account's number", { timeout: 120_000 }, async () => {
  const t = await team("Outreach", { locationText: "https://meet.example.test/trifecta" }); // no Google: the calendar's fixed link
  ok(await admin.from("clients").update({ pack_key: "ai-agency", pack_version: 1 }).eq("id", t.clientId).select("id"), "the agency's own account");
  await fx.ownAccount(t.clientId);
  const reminders = loadAllPacks().find((p) => p.key === "ai-agency")!.workflows!.appointment_reminders!.definition as WorkflowDefinition;
  await publishWorkflow(fx, { id: t.clientId }, reminders);
  ok(await admin.from("outbound_runs").insert({ client_id: t.clientId, kind: "prospecting", name: "Tampa", status: "paused", email_mode: "by_hand", created_by: owner.id, calendar_id: t.staffCalendar }).select("id"), "a run books it");
  const email = fakeEmail();
  const sms = fakeSms();
  must(await as(owner, () => bookAppointment({ calendarId: t.staffCalendar, startsAt: iso(hourAhead(5, 15)), contactId: t.ana })));
  await tick({ providers: { email: email.sender, sms: sms.sender } });
  const words = "Video call: https://meet.example.test/trifecta, or call us at (312) 555-0100";
  expect(email.sent.filter((s) => s.to === "ana@example.test").map((s) => s.body.includes(words))).toEqual([true]);
});

test("a booking deleted with its contact while its first write's answer was lost is removed from its person's own calendar by our id", { timeout: 60_000 }, async () => {
  const t = await team("Own gone", null);
  await connectMine(t.clientId);
  const bo = ok(await admin.from("contacts").insert({ client_id: t.clientId, first_name: "Bo", email: "bo.gone@example.test" }).select("id").single(), "Bo").id;
  const id = must(await as(owner, () => bookAppointment({ calendarId: t.staffCalendar, startsAt: iso(hourAhead(3, 15)), contactId: bo }))).id;
  calendar.loseNextInsert = true; // Google stores it, the answer never arrives
  await tick();
  expect((await appointmentOf(id)).google_event_id).toBeNull();
  expect(mineOf().has(writtenId(t.clientId, id))).toBe(true);
  ok(await admin.from("contacts").delete().eq("id", bo).select("id"), "delete the contact, and its booking with it");
  superuserQuery(`update private.google_event_jobs set due_at = now() - interval '1 second', locked_until = null where appointment_id = ${id} returning 1`);
  await tick();
  expect(calendar.deletes.map((d) => [d.id, d.account])).toEqual([[writtenId(t.clientId, id), MINE]]);
});

test("Google refuses a person's own token on a write: their own Google reads broken, the booking says why", { timeout: 60_000 }, async () => {
  const t = await team("Own refused", null);
  await connectMine(t.clientId);
  ok(await admin.from("person_google").update({ next_poll_at: iso(Date.now() + DAY) }).eq("client_id", t.clientId).select("user_id"), "put the own poll off");
  calendar.revoke(calendar.refreshTokens.at(-1)!);
  const id = must(await as(owner, () => bookAppointment({ calendarId: t.staffCalendar, startsAt: iso(hourAhead(3, 15)), contactId: t.ana }))).id;
  await tick();
  expect(ok(await admin.from("person_google").select("status, last_error_code").eq("client_id", t.clientId).single(), "read the row")).toEqual({ status: "invalid", last_error_code: "GOOGLE_AUTH_REVOKED" });
  expect(ok(await admin.from("appointments").select("google_sync, google_sync_code").eq("id", id).single(), "read the booking")).toEqual({ google_sync: "failed", google_sync_code: "GOOGLE_AUTH_REVOKED" });
  expect(ok(await admin.from("connections").select("id").eq("client_id", t.clientId), "the client's connections")).toEqual([]); // nothing of the client's touched
});

test("GHL D20 (better): Google stops a person's own token: it reads broken, their busy times stop counting, they are emailed once a day; Disconnect revokes it", { timeout: 90_000 }, async () => {
  const t = await team("Own broken", null);
  ok(await admin.from("agencies").update({ alert_client_id: t.clientId }).eq("id", fx.agencyId).select("id"), "the agency's alert client");
  await connectMine(t.clientId);
  const token = calendar.refreshTokens.at(-1)!;
  calendar.revoke(token);
  const email = fakeEmail();
  await tick({ providers: { email: email.sender }, alertEmails: async (ids) => (ids.includes(staff.id) ? [staffEmail] : []) });
  expect(ok(await admin.from("person_google").select("status, last_error_code").eq("client_id", t.clientId).single(), "read the row")).toEqual({ status: "invalid", last_error_code: "GOOGLE_AUTH_REVOKED" });
  const told = email.sent.filter((s) => s.to === staffEmail);
  expect(told.map((s) => s.subject)).toEqual([expect.stringMatching(/^Your Google Calendar needs connecting again for /)]);
  expect(told[0]!.body).toContain(`${APP}/clients/${t.clientId}/settings/my-calendar`);
  await tick({ providers: { email: email.sender }, alertEmails: async () => [staffEmail] });
  expect(email.sent.filter((s) => s.to === staffEmail)).toHaveLength(1); // once a day

  // connected again, then Disconnect: the token is revoked at Google, the row and its busy times go
  await connectMine(t.clientId);
  const again = calendar.refreshTokens.at(-1)!;
  expect(await as(staff, () => disconnectMyGoogle({ client_id: t.clientId }))).toEqual({ ok: true, data: true });
  expect(calendar.revocations).toContain(again);
  expect(ok(await admin.from("person_google").select("user_id").eq("client_id", t.clientId), "read the rows")).toEqual([]);
});


// ---------------------------------------------------------------- fix round (EN497)

// I1: Google's revoke ends the app's grant for the whole account, so Disconnect revokes only when nothing else in the app holds that account
test("EN497 I1: Disconnect never revokes a Google account another connection of the app still holds", { timeout: 90_000 }, async () => {
  const a = await team("Shared A", null);
  const b = await team("Shared B", null);
  await connectMine(a.clientId);
  const tokenA = calendar.refreshTokens.at(-1)!;
  await connectMine(b.clientId);
  const tokenB = calendar.refreshTokens.at(-1)!;
  expect(await as(staff, () => disconnectMyGoogle({ client_id: a.clientId }))).toEqual({ ok: true, data: true });
  expect(calendar.revocations).not.toContain(tokenA); // B still holds the same account
  expect(calendar.revoked(tokenB)).toBe(false);
  expect(await as(staff, () => disconnectMyGoogle({ client_id: b.clientId }))).toEqual({ ok: true, data: true });
  expect(calendar.revocations).toContain(tokenB); // held nowhere else now
  // the business's own Google connection with the owner's account, and the owner's own Google with the same account
  await connectClient(a.clientId);
  await connectMine(a.clientId, owner, ownerEmail);
  const ownersOwn = calendar.refreshTokens.at(-1)!;
  expect(await as(owner, () => disconnectMyGoogle({ client_id: a.clientId }))).toEqual({ ok: true, data: true });
  expect(calendar.revocations).not.toContain(ownersOwn);
  expect(ok(await admin.from("connections").select("status").eq("client_id", a.clientId).eq("provider", "google").single(), "the business's Google")).toEqual({ status: "connected" });
});

// I2: a person whose own Google stopped loses no delete, and never blocks the write to someone else's calendar
const breakMine = async (clientId: number) => {
  calendar.revoke(calendar.refreshTokens.at(-1)!);
  ok(await admin.rpc("person_google_failed", { p_client_id: clientId, p_user: staff.id, p_code: "GOOGLE_AUTH_REVOKED" }), "Google stopped it");
};
test("EN497 I2: a visit cancelled while their own Google is broken leaves their calendar once they connect it again", { timeout: 90_000 }, async () => {
  const t = await team("Broken cancel", null);
  await connectMine(t.clientId);
  const id = must(await as(owner, () => bookAppointment({ calendarId: t.staffCalendar, startsAt: iso(hourAhead(3, 15)), contactId: t.ana }))).id;
  await tick();
  const eventId = writtenId(t.clientId, id);
  expect(mineOf().has(eventId)).toBe(true);
  await breakMine(t.clientId);
  expect(await as(owner, () => cancelAppointment({ id }))).toEqual({ ok: true, data: true });
  await tick();
  expect(calendar.deletes).toEqual([]); // it cannot be reached now
  await connectMine(t.clientId);
  await tick();
  expect(calendar.deletes.map((d) => [d.id, d.account])).toEqual([[eventId, MINE]]);
});

test("EN497 I2: a booking deleted while their own Google is broken keeps its delete, which runs once they connect again", { timeout: 90_000 }, async () => {
  const t = await team("Broken gone", null);
  await connectMine(t.clientId);
  const bo = ok(await admin.from("contacts").insert({ client_id: t.clientId, first_name: "Bo", email: "bo.broken@example.test" }).select("id").single(), "Bo").id;
  const id = must(await as(owner, () => bookAppointment({ calendarId: t.staffCalendar, startsAt: iso(hourAhead(3, 15)), contactId: bo }))).id;
  await tick();
  await breakMine(t.clientId);
  ok(await admin.from("contacts").delete().eq("id", bo).select("id"), "delete the contact, and its booking with it");
  await tick();
  expect(superuserQuery(`select gone from private.google_event_jobs where appointment_id = ${id}`)).toEqual([{ gone: true }]); // kept
  await connectMine(t.clientId);
  await tick();
  expect(calendar.deletes.map((d) => [d.id, d.account])).toEqual([[writtenId(t.clientId, id), MINE]]);
});

test("EN497 I2: given to someone else while the old calendar's token died, the refusal is retried and the new calendar gets the event", { timeout: 90_000 }, async () => {
  const t = await team("Dead holder", null);
  await connectClient(t.clientId);
  await connectMine(t.clientId);
  const id = must(await as(owner, () => bookAppointment({ calendarId: t.staffCalendar, startsAt: iso(hourAhead(3, 15)), contactId: t.ana }))).id;
  await tick();
  ok(await admin.from("person_google").update({ next_poll_at: iso(Date.now() + DAY) }).eq("client_id", t.clientId).select("user_id"), "put the own poll off");
  calendar.revoke(calendar.refreshTokens.at(-1)!); // Google stopped it; the app does not know yet
  ok(await admin.from("appointments").update({ assigned_user_id: owner.id }).eq("id", id).select("id"), "given to the owner");
  await tick();
  expect(ok(await admin.from("appointments").select("google_sync, google_event_user").eq("id", id).single(), "after the refusal")).toEqual({ google_sync: "pending", google_event_user: staff.id });
  expect(ok(await admin.from("person_google").select("status").eq("client_id", t.clientId).single(), "the old calendar's")).toEqual({ status: "invalid" });
  superuserQuery(`update private.google_event_jobs set due_at = now() - interval '1 second', locked_until = null where appointment_id = ${id} returning 1`);
  await tick();
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "synced", google_event_user: null });
  expect(calendar.events.has(writtenId(t.clientId, id))).toBe(true); // the business's calendar
});

// M1: the moved step and its calendar file name the same Meet link as the messages
test("EN497 M1: a move through the change link answers with the booking's Meet link", { timeout: 60_000 }, async () => {
  const t = await team("Moved meet");
  await connectMine(t.clientId);
  const slug = ok(await admin.from("clients").select("booking_slug").eq("id", t.clientId).single(), "read the link").booking_slug!;
  const start = hourAhead(5, 15);
  const answer = await bookOnPage({
    client: slug, calendar: "video-consult", startsAt: iso(start), timeZone: "America/Chicago", name: "Bo Ray", phone: "(773) 555-0143", email: "bo.move@example.test",
    stamp: loadStamp(t.staffCalendar, Date.now() - 4_000)!,
  });
  if (!answer.ok) throw new Error(`the booking failed: ${answer.error}`);
  const moved = await moveOnPage({ token: answer.booked.change!, startsAt: iso(start + HOUR), timeZone: "America/Chicago" });
  expect(moved).toMatchObject({ ok: true, booked: { meeting: answer.booked.meeting } });
  expect(answer.booked.meeting).toMatch(MEET);
});

// M2: a video calendar that holds its own meeting link gets no Meet; its messages carry its own link
test("EN497 M2: a calendar with its own meeting link gets no Meet, and its messages carry its own link at once", { timeout: 120_000 }, async () => {
  const t = await team("Own link", { locationText: "https://zoom.example.test/j/123" });
  await connectMine(t.clientId);
  const reminders = loadAllPacks().find((p) => p.key === "hvac")!.workflows!.appointment_reminders!.definition as WorkflowDefinition;
  await publishWorkflow(fx, { id: t.clientId }, reminders);
  const email = fakeEmail();
  const id = must(await as(owner, () => bookAppointment({ calendarId: t.staffCalendar, startsAt: iso(hourAhead(5, 15)), contactId: t.ana }))).id;
  await tick({ providers: { email: email.sender, sms: fakeSms().sender } });
  expect(calendar.inserts).toHaveLength(1);
  expect(calendar.inserts[0]!.query).toEqual({ sendUpdates: "none" });
  expect(calendar.inserts[0]!.body).not.toHaveProperty("conferenceData");
  expect((await appointmentOf(id)).meeting_url).toBeNull();
  expect(email.sent.filter((s) => s.to === "ana@example.test").map((s) => s.body.includes("Video call: https://zoom.example.test/j/123"))).toEqual([true]);
});

// M3: Google slower than the booking page waits: the answer goes without the link, and the write goes on after it
test("EN497 M3: a write slower than the booking page's wait is handed on, and finishes with the Meet link", { timeout: 60_000 }, async () => {
  const t = await team("Slow meet");
  await connectMine(t.clientId);
  const slug = ok(await admin.from("clients").select("booking_slug").eq("id", t.clientId).single(), "read the link").booking_slug!;
  calendar.insertDelayMs = 5_000;
  const answer = await bookOnPage({
    client: slug, calendar: "video-consult", startsAt: iso(hourAhead(5, 15)), timeZone: "America/Chicago", name: "Bo Ray", phone: "(773) 555-0143", email: "bo.slow@example.test",
    stamp: loadStamp(t.staffCalendar, Date.now() - 4_000)!,
  });
  if (!answer.ok) throw new Error(`the booking failed: ${answer.error}`);
  expect(answer.booked.meeting).toBeNull();
  expect(session.afters.length).toBeGreaterThan(0);
  await Promise.all(session.afters.map((run) => run()));
  const made = ok(await admin.from("appointments").select("meeting_url, google_sync").eq("client_id", t.clientId).single(), "the booking");
  expect(made.google_sync).toBe("synced");
  expect(made.meeting_url).toMatch(MEET);
});

// M6: one person's failed fresh read before a booking never skips the others'
test("EN497 M6: one person's refused own Google never stops the fresh read of the others before a booking", { timeout: 90_000 }, async () => {
  const t = await team("Two own", null);
  const OLIVE = "olive.own@gmail.example.test";
  calendar.personal.set(OLIVE, new Map());
  await connectMine(t.clientId);
  const staffToken = calendar.refreshTokens.at(-1)!;
  await connectMine(t.clientId, owner, OLIVE);
  const ownerToken = calendar.refreshTokens.at(-1)!;
  ok(await admin.from("person_google").update({ next_poll_at: iso(Date.now() + DAY) }).eq("client_id", t.clientId).select("user_id"), "put the own polls off");
  // the one read first (by address) is the one Google stopped; the other is busy at noon since the last read
  const [first] = [{ member: staff, token: staffToken, account: MINE }, { member: owner, token: ownerToken, account: OLIVE }].sort((x, y) =>
    (x.member === staff ? staffEmail : ownerEmail).localeCompare(y.member === staff ? staffEmail : ownerEmail));
  const live = first!.member === staff ? { member: owner, account: OLIVE } : { member: staff, account: MINE };
  calendar.revoke(first!.token);
  const day = hourAhead(2);
  calendar.personal.get(live.account)!.set("busy12", { id: "busy12", status: "confirmed", start: { dateTime: iso(day + 12 * HOUR) }, end: { dateTime: iso(day + 13 * HOUR) } });
  must(await as(owner, () => bookAppointment({ calendarId: t.roundRobin, startsAt: iso(day + 15 * HOUR), contactId: t.ana })));
  const held = superuserQuery(`select lower(r)::text as s from public.calendar_busy b, unnest(b.busy) r where b.client_id = ${t.clientId} and b.user_id = '${live.member.id}'`) as { s: string }[];
  expect(held.map((r) => Date.parse(r.s))).toContain(day + 12 * HOUR);
});

// Ruling EN499 (2): an old calendar that keeps refusing (the business's own token dead while its connection still reads connected) is tried
// again every minute a few times only [A], then on the retry ladder
test("EN499: the old calendar's refusals are retried a few times a minute apart, then on the ladder", { timeout: 120_000 }, async () => {
  const t = await team("Dead business", null);
  await connectClient(t.clientId);
  const id = must(await as(owner, () => bookAppointment({ calendarId: t.ownerCalendar, startsAt: iso(hourAhead(3, 15)), contactId: t.ana }))).id;
  await tick();
  expect(await appointmentOf(id)).toMatchObject({ google_sync: "synced", google_event_user: null }); // in the business's calendar
  calendar.revoke(calendar.refreshTokens.at(-1)!); // the business's token dies; its connection still reads connected
  await connectMine(t.clientId);
  ok(await admin.from("person_google").update({ next_poll_at: iso(Date.now() + DAY) }).eq("client_id", t.clientId).select("user_id"), "put the own poll off");
  ok(await admin.from("appointments").update({ assigned_user_id: staff.id }).eq("id", id).select("id"), "given to the staff member");
  const waits: number[] = [];
  for (let i = 0; i < 4; i++) {
    superuserQuery(`update private.google_event_jobs set due_at = now() - interval '1 second', locked_until = null where appointment_id = ${id} returning 1`);
    const before = Date.now();
    await tick({ random: () => 0.9 });
    const due = (superuserQuery(`select due_at from private.google_event_jobs where appointment_id = ${id}`) as { due_at: string }[])[0]!.due_at;
    waits.push(Date.parse(due) - before);
  }
  expect(waits.slice(0, 3).every((w) => w > 50_000 && w < 70_000), JSON.stringify(waits)).toBe(true); // a minute apart, three times
  expect(waits[3]!, JSON.stringify(waits)).toBeGreaterThan(3_600_000); // then the ladder (its 2-hour rung)
  expect((await appointmentOf(id)).google_sync).toBe("pending");
});
