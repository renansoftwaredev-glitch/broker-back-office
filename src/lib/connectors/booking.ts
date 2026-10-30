// Bookings from a scheduling tool into the client's appointments (engine Task 48; Cal.com reuses it in Task 66). The appointment's own
// triggers do the rest (20261012224119_appointments.sql): a new one emits appointment.booked, a moved one appointment.changed (the
// reminders' record waits read the new time), a cancelled one appointment.cancelled (the reminders' goal). Idempotent per invitee event:
// the appointment is keyed (client, source, external id), so the same event twice changes nothing more.
// Contacts are found or filled by email (then phone) through import_contacts, cleaned as a CSV row is (EF19: phones normalized, sensitive
// numbers out). A booking records no consent, so the send gate texts nobody until they agree (funding offer policy).
import "server-only";
import { randomUUID } from "node:crypto";
import { DbError } from "@/lib/automation/errors";
import { prepareImportRows } from "@/lib/contacts/prepare-import";
import type { Json } from "@/lib/database.types";
import { stripSensitive } from "@/lib/funding/sensitive";
import type { ScopedDb } from "@/lib/sync/scoped-db";

export type BookingSource = "calendly" | "calcom";
/** One booking change. `previousId`: for a move, the external id the appointment had before (Calendly's old invitee). */
export type BookingEvent = {
  kind: "booked" | "cancelled" | "rescheduled";
  externalId: string;
  previousId?: string;
  startsAt: string;
  endsAt: string;
  title: string;
  invitee: { name: string | null; email: string | null; phone: string | null };
};

const SOURCE_WORDS: Record<BookingSource, string> = { calendly: "Calendly", calcom: "Cal.com" };
const TITLE_MAX = 200; // appointments.title
const OPEN = ["booked", "confirmed"]; // a booking tool never moves or cancels a visit already marked done or no-show

type Row = { id: number; contact_id: number };
const result = (row: Row) => ({ appointmentId: row.id, contactId: row.contact_id });
/** The title as stored: sensitive numbers out, cut to 200 characters; a blank one reads "Appointment". */
export const bookingTitle = (title: string) => stripSensitive(title).text.trim().slice(0, TITLE_MAX).trim() || "Appointment";

/**
 * Applies one booking change to the client of `db` and returns the appointment and its contact, or null when there is nothing to apply
 * (a cancellation or move of a booking never seen, or an invitee with no email or phone that reads).
 */
export async function applyBooking(db: ScopedDb, source: BookingSource, event: BookingEvent): Promise<{ appointmentId: number; contactId: number } | null> {
  const times = { starts_at: event.startsAt, ends_at: event.endsAt, title: bookingTitle(event.title) };
  if (event.kind === "cancelled") {
    const cancelled = await db.update("appointments", { status: "cancelled" }).eq("source", source).eq("external_id", event.externalId).in("status", OPEN).select("id, contact_id");
    if (cancelled.error) throw new DbError("cancel the appointment", cancelled.error.code);
    const row = (cancelled.data as Row[] | null)?.[0] ?? (await find(db, source, event.externalId));
    return row ? result(row) : null;
  }
  const known = await find(db, source, event.externalId);
  if (known) return result(known); // the same invitee event again
  if (event.kind === "rescheduled" && event.previousId) {
    // the appointment of the old booking takes the new one's id and time (one update, so a repeat finds it by the new id above)
    const moved = await db.update("appointments", { ...times, external_id: event.externalId }).eq("source", source).eq("external_id", event.previousId).in("status", OPEN).select("id, contact_id");
    if (moved.error) throw new DbError("move the appointment", moved.error.code);
    const row = (moved.data as Row[] | null)?.[0];
    if (row) return result(row);
  }
  const contactId = await contactFor(db, source, event.invitee);
  if (contactId === null) return null;
  const made = await db.upsert("appointments", { contact_id: contactId, ...times, source, external_id: event.externalId }, { onConflict: "client_id,source,external_id", ignoreDuplicates: true });
  if (made.error) throw new DbError("save the appointment", made.error.code);
  const row = await find(db, source, event.externalId);
  return row ? result(row) : null;
}

async function find(db: ScopedDb, source: BookingSource, externalId: string): Promise<Row | null> {
  const { data, error } = await db.select("appointments", "id, contact_id").eq("source", source).eq("external_id", externalId).maybeSingle();
  if (error) throw new DbError("find the appointment", error.code);
  return (data as Row | null) ?? null;
}

// The invitee's contact, else a new one (fill-only: a stored value is never replaced). An invitee with an email is matched by that email
// only, and the number goes nowhere (fix round 1, I3): a booking page's phone field is anyone's typing, so it never picks another person's
// contact or fills one in. Only an invitee with no email is matched, and kept, by number (with no consent). A contact made here is a new
// lead (imported_at null from the import itself, C258) and emits contact.created itself, the import inside emitting nothing (EN35, the
// intake carry).
async function contactFor(db: ScopedDb, source: BookingSource, invitee: BookingEvent["invitee"]): Promise<number | null> {
  const name = invitee.name?.trim() ?? "";
  const space = name.indexOf(" ");
  const [first, last] = space > 0 ? [name.slice(0, space), name.slice(space + 1)] : [name, ""];
  const cleaned = prepareImportRows([{ first_name: first, last_name: last, email: invitee.email, phone: invitee.phone, source: SOURCE_WORDS[source] }], []).rows[0];
  if (!cleaned || (!cleaned.email && !cleaned.phone)) return null;
  const row = cleaned.email ? { ...cleaned, phone: null } : cleaned;
  // Task R5c-3 (C258, the C241 pattern): a lead in the import itself (`lead`), so no second write can fail and leave it an import that the
  // booking tool's retry then finds by its address and never marks
  const imported = await db.rpc("import_contacts", { p_rows: [{ ...row, lead: true }] as unknown as Json, p_fill_only: true });
  if (imported.error) throw new DbError("save the contact", imported.error.code);
  const made = imported.data?.[0];
  if (!made?.contact_id) return null;
  if (made.created) {
    const emitted = await db.rpc("engine_event_add", {
      p_kind: "contact.created",
      p_source: "db",
      p_external_id: randomUUID(),
      p_subject_type: "contact",
      p_subject_id: made.contact_id,
      p_contact_id: made.contact_id,
      p_payload: { match: {} },
    });
    if (emitted.error) throw new DbError("note the new contact", emitted.error.code);
  }
  return made.contact_id;
}
