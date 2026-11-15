"use client";

import { Check, ChevronDown, Plus, UserX } from "lucide-react";
import Link from "next/link";
import type { KeyboardEvent } from "react";
import { Chip, type ChipTone } from "@/components/ui/chip";
import {
  agendaName,
  appointmentName,
  BOARD_WORDS,
  type BoardAppointment,
  cardDetail,
  clock,
  dayLong,
  dayShort,
  drawn,
  type FreeCell,
  freeLabel,
  freeName,
  gridHours,
  lanes,
  offHours,
  shortName,
  STATUS_WORDS,
  tint,
  type Who,
} from "@/lib/calendars/board";
import { swatchOf } from "@/lib/calendars/words";
import { cn } from "cn";

// The Calendar's views (Task R5a-3; the approved mockup design/mocks/r5/calendar-week.html): the Day and Week grid (7 AM to 7 PM or wider,
// an hour 48 px; the business's closed hours shaded; appointments side by side where they overlap; a free time shows "Book 2:00" where the
// pointer or focus is), the Month grid (each day opens the Day view; a day with no free time says why, from the slot engine), and the phone's
// agenda (no sideways scroll). The grids are one tab stop each: the arrow keys move between times and days (Month: days), Enter opens or
// books. Every appointment and free time is named in full: the day, the time, the calendar, the person and the contact, starting with
// the words it shows (fix round 1, M2: WCAG 2.5.3). Every button is at least 24 px tall (M4: WCAG 2.5.8): a short appointment's block
// grows past its end, over the next half hour.

const HOUR_PX = 48;
const MIN_TARGET_PX = 24;

// Arrow keys between the grid's buttons (roving tab stop): up and down within a day by time, left and right to the nearest time of the next
// day that has one. `month`: the days in order, up and down a week.
function arrows(event: KeyboardEvent<HTMLElement>, month = false) {
  if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-col]")];
  const at = items.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  const col = (el: HTMLElement) => Number(el.dataset.col);
  const min = (el: HTMLElement) => Number(el.dataset.min);
  const here = items[at]!;
  let next: HTMLElement | undefined;
  if (month) {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7, Home: -at, End: items.length - 1 - at }[event.key]!;
    next = items[at + step];
  } else if (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "Home" || event.key === "End") {
    const same = items.filter((el) => col(el) === col(here)).sort((a, b) => min(a) - min(b) || items.indexOf(a) - items.indexOf(b));
    const i = same.indexOf(here);
    next = { ArrowDown: same[i + 1], ArrowUp: same[i - 1], Home: same[0], End: same.at(-1) }[event.key];
  } else {
    const dir = event.key === "ArrowRight" ? 1 : -1;
    const cols = [...new Set(items.map(col))].sort((a, b) => a - b);
    const target = dir > 0 ? cols.find((c) => c > col(here)) : cols.findLast((c) => c < col(here));
    if (target !== undefined)
      next = items.filter((el) => col(el) === target).reduce<HTMLElement | undefined>((best, el) => (!best || Math.abs(min(el) - min(here)) < Math.abs(min(best) - min(here)) ? el : best), undefined);
  }
  if (!next) return;
  event.preventDefault();
  here.tabIndex = -1;
  next.tabIndex = 0;
  next.focus();
}

const blockTone = (a: BoardAppointment, nowIso: string) => (a.status === "no_show" ? "noshow" : a.status === "completed" || a.endsAt <= nowIso ? "done" : "up");

/** The Day (one column) and Week grid. */
export function TimeGrid({ days, today, appointments, cells, hours, timeZone, tzShort, nowIso, nowMin, who, dayWords, selected, onOpen, onBook }: {
  days: string[];
  today: string;
  appointments: BoardAppointment[];
  cells: FreeCell[];
  hours: { weekday: number; opens: string; closes: string }[];
  timeZone: string;
  tzShort: string;
  nowIso: string;
  nowMin: number;
  who: Who;
  dayWords: Record<string, string>;
  selected: number | null;
  onOpen: (id: number) => void;
  onBook: (cell: FreeCell) => void;
}) {
  const span = gridHours(appointments, cells, hours);
  const top = (min: number) => ((min - span.start * 60) / 60) * HOUR_PX;
  const height = (span.end - span.start) * HOUR_PX;
  // the first tab stop: today's first time, else the first one shown
  const items = days.flatMap((d, i) => [...appointments.filter((a) => a.day === d).map((a) => ({ key: `a${a.id}`, i, min: a.startMin })), ...cells.filter((c) => c.day === d).map((c) => ({ key: `f${c.day}${c.min}`, i, min: c.min }))]);
  const todayIndex = days.indexOf(today);
  const first = (items.filter((x) => x.i === todayIndex).sort((a, b) => a.min - b.min)[0] ?? items.sort((a, b) => a.i - b.i || a.min - b.min)[0])?.key;
  const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
  const columns = `3.5rem repeat(${days.length}, minmax(0, 1fr))`;

  return (
    <div className="max-md:hidden">
      <div aria-hidden="true" className="sticky top-16 z-[6] grid border-b bg-card" style={{ gridTemplateColumns: columns }}>
        <div className="flex items-end justify-end pr-2 pb-2 text-[0.6875rem] text-muted-foreground">{tzShort}</div>
        {days.map((d) => {
          const isToday = d === today;
          const closed = offHours(hours, weekday(d), span.start * 60, span.end * 60).closed;
          return (
            <div key={d} className="flex flex-col items-center gap-0.5 border-l px-1 py-2">
              <span className={cn("text-xs font-medium text-muted-foreground", isToday && "font-semibold text-foreground")}>{dayShort(d).slice(0, 3)}</span>
              <span className={cn("flex size-8 items-center justify-center rounded-full text-[1.0625rem] font-semibold tabular-nums", isToday && "bg-primary text-primary-foreground", closed && !isToday && "font-medium text-muted-foreground")}>
                {Number(d.slice(8))}
              </span>
            </div>
          );
        })}
      </div>
      <p id="grid-hint" className="sr-only">
        {BOARD_WORDS.gridHint}
      </p>
      <div role="group" aria-label="Times and appointments" aria-describedby="grid-hint" onKeyDown={(e) => arrows(e)} className="grid pt-2.5 pb-3" style={{ gridTemplateColumns: columns }}>
        <div aria-hidden="true" className="relative" style={{ height }}>
          {Array.from({ length: span.end - span.start }, (_, h) => (
            <span key={h} className="absolute right-2 -translate-y-1/2 text-[0.6875rem] leading-none whitespace-nowrap text-muted-foreground tabular-nums" style={{ top: h * HOUR_PX }}>
              {clockHour(span.start + h)}
            </span>
          ))}
        </div>
        {days.map((d, i) => {
          const off = offHours(hours, weekday(d), span.start * 60, span.end * 60);
          const placed = lanes(drawn(appointments.filter((a) => a.day === d))); // by the size each is drawn (m2)
          return (
            <section
              key={d}
              aria-label={`${dayWords[d] ?? dayLong(d)}${d === today ? ", today" : ""}${off.closed ? ": closed" : ""}`}
              className="relative border-b border-l bg-[linear-gradient(var(--border)_1px,transparent_1px)]"
              style={{ height, backgroundSize: `100% ${HOUR_PX}px` }}
            >
              {off.blocks.map((b) => (
                <div
                  key={b.from}
                  aria-hidden="true"
                  className={cn("absolute inset-x-0 bg-[repeating-linear-gradient(135deg,transparent_0_5px,color-mix(in_oklch,var(--border)_70%,transparent)_5px_6px)] bg-muted/70", off.closed && "flex justify-center pt-5")}
                  style={{ top: top(b.from), height: top(b.to) - top(b.from) }}
                >
                  {off.closed && <span className="inline-flex h-6 items-center rounded-full border bg-card px-2.5 text-xs font-medium text-muted-foreground">{BOARD_WORDS.closed}</span>}
                </div>
              ))}
              <ol>
                {placed.map((a) => {
                  const tone = blockTone(a, nowIso);
                  const h = top(a.endMin) - top(a.startMin);
                  return (
                    <li key={a.id} className={cn("absolute", selected === a.id ? "z-[3]" : "z-[1]")} style={{ top: top(a.startMin) + 1, height: Math.max(h - 2, MIN_TARGET_PX), left: `calc(${(a.lane / a.lanes) * 100}% + 3px)`, width: `calc(${100 / a.lanes}% - 8px)` }}>
                      <button
                        type="button"
                        data-col={i}
                        data-min={a.startMin}
                        tabIndex={`a${a.id}` === first ? 0 : -1}
                        aria-label={appointmentName(a)}
                        aria-pressed={selected === a.id}
                        onClick={() => onOpen(a.id)}
                        className={cn(
                          "flex size-full flex-col items-start overflow-hidden rounded-md border px-1.5 py-0.5 text-left text-xs leading-[0.9375rem] transition-shadow hover:shadow-sm",
                          tone === "noshow" && "border-dashed !border-destructive !bg-card !text-foreground",
                          selected === a.id && "shadow-[0_0_0_2px_var(--card),0_0_0_4px_var(--primary)]",
                        )}
                        style={a.calendar ? tint(a.calendar.color, tone !== "up") : { background: "var(--card)", borderColor: "var(--border)" }}
                      >
                        <b aria-hidden="true" className="max-w-full truncate font-semibold">{a.contact?.name ?? a.title}</b>
                        {tone === "noshow" ? (
                          <span aria-hidden="true" className="inline-flex items-center gap-1 font-semibold whitespace-nowrap text-destructive">
                            <UserX className="size-3.5" />
                            {a.statusName}
                          </span>
                        ) : (
                          // UI-1 (EN858): the time and the service, never the person's email
                          <span aria-hidden="true" className="max-w-full truncate tabular-nums">{[clock(a.startsAt, timeZone).replace(/ [AP]M$/, ""), cardDetail(a)].filter(Boolean).join(" · ")}</span>
                        )}
                        {a.payment?.chip && h >= 40 && (
                          <span aria-hidden="true" className="max-w-full truncate font-medium">{a.payment.chip}</span>
                        )}
                        {a.status === "confirmed" && h >= 54 && (
                          <span aria-hidden="true" className="mt-auto inline-flex items-center gap-1 font-medium">
                            <Check className="size-3.5" />
                            {a.statusName}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ol>
              {cells
                .filter((c) => c.day === d)
                .map((c) => (
                  <button
                    key={c.min}
                    type="button"
                    data-col={i}
                    data-min={c.min}
                    tabIndex={`f${c.day}${c.min}` === first ? 0 : -1}
                    aria-label={freeName(c, timeZone, who)}
                    onClick={() => onBook(c)}
                    className="absolute inset-x-[3px] z-[2] flex items-center justify-center gap-1 rounded-md border-[1.5px] border-dashed border-brand bg-brand-soft text-xs font-semibold text-brand-strong opacity-0 transition-opacity hover:opacity-100 focus-visible:opacity-100"
                    style={{ top: top(c.min), height: Math.max((30 / 60) * HOUR_PX, MIN_TARGET_PX) }}
                  >
                    <Plus aria-hidden="true" className="size-3.5" />
                    {freeLabel(c, timeZone)}
                  </button>
                ))}
              {d === today && nowMin >= span.start * 60 && nowMin <= span.end * 60 && (
                <div role="img" aria-label={`Now, ${clock(nowIso, timeZone)}`} className="pointer-events-none absolute inset-x-0 z-[4] h-0.5 bg-brand before:absolute before:-top-[3px] before:-left-1 before:size-2 before:rounded-full before:bg-brand" style={{ top: top(nowMin) }} />
              )}
            </section>
          );
        })}
      </div>
      <Legend />
    </div>
  );
}

const clockHour = (h: number) => (h === 0 || h === 24 ? "12 AM" : h === 12 ? "12 PM" : h < 12 ? `${h} AM` : `${h - 12} PM`);

function Legend() {
  const swatch = "inline-block h-3 w-5 rounded-[3px] border";
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t px-4 py-3 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <i aria-hidden="true" className={swatch} style={tint("blue")} />
        {BOARD_WORDS.legendUp}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <i aria-hidden="true" className={swatch} style={tint("blue", true)} />
        {BOARD_WORDS.legendDone}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <i aria-hidden="true" className={cn(swatch, "border-dashed border-destructive bg-card")} />
        {BOARD_WORDS.legendNoShow}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <i aria-hidden="true" className={cn(swatch, "bg-muted bg-[repeating-linear-gradient(135deg,transparent_0_3px,var(--border)_3px_4px)]")} />
        {BOARD_WORDS.legendClosed}
      </span>
      <span className="ml-auto">{BOARD_WORDS.legendColor}</span>
    </div>
  );
}

/** The Month grid: every day of the weeks shown; a day opens the Day view. */
export function MonthGrid({ days, month, today, appointments, emptyDays, dayHref, timeZone }: {
  days: string[];
  month: string; // "2026-10"
  today: string;
  appointments: BoardAppointment[];
  emptyDays: Record<string, string>;
  dayHref: (day: string) => string;
  timeZone: string;
}) {
  const first = days.includes(today) ? today : (days.find((d) => d.startsWith(month)) ?? days[0]);
  return (
    <div className="max-md:hidden">
      <p id="month-hint" className="sr-only">
        {BOARD_WORDS.monthHint}
      </p>
      <div aria-hidden="true" className="grid grid-cols-7 border-b bg-card">
        {days.slice(0, 7).map((d) => (
          <div key={d} className="border-l px-2 py-2 text-xs font-medium text-muted-foreground first:border-l-0">
            {dayShort(d).slice(0, 3)}
          </div>
        ))}
      </div>
      <div role="group" aria-label="Days" aria-describedby="month-hint" onKeyDown={(e) => arrows(e, true)} className="grid grid-cols-7">
        {days.map((d, i) => {
          const mine = appointments.filter((a) => a.day === d);
          const why = emptyDays[d];
          const outside = !d.startsWith(month);
          return (
            <div key={d} className={cn("relative flex min-h-28 flex-col gap-1 border-b border-l p-1.5 [&:nth-child(7n+1)]:border-l-0", outside && "bg-muted/40")}>
              <Link
                href={dayHref(d)}
                scroll={false}
                data-col={i}
                data-min={0}
                tabIndex={d === first ? 0 : -1}
                aria-label={`${dayLong(d)}${d === today ? ", today" : ""}: ${mine.length === 1 ? "1 appointment" : `${mine.length} appointments`}${why ? `. ${why}` : ""}`}
                className="absolute inset-0 rounded-none focus-visible:outline-offset-[-2px]"
              />
              <span aria-hidden="true" className={cn("flex size-7 items-center justify-center self-start rounded-full text-sm font-semibold tabular-nums", d === today && "bg-primary text-primary-foreground", outside && "font-normal text-muted-foreground")}>
                {Number(d.slice(8))}
              </span>
              <ul aria-hidden="true" className="pointer-events-none flex min-w-0 flex-col gap-0.5">
                {mine.slice(0, 3).map((a) => (
                  <li key={a.id} className="truncate rounded border px-1 text-[0.6875rem] leading-4" style={a.calendar ? tint(a.calendar.color, a.status === "completed") : undefined}>
                    {`${clock(a.startsAt, timeZone).replace(/ [AP]M$/, "")} ${shortName(a.contact?.name ?? a.title)}`}
                  </li>
                ))}
                {mine.length > 3 && <li className="text-[0.6875rem] leading-4 text-muted-foreground">{`${mine.length - 3} more`}</li>}
              </ul>
              {why && <p aria-hidden="true" className="pointer-events-none mt-auto text-[0.6875rem] leading-4 text-muted-foreground">{why}</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const TONES: Record<string, ChipTone> = { booked: "info", confirmed: "success", completed: "neutral", no_show: "danger", cancelled: "neutral" };
// Task R5d-4: the client's own status with its swatch (decorative: the words say which), else the system status in the client's words
export const statusChip = (a: Pick<BoardAppointment, "status" | "statusName" | "customStatus">) =>
  a.customStatus ? (
    <Chip tone="neutral" className="max-w-full">
      <span aria-hidden="true" className="size-2 shrink-0 rounded-[2px]" style={{ background: swatchOf(a.customStatus.color) }} />
      <span className="truncate">{a.statusName}</span>
    </Chip>
  ) : (
    <Chip tone={TONES[a.status] ?? "neutral"}>{a.status === "completed" && a.statusName === STATUS_WORDS.completed ? "Done" : a.statusName}</Chip>
  );

/** The phone's agenda: the days shown, each with its appointments; the days before today fold under "Earlier". */
export function Agenda({ days, today, appointments, hours, nowIso, timeZone, foldLabel, onOpen, selected, everyDay }: {
  days: string[];
  today: string;
  appointments: BoardAppointment[];
  hours: { weekday: number; opens: string; closes: string }[];
  nowIso: string;
  timeZone: string;
  foldLabel: string;
  onOpen: (id: number) => void;
  selected: number | null;
  everyDay: boolean; // a day or week: every day, even with none; a month: only the days with appointments
}) {
  const shown = days.filter((d) => everyDay || appointments.some((a) => a.day === d));
  const past = days.includes(today) ? shown.filter((d) => d < today) : [];
  const later = shown.filter((d) => !past.includes(d));
  const closed = (d: string) => offHours(hours, new Date(`${d}T00:00:00Z`).getUTCDay(), 0, 1440).closed;
  const day = (d: string) => {
    const mine = appointments.filter((a) => a.day === d);
    const upNext = d === today ? mine.findIndex((a) => a.startsAt > nowIso) : -1;
    return (
      <section key={d} aria-labelledby={`ag-${d}`}>
        <h3 id={`ag-${d}`} className="mb-2 flex items-center gap-2 font-heading text-[1.0625rem] leading-6 font-semibold">
          {dayShort(d)}
          {d === today && <Chip tone="brand">Today</Chip>}
        </h3>
        {mine.length === 0 ? (
          <p className="rounded-lg border p-3 text-[0.8125rem] text-muted-foreground">{closed(d) ? BOARD_WORDS.closed : BOARD_WORDS.noneDay}</p>
        ) : (
          <ul className="divide-y overflow-hidden rounded-lg border">
            {mine.map((a, i) => (
              <li key={a.id}>
                {i === upNext && (
                  <p className="flex items-center gap-2 bg-brand-soft px-3 py-1.5 text-xs font-bold text-brand-strong after:h-0.5 after:flex-1 after:rounded after:bg-brand">{`Now · ${clock(nowIso, timeZone)}`}</p>
                )}
                <button
                  type="button"
                  aria-label={agendaName(a, timeZone)}
                  aria-current={selected === a.id || undefined}
                  onClick={() => onOpen(a.id)}
                  className="grid min-h-15 w-full grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-3 p-3 text-left hover:bg-accent aria-[current]:bg-secondary"
                >
                  <span aria-hidden="true" className="flex flex-col text-[0.8125rem] leading-[1.125rem] font-semibold tabular-nums">
                    {clock(a.startsAt, timeZone)}
                    <small className="text-xs font-normal text-muted-foreground">{`${a.minutes} min`}</small>
                  </span>
                  <span aria-hidden="true" className="min-w-0">
                    <b className="block truncate font-semibold">{a.contact?.name ?? a.title}</b>
                    <span className="meta flex min-w-0 items-center gap-1.5">
                      {a.calendar && <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: tint(a.calendar.color)["--c-sw"] }} />}
                      <span className="truncate">{[a.calendar?.name ?? BOARD_WORDS.noCalendar, cardDetail(a)].filter(Boolean).join(" · ")}</span>
                    </span>
                  </span>
                  <span aria-hidden="true" className="flex flex-col items-end gap-1">
                    {statusChip(a)}
                    {a.payment?.chip && <Chip tone={a.payment.chip === "Pending payment" || a.payment.chip === "Refund failed" ? "warning" : "neutral"}>{a.payment.chip}</Chip>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  };
  return (
    <div className="flex flex-col gap-5 p-4 md:hidden">
      {later.map(day)}
      {later.length === 0 && past.length === 0 && <p className="meta">{BOARD_WORDS.noneRange}</p>}
      {past.length > 0 && (
        <details className="group border-t pt-4">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-semibold [&::-webkit-details-marker]:hidden">
            {foldLabel}
            <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open:rotate-180" />
            <span className="meta ml-auto font-normal">{`${dayShort(past[0]!).slice(0, 3)} – ${dayShort(past.at(-1)!).slice(0, 3)} · ${appointments.filter((a) => past.includes(a.day)).length}`}</span>
          </summary>
          <div className="mt-3 flex flex-col gap-5">{past.map(day)}</div>
        </details>
      )}
    </div>
  );
}
