// Appointments booked and marked by hand (engine Task 22): the member's own session, zod first, database errors in words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { createAppointment, markAppointment } from "@/lib/actions/appointments";
import { fake } from "./fake-supabase";

const booking = { client_id: 7, contact_id: 5, opportunity_id: 21, title: " Estimate ", starts_at: "2026-10-20T15:00:00-05:00", ends_at: "2026-10-20T16:00:00-05:00" };

beforeEach(() => {
  fake.reset();
  fake.user = { id: "11111111-1111-1111-1111-111111111111" };
  fake.ok("appointments.insert", [{ id: 9 }]);
  fake.ok("appointments.update", [{ id: 9 }]);
});

test("books an appointment for a contact (and a deal) and returns its id", async () => {
  expect(await createAppointment(booking)).toEqual({ ok: true, data: { id: 9 } });
  expect(fake.one("appointments.insert").payload).toEqual({ ...booking, title: "Estimate" });
});

test("needs what it is for, times with a zone, and an end after the start", async () => {
  expect(await createAppointment({ ...booking, title: " ", starts_at: "2026-10-20" })).toMatchObject({ ok: false, fieldErrors: { title: expect.any(String), starts_at: expect.any(String) } });
  expect(await createAppointment({ ...booking, ends_at: booking.starts_at })).toMatchObject({ ok: false, fieldErrors: { ends_at: "It must end after it starts" } });
  expect(fake.calls).toHaveLength(0);
});

test("a title with a card number is refused in words (CR020)", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("appointments.insert", { code: "CR020", message: "Sensitive number: store it in the vault" });
  expect(await createAppointment(booking)).toMatchObject({ ok: false, error: expect.not.stringContaining("CR020") });
});

test("marks a booked or confirmed appointment; one already marked stays as it was", async () => {
  expect(await markAppointment({ id: 9, status: "no_show" })).toEqual({ ok: true, data: { id: 9 } });
  const call = fake.one("appointments.update");
  expect(call.payload).toEqual({ status: "no_show" });
  expect(call.filters).toContainEqual(["in", "status", ["booked", "confirmed"]]);
  fake.ok("appointments.update", []);
  expect(await markAppointment({ id: 9, status: "completed" })).toEqual({ ok: false, error: "Appointment not found or already marked." });
  // only the four ways it can go
  expect(await markAppointment({ id: 9, status: "booked" as never })).toMatchObject({ ok: false, fieldErrors: { status: "Choose how it went" } });
});
