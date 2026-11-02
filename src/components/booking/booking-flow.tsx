"use client";

import { CalendarDays, CalendarPlus, Check, ChevronLeft, ChevronRight, CircleCheck, Clock, Globe, Info, LockKeyhole, Mail, MapPin, Phone, Receipt } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { bookTime, moveTime, startedBooking } from "@/lib/booking/actions";
import {
  type BookAnswer, bookingEvent, type BookingQuestion, BOOKING_WORDS, CALENDAR_APPS, changePaths, type ConsentWords, dayName, googleCalendarUrl, groupTimes, icsText,
  isZone, meetingLink, minutesWords, MONTH_TITLE, monthWeeks, PAY_WORDS, payNowWords, placeWords, priceAmount, priceWords, REFUND_RULE, spanTimes, videoWords, whenWords, ZONES, zoneLabel, zoneTitle,
} from "@/lib/booking/words";
import { clock, dayLong, dayShort } from "@/lib/calendars/board";
import { SERIES_WORDS, seriesWords } from "@/lib/calendars/series";
import { formatPhone, normalizePhone } from "@/lib/contacts/phone";
import { addDays, localDate } from "@/lib/time";
import { cn } from "cn";

// The public booking page's three steps (Task R5b-2, the approved mockup): 1 pick a day (a month of buttons, arrow keys move between days)
// and a time in the visitor's zone; 2 the details, the calendar's questions and the two unticked consent boxes; 3 "You're booked". One step
// shows at a time, its heading takes focus, and a status line says what changed. A valid phone or email, once its field is left, saves a
// "Started a booking" lead (debounced, when the calendar keeps them). The page never shows or fills in anything about a known contact.
// Task R5b-3: the booked step adds "Add to calendar" (Google Calendar's link and a calendar file) and the booking's reschedule and cancel
// links as the calendar allows; with `change` (a reschedule link's page) the same steps move a booking: pick a new time, check it, moved.

type Service = {
  name: string; description: string | null; durationMin: number; priceCents: number | null; locationKind: string; locationText: string | null;
  business: string; phone: string | null; questions: BookingQuestion[]; startedLeads: boolean; confirmNewBookers: boolean;
  allowCancel: boolean; allowReschedule: boolean; changeHours: number;
  outreach?: boolean; // Task R6d-2: a prospecting run's calendar: a video meeting, or they call us
  depositCents?: number | null; // Task R5d-1: due now to hold the time (the pay page takes it next)
  payReady?: boolean; // Task R5d-1: false while the business's provider cannot take it (the page says to call, and books nothing)
  repeat?: boolean; // Task R5d-2: the calendar lets bookers repeat a visit
};
// Task R5d-2: the page's repeat choices [A]: every week, 2 or 4 weeks, or every month; 2 to 12 visits
const REPEATS = { none: null, w1: { freq: "weekly", every: 1 }, w2: { freq: "weekly", every: 2 }, w4: { freq: "weekly", every: 4 }, m1: { freq: "monthly", every: 1 } } as const;
type RepeatKey = keyof typeof REPEATS;
const REPEAT_LABELS: Record<RepeatKey, string> = { none: SERIES_WORDS.pageNoRepeat, w1: "Every week", w2: "Every 2 weeks", w4: "Every 4 weeks", m1: "Every month" };
type Change = { token: string; startsAt: string; endsAt: string; cancelHref: string | null };
type Props = {
  link: { client: string; calendar: string; once?: string };
  service: Service;
  month: string;
  prevMonth: string | null;
  nextMonth: string | null;
  zone: string;
  zoneAsked: boolean;
  times: { days: Record<string, string[]>; reasons: Record<string, string> };
  today: string;
  stamp: string;
  consent: ConsentWords;
  change?: Change; // Task R5b-3: a reschedule link's booking
};
type Step = "pick" | "details" | "booked";
type Booked = Extract<BookAnswer, { ok: true }>["booked"];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const input = "h-11 w-full rounded-md border border-input bg-card px-3 text-base placeholder:text-muted-foreground aria-invalid:border-destructive";

// Fix round 1 (I2): a new month or zone is new props, never a re-mount, so keyboard focus stays where it was: on the month arrow used, or on
// "change" once the zone chosen is applied (with its button or Enter, never on each arrow key a closed select passes through).
export function BookingFlow({ link, service, month, prevMonth, nextMonth, zone, zoneAsked, times, today, stamp, consent, change }: Props) {
  const router = useRouter();
  const openDays = useMemo(() => Object.keys(times.days).sort(), [times.days]);
  const [step, setStep] = useState<Step>("pick");
  const [pickedDay, setDay] = useState<string | null>(openDays[0] ?? null); // read through `day` below
  const [focusedDay, setFocusDay] = useState<string>(openDays[0] ?? `${month}-01`); // read through `focusDay` below
  const [slot, setSlot] = useState<string | null>(null);
  const [taken, setTaken] = useState<string[] | null>(null);
  const [gone, setGone] = useState<string[]>([]); // times found taken since the page loaded: no longer offered
  const [said, setSaid] = useState("");
  const [zoneOpen, setZoneOpen] = useState(false);
  const [zoneChoice, setZoneChoice] = useState(zone);
  // a new month or zone is a new page of times: no day, time or taken-times notice carries over (state set from the new props, React's
  // "adjusting state when a prop changes")
  const [shownKey, setShownKey] = useState(`${month}|${zone}`);
  if (shownKey !== `${month}|${zone}`) {
    setShownKey(`${month}|${zone}`);
    setDay(openDays[0] ?? null);
    setFocusDay(openDays[0] ?? `${month}-01`);
    setSlot(null);
    setTaken(null);
    setZoneChoice(zone);
    // Task R5c-1 (found by its e2e): the visitor's zone can arrive after they chose a time; the details step has no time then, so back to
    // the times (never past the booked step)
    setStep((now) => (now === "booked" ? now : "pick"));
  }
  const [form, setForm] = useState({ name: "", phone: "", email: "", address: "", notes: "", reminders: false, offers: false, trap: "" });
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [booked, setBooked] = useState<Booked | null>(null);
  const [repeat, setRepeat] = useState<{ key: RepeatKey; count: number }>({ key: "none", count: 6 });
  const [pending, start] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);
  const grid = useRef<HTMLTableElement>(null);
  const leadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const leadSent = useRef("");
  const shownStep = useRef<Step>("pick");
  const focusAfter = useRef<"zone" | "prev" | "next" | null>(null);
  const prevButton = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  const monthTitle = useRef<HTMLHeadingElement>(null);

  const go = (params: { month?: string; tz?: string }, replace = false) => {
    const q = new URLSearchParams({ month: params.month ?? month, tz: params.tz ?? zone });
    (replace ? router.replace : router.push)(`?${q}`, { scroll: false });
  };
  // the visitor's own zone, once, when the address names none
  useEffect(() => {
    if (zoneAsked) return;
    const mine = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isZone(mine) && mine !== zone) go({ tz: mine }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // a new step's heading takes focus (not on the first load)
  useEffect(() => {
    if (shownStep.current !== step) heading.current?.focus();
    shownStep.current = step;
  }, [step]);
  useEffect(() => () => clearTimeout(leadTimer.current), []);
  // the new month or zone has come: focus back on the control used (the other arrow, or the month's title, when that one is now off)
  useEffect(() => {
    const target = focusAfter.current;
    focusAfter.current = null;
    if (target === "zone") changeButton.current?.focus();
    else if (target) [target === "prev" ? prevButton.current : nextButton.current, target === "prev" ? nextButton.current : prevButton.current, monthTitle.current].find((el) => el && !(el as HTMLButtonElement).disabled)?.focus();
  }, [month, zone]);
  const toMonth = (to: string | null, which: "prev" | "next") => {
    if (!to) return;
    focusAfter.current = which;
    go({ month: to });
  };
  const applyZone = () => {
    setZoneOpen(false);
    // fix round 2 (n3): "change" takes focus as soon as it is back (the select and the button unmount), so focus never falls to the body
    // while the new times load; the effect above focuses it again once they have come
    requestAnimationFrame(() => changeButton.current?.focus());
    if (!isZone(zoneChoice) || zoneChoice === zone) return;
    focusAfter.current = "zone";
    setSaid(`Times shown in ${zoneTitle(zoneChoice)}.`);
    go({ tz: zoneChoice });
  };

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const choose = (start: string) => {
    setSlot(start);
    setTaken(null);
    setProblem(null);
    setStep("details");
    setSaid(`${whenWords(start, zone)} chosen. ${change ? BOOKING_WORDS.confirmMove : BOOKING_WORDS.details}.`);
  };

  // ------------------------------------------------------------ the month's keys (WAI-ARIA date grid)
  const inMonth = (d: string) => d.slice(0, 7) === month;
  // The shown month's day and its one tab stop are never another month's (booking-after e2e, 2026-10-30): the reset above is a render-phase
  // update, and React drops one when it replays an update the month's transition skipped (a day taking focus again bails out early and
  // waits in the queue), so November kept October 31 as its tab stop and Tab skipped the whole grid (WCAG 2.1.1).
  const day = pickedDay !== null && inMonth(pickedDay) ? pickedDay : (openDays[0] ?? null);
  const focusDay = inMonth(focusedDay) ? focusedDay : (openDays[0] ?? `${month}-01`);
  function onGridKey(e: KeyboardEvent<HTMLButtonElement>, d: string) {
    const weekday = new Date(`${d}T12:00:00Z`).getUTCDay();
    const to = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = addDays(d, to);
    if (!inMonth(next)) return;
    setFocusDay(next);
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${next}"]`)?.focus();
  }
  const pickDay = (d: string) => {
    if (!times.days[d]) return;
    setDay(d);
    setFocusDay(d);
    setSaid(`${dayLong(d)}: ${times.days[d]!.length} open times.`);
  };

  // ------------------------------------------------------------ the partial lead
  function leftContactField() {
    if (!service.startedLeads) return;
    const phone = normalizePhone(form.phone) ?? "";
    const email = EMAIL.test(form.email.trim()) ? form.email.trim() : "";
    if (!phone && !email) return;
    const key = `${form.name.trim()}|${phone}|${email}`;
    if (key === leadSent.current) return;
    clearTimeout(leadTimer.current);
    leadTimer.current = setTimeout(() => {
      leadSent.current = key;
      void startedBooking({ ...link, stamp, trap: form.trap, name: form.name.trim(), phone, email }).catch(() => undefined);
    }, 800);
  }

  // ------------------------------------------------------------ booking
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!slot || pending) return;
    clearTimeout(leadTimer.current);
    setProblem(null);
    start(async () => {
      let answer: BookAnswer;
      try {
        answer = change
          ? await moveTime({ token: change.token, startsAt: slot, timeZone: zone })
          : await bookTime({ ...link, startsAt: slot, timeZone: zone, ...form, answers, stamp, repeat: repeatOf(repeat) });
      } catch {
        answer = { ok: false, error: change ? BOOKING_WORDS.moveFailed : BOOKING_WORDS.failed };
      }
      // Task R5d-1: held as Pending payment: its pay page next
      if (answer.ok && answer.booked.pay) return router.push(answer.booked.pay);
      if (answer.ok) {
        setBooked(answer.booked);
        setStep("booked");
        setSaid(change ? BOOKING_WORDS.moved : BOOKING_WORDS.booked);
        return;
      }
      if (answer.taken) {
        setGone((g) => [...g, slot]);
        setTaken(answer.taken);
        setSlot(null);
        setStep("pick");
        setSaid(answer.taken.length > 0 ? BOOKING_WORDS.takenTitle : BOOKING_WORDS.takenNone);
        return;
      }
      if (answer.gone) return router.refresh();
      if (answer.error === BOOKING_WORDS.stale) router.refresh(); // a new load stamp for the next press
      setErrors(answer.fieldErrors ?? {});
      setProblem(answer.error);
    });
  }

  const facts = [
    { icon: Clock, text: minutesWords(service.durationMin) },
    ...(service.depositCents && service.priceCents
      ? [{ icon: Receipt, text: `${priceAmount(service.priceCents)}. ${payNowWords(service.priceCents, service.depositCents)}` }]
      : priceWords(service.priceCents) ? [{ icon: Receipt, text: priceWords(service.priceCents)! }] : []),
    { icon: MapPin, text: placeWords(service.locationKind, service.locationText, service.outreach ? { phone: service.phone } : undefined) },
  ];
  const zones = useMemo(() => (zoneOpen ? [...ZONES].map((z) => ({ z, label: zoneLabel(z) })).sort((a, b) => a.label.localeCompare(b.label)) : []), [zoneOpen]);
  const shown = day ? (times.days[day] ?? []).filter((s) => !gone.includes(s)) : [];
  const err = (key: string) => errors[key] ?? null;
  const described = (key: string, hint?: string) => [errors[key] ? `${key}-error` : null, hint].filter(Boolean).join(" ") || undefined;

  return (
    <main className="mx-auto flex w-full max-w-[32rem] flex-1 flex-col gap-6 px-4 py-8 max-md:py-4">
      <p role="status" aria-live="polite" className="sr-only">{said}</p>
      <section aria-labelledby="step-title" className="card flex min-w-0 flex-col gap-5 p-6 max-md:px-4 max-md:py-5">
        <Progress step={step} />

        {step === "pick" && (
          <>
            <div>
              <h1 className="font-heading text-[1.75rem] leading-[2.125rem] font-medium tracking-[-0.012em] max-md:text-2xl max-md:leading-[1.875rem]">{service.name}</h1>
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
                {facts.map((f) => (
                  <li key={f.text} className="inline-flex items-center gap-1.5 font-medium">
                    <f.icon aria-hidden="true" className="size-4 text-muted-foreground" />
                    {f.text}
                  </li>
                ))}
              </ul>
              {service.description && <p className="mt-2.5 max-w-[60ch] text-muted-foreground">{service.description}</p>}
            </div>
            <hr />
            {change && (
              <div className="rounded-lg border bg-surface-2 p-3">
                <span className="meta block">{BOOKING_WORDS.yourBooking}</span>
                <b className="block font-semibold tabular-nums">{`${whenWords(change.startsAt, zone)} (${zoneTitle(zone)})`}</b>
              </div>
            )}
            <h2 id="step-title" ref={heading} tabIndex={-1} className="font-heading text-[1.1875rem] leading-6 font-semibold outline-none">{change ? BOOKING_WORDS.newTime : BOOKING_WORDS.pick}</h2>
            {taken && (
              <div role="alert" className="flex flex-col gap-3 rounded-lg border border-warning/30 bg-warning-soft p-3.5">
                <p className="font-medium text-warning">{taken.length > 0 ? BOOKING_WORDS.takenTitle : BOOKING_WORDS.takenNone}</p>
                {taken.length > 0 && (
                  <div className="grid grid-cols-2 gap-2 max-[360px]:grid-cols-1">
                    {taken.map((s) => (
                      <button key={s} type="button" onClick={() => choose(s)} className="min-h-11 rounded-md border border-input bg-card px-2 text-sm font-semibold text-primary tabular-nums hover:border-primary">
                        {`${dayShort(localDate(new Date(s), zone))}, ${clock(s, zone)}`}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div>
              <div className="mb-1 flex items-center justify-between">
                <h3 id="month-title" ref={monthTitle} tabIndex={-1} className="font-semibold outline-none">{MONTH_TITLE(month)}</h3>
                <div className="flex gap-1">
                  <Button ref={prevButton} variant="ghost" size="icon" aria-label="Previous month" disabled={!prevMonth} onClick={() => toMonth(prevMonth, "prev")}>
                    <ChevronLeft aria-hidden="true" className="size-4" />
                  </Button>
                  <Button ref={nextButton} variant="ghost" size="icon" aria-label="Next month" disabled={!nextMonth} onClick={() => toMonth(nextMonth, "next")}>
                    <ChevronRight aria-hidden="true" className="size-4" />
                  </Button>
                </div>
              </div>
              <table ref={grid} role="grid" aria-labelledby="month-title" className="w-full table-fixed border-collapse">
                <thead>
                  <tr>
                    {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d, i) => (
                      <th key={d} scope="col" abbr={["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][i]} className="pt-1 pb-1.5 text-center text-xs font-medium text-muted-foreground">
                        {d}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {monthWeeks(month).map((week, w) => (
                    <tr key={w}>
                      {week.map((d, i) => {
                        if (!d) return <td key={i} />;
                        const open = !!times.days[d];
                        const selected = d === day;
                        return (
                          <td key={d} className="py-0.5 text-center" aria-selected={selected || undefined}>
                            <button
                              type="button"
                              data-day={d}
                              tabIndex={d === focusDay ? 0 : -1}
                              aria-disabled={!open || undefined}
                              aria-label={dayName(d, { open, today: d === today, selected, reason: times.reasons[d] ?? (d < today ? "past" : undefined) })}
                              onKeyDown={(e) => onGridKey(e, d)}
                              onFocus={() => setFocusDay(d)}
                              onClick={() => pickDay(d)}
                              className={cn(
                                "relative inline-flex size-10 max-w-full items-center justify-center rounded-full text-sm tabular-nums",
                                open ? "bg-[oklch(0.94_0.024_255)] font-semibold text-primary hover:bg-[oklch(0.9_0.04_255)]" : "cursor-default text-muted-foreground",
                                selected && "bg-primary text-primary-foreground hover:bg-primary",
                                d === today && "after:absolute after:bottom-[0.3125rem] after:left-1/2 after:size-1 after:-translate-x-1/2 after:rounded-full after:bg-current",
                              )}
                            >
                              {Number(d.slice(8))}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="meta mt-2 flex items-start gap-2">
                <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span>{openDays.length > 0 ? BOOKING_WORDS.shaded : nextMonth ? BOOKING_WORDS.noTimes : BOOKING_WORDS.noTimesAtAll}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-surface-2 px-3 py-2.5 text-sm">
              <Globe aria-hidden="true" className="size-4 text-muted-foreground" />
              <span>
                {BOOKING_WORDS.timesIn} <b>{zoneTitle(zone)}</b>
              </span>
              {!zoneOpen && (
                <>
                  <span aria-hidden="true">·</span>
                  <button ref={changeButton} type="button" className="min-h-6 rounded px-0.5 font-medium underline underline-offset-4" aria-label={`Change the time zone, now ${zoneTitle(zone)}`} onClick={() => setZoneOpen(true)}>
                    {BOOKING_WORDS.changeZone}
                  </button>
                </>
              )}
              {zoneOpen && (
                <div className="flex w-full min-w-0 flex-wrap items-end gap-2 pt-1">
                  <label className="flex min-w-0 flex-1 basis-56 flex-col gap-1.5">
                    <span className="font-medium">{BOOKING_WORDS.zoneLabel}</span>
                    <select
                      className={cn(input, "h-10 text-sm")}
                      value={zoneChoice}
                      autoFocus
                      onChange={(e) => setZoneChoice(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          applyZone();
                        }
                      }}
                    >
                      {!zones.some((z) => z.z === zone) && <option value={zone}>{zoneLabel(zone)}</option>}
                      {zones.map((z) => (
                        <option key={z.z} value={z.z}>{z.label}</option>
                      ))}
                    </select>
                  </label>
                  <Button type="button" variant="outline" className="h-10" onClick={applyZone}>
                    {BOOKING_WORDS.showTimes}
                  </Button>
                </div>
              )}
            </div>
            {day && (
              <div>
                <div className="mb-3 flex items-baseline justify-between gap-2">
                  <h3 className="font-heading text-[1.0625rem] leading-6 font-semibold">{dayLong(day)}</h3>
                  <span className="meta">{`${shown.length} open time${shown.length === 1 ? "" : "s"}`}</span>
                </div>
                {groupTimes(shown, zone).map((g) => (
                  <div key={g.label} role="group" aria-labelledby={`times-${g.label}`} className="mt-3.5 first:mt-0">
                    <p id={`times-${g.label}`} className="mb-1.5 text-xs font-semibold text-muted-foreground">{g.label}</p>
                    <div className="grid grid-cols-3 gap-2 max-[360px]:grid-cols-2">
                      {g.starts.map((s) => (
                        <button
                          key={s}
                          type="button"
                          aria-pressed={s === slot}
                          onClick={() => setSlot(s)}
                          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-md border border-input bg-card text-sm font-semibold text-primary tabular-nums hover:border-primary hover:bg-surface-2 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                        >
                          {s === slot && <Check aria-hidden="true" className="size-3.5" />}
                          {clock(s, zone)}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <Button size="lg" className="h-12 w-full text-base font-semibold" disabled={!slot} onClick={() => slot && choose(slot)}>
              {slot ? `Continue with ${clock(slot, zone)}` : "Choose a time"}
              <ChevronRight aria-hidden="true" className="size-4" />
            </Button>
            {change?.cancelHref && (
              <a href={change.cancelHref} className="self-center rounded px-0.5 text-sm font-medium underline underline-offset-4">
                {BOOKING_WORDS.cancelInstead}
              </a>
            )}
          </>
        )}

        {step === "details" && slot && change && (
          <>
            <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border bg-surface-2 p-3">
              <span className="flex size-10 items-center justify-center rounded-lg border bg-card">
                <CalendarDays aria-hidden="true" className="size-4" />
              </span>
              <div className="min-w-0">
                <b className="block font-semibold tabular-nums">{whenWords(slot, zone)}</b>
                <span className="meta block">{`${service.name} · ${minutesWords(service.durationMin)} · ${zoneTitle(zone)}`}</span>
              </div>
              <button type="button" className="min-h-6 rounded px-0.5 font-medium underline underline-offset-4" aria-label="Change the day or time" onClick={() => setStep("pick")}>
                {BOOKING_WORDS.change}
              </button>
            </div>
            <h2 id="step-title" ref={heading} tabIndex={-1} className="font-heading text-[1.1875rem] leading-6 font-semibold outline-none">{BOOKING_WORDS.confirmMove}</h2>
            <p className="text-muted-foreground">{`${BOOKING_WORDS.yourBooking}: ${whenWords(change.startsAt, zone)}.`}</p>
            <form method="post" noValidate onSubmit={submit} className="flex flex-col gap-4">
              {problem && (
                <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2.5 text-sm text-destructive">
                  {problem}
                </p>
              )}
              <Button type="submit" size="lg" className="h-12 w-full text-base font-semibold" disabled={pending}>
                {pending ? BOOKING_WORDS.moving : BOOKING_WORDS.move(clock(slot, zone))}
              </Button>
            </form>
          </>
        )}

        {step === "details" && slot && !change && (
          <>
            <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border bg-surface-2 p-3">
              <span className="flex size-10 items-center justify-center rounded-lg border bg-card">
                <CalendarDays aria-hidden="true" className="size-4" />
              </span>
              <div className="min-w-0">
                <b className="block font-semibold tabular-nums">{whenWords(slot, zone)}</b>
                <span className="meta block">{`${service.name} · ${minutesWords(service.durationMin)} · ${zoneTitle(zone)}`}</span>
              </div>
              <button type="button" className="min-h-6 rounded px-0.5 font-medium underline underline-offset-4" aria-label="Change the day or time" onClick={() => setStep("pick")}>
                {BOOKING_WORDS.change}
              </button>
            </div>
            <h2 id="step-title" ref={heading} tabIndex={-1} className="font-heading text-[1.1875rem] leading-6 font-semibold outline-none">{BOOKING_WORDS.details}</h2>
            <form method="post" noValidate onSubmit={submit} className="flex flex-col gap-4">
              <Field id="name" label={BOOKING_WORDS.name} error={err("name")}>
                <input id="name" className={input} autoComplete="name" required value={form.name} aria-invalid={!!err("name") || undefined} aria-describedby={described("name")} onChange={(e) => set({ name: e.target.value })} onBlur={leftContactField} />
              </Field>
              <Field id="phone" label={BOOKING_WORDS.phone} error={err("phone")}>
                <input id="phone" type="tel" className={cn(input, "tabular-nums")} autoComplete="tel" required value={form.phone} aria-invalid={!!err("phone") || undefined} aria-describedby={described("phone")} onChange={(e) => set({ phone: e.target.value })} onBlur={leftContactField} />
              </Field>
              <Field id="email" label={BOOKING_WORDS.email} error={err("email")}>
                <input id="email" type="email" className={input} autoComplete="email" required value={form.email} aria-invalid={!!err("email") || undefined} aria-describedby={described("email")} onChange={(e) => set({ email: e.target.value })} onBlur={leftContactField} />
              </Field>
              {service.locationKind === "customer_address" && (
                <Field id="address" label={BOOKING_WORDS.address} error={err("address")}>
                  <input id="address" className={input} autoComplete="street-address" required value={form.address} aria-invalid={!!err("address") || undefined} aria-describedby={described("address")} onChange={(e) => set({ address: e.target.value })} />
                </Field>
              )}
              {service.questions.map((q) => (
                <QuestionField key={q.key} q={q} value={answers[q.key]} error={err(`answers.${q.key}`)} onChange={(v) => setAnswers((a) => ({ ...a, [q.key]: v }))} />
              ))}
              <Field id="notes" label={BOOKING_WORDS.notes} optional error={err("notes")}>
                <textarea id="notes" className={cn(input, "h-auto min-h-[5.5rem] py-2.5 leading-[1.375rem]")} value={form.notes} aria-invalid={!!err("notes") || undefined} aria-describedby={described("notes")} onChange={(e) => set({ notes: e.target.value })} />
              </Field>
              {/* the honeypot: hidden from people and from assistive tech, out of the tab order, and named so that no browser or password
                  manager fills it (fix round 1, m8); a bot that fills it gets the booked answer and nothing is kept */}
              <div aria-hidden="true" className="absolute -left-[10000px] h-px w-px overflow-hidden">
                <label htmlFor="bk-leave-empty">Leave this field empty</label>
                <input id="bk-leave-empty" name="bk-leave-empty" type="text" tabIndex={-1} autoComplete="off" data-1p-ignore="true" data-lpignore="true" data-form-type="other" value={form.trap} onChange={(e) => set({ trap: e.target.value })} />
              </div>
              <fieldset className="flex flex-col gap-2" aria-describedby="consent-note">
                <legend className="mb-0.5 text-sm font-semibold">
                  {BOOKING_WORDS.consentLegend} <span className="font-normal text-muted-foreground">{BOOKING_WORDS.consentOptional}</span>
                </legend>
                <Tick id="reminders" checked={form.reminders} onChange={(v) => set({ reminders: v })} words={consent.reminders} />
                <Tick id="offers" checked={form.offers} onChange={(v) => set({ offers: v })} words={consent.offers} />
                <p id="consent-note" className="mt-0.5 flex items-start gap-2 text-[0.8125rem] leading-5 text-muted-foreground">
                  <Mail aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  {consent.note}
                </p>
              </fieldset>
              {/* Task R5d-2: the repeat, in words, before the booker books */}
              {service.repeat && !service.depositCents && (
                <div className="flex flex-col gap-2">
                  <Field id="repeat" label={SERIES_WORDS.pageRepeat} optional error={null}>
                    <select id="repeat" className={input} value={repeat.key} aria-describedby={repeat.key === "none" ? undefined : "repeat-words"} onChange={(e) => setRepeat((r) => ({ ...r, key: e.target.value as RepeatKey }))}>
                      {(Object.keys(REPEATS) as RepeatKey[]).map((k) => (
                        <option key={k} value={k}>{REPEAT_LABELS[k]}</option>
                      ))}
                    </select>
                  </Field>
                  {repeat.key !== "none" && (
                    <>
                      <Field id="repeat-count" label={SERIES_WORDS.count} error={null}>
                        <select id="repeat-count" className={input} value={repeat.count} aria-describedby="repeat-words" onChange={(e) => setRepeat((r) => ({ ...r, count: Number(e.target.value) }))}>
                          {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => (
                            <option key={n} value={n}>{n}</option>
                          ))}
                        </select>
                      </Field>
                      <div id="repeat-words" className="flex flex-col gap-1 rounded-lg border bg-secondary px-3.5 py-3 text-sm leading-5">
                        <p className="font-medium">{repeatWords(repeat, slot, zone)}</p>
                        <p className="text-muted-foreground">{SERIES_WORDS.pageTaken}</p>
                      </div>
                    </>
                  )}
                </div>
              )}
              {problem && (
                <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2.5 text-sm text-destructive">
                  {problem}
                </p>
              )}
              {/* Task R5d-1: what is due now, the rest, and the cancel rule, before anything is paid */}
              {!change && service.depositCents && service.priceCents && (
                <div className="flex flex-col gap-1.5 rounded-lg border bg-secondary px-3.5 py-3 text-sm leading-5">
                  <p className="font-medium">{payNowWords(service.priceCents, service.depositCents)}</p>
                  <p className="text-muted-foreground">{REFUND_RULE}</p>
                  <p className={service.payReady === false ? "font-medium" : "text-muted-foreground"}>{service.payReady === false ? PAY_WORDS.noPay : PAY_WORDS.payNext}</p>
                </div>
              )}
              {(change || !service.depositCents || service.payReady !== false) && (
                <Button type="submit" size="lg" className="h-12 w-full text-base font-semibold" disabled={pending}>
                  {pending ? BOOKING_WORDS.booking : !change && service.depositCents ? PAY_WORDS.bookAndPay : BOOKING_WORDS.book}
                </Button>
              )}
              <p className="flex items-start justify-center gap-2 text-[0.8125rem] leading-5 text-muted-foreground">
                <LockKeyhole aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                {BOOKING_WORDS.fine(service.business)}
              </p>
            </form>
          </>
        )}

        {step === "booked" && booked && (
          <>
            <span className="flex size-12 items-center justify-center rounded-full bg-success-soft text-success">
              <CircleCheck aria-hidden="true" className="size-6" />
            </span>
            <div>
              <h2 id="step-title" ref={heading} tabIndex={-1} className="font-heading text-[1.625rem] leading-8 font-medium tracking-[-0.012em] outline-none">{change ? BOOKING_WORDS.moved : BOOKING_WORDS.booked}</h2>
              <p className="mt-1.5 text-muted-foreground">{change ? BOOKING_WORDS.movedHas(service.business) : BOOKING_WORDS.bookedHas(service.business)}</p>
            </div>
            <dl className="flex flex-col rounded-lg border">
              <Row term={BOOKING_WORDS.whenLabel}>
                {dayLong(new Intl.DateTimeFormat("en-CA", { timeZone: booked.timeZone }).format(new Date(booked.startsAt)))}
                <br />
                {spanTimes(booked.startsAt, booked.endsAt, booked.timeZone)}
                <span className="meta block font-normal">{zoneTitle(booked.timeZone)}</span>
              </Row>
              <Row term={BOOKING_WORDS.whatLabel}>{[service.name, minutesWords(service.durationMin), priceAmount(service.priceCents)].filter(Boolean).join(", ")}</Row>
              {/* Task R5c-1: who took it, said only now (a round robin calendar's person is chosen at booking) */}
              {booked.with && <Row term={BOOKING_WORDS.withLabel}>{booked.with}</Row>}
              {/* Task R5d-2: a repeating booking's other visits, and those left out (their time was taken) */}
              {booked.series && (
                <Row term="Repeats">
                  {repeatWords(repeat, booked.startsAt, booked.timeZone)}
                  <ul className="mt-1 flex flex-col font-normal tabular-nums">
                    {booked.series.visits.map((v) => (
                      <li key={v}>{whenWords(v, booked.timeZone)}</li>
                    ))}
                  </ul>
                  {booked.series.left.length > 0 && (
                    <span className="meta mt-1 block font-normal">{`Left out, the time was taken: ${booked.series.left.map((v) => whenWords(v, booked.timeZone)).join("; ")}`}</span>
                  )}
                </Row>
              )}
              <Row term={BOOKING_WORDS.whereLabel}>
                {service.outreach ? <OutreachWhere service={service} meeting={booked.meeting} /> : booked.meeting ? <MeetWhere link={booked.meeting} />
                  : service.locationKind === "customer_address" && form.address ? form.address : placeWords(service.locationKind, service.locationText)}
              </Row>
              {booked.reminders && <Row term={BOOKING_WORDS.remindersLabel}>{booked.reminders === "text" ? BOOKING_WORDS.remindersText : BOOKING_WORDS.remindersEmail}</Row>}
            </dl>
            <AfterBooking booked={booked} service={service}
              place={service.locationKind === "customer_address" && form.address && !service.outreach ? form.address
                : (service.locationKind === "video" && videoWords(booked.meeting, service.locationText, service.outreach ? { phone: service.phone } : null))
                  || placeWords(service.locationKind, service.locationText, service.outreach ? { phone: service.phone } : undefined)} />
            {service.confirmNewBookers && !change && <p className="flex items-start gap-2 rounded-lg bg-info-soft p-3.5 text-sm leading-[1.375rem] text-info"><Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{BOOKING_WORDS.confirmMaybe}</p>}
            {service.phone && (
              <a href={`tel:${service.phone}`} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 w-full")}>
                <Phone aria-hidden="true" className="size-4" />
                {`${BOOKING_WORDS.call} ${formatPhone(service.phone)}`}
              </a>
            )}
          </>
        )}
      </section>
      <footer className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-[0.8125rem] text-muted-foreground">
        <span>{service.business}</span>
        {service.phone && <a href={`tel:${service.phone}`} className="underline underline-offset-[3px]">{formatPhone(service.phone)}</a>}
      </footer>
    </main>
  );
}

// Task R5c-3 (D22): a video booking's Google Meet link, Google's own address, as a link
function MeetWhere({ link }: { link: string }) {
  return (
    <span className="[overflow-wrap:anywhere]">
      Google Meet: <a href={link} target="_blank" rel="noopener noreferrer" className="underline underline-offset-[3px]">{link}</a>
    </span>
  );
}

// Task R6d-2 (EN425): where a discovery call booked from prospecting happens: the video link (the calendar's fixed meeting link; Task R5c-3:
// its Google Meet link when Google made one), or our number
function OutreachWhere({ service, meeting = null }: { service: Service; meeting?: string | null }) {
  const link = meeting ?? meetingLink(service.locationText);
  return (
    <span className="[overflow-wrap:anywhere]">
      {link ? <>Video call: <a href={link} target="_blank" rel="noopener noreferrer" className="underline underline-offset-[3px]">{link}</a></> : "Video call"}
      {service.phone && <>, or call us at <a href={`tel:${service.phone}`} className="underline underline-offset-[3px]">{formatPhone(service.phone)}</a></>}
    </span>
  );
}

// "Add to calendar" and the booking's change links (as the calendar allows). The calendar file is made here, from the booked step's own facts.
function AfterBooking({ booked, service, place }: { booked: Booked; service: Service; place: string }) {
  const event = bookingEvent({ uid: booked.uid, sequence: booked.sequence, startsAt: booked.startsAt, endsAt: booked.endsAt, service: service.name, business: service.business, place, phone: service.phone });
  const links = booked.change ? changePaths(booked.change) : null;
  const until = service.allowReschedule && service.allowCancel ? BOOKING_WORDS.changeUntil : service.allowReschedule ? BOOKING_WORDS.rescheduleUntil : BOOKING_WORDS.cancelUntil;
  const link = cn(buttonVariants({ variant: "outline" }), "h-auto min-h-11 min-w-0 flex-1 basis-40 whitespace-normal text-center");
  return (
    <>
      <section aria-labelledby="add-title" className="flex flex-col gap-2">
        <h3 id="add-title" className="flex items-center gap-2 text-sm font-semibold">
          <CalendarPlus aria-hidden="true" className="size-4 text-muted-foreground" />
          {BOOKING_WORDS.addToCalendar}
        </h3>
        <div className="flex flex-wrap gap-2">
          <a href={googleCalendarUrl(event)} target="_blank" rel="noopener noreferrer" className={link}>
            {CALENDAR_APPS.google}
          </a>
          <a href={`data:text/calendar;charset=utf-8,${encodeURIComponent(icsText(event))}`} download="booking.ics" className={link}>
            {CALENDAR_APPS.file}
          </a>
        </div>
      </section>
      {links && (service.allowReschedule || service.allowCancel) && (
        <section aria-labelledby="change-title" className="flex flex-col gap-2">
          <h3 id="change-title" className="text-sm font-semibold">{BOOKING_WORDS.changeLabel}</h3>
          <p className="meta">{until(service.changeHours)}</p>
          <div className="flex flex-wrap gap-2">
            {/* fix round 1 (I1): a new tab, so they work from the embed too (the token pages are never framed) */}
            {service.allowReschedule && <a href={links.reschedule} target="_blank" rel="noopener" className={link}>{BOOKING_WORDS.reschedule}</a>}
            {service.allowCancel && <a href={links.cancel} target="_blank" rel="noopener" className={link}>{BOOKING_WORDS.cancel}</a>}
          </div>
        </section>
      )}
    </>
  );
}

function Progress({ step }: { step: Step }) {
  const n = step === "pick" ? 1 : step === "details" ? 2 : 3;
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="meta font-medium">{`Step ${n} of 3`}</span>
      <span aria-hidden="true" className="flex gap-1">
        {[1, 2, 3].map((i) => (
          <i key={i} className={cn("h-1 w-7 rounded-sm", i <= n ? "bg-primary" : "bg-border")} />
        ))}
      </span>
    </div>
  );
}

function Field({ id, label, optional = false, error, children }: { id: string; label: string; optional?: boolean; error: string | null; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label} {optional && <span className="font-normal text-muted-foreground">{BOOKING_WORDS.optional}</span>}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function Tick({ id, checked, onChange, words }: { id: string; checked: boolean; onChange: (v: boolean) => void; words: { title: string; detail: string } }) {
  return (
    <label htmlFor={id} className="grid cursor-pointer grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-3 rounded-lg border bg-card p-3.5 hover:border-input has-checked:border-primary has-checked:bg-surface-2 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-5 accent-primary focus-visible:outline-none" />
      <span>
        <b className="block text-[0.9375rem] font-semibold">{words.title}</b>
        <span className="meta mt-0.5 block">{words.detail}</span>
      </span>
    </label>
  );
}

function QuestionField({ q, value, error, onChange }: { q: BookingQuestion; value: string | string[] | undefined; error: string | null; onChange: (v: string | string[]) => void }) {
  const id = `q-${q.key}`;
  const a11y = { "aria-invalid": !!error || undefined, "aria-describedby": error ? `${id}-error` : undefined };
  if (q.type === "multi-select") {
    const chosen = Array.isArray(value) ? value : [];
    return (
      <fieldset className="flex flex-col gap-2" {...a11y}>
        <legend className="mb-0.5 text-sm font-medium">
          {q.label} <span className="font-normal text-muted-foreground">{BOOKING_WORDS.optional}</span>
        </legend>
        <div className="flex flex-wrap gap-2">
          {q.options.map((o) => (
            <label key={o} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 has-checked:border-primary has-checked:bg-surface-2">
              <input type="checkbox" className="size-4 accent-primary" checked={chosen.includes(o)} onChange={(e) => onChange(e.target.checked ? [...chosen, o] : chosen.filter((x) => x !== o))} />
              {o}
            </label>
          ))}
        </div>
        {error && <p id={`${id}-error`} className="text-sm text-destructive">{error}</p>}
      </fieldset>
    );
  }
  const text = typeof value === "string" ? value : "";
  return (
    <Field id={id} label={q.label} optional error={error}>
      {q.type === "dropdown" ? (
        <select id={id} className={input} value={text} onChange={(e) => onChange(e.target.value)} {...a11y}>
          <option value="">Choose one</option>
          {q.options.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
      ) : q.type === "boolean" ? (
        <select id={id} className={input} value={text} onChange={(e) => onChange(e.target.value)} {...a11y}>
          <option value="">Choose one</option>
          <option value="Yes">Yes</option>
          <option value="No">No</option>
        </select>
      ) : (
        <input
          id={id}
          className={input}
          type={q.type === "date" ? "date" : "text"}
          inputMode={q.type === "number" || q.type === "money" ? "decimal" : undefined}
          maxLength={200}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          {...a11y}
        />
      )}
    </Field>
  );
}

function Row({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3 border-t px-3.5 py-3 first:border-t-0">
      <dt className="text-sm text-muted-foreground">{term}</dt>
      <dd className="font-medium tabular-nums [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

// Task R5d-2: the booker's repeat as the page sends it, and in words ("Every 2 weeks on Tuesday at 9:00 AM, 6 visits")
function repeatOf(r: { key: RepeatKey; count: number }) {
  const rule = REPEATS[r.key];
  return rule ? { ...rule, count: r.count } : null;
}
function repeatWords(r: { key: RepeatKey; count: number }, startsAt: string, zone: string): string {
  const rule = REPEATS[r.key];
  if (!rule) return "";
  const local = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(startsAt));
  // fix 1 (M10): in the zone the page's times are in, named
  return seriesWords({ freq: rule.freq, every: rule.every, month_by: "day", count: r.count }, { day: local.slice(0, 10), time: local.slice(11, 16) }, 0, zoneTitle(zone));
}
