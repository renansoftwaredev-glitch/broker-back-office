"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { createAppointment, markAppointment } from "@/lib/actions/appointments";
import { wallClockToIso } from "@/lib/time";

// The contact page's and the deal page's "Appointments" (engine Task 22): upcoming ones first, then past ones, each with its time in the
// client's zone and how it went in words. A booked or confirmed one gets "Mark no-show" and "Mark completed": one click, and the page
// refreshes so the timeline shows the change at once. "Book an appointment" adds one by hand (on a deal page, for that deal).

export type AppointmentRow = { id: number; title: string; when: string; status: string; upcoming: boolean };

const STATUS_WORDS: Record<string, string> = { booked: "Booked", confirmed: "Confirmed", no_show: "No-show", completed: "Completed", cancelled: "Cancelled" };
const LENGTHS: [minutes: number, words: string][] = [[15, "15 minutes"], [30, "30 minutes"], [45, "45 minutes"], [60, "1 hour"], [90, "1 hour 30 minutes"], [120, "2 hours"]];

export function ContactAppointments(props: {
  clientId: number;
  contactId: number | null; // a deal with no contact: nobody to book for
  opportunityId: number | null;
  timeZone: string;
  appointments: AppointmentRow[];
}) {
  const { appointments } = props;
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [notice, setNotice] = useState("");
  const upcoming = appointments.filter((a) => a.upcoming);
  const past = appointments.filter((a) => !a.upcoming);

  async function mark(row: AppointmentRow, status: "no_show" | "completed") {
    setNotice("");
    if (await submit(() => markAppointment({ id: row.id, status }))) {
      setNotice(`${row.title}: marked ${STATUS_WORDS[status]!.toLowerCase()}.`);
      router.refresh();
    }
  }

  const list = (rows: AppointmentRow[], label: string) => (
    <ul aria-label={label} className="flex flex-col divide-y text-sm">
      {rows.map((row) => (
        <li key={row.id} className="flex flex-col gap-1 py-2 [overflow-wrap:anywhere]">
          <span className="font-medium">{row.title}</span>
          <span className="meta">
            {row.when} · {STATUS_WORDS[row.status] ?? row.status}
          </span>
          {(row.status === "booked" || row.status === "confirmed") && (
            <span className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`Mark no-show: ${row.title}, ${row.when}`} onClick={() => mark(row, "no_show")}>
                Mark no-show
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`Mark completed: ${row.title}, ${row.when}`} onClick={() => mark(row, "completed")}>
                Mark completed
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
      {props.contactId === null ? (
        <p className="meta">Add a contact to this deal to book an appointment.</p>
      ) : (
        <Collapsible flat title="Book an appointment">
          <BookForm {...props} contactId={props.contactId} />
        </Collapsible>
      )}
    </div>
  );
}

function BookForm({ clientId, contactId, opportunityId, timeZone }: { clientId: number; contactId: number; opportunityId: number | null; timeZone: string }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    // The box holds a wall-clock time in the client's zone, as every time on the page is shown.
    const start = wallClockToIso(String(data.get("appointment-start") ?? ""), timeZone);
    const minutes = Number(data.get("appointment-length"));
    const saved = await submit(async () => {
      if (!start) return { ok: false, error: "Check the highlighted fields.", fieldErrors: { starts_at: "Enter a valid date and time" } };
      return createAppointment({
        client_id: clientId,
        contact_id: contactId,
        opportunity_id: opportunityId,
        title: String(data.get("appointment-title") ?? ""),
        starts_at: start,
        ends_at: new Date(Date.parse(start) + minutes * 60_000).toISOString(),
      });
    });
    if (saved) {
      form.reset();
      close();
      router.refresh();
    }
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <TextField label="What it is for" id="appointment-title" autoComplete="off" error={fieldErrors.title} />
      <TextField label={`Starts (${timeZone} time)`} id="appointment-start" type="datetime-local" error={fieldErrors.starts_at} />
      <SelectField label="Length" id="appointment-length" defaultValue="60" error={fieldErrors.ends_at}>
        {LENGTHS.map(([minutes, words]) => (
          <option key={minutes} value={minutes}>
            {words}
          </option>
        ))}
      </SelectField>
      <Button type="submit" disabled={busy} className="w-fit">
        Book
      </Button>
      <FormError id="appointment-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
    </form>
  );
}
