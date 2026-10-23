"use client";

import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, control } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveBusinessHours } from "@/lib/actions/ai-replies";

// Task R4c-2 (EN339): a client's business hours, Monday first. Each day is Closed, or Open with up to 3 ranges (native time inputs). Owners
// and admins save the week; everyone else reads it. Auto-pilot replies only inside these hours, closed days counted as closed.

type Range = { opens: string; closes: string };
export type HoursRow = { weekday: number; opens: string; closes: string };
const DAYS = [
  [1, "Monday"],
  [2, "Tuesday"],
  [3, "Wednesday"],
  [4, "Thursday"],
  [5, "Friday"],
  [6, "Saturday"],
  [0, "Sunday"],
] as const;
const MAX_RANGES = 3;
const DEFAULT: Range = { opens: "09:00", closes: "17:00" };

export type Week = Record<number, Range[]>;
/** The week from the database's rows (each day's ranges in order); `flatWeek` gives them back, Monday first, as the actions take them. */
export const weekOf = (rows: HoursRow[]): Week =>
  Object.fromEntries(DAYS.map(([day]) => [day, rows.filter((h) => h.weekday === day).map((h) => ({ opens: h.opens.slice(0, 5), closes: h.closes.slice(0, 5) })).sort((a, b) => a.opens.localeCompare(b.opens))]));
export const flatWeek = (week: Week): HoursRow[] => DAYS.flatMap(([day]) => week[day]!.map((range) => ({ weekday: day, ...range })));

export function BusinessHoursForm({ clientId, hours, admin }: { clientId: number; hours: HoursRow[]; admin: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const [week, setWeek] = useState<Week>(() => weekOf(hours));

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((await submit(() => saveBusinessHours({ clientId, hours: flatWeek(week) }))) === null) return;
    setStatus("Saved.");
    router.refresh();
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate aria-labelledby="hours-title" className="flex flex-col gap-4">
      <WeekRanges
        week={week}
        onChange={(next) => {
          setStatus("");
          setWeek(next);
        }}
        editable={admin}
        fieldErrors={fieldErrors}
        field="hours"
      />
      <FormError id="hours-error" message={fieldErrors.hours ?? (error && Object.keys(fieldErrors).length === 0 ? error : null)} />
      {admin && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={busy}>Save hours</Button>
          <p role="status" className="meta min-h-5">{status}</p>
        </div>
      )}
    </form>
  );
}

// The week grid (Task R5a-2: shared by Business hours and the calendars' schedules): each weekday Closed, or Open with up to 3 ranges in
// labelled native time inputs. `field`: the action's name for the list, so a range's errors ("<field>.<n>.closes") show beside it, and the
// inputs' ids ("<field>-<n>-opens") stay unique on the page.
export function WeekRanges({ week, onChange, editable, fieldErrors, field }: { week: Week; onChange: (week: Week) => void; editable: boolean; fieldErrors: Record<string, string>; field: string }) {
  // each range's place in the flat list the action takes, Monday first
  const indexOf = (day: number, i: number) => DAYS.slice(0, DAYS.findIndex(([d]) => d === day)).reduce((n, [d]) => n + week[d]!.length, 0) + i;
  const change = (day: number, ranges: Range[]) => onChange({ ...week, [day]: ranges });
  return (
    <ul className="flex flex-col">
      {DAYS.map(([day, name]) => {
        const ranges = week[day]!;
        const open = ranges.length > 0;
        return (
          <li key={day} className="grid gap-x-4 gap-y-2 border-t py-3 first:border-t-0 sm:grid-cols-[7.5rem_6rem_minmax(0,1fr)] sm:items-start">
            <span className="font-medium sm:pt-2" aria-hidden="true">{name}</span>
            <label className="flex items-center gap-2 text-sm sm:pt-2">
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-primary"
                checked={open}
                disabled={!editable}
                onChange={(e) => change(day, e.target.checked ? [DEFAULT] : [])}
              />
              <span className="sr-only">{name}: </span>
              Open
            </label>
            <div className="flex min-w-0 flex-col gap-2">
              {!open && <span className="meta sm:pt-2">Closed all day</span>}
              {ranges.map((range, i) => {
                const n = indexOf(day, i);
                const problem = fieldErrors[`${field}.${n}.closes`] ?? fieldErrors[`${field}.${n}.opens`] ?? null;
                const errorId = `${field}-${n}-error`;
                return (
                  <div key={i} className="flex flex-col gap-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <label className="sr-only" htmlFor={`${field}-${n}-opens`}>{`${name} opens${i ? ` (hours ${i + 1})` : ""}`}</label>
                      <input
                        id={`${field}-${n}-opens`}
                        type="time"
                        required
                        disabled={!editable}
                        value={range.opens}
                        aria-invalid={fieldErrors[`${field}.${n}.opens`] ? true : undefined}
                        aria-describedby={problem ? errorId : undefined}
                        onChange={(e) => change(day, ranges.map((r, j) => (j === i ? { ...r, opens: e.target.value } : r)))}
                        className={`h-9 min-w-0 flex-1 sm:w-32 sm:flex-none ${control}`}
                      />
                      <span className="meta" aria-hidden="true">to</span>
                      <label className="sr-only" htmlFor={`${field}-${n}-closes`}>{`${name} closes${i ? ` (hours ${i + 1})` : ""}`}</label>
                      <input
                        id={`${field}-${n}-closes`}
                        type="time"
                        required
                        disabled={!editable}
                        value={range.closes}
                        aria-invalid={fieldErrors[`${field}.${n}.closes`] ? true : undefined}
                        aria-describedby={problem ? errorId : undefined}
                        onChange={(e) => change(day, ranges.map((r, j) => (j === i ? { ...r, closes: e.target.value } : r)))}
                        className={`h-9 min-w-0 flex-1 sm:w-32 sm:flex-none ${control}`}
                      />
                      {editable && i > 0 && (
                        <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${name}'s hours ${i + 1}`} onClick={() => change(day, ranges.filter((_, j) => j !== i))}>
                          <X aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                    <FormError id={errorId} message={problem} />
                  </div>
                );
              })}
              {editable && open && ranges.length < MAX_RANGES && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-fit"
                  aria-label={`Add hours on ${name}`}
                  onClick={() => change(day, [...ranges, { opens: ranges.at(-1)!.closes < "23:00" ? ranges.at(-1)!.closes : "12:00", closes: "23:59" }])}
                >
                  <Plus aria-hidden="true" />
                  Add hours
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
