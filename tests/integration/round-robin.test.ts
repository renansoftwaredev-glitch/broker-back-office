// Task R5c-1 end to end against the local Supabase and a mock of Google: a round robin calendar booked through the public page (its posts
// as the page calls them, the request's headers mocked) goes to the first person in line, and the next booking of the same start to the
// next; each emits appointment.booked; the answer names who took it (only then); and Google Calendar's event (Task R5b-4's write-back job)
// names that person. A reassign (owners and admins) moves the booking to someone else free then, tells them, emits no appointment.changed,
// and the same job patches the Google event to the new person. Nothing reaches Google: GOOGLE_BASE_URL points at the mock.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ client: null as unknown, redirectedTo: null as string | null, headers: {} as Record<string, string> }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => state.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    state.redirectedTo = url;
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(state.headers) }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: () => undefined }));

import { NextRequest } from "next/server";
import { GET as googleCallback } from "@/app/api/oauth/google/callback/route";
import { bookAppointment, reassignAppointment, saveCalendar, saveSchedule, setCalendarMembers } from "@/lib/actions/calendars";
import { startGoogleConnect } from "@/lib/actions/connections";
import { bookOnPage, loadStamp } from "@/lib/booking/server";
import { writtenId } from "@/lib/connectors/google/calendar";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { tick } from "./engine-fixture";
import { type CalendarMock, startCalendarMock } from "./mocks/calendar";

const admin = localAdmin();
const APP = "http://app.example.test";
const GOOGLE_ID = "integration-rr-client";
const GOOGLE_SECRET = "integration-rr-secret";
const ZONE = "America/Chicago";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ALL_WEEK = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opens: "00:00", closes: "24:00" }));
let fx: Fixture;
let owner: Member;
let staff: Member;
let google: CalendarMock;

const iso = (ms: number) => new Date(ms).toISOString();
const hourAhead = (days: number) => Math.floor((Date.now() + days * DAY) / HOUR) * HOUR;
const must = <T>(result: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`the action failed: ${result.error}`);
  return result.data;
};
const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  state.client = member.client;
  return run();
};

type Team = { clientId: number; calendarId: number; link: { client: string; calendar: string }; ana: number };
// A client with a round robin calendar "Diagnostic visit" of the owner and the staff member (both High, the owner added first; 60 minutes
// every hour, all week, no notice), a contact Ana, and Google connected by the owner with calendar access, as Settings makes them.
async function team(name: string): Promise<Team> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE }).select("id").single(), "make a client").id;
  ok(await admin.from("client_assignments").insert({ agency_id: fx.agencyId, client_id: clientId, user_id: staff.id }).select("client_id"), "assign the staff member");
  const ana = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", last_name: "Lopez", phone: "+15550104455" }).select("id").single(), "make a contact").id;
  const calendarId = await as(owner, async () => {
    const hours = async (person: Member, label: string) => must(await saveSchedule({ clientId, name: `Week ${label}`, timeZone: ZONE, ownerUserId: person.id, rules: ALL_WEEK })).id;
    const [mine, theirs] = [await hours(owner, "owner"), await hours(staff, "staff")];
    const made = must(
      await saveCalendar({
        clientId, name: "Diagnostic visit", slug: "diagnostic-visit", type: "round_robin", durationMin: 60, slotIntervalMin: 60, bufferBeforeMin: 0,
        bufferAfterMin: 0, minNoticeMin: 0, maxDaysAhead: 30, locationKind: "in_person", active: true, color: "blue",
      }),
    );
    must(await setCalendarMembers({ calendarId: made.id, members: [{ userId: owner.id, scheduleId: mine, priority: 1 }, { userId: staff.id, scheduleId: theirs, priority: 1 }] }));
    return made.id;
  });
  // Google, connected by the owner through the app's own action, the mock's sign-in page and the callback; the poll put a day off
  state.client = owner.client;
  state.redirectedTo = null;
  await startGoogleConnect({ client_id: clientId, scopes: ["calendar", "busy"] }).catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
  });
  const back = (await fetch(state.redirectedTo!, { redirect: "manual" })).headers.get("location")!;
  await googleCallback(new NextRequest(back));
  ok(await admin.from("connections").update({ next_poll_at: iso(Date.now() + DAY) }).eq("client_id", clientId).select("id"), "put the poll off");
  const slug = ok(await admin.from("clients").select("booking_slug").eq("id", clientId).single(), "read the link").booking_slug;
  return { clientId, calendarId, link: { client: slug, calendar: "diagnostic-visit" }, ana };
}
const visitor = (t: Team, startsAt: number, name: string, phone: string) => ({
  ...t.link, startsAt: iso(startsAt), timeZone: "America/New_York", name, phone, email: `${name.split(" ")[0]!.toLowerCase()}@example.test`,
  stamp: loadStamp(t.calendarId, Date.now() - 4_000)!,
});
const assigned = async (calendarId: number) =>
  ok(await admin.from("appointments").select("id, assigned_user_id, contact_id").eq("calendar_id", calendarId).order("id"), "read the bookings");

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("LINK_TOKEN_SECRET", "integration-round-robin-secret-0123456789abcdef");
  vi.stubEnv("GOOGLE_CLIENT_ID", GOOGLE_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", GOOGLE_SECRET);
  google = await startCalendarMock({ clientId: GOOGLE_ID, clientSecret: GOOGLE_SECRET });
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  staff = await fx.member("staff");
  // their names, as Settings → Team shows them (the booking's answer says the first one; Google's event the whole one)
  for (const [member, full_name] of [[owner, "Olive Owner"], [staff, "Sam Staff"]] as const) {
    const { error } = await admin.auth.admin.updateUserById(member.id, { user_metadata: { full_name } });
    if (error) throw new Error(`could not name the member: ${error.code}`);
  }
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(async () => {
  google.events.clear();
  google.inserts.length = 0;
  google.patches.length = 0;
  google.deletes.length = 0;
  google.busy.clear();
  google.accountEmail = (await admin.auth.admin.getUserById(owner.id)).data.user!.email!.toLowerCase();
  state.headers = { origin: APP, "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}`, "user-agent": "Integration browser" };
});
afterEach(async () => {
  await fx.resetClients();
});
afterAll(async () => {
  await fx?.cleanup();
  await google?.close();
  vi.unstubAllEnvs();
});

test("the public page books the first person in line, then the next for the same start; each is told only once booked, and Google names them", { timeout: 120_000 }, async () => {
  const t = await team("Round page");
  const start = hourAhead(3);
  const first = await bookOnPage(visitor(t, start, "Pat Day", "(773) 555-0170"));
  expect(first).toMatchObject({ ok: true, booked: { startsAt: iso(start), with: "Olive" } }); // a tie at High: the owner was added first
  const second = await bookOnPage(visitor(t, start, "Cy Ray", "(773) 555-0171"));
  expect(second).toMatchObject({ ok: true, booked: { startsAt: iso(start), with: "Sam" } }); // the owner is taken then: the next in line
  const rows = await assigned(t.calendarId);
  expect(rows.map((r) => r.assigned_user_id)).toEqual([owner.id, staff.id]);
  expect(fx.automationEvents({ id: t.clientId }, "appointment.booked")).toBe(2);

  // the write-back job: the owner's own booking (the connected account's) is busy and names nobody; the staff member's names them and is free
  await tick();
  const events = new Map(google.inserts.map((i) => [i.body.id, i.body]));
  expect(events.get(writtenId(t.clientId, rows[0]!.id))).toMatchObject({ summary: "Diagnostic visit — Pat", transparency: "opaque" });
  expect(events.get(writtenId(t.clientId, rows[1]!.id))).toMatchObject({ summary: "Diagnostic visit — Sam Staff — Cy", transparency: "transparent" });
});

test("a reassign gives the booking to someone free then, tells them, and moves the Google event to them", { timeout: 120_000 }, async () => {
  const t = await team("Round reassign");
  const start = hourAhead(4);
  const { id } = must(await as(owner, () => bookAppointment({ calendarId: t.calendarId, startsAt: iso(start), contactId: t.ana })));
  expect((await assigned(t.calendarId))[0]!.assigned_user_id).toBe(owner.id);
  await tick();
  const event = writtenId(t.clientId, id);
  expect(google.events.get(event)).toMatchObject({ summary: "Diagnostic visit — Ana", transparency: "opaque" });

  must(await as(owner, () => reassignAppointment({ id, memberId: staff.id })));
  expect((await assigned(t.calendarId))[0]!.assigned_user_id).toBe(staff.id);
  const told = ok(await staff.client.from("notifications").select("text").eq("client_id", t.clientId), "read the staff member's alerts");
  expect(told.map((n) => n.text)).toEqual([expect.stringMatching(/^New booking: Diagnostic visit, Ana Lopez, /)]);
  expect(fx.automationEvents({ id: t.clientId }, "appointment.changed")).toBe(0); // the time did not change: no "your visit moved"

  await tick();
  expect(google.inserts).toHaveLength(1);
  expect(google.patches.map((p) => p.id)).toEqual([event]);
  expect(google.events.get(event)).toMatchObject({ summary: "Diagnostic visit — Sam Staff — Ana", transparency: "transparent" });

  // the staff member cannot hand it on (owners and admins only)
  expect(await as(staff, () => reassignAppointment({ id, memberId: owner.id }))).toEqual({ ok: false, error: expect.stringContaining("owners and admins") });
});
