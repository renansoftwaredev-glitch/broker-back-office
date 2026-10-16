// Calendly's webhook deliveries (engine Task 48; facts in ./spec.ts): the signature check and what an event means as a booking change.
// Pure: no server imports, so the unit tests load it.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { BookingEvent } from "@/lib/connectors/booking";
import { CALENDLY_TOLERANCE_SEC } from "./spec";

const HEADER = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/;

/** Whether the header has the shape Calendly sends ("t=<unix seconds>,v1=<64 hex>"). Checked before any secret is read. */
export const signatureShape = (header: string | null): boolean => HEADER.test(header?.trim() ?? "");

/** Calendly's signature for `raw` at `t` with `signingKey`: hex HMAC-SHA256 of "<t>.<raw>". */
export const signCalendly = (signingKey: string, t: number, raw: string): string => createHmac("sha256", signingKey).update(`${t}.${raw}`, "utf8").digest("hex");

/**
 * Checks Calendly-Webhook-Signature on exactly the bytes received: STALE when the time is more than 3 minutes from `nowSec` either way
 * (a replay), BAD_SIGNATURE when the HMAC is not ours (compared in constant time on equal-length buffers).
 */
export function verifyCalendly(header: string | null, raw: string, signingKey: string, nowSec: number): { ok: true } | { ok: false; code: "MISSING" | "STALE" | "BAD_SIGNATURE" } {
  const match = HEADER.exec(header?.trim() ?? "");
  if (!match || !signingKey) return { ok: false, code: "MISSING" };
  const t = Number(match[1]);
  if (Math.abs(nowSec - t) > CALENDLY_TOLERANCE_SEC) return { ok: false, code: "STALE" };
  const good = timingSafeEqual(Buffer.from(signCalendly(signingKey, t, raw), "hex"), Buffer.from(match[2]!, "hex"));
  return good ? { ok: true } : { ok: false, code: "BAD_SIGNATURE" };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number) => (typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, max) : null);
// An invitee's URI is Calendly's own: https, at most 1,024 characters (appointments.external_id)
const uri = (value: unknown) => (typeof value === "string" && /^https:\/\/\S{1,1016}$/.test(value) ? value : null);
const instant = (value: unknown) => (typeof value === "string" ? Date.parse(value) : Number.NaN);

/**
 * One delivery as a booking change, or null for anything we do not act on: another event, or a body missing what a booking needs. A
 * reschedule fires both events in no set order: the cancel (rescheduled true) is left alone, and the create (old_invitee set) moves the
 * old booking's appointment, so a move is never a cancel and a new booking.
 */
export function readCalendlyEvent(body: unknown): BookingEvent | null {
  if (!isRecord(body) || !isRecord(body.payload)) return null;
  const p = body.payload;
  const id = uri(p.uri);
  if (!id) return null;
  const visit = isRecord(p.scheduled_event) ? p.scheduled_event : {};
  const starts = instant(visit.start_time);
  const ends = instant(visit.end_time);
  if (!(starts < ends)) return null;
  const common = {
    externalId: id,
    startsAt: new Date(starts).toISOString(),
    endsAt: new Date(ends).toISOString(),
    title: text(visit.name, 500) ?? "",
    invitee: {
      name: text(p.name, 200) ?? ([text(p.first_name, 100), text(p.last_name, 100)].filter(Boolean).join(" ") || null),
      email: text(p.email, 320),
      phone: text(p.text_reminder_number, 40),
    },
  };
  if (body.event === "invitee.canceled") return p.rescheduled === true ? null : { kind: "cancelled", ...common };
  // Task 92 (C80, Task 48 review M3): a create retried after its cancel names the invitee canceled already; booking it would bring a
  // cancelled booking back (a cancel of an id we never booked is dropped). Whether a real retry carries it: docs/go-live.md click-through.
  if (body.event !== "invitee.created" || p.status === "canceled") return null;
  const previous = uri(p.old_invitee);
  return previous ? { kind: "rescheduled", previousId: previous, ...common } : { kind: "booked", ...common };
}
