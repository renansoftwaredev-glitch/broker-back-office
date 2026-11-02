// Appointments marked by hand (engine Task 22; Task R5a-3): the member's own session, zod first, database errors in words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { markAppointment, recordVisit } from "@/lib/actions/appointments";
import { failure, fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  fake.user = { id: "11111111-1111-1111-1111-111111111111" };
  fake.ok("rpc.appointment_status_set", null);
  fake.ok("rpc.appointment_cancel", null);
});

// Task R5a-3 (carry C181): a status changes only through appointment_status_set, which checks a cancelled appointment's time before it is on
// again; cancelling goes through appointment_cancel (its locks).
test("marks how it went, or that it is on again, through appointment_status_set", async () => {
  for (const status of ["booked", "confirmed", "no_show", "completed"] as const) {
    fake.reset();
    fake.ok("rpc.appointment_status_set", null);
    expect(await markAppointment({ id: 9, status })).toEqual({ ok: true, data: { id: 9 } });
    expect(fake.one("rpc.appointment_status_set").payload).toEqual({ p_id: 9, p_status: status });
  }
  expect(await markAppointment({ id: 9, status: "done" as never })).toMatchObject({ ok: false, fieldErrors: { status: "Choose how it went" } });
});

// Task R5d-4: one of the client's own statuses goes with the status it sits under; nothing sits under cancelled
test("a custom status goes with its system status; never with a cancel", async () => {
  expect(await markAppointment({ id: 9, status: "confirmed", customId: 4 })).toEqual({ ok: true, data: { id: 9 } });
  expect(fake.one("rpc.appointment_status_set").payload).toEqual({ p_id: 9, p_status: "confirmed", p_custom: 4 });
  expect(await markAppointment({ id: 9, status: "cancelled", customId: 4 })).toMatchObject({ ok: false, fieldErrors: { status: "Choose how it went" } });
  expect(fake.calls.map((c) => c.key)).not.toContain("rpc.appointment_cancel");
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.appointment_status_set", failure("BK037"));
  expect(await markAppointment({ id: 9, status: "confirmed", customId: 4 })).toEqual({ ok: false, error: "That status is no longer offered. Choose another." });
});

test("cancelled goes through appointment_cancel", async () => {
  expect(await markAppointment({ id: 9, status: "cancelled" })).toEqual({ ok: true, data: { id: 9 } });
  expect(fake.one("rpc.appointment_cancel").payload).toEqual({ p_id: 9 });
  expect(fake.calls.map((c) => c.key)).not.toContain("rpc.appointment_status_set");
});

test("a revival over a rebooked time, another's appointment and a gone one come back in words", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const code of ["BK019", "BK022", "BK006"]) {
    fake.fail("rpc.appointment_status_set", failure(code));
    expect(await markAppointment({ id: 9, status: "booked" })).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  }
  // fix round 1 (M6): its own words, not "Only owners and admins can do this."
  expect(CODE_MESSAGES.BK022).toBe("Only its person, people on its calendar, and owners and admins can change this appointment.");
});

// Task R5a-3 fix round 1 (Ruling EN386 (1)): Record a past visit, through appointment_record (completed, the recorder's, no reminders)
test("records a past visit for a contact (and a deal): the title, the start, its length in minutes, notes", async () => {
  fake.ok("rpc.appointment_record", 31);
  const startsAt = new Date(Date.now() - 2 * 86_400_000).toISOString();
  expect(await recordVisit({ clientId: 7, contactId: 5, dealId: 21, title: " Furnace check ", startsAt, minutes: 45, notes: " Filter " })).toEqual({ ok: true, data: { id: 31 } });
  expect(fake.one("rpc.appointment_record").payload).toEqual({ p_client_id: 7, p_contact: 5, p_deal: 21, p_title: "Furnace check", p_starts_at: startsAt, p_minutes: 45, p_notes: "Filter" });
});

test("a past visit starts before now and lasts 5 to 720 minutes; a time ahead comes back in words (BK021)", async () => {
  const ahead = new Date(Date.now() + 3_600_000).toISOString();
  expect(await recordVisit({ clientId: 7, contactId: 5, title: "Visit", startsAt: ahead, minutes: 30 })).toMatchObject({ ok: false, fieldErrors: { startsAt: "Choose a visit that has ended" } });
  // fix round 2 (m1): one that started 10 minutes ago and lasts an hour has not ended
  const going = new Date(Date.now() - 600_000).toISOString();
  expect(await recordVisit({ clientId: 7, contactId: 5, title: "Visit", startsAt: going, minutes: 60 })).toMatchObject({ ok: false, fieldErrors: { startsAt: "Choose a visit that has ended" } });
  expect(await recordVisit({ clientId: 7, contactId: 5, title: "Visit", startsAt: new Date(Date.now() - 3_600_000).toISOString(), minutes: 1 })).toMatchObject({ ok: false, fieldErrors: { minutes: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
  fake.fail("rpc.appointment_record", failure("BK021"));
  expect(await recordVisit({ clientId: 7, contactId: 5, title: "Visit", startsAt: new Date(Date.now() - 3_600_000).toISOString(), minutes: 30 })).toEqual({ ok: false, error: CODE_MESSAGES.BK021 });
});
