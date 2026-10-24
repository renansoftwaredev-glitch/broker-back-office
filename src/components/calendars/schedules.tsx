"use client";

import { CalendarClock, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { flatWeek, WeekRanges, weekOf, type Week } from "@/components/business-hours-form";
import { EmptyState } from "@/components/empty-state";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { RowMenu } from "@/components/ui/row-menu";
import { useSubmit } from "@/components/use-submit";
import { deleteOverride, deleteSchedule, saveOverride, saveSchedule } from "@/lib/actions/calendars";
import { CALENDAR_WORDS, overrideWords, weekSummary } from "@/lib/calendars/words";
import { zoneWords } from "@/lib/time";
import { type CalendarRow, ConfirmDelete, emailOf, type HoursRow, Modal, openModal, type ScheduleRow, startingHours, type Team } from "./shared";

// Reusable weekly schedules (Task R5a-2): the Availability tab (owners and admins: the business's and everyone's) and My availability (each
// person: their own). Each schedule is a week of hours in its own time zone, with special dates that close a day or change its hours (one
// date, a range, every 2 weeks from the first date, or one weekday of a season). A new schedule starts from the business hours (EN372).

type Override = ScheduleRow["overrides"][number];
export type SchedulesProps = {
  clientId: number;
  schedules: ScheduleRow[];
  calendars: CalendarRow[];
  team: Team;
  businessHours: HoursRow[];
  defaultZone: string;
  timeZones: string[];
  /** My availability: only the signed-in person's own schedules, always theirs. */
  me: { userId: string; email: string } | null;
};

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function Schedules({ clientId, schedules, calendars, team, businessHours, defaultZone, timeZones, me }: SchedulesProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState<{ kind: "schedule"; schedule: ScheduleRow | null; n: number } | { kind: "date"; schedule: ScheduleRow; date: Override | null; n: number } | null>(null);
  const [deleting, setDeleting] = useState<{ schedule: ScheduleRow; date: Override | null } | null>(null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (open) openModal(dialog);
  }, [open]);
  const n = (open?.n ?? 0) + 1;
  const usedBy = (s: ScheduleRow) => calendars.filter((c) => c.members.some((m) => m.schedule_id === s.id)).map((c) => c.name);
  const whose = (s: ScheduleRow) => (s.owner_user_id === null ? "The business's" : me ? "Yours" : emailOf(team, s.owner_user_id));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="meta max-w-prose">{me ? CALENDAR_WORDS.myIntro : `${CALENDAR_WORDS.availabilityIntro} ${CALENDAR_WORDS.fromBusinessHours}`}</p>
        <Button variant="outline" className="max-md:h-11 max-md:w-full" onClick={() => (setSaid(""), setOpen({ kind: "schedule", schedule: null, n }))}>
          <Plus aria-hidden="true" />
          {me && schedules.length === 0 ? CALENDAR_WORDS.setHours : CALENDAR_WORDS.newSchedule}
        </Button>
      </div>
      {schedules.length === 0 ? (
        <EmptyState icon={CalendarClock} title={CALENDAR_WORDS.noSchedules}>{me ? CALENDAR_WORDS.myNone : CALENDAR_WORDS.fromBusinessHours}</EmptyState>
      ) : (
        <ul className="grid gap-4 xl:grid-cols-2" aria-label="Schedules">
          {schedules.map((s) => {
            const used = usedBy(s);
            return (
              <li key={s.id} className="card flex min-w-0 flex-col gap-3 p-4" aria-labelledby={`schedule-${s.id}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 id={`schedule-${s.id}`} className="font-semibold [overflow-wrap:anywhere]">{s.name}</h3>
                    <p className="meta [overflow-wrap:anywhere]">{`${whose(s)} · ${zoneWords(s.timezone)}`}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button variant="outline" size="sm" aria-label={`Edit hours of ${s.name}`} onClick={() => (setSaid(""), setOpen({ kind: "schedule", schedule: s, n }))}>
                      Edit hours
                    </Button>
                    <RowMenu label={`More for ${s.name}`} items={[{ label: "Delete schedule", destructive: true, opens: true, run: () => setDeleting({ schedule: s, date: null }) }]} />
                  </div>
                </div>
                <p className="text-sm">{weekSummary(s.rules)}</p>
                <p className="meta">{used.length ? `Calendars on it: ${used.join(", ")}` : "No calendar books on it yet."}</p>
                <div className="flex flex-col gap-2 border-t pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-medium">{CALENDAR_WORDS.specialDates}</h4>
                    <Button variant="ghost" size="sm" aria-label={`Add a special date to ${s.name}`} onClick={() => (setSaid(""), setOpen({ kind: "date", schedule: s, date: null, n }))}>
                      <Plus aria-hidden="true" />
                      {CALENDAR_WORDS.addDate}
                    </Button>
                  </div>
                  {s.overrides.length === 0 ? (
                    <p className="meta">{CALENDAR_WORDS.noDates}</p>
                  ) : (
                    <ul className="flex flex-col divide-y" aria-label={`Special dates of ${s.name}`}>
                      {s.overrides.map((o) => (
                        <li key={o.id} className="flex items-center justify-between gap-3 py-2">
                          <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
                            {o.label && <b className="font-medium">{`${o.label}: `}</b>}
                            {overrideWords(o)}
                          </span>
                          <RowMenu
                            label={`More for ${o.label ?? overrideWords(o)}`}
                            items={[
                              { label: "Edit date", opens: true, run: () => (setSaid(""), setOpen({ kind: "date", schedule: s, date: o, n })) },
                              { label: "Delete date", destructive: true, opens: true, run: () => setDeleting({ schedule: s, date: o }) },
                            ]}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p role="status" className="meta min-h-5">{said}</p>
      {open?.kind === "schedule" && (
        <ScheduleDialog
          key={open.n}
          dialog={dialog}
          clientId={clientId}
          schedule={open.schedule}
          team={team}
          me={me}
          start={open.schedule ? open.schedule.rules : startingHours(businessHours)}
          defaultZone={defaultZone}
          timeZones={timeZones}
          onClose={() => setOpen(null)}
          onDone={setSaid}
        />
      )}
      {open?.kind === "date" && <DateDialog key={open.n} dialog={dialog} schedule={open.schedule} date={open.date} onClose={() => setOpen(null)} onDone={setSaid} />}
      {deleting && (
        <ConfirmDelete
          title={deleting.date ? `Delete this special date of ${deleting.schedule.name}?` : `Delete ${deleting.schedule.name}?`}
          body={deleting.date ? `${overrideWords(deleting.date)}. The weekly hours apply on it again.` : "Its weekly hours and special dates go. A schedule a calendar books on cannot be deleted."}
          action={deleting.date ? "Delete date" : "Delete schedule"}
          run={() => (deleting.date ? deleteOverride({ id: deleting.date.id }) : deleteSchedule({ id: deleting.schedule.id }))}
          onClosed={() => setDeleting(null)}
          onDeleted={() => setSaid(deleting.date ? "Deleted the special date." : `Deleted ${deleting.schedule.name}.`)}
        />
      )}
    </>
  );
}

// "Whose hours" is chosen when the schedule is made only: a calendar may book its person on it, so the database refuses to give it to
// someone else then (BK013, fix round 1, I1).
export function ScheduleDialog({ dialog, clientId, schedule, team, me, start, defaultZone, timeZones, onClose, onDone }: {
  dialog: RefObject<HTMLDialogElement | null>; clientId: number; schedule: ScheduleRow | null; team: Team; me: SchedulesProps["me"]; start: HoursRow[]; defaultZone: string;
  timeZones: string[]; onClose: () => void; onDone: (message: string) => void;
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [week, setWeek] = useState<Week>(() => weekOf(start));
  const [owner, setOwner] = useState(schedule ? (schedule.owner_user_id ?? "") : (me?.userId ?? ""));
  const [name, setName] = useState(schedule?.name ?? (me ? `${me.email}'s hours` : "Business hours"));
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const zone = String(new FormData(event.currentTarget).get("sch-zone") ?? "");
    const saved = await submit(() => saveSchedule({ clientId, id: schedule?.id ?? null, name, timeZone: zone, ownerUserId: owner || null, rules: flatWeek(week) }));
    if (!saved) return;
    dialog.current?.close();
    onDone(schedule ? `Saved ${name.trim()}.` : `Made ${name.trim()}.`);
    router.refresh();
  }
  const err = (field: string) => fieldErrors[field] ?? null;
  return (
    <Modal dialog={dialog} wide title={schedule ? `Edit ${schedule.name}` : CALENDAR_WORDS.newSchedule} sub={schedule ? undefined : CALENDAR_WORDS.fromBusinessHours} onClose={onClose}>
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Name" id="sch-name" autoComplete="off" maxLength={80} value={name} error={err("name")} onChange={(e) => setName(e.target.value)} />
          {!me && !schedule && (
            <SelectField label="Whose hours" id="sch-owner" value={owner} error={err("ownerUserId")} onChange={(e) => setOwner(e.target.value)}>
              <option value="">The business</option>
              {team.map((m) => (
                <option key={m.userId} value={m.userId}>{m.email}</option>
              ))}
            </SelectField>
          )}
          <SelectField label="Time zone" id="sch-zone" defaultValue={schedule?.timezone ?? defaultZone} error={err("timeZone")}>
            {timeZones.map((zone) => (
              <option key={zone} value={zone}>{zone}</option>
            ))}
          </SelectField>
        </div>
        <fieldset className="flex flex-col">
          <legend className="text-sm font-medium">Weekly hours</legend>
          <WeekRanges week={week} onChange={setWeek} editable fieldErrors={fieldErrors} field="rules" />
        </fieldset>
        <FormError id="sch-error" message={err("rules") ?? (error && Object.keys(fieldErrors).length === 0 ? error : null)} />
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            Save hours
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function DateDialog({ dialog, schedule, date, onClose, onDone }: {
  dialog: RefObject<HTMLDialogElement | null>; schedule: ScheduleRow; date: Override | null; onClose: () => void; onDone: (message: string) => void;
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [repeat, setRepeat] = useState(date?.every_2_weeks ? "every2" : date?.weekday != null ? "weekday" : "each");
  const [closed, setClosed] = useState(date?.closed ?? true);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (field: string) => String(form.get(field) ?? "");
    const startsOn = text("ov-starts");
    const saved = await submit(() =>
      saveOverride({
        scheduleId: schedule.id, id: date?.id ?? null, label: text("ov-label"), startsOn, endsOn: text("ov-ends") || startsOn,
        weekday: repeat === "weekday" ? Number(text("ov-weekday")) : null, every2Weeks: repeat === "every2", closed,
        opens: closed ? null : text("ov-opens"), closes: closed ? null : text("ov-closes"),
      }),
    );
    if (!saved) return;
    dialog.current?.close();
    onDone(date ? "Saved the special date." : `Added a special date to ${schedule.name}.`);
    router.refresh();
  }
  const err = (field: string) => fieldErrors[field] ?? null;
  const radio = "size-4 shrink-0 accent-primary";
  return (
    <Modal dialog={dialog} title={date ? "Edit special date" : CALENDAR_WORDS.addDate} sub={schedule.name} onClose={onClose}>
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
        <TextField label="Name (optional)" id="ov-label" autoComplete="off" maxLength={80} defaultValue={date?.label ?? ""} error={err("label")} hint="Like Inventory day or Summer hours" />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="From" id="ov-starts" type="date" defaultValue={date?.starts_on ?? ""} error={err("startsOn")} />
          <TextField label="To (optional)" id="ov-ends" type="date" defaultValue={date && date.ends_on !== date.starts_on ? date.ends_on : ""} error={err("endsOn")} hint="Leave empty for one day" />
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Which days</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="ov-repeat" className={radio} checked={repeat === "each"} onChange={() => setRepeat("each")} />
            Every day from the first date to the last
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="ov-repeat" className={radio} checked={repeat === "every2"} onChange={() => setRepeat("every2")} />
            Every 2 weeks, from the first date
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="ov-repeat" className={radio} checked={repeat === "weekday"} onChange={() => setRepeat("weekday")} />
            One weekday in that time, like summer Fridays
          </label>
          {repeat === "weekday" && (
            <SelectField label="Weekday" id="ov-weekday" defaultValue={String(date?.weekday ?? 5)} error={err("weekday")}>
              {WEEKDAYS.map((day, i) => (
                <option key={day} value={i}>{day}</option>
              ))}
            </SelectField>
          )}
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Hours on those days</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="ov-closed" className={radio} checked={closed} onChange={() => setClosed(true)} />
            Closed
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="ov-closed" className={radio} checked={!closed} onChange={() => setClosed(false)} />
            Open at other hours
          </label>
          {!closed && (
            <div className="grid grid-cols-2 gap-4">
              <TextField label="Opens" id="ov-opens" type="time" defaultValue={date?.opens?.slice(0, 5) ?? "09:00"} error={err("opens")} />
              <TextField label="Closes" id="ov-closes" type="time" defaultValue={date?.closes?.slice(0, 5) ?? "13:00"} error={err("closes")} />
            </div>
          )}
        </fieldset>
        <FormError id="ov-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            Save date
          </Button>
        </div>
      </form>
    </Modal>
  );
}
