"use client";

import { Info, List, type LucideIcon, TriangleAlert, User, Users, UsersRound } from "lucide-react";
import { type FormEvent, type RefObject, useEffect, useState } from "react";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveCalendar, saveSchedule, setCalendarMembers } from "@/lib/actions/calendars";
import { PERSON_BUSY_WORDS, personBusy, type Busy } from "@/lib/calendars/busy";
import {
  bookingSoon, CALENDAR_COLORS, CALENDAR_TYPES, CALENDAR_WORDS, type CalendarColor, type CalendarType, durationWords, LOCATION_KINDS, type LocationKind, nextUpWords,
  PRIORITIES, RR_MODES, type RoundRobinMode, slugify,
} from "@/lib/calendars/words";
import { cn } from "cn";
import { type CalendarRow, emailOf, type HoursRow, Modal, type ScheduleRow, type ServiceRow, startingHours, type Team } from "./shared";

// New calendar and Edit (Task R5a-2, the approved mockup): step 1 the type (new calendars only), then 3 short steps: the details, people and
// hours, and the booking rules. Nothing is saved until the last step (or Save, when editing); a refusal opens the step its field is on.
// A person put on the calendar with "their own hours, new" gets a schedule of their own from the business hours first (EN372).

// Task R5c-1: a round robin calendar's people each have a priority (High, Medium, Low) and a daily max, and the calendar its mode (by
// priority or equal turns, one sentence each) with who gets the next booking.
// scheduleId: a schedule's id, or "new"; priority 1 (High) to 3 (Low), kept as saved for every type; dailyMax: "" for the calendar's own
type Person = { userId: string; scheduleId: string; priority: number; dailyMax: string };
type Draft = {
  type: CalendarType; name: string; slug: string; slugTouched: boolean; description: string; serviceId: string; durationMin: string;
  locationKind: LocationKind; locationText: string; color: CalendarColor; ownerUserId: string; people: Person[];
  slotIntervalMin: string; bufferBeforeMin: string; bufferAfterMin: string; minNoticeMin: string; maxDaysAhead: string; dailyCap: string; active: boolean;
  searchListed: boolean; confirmNewBookers: boolean; startedLeads: boolean; questions: string[]; // Task R5b-2: the booking page
  allowReschedule: boolean; allowCancel: boolean; changeHours: string; changeMessage: string; // Task R5b-3: changes by the customer
  rrMode: RoundRobinMode; // Task R5c-1
  balanceInvoice: boolean; // Task R5d-1 (EN505 (4))
  repeatBooking: boolean; // Task R5d-2: the booking page offers "Repeat this visit"
};
const STEP_WORDS = ["", CALENDAR_WORDS.step1, CALENDAR_WORDS.step2, CALENDAR_WORDS.step3, CALENDAR_WORDS.step4];
const FIELD_STEP: Record<string, number> = { type: 1, ownerUserId: 3, members: 3, rrMode: 3, slotIntervalMin: 4, bufferBeforeMin: 4, bufferAfterMin: 4, minNoticeMin: 4, maxDaysAhead: 4, dailyCap: 4, questions: 4, changeHours: 4, changeMessage: 4 };
const stepOf = (field: string) => FIELD_STEP[field.split(".")[0]!] ?? 2;
const TYPE_ICONS: Record<CalendarType, LucideIcon> = { personal: User, round_robin: Users, class: UsersRound, service_menu: List };

export type WizardData = {
  clientId: number; services: ServiceRow[]; schedules: ScheduleRow[]; team: Team; businessHours: HoursRow[]; defaultZone: string; defaultInterval: number;
  busy: Busy; // Task R5b-1: each person's Google busy times, in words on the people step
  fields: { key: string; label: string }[]; // Task R5b-2: the client's contact fields, the questions a booking page may ask
  nextUp?: Record<number, string[]>; // Task R5c-1: each saved round robin calendar's people in the order the next booking tries them
};

/** The schedules a person can book on: their own and the business's. */
const schedulesFor = (schedules: ScheduleRow[], userId: string) => schedules.filter((s) => s.owner_user_id === userId || s.owner_user_id === null);
const firstHours = (schedules: ScheduleRow[], userId: string) => String(schedules.find((s) => s.owner_user_id === userId)?.id ?? "new");

function draftOf(calendar: CalendarRow | null, data: WizardData): Draft {
  const text = (n: number | null) => (n === null ? "" : String(n));
  if (!calendar)
    return {
      type: "personal", name: "", slug: "", slugTouched: false, description: "", serviceId: "", durationMin: "60", locationKind: "in_person", locationText: "",
      color: "blue", ownerUserId: "", people: [], slotIntervalMin: String(data.defaultInterval), bufferBeforeMin: "0", bufferAfterMin: "0", minNoticeMin: "120",
      maxDaysAhead: "60", dailyCap: "", active: true, searchListed: false, confirmNewBookers: false, startedLeads: true, questions: [],
      allowReschedule: true, allowCancel: true, changeHours: "24", changeMessage: "", rrMode: "availability", balanceInvoice: true, repeatBooking: false,
    };
  return {
    type: calendar.type as CalendarType, name: calendar.name, slug: calendar.slug, slugTouched: true, description: calendar.description ?? "",
    serviceId: text(calendar.service_id), durationMin: String(calendar.duration_min), locationKind: calendar.location_kind as LocationKind,
    locationText: calendar.location_text ?? "", color: calendar.color as CalendarColor, ownerUserId: calendar.owner_user_id ?? "",
    people: calendar.members.map((m) => ({ userId: m.user_id, scheduleId: String(m.schedule_id), priority: m.priority, dailyMax: text(m.daily_max) })),
    slotIntervalMin: String(calendar.slot_interval_min), bufferBeforeMin: String(calendar.buffer_before_min), bufferAfterMin: String(calendar.buffer_after_min),
    minNoticeMin: String(calendar.min_notice_min), maxDaysAhead: String(calendar.max_days_ahead), dailyCap: text(calendar.daily_cap), active: calendar.active,
    searchListed: calendar.search_listed, confirmNewBookers: calendar.confirm_new_bookers, startedLeads: calendar.started_leads, questions: calendar.questions,
    allowReschedule: calendar.allow_reschedule, allowCancel: calendar.allow_cancel, changeHours: String(calendar.change_hours), changeMessage: calendar.change_message ?? "",
    rrMode: calendar.rr_mode === "equal" ? "equal" : "availability", balanceInvoice: calendar.balance_invoice, repeatBooking: calendar.repeat_booking,
  };
}

const INTERVALS = [5, 10, 15, 20, 30, 45, 60, 90, 120];
const BUFFERS = [0, 5, 10, 15, 20, 30, 45, 60];
const NOTICES = [0, 15, 30, 60, 120, 240, 720, 1440, 2880, 10080];
const CHANGE_HOURS = [0, 1, 2, 4, 12, 24, 48, 72, 168]; // [A] how long before the visit customers may still change it online
const withCurrent = (list: number[], current: string) => (list.includes(Number(current)) || current === "" ? list : [...list, Number(current)].sort((a, b) => a - b));

export function CalendarWizard({ dialog, calendar, startStep, data, onDone, onClose }: {
  dialog: RefObject<HTMLDialogElement | null>;
  calendar: CalendarRow | null;
  startStep: number;
  data: WizardData;
  onDone: (message: string) => void;
  onClose: () => void;
}) {
  const editing = calendar !== null;
  const first = editing ? 2 : 1;
  const [step, setStep] = useState(Math.max(first, startStep));
  const [d, setD] = useState<Draft>(() => draftOf(calendar, data));
  const [savedId, setSavedId] = useState<number | null>(calendar?.id ?? null);
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const set = (patch: Partial<Draft>) => setD((now) => ({ ...now, ...patch }));
  const service = data.services.find((s) => String(s.id) === d.serviceId);
  const owner = d.people.find((p) => p.userId === d.ownerUserId);
  const people: Person[] =
    d.type === "personal"
      ? d.ownerUserId ? [{ userId: d.ownerUserId, scheduleId: owner?.scheduleId ?? firstHours(data.schedules, d.ownerUserId), priority: owner?.priority ?? 1, dailyMax: owner?.dailyMax ?? "" }] : []
      : d.people;
  const roundRobin = d.type === "round_robin";
  const newPerson = (userId: string): Person => ({ userId, scheduleId: firstHours(data.schedules, userId), priority: 1, dailyMax: "" });
  const setPerson = (userId: string, patch: Partial<Person>) => set({ people: d.people.map((p) => (p.userId === userId ? { ...p, ...patch } : p)) });

  // once the step with a refused field is drawn, focus goes to the first field in error
  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [step, fieldErrors, formRef]);

  async function save() {
    const members: { userId: string; scheduleId: number; priority: number; dailyMax: number | null }[] = [];
    for (const person of people) {
      let scheduleId = Number(person.scheduleId);
      if (person.scheduleId === "new") {
        const rules = startingHours(data.businessHours).map((r) => ({ weekday: r.weekday, opens: r.opens.slice(0, 5), closes: r.closes.slice(0, 5) }));
        const made = await submit(() =>
          saveSchedule({ clientId: data.clientId, name: `${emailOf(data.team, person.userId)}'s hours`.slice(0, 80), timeZone: data.defaultZone, ownerUserId: person.userId, rules }),
        );
        if (!made) return setStep(3);
        scheduleId = made.id;
        // a retry books on the schedule just made, not a second one
        setD((now) => ({ ...now, people: [...now.people.filter((p) => p.userId !== person.userId), { ...person, scheduleId: String(made.id) }] }));
      }
      members.push({ userId: person.userId, scheduleId, priority: person.priority, dailyMax: person.dailyMax.trim() === "" ? null : Number(person.dailyMax) });
    }
    let refused: string[] = [];
    const saved = await submit(async () => {
      const result = await saveCalendar({
        clientId: data.clientId, id: savedId, name: d.name, slug: d.slug, type: d.type, ownerUserId: d.type === "personal" ? d.ownerUserId || null : null,
        description: d.description, serviceId: d.type === "service_menu" || !service ? null : service.id, durationMin: service && d.type !== "service_menu" ? service.duration_min : Number(d.durationMin),
        slotIntervalMin: Number(d.slotIntervalMin), bufferBeforeMin: Number(d.bufferBeforeMin), bufferAfterMin: Number(d.bufferAfterMin),
        minNoticeMin: Number(d.minNoticeMin), maxDaysAhead: Number(d.maxDaysAhead), dailyCap: d.dailyCap.trim() === "" ? null : Number(d.dailyCap),
        locationKind: d.locationKind, locationText: d.locationKind === "customer_address" ? "" : d.locationText, active: d.active, color: d.color,
        // a question whose field was deleted since is dropped (the database refuses a key the client has no field for)
        searchListed: d.searchListed, confirmNewBookers: d.confirmNewBookers, startedLeads: d.startedLeads, questions: d.questions.filter((k) => data.fields.some((f) => f.key === k)),
        allowReschedule: d.allowReschedule, allowCancel: d.allowCancel, changeHours: Number(d.changeHours), changeMessage: d.changeMessage, rrMode: d.rrMode,
        balanceInvoice: d.balanceInvoice,
        repeatBooking: d.repeatBooking,
      });
      if (!result.ok) refused = Object.keys(result.fieldErrors ?? {});
      return result;
    });
    // a refusal of a field on another step opens that step (the focus effect then finds the field)
    if (!saved) return refused.length > 0 ? setStep(Math.min(...refused.map(stepOf))) : undefined;
    setSavedId(saved.id); // a retry after a refusal below changes this calendar, never makes a second one
    if (!(await submit(() => setCalendarMembers({ calendarId: saved.id, members })))) return setStep(3);
    dialog.current?.close();
    onDone(editing ? `Saved ${d.name.trim()}.` : `Made ${d.name.trim()}.`);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step < 4) setStep(step + 1);
    else void save();
  }

  const steps = editing ? 3 : 4;
  const at = step - first + 1;
  const err = (field: string) => fieldErrors[field] ?? null;
  const general = error && Object.keys(fieldErrors).length === 0 ? error : null;

  return (
    <Modal
      dialog={dialog}
      wide
      onClose={onClose}
      title={editing ? `Edit ${calendar.name}` : CALENDAR_WORDS.newCalendar}
      sub={
        <>
          {/* announced when Next or a refusal changes the step, as focus stays on the button (fix round 1, m4) */}
          <p aria-live="polite">{`Step ${at} of ${steps} · ${STEP_WORDS[step]}`}</p>
          <div aria-hidden="true" className="mt-2.5 flex w-40 gap-1">
            {Array.from({ length: steps }, (_, i) => (
              <i key={i} className={cn("h-1 flex-1 rounded-sm", i < at ? "bg-primary" : "bg-border")} />
            ))}
          </div>
        </>
      }
    >
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col">
        <div className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
          {step === 1 && (
            <fieldset className="flex flex-col gap-2">
              <legend className="sr-only">Calendar type</legend>
              {CALENDAR_TYPES.map((t) => (
                <label
                  key={t.key}
                  className="grid cursor-pointer grid-cols-[auto_2.25rem_minmax(0,1fr)] items-center gap-3 rounded-lg border px-3.5 py-3 hover:bg-surface-2 has-checked:border-primary has-checked:bg-surface-2 has-checked:shadow-[inset_0_0_0_1px_var(--primary)] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
                >
                  <input type="radio" name="type" value={t.key} checked={d.type === t.key} onChange={() => set({ type: t.key })} className="size-4 accent-primary focus-visible:outline-none" />
                  <TypeIcon type={t.key} />
                  <span>
                    <b className="block font-semibold">{t.label}</b>
                    <span className="meta block">{t.explain}</span>
                    {bookingSoon(t.key) && <span className="meta block font-medium text-warning">{CALENDAR_WORDS.typeSoon}</span>}
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          {step === 2 && (
            <>
              {bookingSoon(d.type) && <Note>{CALENDAR_WORDS.typeSoon}</Note>}
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  label="Name"
                  id="cal-name"
                  autoComplete="off"
                  maxLength={80}
                  value={d.name}
                  error={err("name")}
                  onChange={(e) => set({ name: e.target.value, ...(d.slugTouched ? {} : { slug: slugify(e.target.value) }) })}
                />
                <TextField
                  label="Link name"
                  id="cal-slug"
                  autoComplete="off"
                  maxLength={60}
                  value={d.slug}
                  error={err("slug")}
                  hint={CALENDAR_WORDS.slugHint}
                  onChange={(e) => set({ slug: e.target.value, slugTouched: true })}
                />
              </div>
              <TextAreaField label="Description (optional)" id="cal-description" maxLength={1000} value={d.description} error={err("description")} onChange={(e) => set({ description: e.target.value })} />
              <div className="grid gap-4 sm:grid-cols-2">
                {d.type !== "service_menu" && (
                  <SelectField label="Service" id="cal-service" value={d.serviceId} error={err("serviceId")} onChange={(e) => set({ serviceId: e.target.value })}>
                    <option value="">{CALENDAR_WORDS.serviceNone}</option>
                    {data.services.filter((s) => s.active || String(s.id) === d.serviceId).map((s) => (
                      <option key={s.id} value={s.id}>{`${s.name} (${s.duration_min} min)`}</option>
                    ))}
                  </SelectField>
                )}
                {service && d.type !== "service_menu" ? (
                  <p className="meta self-end pb-2">{`Length: ${service.duration_min} min, the service's own.`}</p>
                ) : (
                  <TextField
                    label="Length in minutes"
                    id="cal-duration"
                    type="number"
                    inputMode="numeric"
                    min={5}
                    max={720}
                    value={d.durationMin}
                    error={err("durationMin")}
                    hint={d.type === "service_menu" ? CALENDAR_WORDS.menuLength : undefined}
                    onChange={(e) => set({ durationMin: e.target.value })}
                  />
                )}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField label="Where it happens" id="cal-location" value={d.locationKind} error={err("locationKind")} onChange={(e) => set({ locationKind: e.target.value as LocationKind })}>
                  {LOCATION_KINDS.map((k) => (
                    <option key={k.key} value={k.key}>{k.label}</option>
                  ))}
                </SelectField>
                {d.locationKind !== "customer_address" && (
                  <TextField
                    label={d.locationKind === "in_person" ? "Address (optional)" : d.locationKind === "phone" ? "Number or note (optional)" : "Link or note (optional)"}
                    id="cal-location-text"
                    autoComplete="off"
                    maxLength={300}
                    value={d.locationText}
                    error={err("locationText")}
                    onChange={(e) => set({ locationText: e.target.value })}
                  />
                )}
              </div>
              <fieldset className="flex flex-col gap-1.5">
                <legend className="mb-1.5 text-sm font-medium">Color</legend>
                <div className="flex flex-wrap gap-2">
                  {CALENDAR_COLORS.map((c) => (
                    <label key={c.key} className="flex size-9 cursor-pointer items-center justify-center rounded-full has-checked:ring-2 has-checked:ring-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring">
                      <input type="radio" name="color" value={c.key} checked={d.color === c.key} onChange={() => set({ color: c.key })} className="sr-only" />
                      <span aria-hidden="true" className="size-6 rounded-full" style={{ background: c.swatch }} />
                      <span className="sr-only">{c.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </>
          )}

          {step === 3 && (
            <>
              {bookingSoon(d.type) && <Note>{CALENDAR_WORDS.typeSoon}</Note>}
              {data.team.length === 0 && <Note warn>{CALENDAR_WORDS.noTeam}</Note>}
              {d.type === "personal" ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <SelectField
                    label="Whose calendar"
                    id="cal-owner"
                    value={d.ownerUserId}
                    error={err("ownerUserId")}
                    hint={d.ownerUserId ? PERSON_BUSY_WORDS[personBusy(data.busy, d.ownerUserId)] : undefined} // fix round 1, m7: read with the field
                    onChange={(e) => set({ ownerUserId: e.target.value })}
                  >
                    <option value="">Choose a person</option>
                    {data.team.map((m) => (
                      <option key={m.userId} value={m.userId}>{m.email}</option>
                    ))}
                  </SelectField>
                  {d.ownerUserId && (
                    <HoursPicker
                      id="cal-owner-hours"
                      label="Their hours"
                      schedules={data.schedules}
                      person={people[0]!}
                      onChange={(scheduleId) => set({ people: [{ ...people[0]!, scheduleId }] })}
                    />
                  )}
                </div>
              ) : (
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">Who takes bookings</legend>
                  <ul className="flex flex-col divide-y rounded-lg border">
                    {data.team.map((m) => {
                      const on = d.people.find((p) => p.userId === m.userId);
                      return (
                        <li key={m.userId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
                          <label className="flex min-w-0 flex-1 items-center gap-2 text-sm [overflow-wrap:anywhere]">
                            <input
                              type="checkbox"
                              className="size-4 shrink-0 accent-primary"
                              aria-describedby={`cal-busy-${m.userId}`} // fix round 1, m7: their Google busy times, read with the checkbox
                              checked={!!on}
                              onChange={(e) =>
                                set({ people: e.target.checked ? [...d.people, newPerson(m.userId)] : d.people.filter((p) => p.userId !== m.userId) })
                              }
                            />
                            {m.email}
                          </label>
                          {on && (
                            <HoursPicker
                              id={`cal-hours-${m.userId}`}
                              label={`Hours of ${m.email}`}
                              hideLabel
                              schedules={data.schedules}
                              person={on}
                              onChange={(scheduleId) => setPerson(m.userId, { scheduleId })}
                            />
                          )}
                          {on && roundRobin && (
                            <>
                              {/* fix round 1 (m5): a label people see, filled or not; the accessible name adds whose it is */}
                              <span className="flex flex-col gap-1">
                                <label htmlFor={`cal-priority-${m.userId}`} className="text-xs font-medium text-muted-foreground">{CALENDAR_WORDS.priority}</label>
                                <select
                                  id={`cal-priority-${m.userId}`}
                                  aria-label={`Priority of ${m.email}`}
                                  value={String(Math.min(on.priority, 3))}
                                  onChange={(e) => setPerson(m.userId, { priority: Number(e.target.value) })}
                                  className="h-9 rounded-md border border-input bg-card px-3 text-sm"
                                >
                                  {PRIORITIES.map((p) => (
                                    <option key={p.value} value={p.value}>{p.label}</option>
                                  ))}
                                </select>
                              </span>
                              <span className="flex flex-col gap-1">
                                <label htmlFor={`cal-max-${m.userId}`} className="text-xs font-medium text-muted-foreground">{CALENDAR_WORDS.dailyMax}</label>
                                <input
                                  id={`cal-max-${m.userId}`}
                                  type="number"
                                  inputMode="numeric"
                                  min={1}
                                  max={200}
                                  aria-label={`${CALENDAR_WORDS.dailyMax} for ${m.email}`}
                                  aria-describedby="cal-max-hint"
                                  value={on.dailyMax}
                                  onChange={(e) => setPerson(m.userId, { dailyMax: e.target.value })}
                                  className="h-9 w-28 rounded-md border border-input bg-card px-3 text-sm"
                                />
                              </span>
                            </>
                          )}
                          <span id={`cal-busy-${m.userId}`} className="meta basis-full pl-6">{PERSON_BUSY_WORDS[personBusy(data.busy, m.userId)]}</span>
                        </li>
                      );
                    })}
                  </ul>
                </fieldset>
              )}
              {roundRobin && <RoundRobin d={d} saved={calendar ? data.nextUp?.[calendar.id] : undefined} team={data.team} onMode={(rrMode) => set({ rrMode })} />}
              {people.some((p) => p.scheduleId === "new") && <p className="meta">{CALENDAR_WORDS.newHoursHint}</p>}
              {people.length === 0 && <Note warn>{CALENDAR_WORDS.noPeople}</Note>}
              {/* Task R5c-1: a person's daily max out of range reads here too (its key is members.<n>.dailyMax) */}
              <FormError id="cal-members-error" message={err("members") ?? Object.entries(fieldErrors).find(([k]) => k.startsWith("members."))?.[1] ?? null} />
            </>
          )}

          {step === 4 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField label="Times start every" id="cal-interval" value={d.slotIntervalMin} error={err("slotIntervalMin")} onChange={(e) => set({ slotIntervalMin: e.target.value })}>
                {withCurrent(INTERVALS, d.slotIntervalMin).map((n) => (
                  <option key={n} value={n}>{durationWords(n)}</option>
                ))}
              </SelectField>
              <SelectField label="Book at least this far ahead" id="cal-notice" value={d.minNoticeMin} error={err("minNoticeMin")} onChange={(e) => set({ minNoticeMin: e.target.value })}>
                {withCurrent(NOTICES, d.minNoticeMin).map((n) => (
                  <option key={n} value={n}>{durationWords(n)}</option>
                ))}
              </SelectField>
              <SelectField label="Free time before each booking" id="cal-before" value={d.bufferBeforeMin} error={err("bufferBeforeMin")} onChange={(e) => set({ bufferBeforeMin: e.target.value })}>
                {withCurrent(BUFFERS, d.bufferBeforeMin).map((n) => (
                  <option key={n} value={n}>{durationWords(n)}</option>
                ))}
              </SelectField>
              <SelectField label="Free time after each booking" id="cal-after" value={d.bufferAfterMin} error={err("bufferAfterMin")} onChange={(e) => set({ bufferAfterMin: e.target.value })}>
                {withCurrent(BUFFERS, d.bufferAfterMin).map((n) => (
                  <option key={n} value={n}>{durationWords(n)}</option>
                ))}
              </SelectField>
              <TextField
                label="Days ahead customers can book"
                id="cal-days"
                type="number"
                inputMode="numeric"
                min={1}
                max={365}
                value={d.maxDaysAhead}
                error={err("maxDaysAhead")}
                onChange={(e) => set({ maxDaysAhead: e.target.value })}
              />
              <TextField
                label="Most bookings a day (optional)"
                id="cal-cap"
                type="number"
                inputMode="numeric"
                min={1}
                max={200}
                value={d.dailyCap}
                error={err("dailyCap")}
                hint={CALENDAR_WORDS.capHint}
                onChange={(e) => set({ dailyCap: e.target.value })}
              />
              {/* Task R5b-2: the booking page's switches and questions */}
              <fieldset className="flex flex-col gap-2 sm:col-span-2">
                <legend className="mb-1 text-sm font-medium">{CALENDAR_WORDS.pageSettings}</legend>
                <Switch id="cal-listed" label={CALENDAR_WORDS.searchListed} hint={CALENDAR_WORDS.searchListedHint} checked={d.searchListed} onChange={(v) => set({ searchListed: v })} />
                <Switch id="cal-confirm" label={CALENDAR_WORDS.confirmNewBookers} hint={CALENDAR_WORDS.confirmNewBookersHint} checked={d.confirmNewBookers} onChange={(v) => set({ confirmNewBookers: v })} />
                <Switch id="cal-leads" label={CALENDAR_WORDS.startedLeads} hint={CALENDAR_WORDS.startedLeadsHint} checked={d.startedLeads} onChange={(v) => set({ startedLeads: v })} />
                <Switch id="cal-repeat" label={CALENDAR_WORDS.repeatBooking} hint={CALENDAR_WORDS.repeatBookingHint} checked={d.repeatBooking} onChange={(v) => set({ repeatBooking: v })} />
              </fieldset>
              <fieldset className="flex flex-col gap-2 sm:col-span-2" aria-describedby="cal-questions-hint">
                <legend className="mb-1 text-sm font-medium">{CALENDAR_WORDS.questions}</legend>
                <p id="cal-questions-hint" className="meta -mt-1">{data.fields.length > 0 ? CALENDAR_WORDS.questionsHint : CALENDAR_WORDS.noFields}</p>
                {data.fields.length > 0 && (
                  <ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                    {data.fields.map((f) => (
                      <li key={f.key}>
                        <label className="flex min-h-8 items-center gap-2 text-sm [overflow-wrap:anywhere]">
                          <input
                            type="checkbox"
                            className="size-4 shrink-0 accent-primary"
                            checked={d.questions.includes(f.key)}
                            disabled={!d.questions.includes(f.key) && d.questions.filter((k) => data.fields.some((x) => x.key === k)).length >= 5}
                            onChange={(e) => set({ questions: e.target.checked ? [...d.questions, f.key] : d.questions.filter((k) => k !== f.key) })}
                          />
                          {f.label}
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
                <FormError id="cal-questions-error" message={err("questions")} />
              </fieldset>
              {/* Task R5b-3 (D18): what customers may change through their booking's links, and until when */}
              <fieldset className="flex flex-col gap-2 sm:col-span-2">
                <legend className="mb-1 text-sm font-medium">{CALENDAR_WORDS.changes}</legend>
                <Switch id="cal-reschedule" label={CALENDAR_WORDS.allowReschedule} hint={CALENDAR_WORDS.allowRescheduleHint} checked={d.allowReschedule} onChange={(v) => set({ allowReschedule: v })} />
                <Switch id="cal-cancel" label={CALENDAR_WORDS.allowCancel} hint={CALENDAR_WORDS.allowCancelHint} checked={d.allowCancel} onChange={(v) => set({ allowCancel: v })} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <SelectField label={CALENDAR_WORDS.changeHours} id="cal-change-hours" value={d.changeHours} error={err("changeHours")} onChange={(e) => set({ changeHours: e.target.value })}>
                    {withCurrent(CHANGE_HOURS, d.changeHours).map((n) => (
                      <option key={n} value={n}>{n === 0 ? CALENDAR_WORDS.changeUntilStart : `${durationWords(n * 60)} before`}</option>
                    ))}
                  </SelectField>
                </div>
                <TextAreaField
                  label={CALENDAR_WORDS.changeMessage}
                  id="cal-change-message"
                  rows={2}
                  maxLength={500}
                  value={d.changeMessage}
                  error={err("changeMessage")}
                  hint={CALENDAR_WORDS.changeMessageHint}
                  onChange={(e) => set({ changeMessage: e.target.value })}
                />
              </fieldset>
              {/* Task R5d-1 (EN505 (4)): a paid booking's balance as an invoice after the visit, on by default */}
              <div className="sm:col-span-2">
                <Switch id="cal-balance" label={CALENDAR_WORDS.balanceInvoice} hint={CALENDAR_WORDS.balanceInvoiceHint} checked={d.balanceInvoice} onChange={(v) => set({ balanceInvoice: v })} />
              </div>
            </div>
          )}
          <FormError id="cal-error" message={general} />
        </div>
        {step === 1 && <p className="flex items-center gap-2 border-t bg-surface-2 px-5 py-3 text-[0.8125rem] text-muted-foreground max-md:px-4">{CALENDAR_WORDS.nextHint}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-4 max-md:px-4">
          {step > first && (
            <Button type="button" variant="ghost" className="mr-auto" disabled={busy} onClick={() => setStep(step - 1)}>
              Back
            </Button>
          )}
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          {editing && step < 4 && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => setStep(step + 1)}>
              Next
            </Button>
          )}
          {editing ? (
            <Button type="button" disabled={busy} onClick={() => void save()}>
              Save calendar
            </Button>
          ) : (
            <Button type="submit" disabled={busy}>
              {step < 4 ? "Next" : "Make calendar"}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  );
}

// Task R5c-1: the mode switch, each with its sentence; the daily max's hint; who gets the next booking (the saved calendar's order, read
// from calendar_next_up, which counts its bookings; a new calendar shows it once made) and that the booking page names nobody before.
function RoundRobin({ d, saved, team, onMode }: { d: Draft; saved: string[] | undefined; team: Team; onMode: (mode: RoundRobinMode) => void }) {
  return (
    <>
      <p id="cal-max-hint" className="meta">{CALENDAR_WORDS.dailyMaxHint}</p>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{CALENDAR_WORDS.rrMode}</legend>
        {RR_MODES.map((m) => (
          <label key={m.key} className="flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 has-checked:border-primary has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring">
            <input type="radio" name="rr-mode" value={m.key} checked={d.rrMode === m.key} onChange={() => onMode(m.key)} className="mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-none" />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium">{m.label}</span>
              <span className="meta">{m.explain}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {saved && <p className="text-sm [overflow-wrap:anywhere]">{nextUpWords(saved.filter((id) => d.people.some((p) => p.userId === id)).map((id) => emailOf(team, id)))}</p>}
      <p className="meta">{CALENDAR_WORDS.rrPage}</p>
    </>
  );
}

function HoursPicker({ id, label, hideLabel = false, schedules, person, onChange }: {
  id: string; label: string; hideLabel?: boolean; schedules: ScheduleRow[]; person: Person; onChange: (scheduleId: string) => void;
}) {
  const options = schedulesFor(schedules, person.userId);
  const select = (
    <select id={id} value={person.scheduleId} onChange={(e) => onChange(e.target.value)} aria-label={hideLabel ? label : undefined} className="h-9 max-w-full min-w-0 rounded-md border border-input bg-card px-3 text-sm">
      {options.map((s) => (
        <option key={s.id} value={s.id}>{s.owner_user_id ? s.name : `${s.name} (the business's)`}</option>
      ))}
      {!options.some((s) => s.owner_user_id === person.userId) && <option value="new">{CALENDAR_WORDS.newHours}</option>}
    </select>
  );
  if (hideLabel) return select;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      {select}
    </div>
  );
}

function TypeIcon({ type }: { type: CalendarType }) {
  const Icon = TYPE_ICONS[type];
  return (
    <span aria-hidden="true" className="flex size-9 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
      <Icon className="size-[18px]" />
    </span>
  );
}

function Switch({ id, label, hint, checked, onChange }: { id: string; label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start gap-2.5 rounded-lg border px-3 py-2.5">
      <input id={id} type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={checked} aria-describedby={`${id}-hint`} onChange={(e) => onChange(e.target.checked)} />
      <div className="flex min-w-0 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        <p id={`${id}-hint`} className="meta">{hint}</p>
      </div>
    </div>
  );
}

export function Note({ children, warn = false }: { children: string; warn?: boolean }) {
  const Icon = warn ? TriangleAlert : Info;
  return (
    <p className={cn("flex items-start gap-2 rounded-lg border px-3 py-2.5 text-[0.8125rem] leading-5", warn ? "border-warning/30 bg-warning-soft text-warning" : "border-brand/25 bg-brand-soft text-brand-strong")}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}
