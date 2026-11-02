"use client";

import { Repeat } from "lucide-react";
import { useId } from "react";
import { EVERY_MAX, type Freq, type MonthBy, type PlanVisit, planLine, SERIES_WORDS, type SeriesRule, seriesWords, type Taken, WEEKDAYS } from "@/lib/calendars/series";
import { control } from "@/components/text-field";

// Task R5d-2 (D11): "Repeats every..." (the Book dialog, the appointment panel) and the plan a change shows before it is made. The rule
// is in the business's time, from the first visit's day and time; the database places every visit and checks each one.

export type RepeatState = { on: boolean; freq: Freq; every: number; weekdays: number[]; monthBy: MonthBy; ends: "never" | "until" | "count"; until: string; count: number };
export const REPEAT_START: RepeatState = { on: false, freq: "weekly", every: 1, weekdays: [], monthBy: "day", ends: "never", until: "", count: 6 };
const dayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

/** The rule the actions take, from the fields and the first visit's day (its weekday is always one of a weekly rule's). */
export function ruleOf(r: RepeatState, day: string): SeriesRule & { monthBy: MonthBy | null } {
  const weekdays = r.freq === "weekly" ? [...new Set([dayOf(day), ...r.weekdays])].sort((a, b) => a - b) : null;
  return {
    freq: r.freq, every: clamp(r.every, 1, EVERY_MAX[r.freq]), weekdays, month_by: r.freq === "monthly" ? r.monthBy : null, monthBy: r.freq === "monthly" ? r.monthBy : null,
    until: r.ends === "until" && r.until ? r.until : null, count: r.ends === "count" ? clamp(r.count, 2, 500) : null,
  };
}
/** Fix 1 (M7): "Ends on a day" with no day is no rule (it would make an open-ended series). */
export const repeatProblem = (r: RepeatState): string | null => (r.on && r.ends === "until" && !r.until ? SERIES_WORDS.lastDay : null);
// the number fields keep what is typed (so "10" can be typed); the rule takes it within its limits
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, Math.trunc(n) || min));

const radio = "size-4 shrink-0 accent-primary";
const line = "flex min-h-8 items-center gap-2 text-sm";

export function RepeatFields({ value, onChange, day, time, toggle = true, disabledWhy }: {
  value: RepeatState;
  onChange: (next: RepeatState) => void;
  day: string; // the first visit's local day (YYYY-MM-DD)
  time: string; // its local time (HH:MM), "" before one is chosen
  toggle?: boolean; // false: always on (the panel's own dialog)
  disabledWhy?: string | null; // why it cannot repeat (a deposit)
}) {
  const id = useId();
  const set = (patch: Partial<RepeatState>) => onChange({ ...value, ...patch });
  const on = value.on || !toggle;
  const first = dayOf(day);
  const date = Number(day.slice(8, 10));
  const rule = ruleOf(value, day);
  const words = time ? seriesWords(rule, { day, time }) : null;
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border p-3">
      <legend className="sr-only">{SERIES_WORDS.repeats}</legend>
      {toggle && (
        <label className={line}>
          <input type="checkbox" className={radio} checked={value.on} disabled={!!disabledWhy} aria-describedby={`${id}-hint`} onChange={(e) => set({ on: e.target.checked })} />
          <Repeat aria-hidden="true" className="size-4 text-muted-foreground" />
          <span className="font-medium">{SERIES_WORDS.repeats}</span>
        </label>
      )}
      <p id={`${id}-hint`} className="meta -mt-1">{disabledWhy ?? SERIES_WORDS.repeatsHint}</p>
      {on && !disabledWhy && (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-every`} className="text-sm font-medium">{SERIES_WORDS.every}</label>
              <input
                id={`${id}-every`}
                type="number"
                inputMode="numeric"
                min={1}
                max={EVERY_MAX[value.freq]}
                value={value.every || ""}
                onChange={(e) => set({ every: Math.trunc(Number(e.target.value)) || 0 })}
                className={`w-20 ${control}`}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-unit`} className="sr-only">How often</label>
              <select
                id={`${id}-unit`}
                value={value.freq}
                onChange={(e) => set({ freq: e.target.value as Freq })}
                className={`w-32 ${control}`}
              >
                <option value="daily">{rule.every === 1 ? "day" : "days"}</option>
                <option value="weekly">{rule.every === 1 ? "week" : "weeks"}</option>
                <option value="monthly">{rule.every === 1 ? "month" : "months"}</option>
              </select>
            </div>
          </div>
          {value.freq === "weekly" && (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium">{SERIES_WORDS.on}</legend>
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {WEEKDAYS.map((w, d) => (
                  <label key={w} className={line}>
                    <input
                      type="checkbox"
                      className={radio}
                      checked={d === first || value.weekdays.includes(d)}
                      disabled={d === first}
                      onChange={(e) => set({ weekdays: e.target.checked ? [...value.weekdays, d] : value.weekdays.filter((x) => x !== d) })}
                    />
                    <span>
                      {w.slice(0, 3)}
                      <span className="sr-only">{`${w.slice(3)}${d === first ? ", the first visit's day" : ""}`}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {value.freq === "monthly" && (
            <fieldset className="flex flex-col gap-1">
              <legend className="sr-only">Which day of the month</legend>
              {(["day", "weekday"] as const).map((by) => (
                <label key={by} className={line}>
                  <input type="radio" className={radio} name={`${id}-by`} checked={value.monthBy === by} onChange={() => set({ monthBy: by })} />
                  {by === "day" ? `On day ${date}` : `On the ${["first", "second", "third", "fourth", "last"][Math.floor((date - 1) / 7)]} ${WEEKDAYS[first]}`}
                </label>
              ))}
            </fieldset>
          )}
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm font-medium">{SERIES_WORDS.ends}</legend>
            <label className={line}>
              <input type="radio" className={radio} name={`${id}-ends`} checked={value.ends === "never"} onChange={() => set({ ends: "never" })} />
              {SERIES_WORDS.never}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <label className={line}>
                <input type="radio" className={radio} name={`${id}-ends`} checked={value.ends === "until"} onChange={() => set({ ends: "until" })} />
                {SERIES_WORDS.onDay}
              </label>
              {value.ends === "until" && (
                <input type="date" aria-label={SERIES_WORDS.until} min={day} value={value.until} onChange={(e) => set({ until: e.target.value })} className={`w-44 ${control}`} />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className={line}>
                <input type="radio" className={radio} name={`${id}-ends`} checked={value.ends === "count"} onChange={() => set({ ends: "count" })} />
                {SERIES_WORDS.after}
              </label>
              {value.ends === "count" && (
                <input
                  type="number"
                  inputMode="numeric"
                  aria-label={SERIES_WORDS.count}
                  min={2}
                  max={500}
                  value={value.count || ""}
                  onChange={(e) => set({ count: Math.trunc(Number(e.target.value)) || 0 })}
                  className={`w-24 ${control}`}
                />
              )}
            </div>
          </fieldset>
          {words && <p className="text-sm font-medium" aria-live="polite">{words}</p>}
        </>
      )}
    </fieldset>
  );
}

/** The plan before it is made: every visit whose time is taken (and where it goes), and the choice of what happens to them. */
export function PlanList({ visits, when, action, taken, onTaken, busy, again }: {
  visits: PlanVisit[];
  again: string; // the button that makes it ("Book", "Move", "Repeat it")
  when: (iso: string) => string;
  action: "make" | "move";
  taken: Taken;
  onTaken: (taken: Taken) => void;
  busy: boolean;
}) {
  const id = useId();
  const hit = visits.filter((v) => v.problem || v.moved);
  const beyond = visits.filter((v) => v.beyond && !v.problem).length; // fix 1 (I7)
  const choices = action === "make" ? SERIES_WORDS.takenChoices : SERIES_WORDS.keepChoices;
  return (
    <section aria-labelledby={`${id}-sum`} className="flex flex-col gap-2 rounded-lg border border-[var(--warning)] bg-[var(--warning-soft)] p-3 text-sm">
      <p id={`${id}-sum`} role="status" tabIndex={-1} className="font-medium focus-visible:outline-none">
        {busy ? SERIES_WORDS.checking : hit.length === 0 ? SERIES_WORDS.allFree(visits.length) : SERIES_WORDS.someTaken(hit.length, visits.length, again)}
      </p>
      {hit.length > 0 && (
        <ul className="flex list-disc flex-col gap-1 pl-5 tabular-nums">
          {hit.map((v) => (
            <li key={`${v.index}:${v.wanted}`}>{planLine(v, when, action)}</li>
          ))}
        </ul>
      )}
      {(hit.length > 0 || taken === "nearest") && (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 font-medium">{SERIES_WORDS.taken}</legend>
          {(["skip", "nearest"] as const).map((t) => (
            <label key={t} className={line}>
              <input type="radio" className={radio} name={`${id}-taken`} checked={taken === t} onChange={() => onTaken(t)} />
              {choices[t]}
            </label>
          ))}
        </fieldset>
      )}
      {beyond > 0 && <p className="meta">{SERIES_WORDS.beyond(beyond)}</p>}
      {action === "make" && <p className="meta">{SERIES_WORDS.moreLater}</p>}
    </section>
  );
}
