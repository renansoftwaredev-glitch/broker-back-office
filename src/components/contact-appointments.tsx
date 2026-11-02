"use client";

import { useState } from "react";
import { BookButton, type BookContext } from "@/components/calendars/book-dialog";
import { RecordVisitButton } from "@/components/calendars/record-visit";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { markAppointment } from "@/lib/actions/appointments";
import { markWords, type Statuses, SYSTEM_NAMES } from "@/lib/calendars/statuses";

// The contact page's and the deal page's "Appointments" (engine Task 22): upcoming ones first, then past ones, each with its time in the
// client's zone and how it went in words. A booked or confirmed one gets "Mark no-show" and "Mark completed": one click, and the page
// refreshes so the timeline shows the change at once. "Book appointment" (Task R5a-3) opens the shared Book dialog: a calendar, a day and one
// of its free times, for this contact (on a deal page, linked to that deal); it replaces the free-time form. "Record a past visit" (fix round
// 1, EN386 (1)) saves one that already happened, completed and with no reminders.

export type AppointmentRow = { id: number; title: string; when: string; status: string; statusName: string; upcoming: boolean; canChange: boolean };


export function ContactAppointments(props: {
  booking: Omit<BookContext, "contact"> & { admin: boolean };
  contact: { id: number; name: string } | null; // a deal with no contact: nobody to book for
  appointments: AppointmentRow[];
  names?: Statuses["names"]; // Task R5d-4 fix round 1 (m4): the Mark buttons and their notice in the client's words
}) {
  const { appointments } = props;
  const names = props.names ?? SYSTEM_NAMES;
  const { busy, error, submit } = useSubmit();
  const [notice, setNotice] = useState("");
  const upcoming = appointments.filter((a) => a.upcoming);
  const past = appointments.filter((a) => !a.upcoming);

  async function mark(row: AppointmentRow, status: "no_show" | "completed") {
    setNotice("");
    if (await submit(() => markAppointment({ id: row.id, status }))) {
      setNotice(`${row.title}: marked ${names[status].toLowerCase()}.`); // the action reads the page again (the timeline shows it)
    }
  }

  const list = (rows: AppointmentRow[], label: string) => (
    <ul aria-label={label} className="flex flex-col divide-y text-sm">
      {rows.map((row) => (
        <li key={row.id} className="flex flex-col gap-1 py-2 [overflow-wrap:anywhere]">
          <span className="font-medium">{row.title}</span>
          <span className="meta">
            {row.when} · {row.statusName}
          </span>
          {/* fix round 1 (EN386 (3)): only where the viewer may change it (another person's calendar: no button that answers BK022) */}
          {row.canChange && (row.status === "booked" || row.status === "confirmed") && (
            <span className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`${markWords(names, "no_show")}: ${row.title}, ${row.when}`} onClick={() => mark(row, "no_show")}>
                {markWords(names, "no_show")}
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`${markWords(names, "completed")}: ${row.title}, ${row.when}`} onClick={() => mark(row, "completed")}>
                {markWords(names, "completed")}
              </Button>
            </span>
          )}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {appointments.length === 0 && <p className="meta">No appointments yet.</p>}
      {upcoming.length > 0 && (
        <>
          <h3 className="text-sm font-medium">Upcoming</h3>
          {list(upcoming, "Upcoming appointments")}
        </>
      )}
      {past.length > 0 && (
        <>
          <h3 className="text-sm font-medium">Past</h3>
          {list(past, "Past appointments")}
        </>
      )}
      <FormError id="appointment-mark-error" message={error} />
      <p aria-live="polite" className="text-sm empty:sr-only">
        {notice}
      </p>
      {props.contact === null ? (
        <p className="meta">Add a contact to this deal to book an appointment.</p>
      ) : (
        <div className="flex flex-wrap items-start gap-2">
          <BookButton ctx={{ ...props.booking, contact: props.contact }} admin={props.booking.admin} />
          {/* fix round 1 (EN386 (1)): a visit that already happened */}
          <RecordVisitButton clientId={props.booking.clientId} contactId={props.contact.id} dealId={props.booking.dealId ?? null} timeZone={props.booking.timeZone} />
        </div>
      )}
    </div>
  );
}
