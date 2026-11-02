// Task R5d-2 (D11): the repeating booking actions. zod first (nothing reaches the database on a bad rule), the member's own session calls
// the definers with the rule as the database reads it, a plan (dry run) changes nothing on the page, and a change tells the contact once,
// whatever the number of visits, through the one-off path (the send gate and its quiet hours).
import { beforeEach, expect, test, vi } from "vitest";

const sent = vi.hoisted(() => ({ action: [] as Record<string, unknown>[], recipient: null as unknown, answer: null as unknown }));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({}) }));
vi.mock("@/lib/sync/scoped-db", () => ({ scopedDb: () => ({}) }));
vi.mock("@/lib/automation/one-off", async (original) => ({
  ...(await original<object>()),
  recipientOf: async () => sent.recipient,
  oneOffAction: async (_db: unknown, _to: unknown, message: Record<string, unknown>) => {
    sent.action.push(message);
    return sent.answer ?? { ok: true, data: { message_id: 1, status: "sent" } };
  },
}));

import { bookSeries, changeSeries, startSeries } from "@/lib/actions/calendars";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { failure, fake } from "./fake-supabase";

const SAM = "44444444-4444-4444-4444-444444444444";
const AT = "2026-11-10T09:00:00-06:00";
const ID = "8d1f6a52-3c1e-4b7a-9f00-1a2b3c4d5e6f";
const book = { calendarId: 9, startsAt: AT, contactId: 5, memberId: SAM };
const weekly = { freq: "weekly" as const, every: 2, weekdays: [2], until: "2027-03-03" };
const recipient = (email: string | null) => ({
  clientId: 7, contactId: 5, client: { name: "Harbor Air", timezone: "America/Chicago", booking_url: null, review_url: null, pack_key: "hvac", demo: false },
  contact: { first_name: "Kim", last_name: null, email }, location: null, settings: null,
});
const visit = (index: number, startsAt: string, from: string, problem: string | null = null) => ({ id: 100 + index, index, from, starts_at: startsAt, wanted: startsAt, problem, moved: false });

beforeEach(() => {
  fake.reset();
  refresh.mockClear();
  sent.action = [];
  sent.recipient = recipient("kim@example.test");
  sent.answer = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

test("bookSeries sends the first visit's booking and the rule as the database reads it; a plan does not refresh the page", async () => {
  fake.ok("rpc.appointment_series_book", { visits: [visit(2, "2026-11-24T15:00:00Z", AT)], ended: false });
  expect(await bookSeries({ book, rule: weekly, taken: "skip", dryRun: true })).toEqual({
    ok: true, data: { visits: [visit(2, "2026-11-24T15:00:00Z", AT)], ended: false, seriesId: null },
  });
  expect(fake.one("rpc.appointment_series_book").payload).toEqual({
    p_calendar: 9, p_starts_at: AT, p_contact: 5, p_new: null, p_service: null, p_member: SAM, p_notes: null, p_deal: null, p_timezone: null, p_anyway: false,
    p_rule: { freq: "weekly", every: 2, weekdays: [2], month_by: null, until: "2027-03-03", count: null }, p_taken: "skip", p_dry_run: true,
  });
  expect(refresh).not.toHaveBeenCalled();
  fake.reset();
  fake.ok("rpc.appointment_series_book", { visits: [], ended: true, series_id: 12 });
  expect(await bookSeries({ book, rule: { freq: "monthly", every: 6, monthBy: "weekday", weekdays: [1], count: 4 }, taken: "nearest", dryRun: false })).toEqual({
    ok: true, data: { visits: [], ended: true, seriesId: 12 },
  });
  expect(fake.one("rpc.appointment_series_book").payload).toMatchObject({
    p_rule: { freq: "monthly", every: 6, weekdays: null, month_by: "weekday", until: null, count: 4 }, p_taken: "nearest", p_dry_run: false,
  });
  expect(refresh).toHaveBeenCalledOnce();
});

test("bookSeries refuses a rule that cannot be before anything is asked", async () => {
  const refused = async (rule: Record<string, unknown>, field: string, words: string) =>
    expect(await bookSeries({ book, rule: rule as never, taken: "skip", dryRun: true })).toMatchObject({ ok: false, fieldErrors: { [`rule.${field}`]: words } });
  await refused({ freq: "weekly", every: 1, weekdays: [] }, "weekdays", "Choose at least one day");
  await refused({ freq: "weekly", every: 13, weekdays: [1] }, "every", "Enter a whole number from 1 to 12");
  await refused({ freq: "daily", every: 31 }, "every", "Enter a whole number from 1 to 30");
  await refused({ freq: "monthly", every: 1 }, "monthBy", "Choose the day of the month");
  await refused({ freq: "daily", every: 1, until: "2027-03-03", count: 4 }, "until", "Choose a last day or a number of visits, not both");
  await refused({ freq: "daily", every: 1, count: 1 }, "count", "Enter a whole number from 2 to 500");
  expect(await bookSeries({ book: { ...book, memberId: null }, rule: weekly, taken: "skip", dryRun: true })).toEqual({ ok: false, error: "Choose who the visits are with." });
  expect(await bookSeries({ book, rule: weekly, taken: "later" as never, dryRun: true })).toMatchObject({ ok: false });
  expect(fake.calls.filter((c) => c.key.startsWith("rpc."))).toHaveLength(0);
});

test("bookSeries: the first visit outside the calendar's rules asks Book anyway; the series' own refusals come back in words", async () => {
  fake.fail("rpc.appointment_series_book", failure("BK014"));
  expect(await bookSeries({ book, rule: weekly, taken: "skip", dryRun: true })).toEqual({ ok: false, error: CODE_MESSAGES.BK014, anyway: "BK014" });
  for (const code of ["BK032", "BK033", "BK034"]) {
    fake.fail("rpc.appointment_series_book", failure(code));
    expect(await bookSeries({ book, rule: weekly, taken: "skip", dryRun: false })).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  }
  expect(CODE_MESSAGES.BK033).toBe("A repeating booking takes no deposit yet. Book each visit on its own, or choose a service without a deposit.");
});

test("startSeries makes the panel's visit the first of a series", async () => {
  fake.ok("rpc.appointment_series_start", { visits: [visit(2, "2026-11-11T15:00:00Z", AT)], ended: false, series_id: 4 });
  expect(await startSeries({ id: 77, rule: { freq: "daily", every: 1, count: 5 }, taken: "skip", dryRun: false })).toMatchObject({ ok: true, data: { seriesId: 4 } });
  expect(fake.one("rpc.appointment_series_start").payload).toEqual({
    p_id: 77, p_rule: { freq: "daily", every: 1, weekdays: null, month_by: null, until: null, count: 5 }, p_taken: "skip", p_dry_run: false,
  });
});

test("changeSeries: one message for the whole change, by email, with the first changed visit and the number changed", async () => {
  fake.ok("rpc.appointment_series_change", {
    contact_id: 5, count: 3,
    visits: [visit(5, "2026-12-01T15:00:00Z", "2026-12-01T15:00:00Z"), visit(3, "2026-11-17T15:00:00Z", "2026-11-17T15:00:00Z"),
             visit(4, "2026-11-24T15:00:00Z", "2026-11-24T15:00:00Z"), visit(6, "2026-12-08T15:00:00Z", "2026-12-08T15:00:00Z", "TAKEN")],
  });
  expect(await changeSeries({ id: 103, scope: "following", action: "cancel", reason: "Moving", taken: "skip", dryRun: false, tell: true, requestId: ID })).toMatchObject({
    ok: true, data: { count: 3, told: "email", toldError: null },
  });
  expect(fake.one("rpc.appointment_series_change").payload).toEqual({
    p_id: 103, p_scope: "following", p_action: "cancel", p_starts_at: null, p_reason: "Moving", p_taken: "skip", p_dry_run: false,
  });
  expect(sent.action).toHaveLength(1);
  expect(sent.action[0]).toMatchObject({
    channel: "email", subject: "Your visits with {{business.name}} are cancelled", requestId: ID, userId: "user-1", contentClass: "appointment",
    values: { when: "Tuesday, November 17 at 9:00 AM (Central Time)", count: "3" },
  });
  expect(sent.action[0]).not.toHaveProperty("system"); // a member's own message: the gate decides, never a system email
});

test("changeSeries: by text when the contact has no email; one visit's words; a refused message is said, the change stands", async () => {
  sent.recipient = recipient(null);
  sent.answer = { ok: false, error: "They have not agreed to texts." };
  fake.ok("rpc.appointment_series_change", { contact_id: 5, count: 1, visits: [visit(2, "2026-11-24T16:00:00Z", "2026-11-24T15:00:00Z")] });
  expect(await changeSeries({ id: 102, scope: "one", action: "move", startsAt: "2026-11-24T10:00:00-06:00", taken: "skip", dryRun: false, tell: true, requestId: ID })).toMatchObject({
    ok: true, data: { count: 1, told: null, toldError: "They have not agreed to texts." },
  });
  expect(sent.action[0]).toMatchObject({ channel: "sms", body: "{{business.name}}: your visit on {{event.from}} has moved to {{event.when}}." });
  expect(sent.action[0]!.values).toMatchObject({ from: "Tuesday, November 24 at 9:00 AM (Central Time)", when: "Tuesday, November 24 at 10:00 AM (Central Time)" });
});

test("changeSeries tells nobody on a plan, when not asked to, or when nothing changed", async () => {
  fake.ok("rpc.appointment_series_change", { contact_id: 5, count: 0, visits: [visit(3, "2026-11-17T15:00:00Z", "2026-11-17T15:00:00Z", "TAKEN")] });
  await changeSeries({ id: 103, scope: "all", action: "move", startsAt: AT, taken: "skip", dryRun: false, tell: true, requestId: ID });
  fake.ok("rpc.appointment_series_change", { contact_id: 5, count: 2, visits: [visit(3, "2026-11-17T15:00:00Z", "2026-11-17T15:00:00Z"), visit(4, "2026-11-24T15:00:00Z", "2026-11-24T15:00:00Z")] });
  await changeSeries({ id: 103, scope: "all", action: "cancel", taken: "skip", dryRun: true, tell: true, requestId: ID });
  await changeSeries({ id: 103, scope: "all", action: "cancel", taken: "skip", dryRun: false, tell: false, requestId: ID });
  expect(sent.action).toHaveLength(0);
  expect(await changeSeries({ id: 103, scope: "all", action: "move", taken: "skip", dryRun: false, tell: false, requestId: ID })).toMatchObject({
    ok: false, fieldErrors: { startsAt: "Choose a time" },
  });
  fake.fail("rpc.appointment_series_change", failure("BK035"));
  expect(await changeSeries({ id: 103, scope: "all", action: "cancel", taken: "skip", dryRun: false, tell: true, requestId: ID })).toEqual({ ok: false, error: CODE_MESSAGES.BK035 });
});

// ---------------------------------------------------------------- fix round 1 (EN521)

test("I3: a series that waits on Confirm new bookers tells nobody, and says why", async () => {
  fake.ok("rpc.appointment_series_change", { contact_id: 5, count: 3, held: true, visits: [visit(1, "2026-11-10T15:00:00Z", "2026-11-10T15:00:00Z")] });
  expect(await changeSeries({ id: 101, scope: "all", action: "cancel", taken: "skip", dryRun: false, tell: true, requestId: ID })).toMatchObject({
    ok: true, data: { count: 3, told: null, toldError: "Not told: they have not confirmed their booking yet." },
  });
  expect(sent.action).toHaveLength(0);
});

test("I4: a move that kept a visit at its old time lists each visit's time; one that moved every visit the same way says so", async () => {
  fake.ok("rpc.appointment_series_change", {
    contact_id: 5, count: 2, held: false,
    visits: [visit(3, "2026-11-17T16:00:00Z", "2026-11-17T15:00:00Z"), visit(4, "2026-11-24T15:00:00Z", "2026-11-24T15:00:00Z", "TAKEN"),
             visit(2, "2026-11-10T16:00:00Z", "2026-11-10T15:00:00Z")],
  });
  await changeSeries({ id: 102, scope: "following", action: "move", startsAt: "2026-11-10T10:00:00-06:00", taken: "skip", dryRun: false, tell: true, requestId: ID });
  expect(sent.action[0]).toMatchObject({ subject: "Your visits with {{business.name}} have changed" });
  expect((sent.action[0]!.values as Record<string, string>).list).toBe([
    "Tuesday, November 24 at 9:00 AM: stays at that time", // fix 2 (Rm2): the one that did not move, first
    "Tuesday, November 10 at 9:00 AM: now Tuesday, November 10 at 10:00 AM",
    "Tuesday, November 17 at 9:00 AM: now Tuesday, November 17 at 10:00 AM",
  ].join("\n"));
  sent.action = [];
  fake.ok("rpc.appointment_series_change", { contact_id: 5, count: 2, held: false, visits: [visit(3, "2026-11-17T16:00:00Z", "2026-11-17T15:00:00Z"), visit(2, "2026-11-10T16:00:00Z", "2026-11-10T15:00:00Z")] });
  await changeSeries({ id: 102, scope: "following", action: "move", startsAt: "2026-11-10T10:00:00-06:00", taken: "skip", dryRun: false, tell: true, requestId: ID });
  expect(sent.action[0]).toMatchObject({ subject: "Your visits with {{business.name}} have moved" });
});
