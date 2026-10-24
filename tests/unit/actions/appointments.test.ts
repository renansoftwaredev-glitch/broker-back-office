// Appointments marked by hand (engine Task 22; Task R5a-3): the member's own session, zod first, database errors in words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { markAppointment } from "@/lib/actions/appointments";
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
