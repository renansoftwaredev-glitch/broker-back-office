"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useRef, useState } from "react";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { RowMenu } from "@/components/ui/row-menu";
import { useSubmit } from "@/components/use-submit";
import { deleteClosedDay, saveClosedDay } from "@/lib/actions/connections";

// A client's closed days (engine Task 15): the list for everyone, and for owners and admins a form (Label, From, To, Repeat every year) and
// Delete in each row's ⋮ (Task 98-4). Christmas every year is three fields and Save: To may stay empty for one day.

export type ClosedDayRow = { id: number; label: string; starts_on: string; ends_on: string; repeats_yearly: boolean };

// A calendar day ("2026-12-25") as "Dec 25, 2026", or "Dec 25" for a day that comes every year. A date column, so read in UTC.
const day = (iso: string, yearly: boolean) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(yearly ? {} : { year: "numeric" }), timeZone: "UTC" }).format(new Date(iso));
export const datesOf = (r: ClosedDayRow) =>
  r.starts_on === r.ends_on ? day(r.starts_on, r.repeats_yearly) : `${day(r.starts_on, r.repeats_yearly)} to ${day(r.ends_on, r.repeats_yearly)}`;

export function ClosedDays({ clientId, days, admin }: { clientId: number; days: ClosedDayRow[]; admin: boolean }) {
  const [status, setStatus] = useState("");
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="closed-list-title" className="card flex min-w-0 flex-col gap-3 p-5">
        <h2 id="closed-list-title" tabIndex={-1} className="section-title outline-none">Closed days</h2>
        {days.length === 0 ? (
          <p className="meta">No closed days yet.</p>
        ) : (
          <div className="-mx-2 overflow-x-auto [&_.data-table_:is(th,td)]:px-2">
            <table className="data-table">
              <caption className="sr-only">Closed days</caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Dates</th>
                  <th scope="col">Repeats</th>
                  {admin && <th scope="col"><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {days.map((r) => (
                  <tr key={r.id}>
                    <th scope="row" className="[overflow-wrap:anywhere]">{r.label}</th>
                    <td className="whitespace-nowrap">{datesOf(r)}</td>
                    <td>{r.repeats_yearly ? "Every year" : "Once"}</td>
                    {admin && (
                      <td>
                        <DeleteDay
                          row={r}
                          onDeleted={() => {
                            setStatus(`Deleted ${r.label}.`);
                            document.getElementById("closed-list-title")?.focus(); // its row, and the button that had focus, are gone
                          }}
                        />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p role="status" className="min-h-5 text-sm">{status}</p>
      </section>
      {admin && (
        <section aria-labelledby="closed-add-title" className="card flex min-w-0 flex-col gap-3 p-5">
          <h2 id="closed-add-title" className="section-title">Add a closed day</h2>
          <AddDay clientId={clientId} onAdded={setStatus} />
        </section>
      )}
    </div>
  );
}

function AddDay({ clientId, onAdded }: { clientId: number; onAdded: (message: string) => void }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? "");
    onAdded("");
    const saved = await submit(() =>
      saveClosedDay({ client_id: clientId, label: text("label"), starts_on: text("starts_on"), ends_on: text("ends_on"), repeats_yearly: data.get("repeats_yearly") === "on" }),
    );
    if (!saved) return;
    form.reset();
    onAdded(`Added ${text("label").trim()}.`);
    router.refresh();
  }

  const field = (name: string) => ({ id: name, error: fieldErrors[name] ?? null });
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Label" autoComplete="off" maxLength={80} {...field("label")} hint="Like Christmas" />
        <TextField label="From" type="date" {...field("starts_on")} />
        <TextField label="To" type="date" {...field("ends_on")} hint="Leave empty for one day" />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="repeats_yearly" className="size-4 shrink-0 accent-primary" />
        Repeat every year
      </label>
      <FormError id="closed-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>Save</Button>
      </div>
    </form>
  );
}

// Task 98-4 (audit S5): Delete waits in the row's ⋮, so no Delete sits in a list row; a refusal shows beside it.
function DeleteDay({ row, onDeleted }: { row: ClosedDayRow; onDeleted: () => void }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { busy, error, submit } = useSubmit();
  // Fix round 1 (M5): it asks first, like every other destructive ⋮ item. The dialog remembers ⋮ (RowMenu's `opens`), so Cancel, Escape or
  // a refusal read and closed give focus back to ⋮; after a delete the row is gone and the list's heading takes focus (onDeleted).
  async function onDelete() {
    if (!(await submit(() => deleteClosedDay({ id: row.id })))) return;
    dialog.current?.close();
    onDeleted();
    router.refresh();
  }
  return (
    <div className="flex items-center justify-end">
      <RowMenu label={`More actions for ${row.label}`} items={[{ label: "Delete closed day", destructive: true, opens: true, run: () => dialog.current?.showModal() }]} />
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border bg-popover p-6 text-left text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
      >
        <h2 id={titleId} className="section-title [overflow-wrap:anywhere]">Delete {row.label}?</h2>
        <p className="mt-2 text-sm">{`${datesOf(row)} stops being a closed day for this client.`}</p>
        <div className="mt-2">
          <FormError id={`closed-${row.id}-error`} message={error} />
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={onDelete}>
            Delete closed day
          </Button>
        </div>
      </dialog>
    </div>
  );
}
