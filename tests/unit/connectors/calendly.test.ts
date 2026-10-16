// Calendly's signature check and how its events read as booking changes (engine Task 48; src/lib/connectors/calendly/webhook.ts).
import { createHmac } from "node:crypto";
import { expect, test } from "vitest";
import { readCalendlyEvent, signatureShape, signCalendly, verifyCalendly } from "@/lib/connectors/calendly/webhook";

const KEY = "our-signing-key";
const NOW = 1_800_000_000;
const RAW = '{"event":"invitee.created","payload":{}}';
const header = (t: number, raw = RAW, key = KEY) => `t=${t},v1=${createHmac("sha256", key).update(`${t}.${raw}`).digest("hex")}`;

test("the signature is Calendly's documented one: hex HMAC-SHA256 of t.body", () => {
  // the docs' own header shape: t=1492774577,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd
  expect(signatureShape("t=1492774577,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd")).toBe(true);
  expect(header(NOW)).toBe(`t=${NOW},v1=${signCalendly(KEY, NOW, RAW)}`);
  expect(verifyCalendly(header(NOW), RAW, KEY, NOW)).toEqual({ ok: true });
});

test("a wrong key, a changed body, a stale or future time and a bad header are refused", () => {
  expect(verifyCalendly(header(NOW, RAW, "other"), RAW, KEY, NOW)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
  expect(verifyCalendly(header(NOW), `${RAW} `, KEY, NOW)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
  expect(verifyCalendly(header(NOW - 180), RAW, KEY, NOW)).toEqual({ ok: true }); // 3 minutes: still on time
  expect(verifyCalendly(header(NOW - 181), RAW, KEY, NOW)).toEqual({ ok: false, code: "STALE" });
  expect(verifyCalendly(header(NOW + 181), RAW, KEY, NOW)).toEqual({ ok: false, code: "STALE" });
  for (const bad of [null, "", "v1=abc", `t=${NOW}`, `t=${NOW},v1=${"g".repeat(64)}`, `t=${NOW},v1=${"a".repeat(63)}`, `v1=${"a".repeat(64)},t=${NOW}`]) {
    expect(signatureShape(bad)).toBe(false);
    expect(verifyCalendly(bad, RAW, KEY, NOW)).toEqual({ ok: false, code: "MISSING" });
  }
  expect(verifyCalendly(header(NOW), RAW, "", NOW)).toEqual({ ok: false, code: "MISSING" });
});

const uri = (n: string) => `https://api.calendly.com/scheduled_events/E${n}/invitees/I${n}`;
const delivery = (event: string, extra: Record<string, unknown> = {}, visit: Record<string, unknown> = {}) => ({
  event,
  created_at: "2026-10-15T10:00:00.000000Z",
  created_by: "https://api.calendly.com/users/U1",
  payload: {
    uri: uri("1"),
    email: "ana@example.test",
    name: "Ana Lopez",
    first_name: null,
    last_name: null,
    text_reminder_number: "+1 312-555-0142",
    rescheduled: false,
    old_invitee: null,
    new_invitee: null,
    scheduled_event: { uri: "https://api.calendly.com/scheduled_events/E1", name: "Kitchen estimate", start_time: "2026-10-20T15:00:00.000000Z", end_time: "2026-10-20T16:00:00.000000Z", ...visit },
    ...extra,
  },
});
const times = { startsAt: "2026-10-20T15:00:00.000Z", endsAt: "2026-10-20T16:00:00.000Z" };
const invitee = { name: "Ana Lopez", email: "ana@example.test", phone: "+1 312-555-0142" };

test("invitee.created is a booking, or a move when it names the old invitee", () => {
  expect(readCalendlyEvent(delivery("invitee.created"))).toEqual({ kind: "booked", externalId: uri("1"), ...times, title: "Kitchen estimate", invitee });
  expect(readCalendlyEvent(delivery("invitee.created", { uri: uri("2"), old_invitee: uri("1") }))).toEqual({ kind: "rescheduled", externalId: uri("2"), previousId: uri("1"), ...times, title: "Kitchen estimate", invitee });
  // separate first and last name fields, no number
  expect(readCalendlyEvent(delivery("invitee.created", { name: null, first_name: "Ana", last_name: "Lopez", text_reminder_number: null }))?.invitee).toEqual({ name: "Ana Lopez", email: "ana@example.test", phone: null });
});

test("invitee.canceled cancels, unless it is the half of a reschedule", () => {
  expect(readCalendlyEvent(delivery("invitee.canceled"))).toMatchObject({ kind: "cancelled", externalId: uri("1") });
  expect(readCalendlyEvent(delivery("invitee.canceled", { rescheduled: true, new_invitee: uri("2") }))).toBeNull();
});

// Task 92 (C80, Task 48 review M3): a create that arrives after its cancel (a retry, or the two together) says the invitee is canceled
// already: nothing is booked, so a cancelled booking never comes back as booked
test("an invitee.created whose invitee is already canceled books nothing", () => {
  expect(readCalendlyEvent(delivery("invitee.created", { status: "canceled" }))).toBeNull();
  expect(readCalendlyEvent(delivery("invitee.created", { status: "canceled", uri: uri("2"), old_invitee: uri("1") }))).toBeNull();
  expect(readCalendlyEvent(delivery("invitee.created", { status: "active" }))).toMatchObject({ kind: "booked" });
});

test("anything else, or a body missing what a booking needs, is nothing to apply", () => {
  expect(readCalendlyEvent(delivery("invitee_no_show.created"))).toBeNull();
  expect(readCalendlyEvent(delivery("routing_form_submission.created"))).toBeNull();
  expect(readCalendlyEvent(delivery("invitee.created", { uri: "http://api.calendly.com/x" }))).toBeNull();
  expect(readCalendlyEvent(delivery("invitee.created", { uri: 42 }))).toBeNull();
  expect(readCalendlyEvent(delivery("invitee.created", {}, { start_time: "soon" }))).toBeNull();
  expect(readCalendlyEvent(delivery("invitee.created", {}, { end_time: "2026-10-20T15:00:00.000000Z" }))).toBeNull(); // ends when it starts
  expect(readCalendlyEvent(delivery("invitee.created", { scheduled_event: null }))).toBeNull();
  expect(readCalendlyEvent(null)).toBeNull();
  expect(readCalendlyEvent([])).toBeNull();
  expect(readCalendlyEvent({ event: "invitee.created" })).toBeNull();
});
