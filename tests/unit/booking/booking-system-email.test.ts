// Task R5d-1, the EN503 step (Ruling EN505 (6)): a booking's own lifecycle emails are system emails, which the send gate lets reach a
// prospect (C249): the refund email (every reason) and the deposit link from Book from the record. Server code marks them ("system":
// "booking" with the contact's own appointment, which message_begin checks holds a deposit); the deposit link only after the server read
// that the booking waits for a deposit now. Any other one-off message carries no mark.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const sent = vi.hoisted(() => ({ oneOff: [] as Record<string, unknown>[], action: [] as Record<string, unknown>[] }));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({}) }));
vi.mock("@/lib/sync/scoped-db", () => ({ scopedDb: () => ({ rpc: async () => ({ data: null, error: null }) }) })); // SEC-1: the pay link's key (none here)
vi.mock("@/lib/automation/one-off", async (original) => ({
  ...(await original<object>()),
  readRecipient: async () => RECIPIENT,
  recipientOf: async () => RECIPIENT,
  sendOneOff: async (_db: unknown, _to: unknown, message: Record<string, unknown>) => {
    sent.oneOff.push(message);
    return { ok: true, status: "sent", messageId: 1 };
  },
  oneOffAction: async (_db: unknown, _to: unknown, message: Record<string, unknown>) => {
    sent.action.push(message);
    return { ok: true, data: { message_id: 1, status: "sent" } };
  },
}));

import { sendDepositLink } from "@/lib/actions/calendars";
import { sendOneOff as realSendOneOff } from "@/lib/automation/one-off";
import { tellRefunded } from "@/lib/booking/pay";
import { fake } from "../actions/fake-supabase";

const RECIPIENT = {
  clientId: 7, contactId: 3, client: { name: "Harbor Air", timezone: "America/Chicago", booking_url: null, review_url: null, pack_key: "hvac", demo: false },
  contact: { first_name: "Maria", last_name: null, email: "maria@harborair.example" }, location: null, settings: null,
};
const quiet = { error: () => {} };

beforeEach(() => {
  fake.reset();
  sent.oneOff = [];
  sent.action = [];
  vi.stubEnv("LINK_TOKEN_SECRET", "x".repeat(32));
  vi.stubEnv("APP_URL", "https://app.example.test");
});
afterEach(() => vi.unstubAllEnvs());

test("the refund email, for every reason, is a booking system email naming its appointment", async () => {
  const db = { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { contact_id: 3, title: "Repair", starts_at: "2026-11-09T15:00:00Z", timezone: null }, error: null }) }) }) };
  for (const reason of ["late", "cancelled", "extra"])
    await tellRefunded({} as never, db as never, { appointment_id: 55, payment_id: 900, reason }, {}, quiet);
  expect(sent.oneOff).toHaveLength(3);
  for (const message of sent.oneOff) expect(message).toMatchObject({ system: "booking", appointmentId: 55, userId: null, channel: "email" });
});

test("the deposit link is a booking system email only while the booking waits for its deposit", async () => {
  fake.ok("rpc.booking_deposit_ask", null);
  fake.ok("appointments.select", { client_id: 7, contact_id: 3, starts_at: "2026-11-09T15:00:00Z", timezone: null });
  fake.okOnce("booking_payments.select", { state: "pending" });
  const asked = await sendDepositLink({ appointmentId: 55, channel: "email", requestId: "8d1f6a52-3c1e-4b7a-9f00-1a2b3c4d5e6f" });
  expect(asked).toMatchObject({ ok: true });
  expect(sent.action).toEqual([expect.objectContaining({ system: "booking", appointmentId: 55, channel: "email" })]);

  // paid meanwhile (or released): no deposit waits, so nothing is sent and the member is told
  fake.okOnce("booking_payments.select", { state: "paid" });
  expect(await sendDepositLink({ appointmentId: 55, channel: "email", requestId: "9d1f6a52-3c1e-4b7a-9f00-1a2b3c4d5e6f" })).toMatchObject({ ok: false });
  expect(sent.action).toHaveLength(1);
});

test("sendOneOff hands message_begin the booking mark with its appointment; any other message carries none", async () => {
  const begun: Record<string, unknown>[] = [];
  const db = {
    select: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }),
    rpc: async (name: string, args: { p_send: Record<string, unknown> }) => {
      if (name !== "message_begin") throw new Error(`unexpected ${name}`);
      begun.push(args.p_send);
      return { data: { go: false, decision: "block", reason: "OB053" }, error: null };
    },
  };
  const to = { ...RECIPIENT, settings: { email_provider: "gmail" } } as never;
  const email = { send: async () => ({ providerId: "never" }) } as never;
  const real = (await vi.importActual<typeof import("@/lib/automation/one-off")>("@/lib/automation/one-off")).sendOneOff;
  expect(real).not.toBe(realSendOneOff);
  await real(db as never, to, { channel: "email", subject: "Refund", body: "Hi", requestId: "7d1f6a52-3c1e-4b7a-9f00-1a2b3c4d5e6f", userId: null, system: "booking", appointmentId: 55 }, { email });
  await real(db as never, to, { channel: "email", subject: "Hello", body: "Hi", requestId: "6d1f6a52-3c1e-4b7a-9f00-1a2b3c4d5e6f", userId: null }, { email });
  expect(begun[0]).toMatchObject({ system: "booking", appointment_id: 55 });
  expect(begun[1]).not.toHaveProperty("system");
  expect(begun[1]).not.toHaveProperty("appointment_id");
});
