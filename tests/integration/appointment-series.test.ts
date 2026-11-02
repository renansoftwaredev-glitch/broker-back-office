// Task R5d-2 (D11) end to end against the local Supabase and a mock of Google: a weekly series booked from the Book dialog's action. Each
// visit is an ordinary appointment: Google gets each one through the write job; the pack's Appointment reminders run once per visit, as
// each is announced (the first at once, the next once the one before it is gone), so the contact never gets a confirmation per visit at
// once; "this and the following" cancels the rest with one message to the contact, whatever the number of visits; the series tick
// (pg_cron's job, run here by hand) keeps an open series 24 visits ahead. Nothing reaches Google: GOOGLE_BASE_URL is the mock's.
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown, redirectedTo: null as string | null }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    session.redirectedTo = url;
    throw new Error("NEXT_REDIRECT");
  },
}));

import { GET as googleCallback } from "@/app/api/oauth/google/callback/route";
import { bookSeries, cancelAppointment, changeSeries, saveCalendar, saveSchedule, setCalendarMembers } from "@/lib/actions/calendars";
import { startGoogleConnect } from "@/lib/actions/connections";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { writtenId } from "@/lib/connectors/google/calendar";
import { loadAllPacks } from "@/lib/packs/load";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";
import { type CalendarMock, startCalendarMock } from "./mocks/calendar";

const admin = localAdmin();
const CLIENT_ID = "integration-series-client";
const CLIENT_SECRET = "integration-series-secret";
const ZONE = "America/Chicago";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ALL_WEEK = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opens: "00:00", closes: "24:00" }));
let fx: Fixture;
let owner: Member;
let calendar: CalendarMock;

const iso = (ms: number) => new Date(ms).toISOString();
const hourAhead = (days: number) => Math.floor((Date.now() + days * DAY) / HOUR) * HOUR;
const must = <T>(result: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`the action failed: ${result.error}`);
  return result.data;
};
const asOwner = <T>(run: () => Promise<T>) => ((session.client = owner.client), run());
const weekdayIn = (ms: number) => new Date(new Date(ms).toLocaleString("en-US", { timeZone: ZONE })).getDay();
const seriesTick = () => superuserQuery("select private.series_tick()");

type Shop = { clientId: number; calendarId: number; ana: number; reminders: number };
// A client with the owner's personal calendar (60 minutes every hour, all week), Ana (with an email), the HVAC pack's Appointment
// reminders, email through Gmail, and Google connected by the owner through the app's own action and the mock's sign-in.
async function shop(name: string): Promise<Shop> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE }).select("id").single(), "make a client").id;
  ok(await admin.from("locations").insert({ client_id: clientId, name: "Main office", phone: "+13125550100" }).select("id"), "add the location");
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "send email");
  const ana = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", last_name: "Lopez", email: "ana@example.test" }).select("id").single(), "make Ana").id;
  const calendarId = await asOwner(async () => {
    const schedule = must(await saveSchedule({ clientId, name: "Week", timeZone: ZONE, ownerUserId: owner.id, rules: ALL_WEEK }));
    const made = must(
      await saveCalendar({
        clientId, name: "Tune-up", slug: "tune-up", type: "personal", ownerUserId: owner.id, durationMin: 60, slotIntervalMin: 60, bufferBeforeMin: 0,
        bufferAfterMin: 0, minNoticeMin: 0, maxDaysAhead: 30, locationKind: "in_person", active: true, color: "blue",
      }),
    );
    must(await setCalendarMembers({ calendarId: made.id, members: [{ userId: owner.id, scheduleId: schedule.id }] }));
    return made.id;
  });
  session.redirectedTo = null;
  const refused = await asOwner(() => startGoogleConnect({ client_id: clientId, scopes: ["gmail", "calendar"] })).catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
    return null;
  });
  if (refused) throw new Error(`Connect Google was refused: ${JSON.stringify(refused)}`);
  await googleCallback(new NextRequest((await fetch(session.redirectedTo!, { redirect: "manual" })).headers.get("location")!));
  ok(await admin.from("connections").update({ next_poll_at: iso(Date.now() + DAY) }).eq("client_id", clientId).select("id"), "put the poll off");
  const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
  const reminders = (await publishWorkflow(fx, { id: clientId }, hvac.workflows!.appointment_reminders!.definition as WorkflowDefinition)).workflowId;
  return { clientId, calendarId, ana, reminders };
}
const visits = async (clientId: number) =>
  ok(await admin.from("appointments").select("id, starts_at, status, series_id, series_index, google_event_id").eq("client_id", clientId).order("series_index"), "read the visits");
const runsOf = async (workflowId: number) => ok(await admin.from("enrollments").select("subject_id").eq("workflow_id", workflowId).order("id"), "read the runs").map((r) => r.subject_id);
const confirmations = (sent: { to: string; subject: string }[]) => sent.filter((s) => s.to === "ana@example.test" && s.subject.startsWith("Your appointment with"));

beforeAll(async () => {
  vi.stubEnv("APP_URL", "http://app.example.test");
  vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", CLIENT_SECRET);
  calendar = await startCalendarMock({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  ok(await admin.from("user_alert_settings").upsert({ user_id: owner.id, email_kinds: [] }, { onConflict: "user_id" }).select("user_id"), "no alert emails");
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(async () => {
  calendar.events.clear();
  calendar.inserts.length = 0;
  calendar.patches.length = 0;
  calendar.deletes.length = 0;
  calendar.accountEmail = (await admin.auth.admin.getUserById(owner.id)).data.user!.email!.toLowerCase();
});
afterEach(async () => {
  await fx.resetClients();
});
afterAll(async () => {
  await fx?.cleanup();
  await calendar?.close();
  vi.unstubAllEnvs();
});

test("a weekly series: every visit in Google, reminders per visit as each is announced, and this and the following cancelled with one message", { timeout: 180_000 }, async () => {
  const s = await shop("Series weekly");
  // four days ahead: a first visit 72 hours away and booked in an hour's first five minutes would get the pack's 3-day reminder at once
  // (EN116's on-time margin), a second "Your appointment with" email
  const start = hourAhead(4);
  const plan = must(await asOwner(() => bookSeries({
    book: { calendarId: s.calendarId, startsAt: iso(start), contactId: s.ana, memberId: owner.id, timeZone: ZONE },
    rule: { freq: "weekly", every: 1, weekdays: [weekdayIn(start)], count: 4 }, taken: "skip", dryRun: false,
  })));
  expect(plan.visits.map((v) => v.problem)).toEqual([null, null, null]);
  const booked = await visits(s.clientId);
  const local = (at: string | number) => new Date(at).toLocaleString("en-US", { timeZone: ZONE, weekday: "short", hour: "numeric", minute: "2-digit" });
  expect(booked.map((v) => [v.series_index, local(v.starts_at)])).toEqual([1, 2, 3, 4].map((i) => [i, local(start)])); // the same weekday and local time
  expect(booked.map((v) => Math.round((Date.parse(v.starts_at) - start) / DAY))).toEqual([0, 7, 14, 21]);

  // the engine: one confirmation (the first visit's), one reminders run; every visit written to Google once
  const email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(confirmations(email.sent)).toHaveLength(1);
  expect(await runsOf(s.reminders)).toEqual([booked[0]!.id]);
  expect(calendar.inserts.map((i) => i.body.id).sort()).toEqual(booked.map((v) => writtenId(s.clientId, v.id)).sort());

  // the series tick announces nothing while the first visit is ahead
  seriesTick();
  await tick({ providers: { email: email.sender } });
  expect(confirmations(email.sent)).toHaveLength(1);

  // the first visit cancelled: the next one is announced, its own confirmation and reminders; Google drops the first
  must(await asOwner(() => cancelAppointment({ id: booked[0]!.id })));
  seriesTick();
  await tick({ providers: { email: email.sender } });
  expect(confirmations(email.sent)).toHaveLength(2);
  expect(await runsOf(s.reminders)).toEqual([booked[0]!.id, booked[1]!.id]);
  expect(calendar.deletes.map((d) => d.id)).toEqual([writtenId(s.clientId, booked[0]!.id)]);

  // this and the following, from the third (the contact's message: the next test)
  expect(must(await asOwner(() => changeSeries({ id: booked[2]!.id, scope: "following", action: "cancel", taken: "skip", dryRun: false, tell: false, requestId: randomUUID() }))))
    .toMatchObject({ count: 2, told: null });
  expect((await visits(s.clientId)).map((v) => v.status)).toEqual(["cancelled", "booked", "cancelled", "cancelled"]);
  // held visits were never announced: no cancelled event (no workflow hears of them); Google drops both
  expect(fx.automationEvents({ id: s.clientId }, "appointment.cancelled")).toBe(1); // the first visit's own cancel only
  await tick({ providers: { email: email.sender } });
  expect(calendar.deletes.map((d) => d.id).sort()).toEqual([booked[0]!.id, booked[2]!.id, booked[3]!.id].map((id) => writtenId(s.clientId, id)).sort());
  expect(confirmations(email.sent)).toHaveLength(2);
});

// fix 1 (I4): the move keeps the third visit at its old time (another booking holds its new one), so the message lists each visit's time
test("a change tells the contact once, whatever the number of visits: a cancel of four, then a move of the rest told visit by visit", { timeout: 180_000 }, async () => {
  const s = await shop("Series told");
  const start = hourAhead(3);
  // a demo agency: each message is recorded (through the send gate) and nothing is sent
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", fx.agencyId).select("id"), "a demo agency for the messages");
  try {
    must(await asOwner(() => bookSeries({
      book: { calendarId: s.calendarId, startsAt: iso(start), contactId: s.ana, memberId: owner.id, timeZone: ZONE },
      rule: { freq: "weekly", every: 1, weekdays: [weekdayIn(start)], count: 8 }, taken: "skip", dryRun: false,
    })));
    const booked = await visits(s.clientId);
    const cancel = must(await asOwner(() => changeSeries({ id: booked[4]!.id, scope: "following", action: "cancel", taken: "skip", dryRun: false, tell: true, requestId: randomUUID() })));
    expect(cancel).toMatchObject({ count: 4, told: "email", toldError: null });
    const third = Date.parse(booked[2]!.starts_at);
    ok(await admin.from("appointments").insert({
      client_id: s.clientId, contact_id: s.ana, title: "Other", starts_at: iso(third + HOUR), ends_at: iso(third + 2 * HOUR), calendar_id: s.calendarId, assigned_user_id: owner.id,
    }).select("id"), "another booking at the third visit's new time");
    const move = must(await asOwner(() => changeSeries({
      id: booked[1]!.id, scope: "following", action: "move", startsAt: iso(Date.parse(booked[1]!.starts_at) + HOUR), taken: "skip", dryRun: false, tell: true, requestId: randomUUID(),
    })));
    expect(move).toMatchObject({ count: 2, told: "email" });
  } finally {
    ok(await admin.from("agencies").update({ is_demo: false }).eq("id", fx.agencyId).select("id"), "the agency as it was");
  }
  const told = ok(await admin.from("messages").select("channel, subject, body, status").eq("contact_id", s.ana).order("id"), "read the messages");
  expect(told.map((m) => [m.channel, m.status, m.subject?.replace(/with .* (are|have)/, "with the business $1")])).toEqual([
    ["email", "demo", "Your visits with the business are cancelled"],
    ["email", "demo", "Your visits with the business have changed"],
  ]);
  expect(told[0]!.body).toContain("are cancelled (4 visits)");
  expect(told[1]!.body).toContain("have changed (times in Central Time):");
  expect(told[1]!.body!.split("\n").filter((line) => line.includes(": now ") || line.endsWith(": stays at that time"))).toHaveLength(3);
  expect(told[1]!.body).toContain(": stays at that time");
  expect(told[1]!.body).not.toContain("moves the same way");
});

test("an open series stays 24 visits ahead: the tick books more as visits go, and Google gets them", { timeout: 180_000 }, async () => {
  const s = await shop("Series open");
  const start = hourAhead(2);
  must(await asOwner(() => bookSeries({
    book: { calendarId: s.calendarId, startsAt: iso(start), contactId: s.ana, memberId: owner.id, timeZone: ZONE },
    rule: { freq: "weekly", every: 1, weekdays: [weekdayIn(start)] }, taken: "skip", dryRun: false,
  })));
  const made = await visits(s.clientId);
  expect(made).toHaveLength(24);
  await tick();
  await tick(); // 20 writes a tick [A] (GOOGLE_WRITE_BATCH)
  expect(calendar.inserts).toHaveLength(24);
  // two visits ahead cancelled: the tick books places 25 and 26
  for (const v of made.slice(5, 7)) must(await asOwner(() => cancelAppointment({ id: v.id })));
  superuserExec(`update public.appointment_series set checked_at = null where client_id = ${Number(s.clientId)}`);
  seriesTick();
  const after = await visits(s.clientId);
  expect(after.map((v) => v.series_index).slice(-2)).toEqual([25, 26]);
  expect(after.filter((v) => v.status !== "cancelled")).toHaveLength(24);
  await tick();
  expect(calendar.inserts).toHaveLength(26);
  const series = ok(await admin.from("appointment_series").select("status, made_index, problem").eq("client_id", s.clientId).single(), "read the series");
  expect(series).toEqual({ status: "active", made_index: 26, problem: null });
});
