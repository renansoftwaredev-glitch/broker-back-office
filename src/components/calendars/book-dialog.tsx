"use client";

import { CalendarPlus, ChevronLeft, ChevronRight } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { ContactPicker, type PickedContact } from "@/components/contact-picker";
import { FormError, SelectField, TextAreaField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { bookAppointment, bookSeries, calendarSlots, changeSeries, moveAppointment, sendDepositLink, sendOnceLink } from "@/lib/actions/calendars";
import { anywayQuestion, BOARD_WORDS, type BookCalendar, clock, dayLong, dayShort, localSpot, memberFor, zoneName } from "@/lib/calendars/board";
import { type PlanVisit, SERIES_WORDS, seriesWords, type Taken } from "@/lib/calendars/series";
import { hasBookingPage } from "@/lib/calendars/words";
import { DEMO_WORDS } from "@/lib/demo/words";
import { addDays, isoToWallClock, localDate, wallClockToIso } from "@/lib/time";
import { cn } from "cn";
import { PlanList, REPEAT_START, RepeatFields, repeatProblem, type RepeatState, ruleOf } from "./repeat-fields";
import { Modal, openModal } from "./shared";

// Book (Task R5a-3, spec R5a "Booking from the record", D13; Ruling EN373): one dialog for the Calendar page, the contact page, the deal page
// and the Conversations thread. Pick a calendar (and its service on a service menu), a day and one of its free times from the slot engine,
// the contact (fixed on a record; else picked or typed), then Book. A booking from a deal links the deal. A time the calendar does not
// offer ("Another time") is asked about with the reason named, and booked only on "Book anyway"; a taken time is never booked (the free
// times are read again). Move (from the Calendar's panel) is the same dialog on the appointment's own calendar and person, free times only.
// Task R5b-3 (D12): on a record's contact, "Send a one-time link" instead: the contact picks a time on the calendar's page themselves, by a
// link that books once within 7 days, sent by text or email through the send gate.
// Task R5d-2 (D11): "Repeats every..." books the first visit and its series in one go; when a later visit's time is taken, the dialog first
// shows each one and asks what happens to them (left out, or the nearest free time that day). Move on a repeating visit asks which visits
// (this one, this and the following ones, all ahead) and, for more than one, shows the ones whose new time is taken first; the contact can
// be told once.

export type BookContext = {
  clientId: number;
  timeZone: string;
  business: string;
  calendars: BookCalendar[];
  contact?: { id: number; name: string } | null; // a record's contact; none: the dialog picks one or takes a new one
  dealId?: number | null;
  demo?: boolean; // DS-9 fix round 1 (EN846 I1): a typed demo client: the booking only, no one-time link, deposit or Tell, and the reason
};
// series: it repeats; held: its series waits on Confirm new bookers (no Tell box, fix 1, I3)
export type MoveTarget = { id: number; who: string; calendarId: number; member: string; serviceId: number | null; startsAt: string; series?: boolean; held?: boolean };
type Slot = { startsAt: string; member: string; label: string };

export function BookDialog({ ctx, preset, move, onClose, onDone }: {
  ctx: BookContext;
  preset?: { calendarId?: number; startsAt?: string; member?: string }; // member: the free cell's one person (fix round 1, m10)
  move?: MoveTarget;
  onClose: () => void;
  onDone: (words: string) => void;
}) {
  const { clientId, timeZone, business, calendars } = ctx;
  const dialog = useRef<HTMLDialogElement>(null);
  const anywayButton = useRef<HTMLButtonElement>(null);
  const today = localDate(new Date(), timeZone);
  const zone = zoneName(timeZone, "longGeneric"); // fix round 1 (M1): whose time the free times and Another time are in
  const [calendarId, setCalendarId] = useState(move?.calendarId ?? preset?.calendarId ?? calendars[0]?.id ?? 0);
  const cal = calendars.find((c) => c.id === calendarId);
  const [serviceId, setServiceId] = useState<number | null>(move?.serviceId ?? cal?.services[0]?.id ?? null);
  const startAt = move?.startsAt ?? preset?.startsAt;
  const [day, setDay] = useState(startAt ? localSpot(startAt, timeZone).day : today);
  // Ruling EN500: the Day field shows exactly what it holds, "" included (a part being typed that starts with 0, as in 11/01), so React never
  // writes the last full day back over a person's typing; `day` changes only with a full date
  const [dayField, setDayField] = useState(day);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [reason, setReason] = useState("");
  const [chosen, setChosen] = useState<string>(preset?.startsAt ?? ""); // a free start, or "other"
  const [other, setOther] = useState(preset?.startsAt ? isoToWallClock(preset.startsAt, timeZone).slice(11, 16) : ""); // "HH:MM" on `day`
  const [picked, setPicked] = useState<PickedContact | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  // Task R5d-1: Book from the record can ask for the service's deposit: its pay link by email or text once booked (one request id each)
  const [deposit, setDeposit] = useState<"" | "email" | "sms">("");
  const depositIds = useRef({ sms: crypto.randomUUID(), email: crypto.randomUUID() });
  const takesDeposit = !move && !!cal && (cal.services.length > 0 ? !!cal.services.find((s) => s.id === serviceId)?.deposit : !!cal.deposit);
  // "Send a one-time link": a new booking for a record's contact, on a calendar whose page books. DS-10 fix round 1 (EN852 R2): a demo
  // client's reason shows only where a send was taken out: the link, the deposit, or a moved repeating visit's Tell
  const onceLink = !move && !!ctx.contact && !!cal && hasBookingPage(cal.type);
  const sendRemoved = move ? !!move.series && !move.held : onceLink || takesDeposit;
  const goTo = (next: string) => (setDay(next), setDayField(next), setAsk(null)); // the day before or after: the field and the day
  // Task R5d-2: the repeat (a new booking), or which visits a move of a repeating one takes; the plan shown before either is made
  const [repeat, setRepeat] = useState<RepeatState>(REPEAT_START);
  const [scope, setScope] = useState<"one" | "following" | "all">("one");
  const [tell, setTell] = useState(!ctx.demo);
  const [taken, setTaken] = useState<Taken>("skip");
  const [plan, setPlan] = useState<{ key: string; inputs: string; visits: PlanVisit[] } | null>(null);
  const planHeading = useRef<HTMLDivElement>(null);
  const changeId = useRef(crypto.randomUUID());
  const series = !move ? repeat.on : !!move.series && scope !== "one";
  const reads = useRef(0);

  useEffect(() => openModal(dialog), []);
  useEffect(() => {
    if (ask) anywayButton.current?.focus();
  }, [ask]);

  // the day's free times, read again whenever the calendar, the service or the day changes (only the newest answer is shown)
  // `first`: the dialog's first read, whose preset time (a free time clicked on the Calendar) becomes Another time if it is no longer free
  async function load(first = false) {
    if (!cal) return;
    const ticket = ++reads.current;
    setSlots(null);
    const result = await calendarSlots({
      calendarId: cal.id,
      from: wallClockToIso(`${day}T00:00`, timeZone)!,
      to: wallClockToIso(`${addDays(day, 1)}T00:00`, timeZone)!,
      timeZone,
      memberId: move?.member ?? null,
      serviceId: cal.services.length > 0 ? serviceId : null,
    }).catch(() => null);
    if (ticket !== reads.current) return;
    if (!result || !result.ok) {
      setSlots([]);
      setReason(result ? result.error : "Could not reach the server. Check your connection and try again.");
      return;
    }
    const order = cal.members.map((m) => m.userId);
    const byStart = new Map<string, Slot>();
    for (const s of [...result.data.slots].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || order.indexOf(a.member) - order.indexOf(b.member)))
      if (!byStart.has(s.startsAt) && s.startsAt !== move?.startsAt) byStart.set(s.startsAt, { startsAt: s.startsAt, member: s.member, label: clock(s.startsAt, timeZone) });
    const list = [...byStart.values()];
    setSlots(list);
    setReason(list.length === 0 ? (result.data.reasons[0]?.reason ?? "No free times") : "");
    setChosen((now) => (now === "other" || list.some((s) => s.startsAt === now) ? now : first && now && !move ? "other" : ""));
  }
  const firstRead = useRef(true);
  useEffect(() => {
    void load(firstRead.current);
    firstRead.current = false;
  }, [calendarId, serviceId, day]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => dialog.current?.close();
  const slot = slots?.find((s) => s.startsAt === chosen);
  const email = (userId: string) => cal?.members.find((m) => m.userId === userId)?.email ?? "";
  const when = chosen === "other" ? (other ? wallClockToIso(`${day}T${other}`, timeZone) : null) : slot?.startsAt;

  // Task R5d-2: a plan shows only while what it was made for is what the dialog holds (a change asks for a new plan at the next Book)
  const planFor = JSON.stringify([calendarId, serviceId, day, chosen, other, repeat, scope]);

  // `anyway`: the "Book anyway" button only (a button of its own, never the form's Enter: EN373 wants the explicit confirm). `takenNow`:
  // the plan's choice for taken times (Task R5d-2), which shows the plan again at once
  async function send(form: HTMLFormElement, anyway: boolean, takenNow: Taken = taken) {
    if (busy || !cal) return;
    setError(null);
    if (!anyway) setAsk(null);
    if (!when) return setError(chosen === "other" ? "Enter the time." : "Choose a time.");
    const data = new FormData(form);
    const text = (field: string) => String(data.get(field) ?? "").trim();
    const typed = [text("nc-first_name"), text("nc-last_name")].filter(Boolean).join(" ");
    const who = move
      ? { name: move.who }
      : ctx.contact
        ? { name: ctx.contact.name, contactId: ctx.contact.id }
        : picked?.kind === "contact"
          ? { name: picked.row.name, contactId: picked.row.id }
          : picked?.kind === "new"
            ? { name: typed || text("nc-email") || text("nc-phone"), newContact: { name: typed, phone: text("nc-phone"), email: text("nc-email") } }
            : null;
    if (!who) return setError("Choose a contact, or A new contact.");
    const { name, ...booker } = who;
    setBusy(true);
    try {
      if (series) return await sendSeries(name, booker, anyway, takenNow, text("book-notes"));
      const result = move
        ? move.series
          ? await changeSeries({ id: move.id, scope: "one", action: "move", startsAt: when, taken: "skip", dryRun: false, tell: tell && !move.held, requestId: changeId.current })
          : await moveAppointment({ id: move.id, startsAt: when })
        : await bookAppointment({
            calendarId: cal.id, startsAt: when, ...booker, serviceId: cal.services.length > 0 ? serviceId : null,
            // Task R5c-1: a round robin calendar chooses its person itself (its order), unless the time is the free cell's of one person (m10)
            memberId: memberFor(cal, chosen, slot?.member ?? null, preset), notes: text("book-notes"), dealId: ctx.dealId ?? null, timeZone, anyway,
          });
      if (result.ok) {
        const booked = `${move ? "Moved" : "Booked"} ${name}: ${dayLong(localSpot(when, timeZone).day)} at ${clock(when, timeZone)}.${toldWords(result.data, name)}`;
        let asked = "";
        if (takesDeposit && deposit && !move) {
          const sent = await sendDepositLink({ appointmentId: (result.data as { id: number }).id, channel: deposit, requestId: depositIds.current[deposit] });
          asked = sent.ok ? ` Asked for the deposit by ${deposit === "sms" ? "text" : "email"}: it shows as Pending payment until it is paid.` : ` The deposit link did not go: ${sent.error}`;
        }
        close();
        onDone(booked + asked);
        return;
      }
      if (result.anyway) return setAsk(anywayQuestion(result.anyway, cal, business));
      setError(Object.values(result.fieldErrors ?? {})[0] ?? result.error);
      void load(); // a taken time (BK001): the free times as they are now, the next ones among them
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  // Task R5d-2: a repeating booking, or a move of more than one visit: its plan first (rolled back by the database), then the change itself
  // once nothing in it is taken, or once the person chose what happens to the taken ones (the plan shown is the plan made)
  async function sendSeries(name: string, booker: { contactId?: number; newContact?: { name: string; phone: string; email: string } }, anyway: boolean, takenNow: Taken, notes: string) {
    if (!cal || !when) return;
    const problem = move ? null : repeatProblem(repeat); // fix 1 (M7)
    if (problem) return setError(problem);
    const book = {
      calendarId: cal.id, startsAt: when, ...booker, serviceId: cal.services.length > 0 ? serviceId : null, notes, dealId: ctx.dealId ?? null, timeZone, anyway,
      memberId: memberFor(cal, chosen, slot?.member ?? null, preset) ?? slot?.member ?? cal.members[0]?.userId ?? null,
    };
    const rule = ruleOf(repeat, day);
    const ask = (dryRun: boolean) =>
      move
        ? changeSeries({ id: move.id, scope, action: "move", startsAt: when, taken: takenNow, dryRun, tell: tell && !move.held, requestId: changeId.current })
        : bookSeries({ book, rule, taken: takenNow, dryRun });
    const failed = (result: { error: string; anyway?: string; fieldErrors?: Record<string, string> }) => {
      if (result.anyway) return setAsk(anywayQuestion(result.anyway, cal, business));
      setError(Object.values(result.fieldErrors ?? {})[0] ?? result.error);
    };
    const key = JSON.stringify([move ? [scope, when] : book, rule, takenNow]);
    if (plan?.key !== key) {
      const dry = await ask(true);
      if (!dry.ok) return failed(dry);
      setPlan({ key, inputs: planFor, visits: dry.data.visits });
      // the plan takes focus when it first shows; a new choice for taken times keeps focus on that choice
      if (dry.data.visits.some((v) => v.problem || v.moved)) return void (plan?.inputs !== planFor && requestAnimationFrame(() => planHeading.current?.focus()));
    }
    const made = await ask(false);
    if (!made.ok) return failed(made);
    const visits: PlanVisit[] = made.data.visits;
    const done = visits.filter((v) => !v.problem).length;
    const out = visits.length - done;
    close();
    if (move) return onDone(`Moved ${done} ${done === 1 ? "visit" : "visits"} of ${name}${out ? `; ${out} kept at the old time` : ""}.${toldWords(made.data, name)}`);
    const words = seriesWords(rule, { day, time: isoToWallClock(when, timeZone).slice(11, 16) });
    onDone(`Booked ${name}: ${dayLong(day)} at ${clock(when, timeZone)} and ${done} more ${done === 1 ? "visit" : "visits"} so far${out ? `; ${out} left out (taken)` : ""}. ${words}.`);
  }

  const title = move ? `Move ${move.who}'s appointment` : ctx.contact ? `Book an appointment for ${ctx.contact.name}` : "Book an appointment";
  return (
    <Modal dialog={dialog} title={title} sub={move ? `${cal?.name ?? ""} with ${email(move.member)}.${move.series ? "" : " Free times only."}` : "Pick a calendar, a day and a free time."} onClose={onClose} wide>
      <form
        method="post"
        noValidate
        onSubmit={(e: FormEvent<HTMLFormElement>) => (e.preventDefault(), void send(e.currentTarget, false))}
        className="flex flex-col gap-4 px-5 pb-5 max-md:px-4"
      >
        {!move && (
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectField
              label="Calendar"
              id="book-calendar"
              value={calendarId}
              onChange={(e) => {
                const next = calendars.find((c) => c.id === Number(e.target.value));
                setCalendarId(Number(e.target.value));
                setServiceId(next?.services[0]?.id ?? null);
                setAsk(null);
              }}
            >
              {calendars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
            {cal && cal.services.length > 0 && (
              <SelectField label="Service" id="book-service" value={serviceId ?? ""} onChange={(e) => (setServiceId(Number(e.target.value)), setAsk(null))}>
                {cal.services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {`${s.name} (${s.durationMin} min)`}
                  </option>
                ))}
              </SelectField>
            )}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="book-day" className="text-sm font-medium">
            Day
          </label>
          <div className="flex items-center gap-1.5">
            <Button type="button" variant="outline" size="icon-sm" aria-label="The day before" onClick={() => goTo(addDays(day, -1))}>
              <ChevronLeft aria-hidden="true" />
            </Button>
            <input
              id="book-day"
              type="date"
              value={dayField}
              min={move ? today : undefined}
              onChange={(e) => (setDayField(e.target.value), e.target.value && (setDay(e.target.value), setAsk(null)))}
              className="h-9 min-w-0 flex-1 rounded-md border border-input bg-card px-3 text-sm"
            />
            <Button type="button" variant="outline" size="icon-sm" aria-label="The day after" onClick={() => goTo(addDays(day, 1))}>
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">{`Free times on ${dayLong(day)} (${zone})`}</legend>
          <p aria-live="polite" className="meta empty:hidden">
            {slots === null ? "Finding free times…" : slots.length === 0 ? `No free times: ${reason}.` : ""}
          </p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {(slots ?? []).map((s) => (
              <SlotChoice key={s.startsAt} value={s.startsAt} checked={chosen === s.startsAt} label={s.label} name={cal && cal.members.length > 1 && cal.type !== "round_robin" ? `${s.label} with ${email(s.member)}` : s.label} onPick={(v) => (setChosen(v), setAsk(null))} />
            ))}
            {(!move || move.series) && <SlotChoice value="other" checked={chosen === "other"} label="Another time" name="Another time" onPick={(v) => (setChosen(v), setAsk(null))} />}
          </div>
          {slot && cal && cal.members.length > 1 && (cal.type === "round_robin" && !move ? (
            <p className="meta">{memberFor(cal, chosen, slot.member, preset) ? `With ${email(memberFor(cal, chosen, slot.member, preset)!)}` : BOARD_WORDS.roundRobinNext}</p>
          ) : (
            <p className="meta">{`With ${email(slot.member)}`}</p>
          ))}
          {chosen === "other" && (
            <div className="flex max-w-56 flex-col gap-1.5">
              <label htmlFor="book-time" className="text-sm font-medium">
                {`Time (${zone})`}
              </label>
              <input
                id="book-time"
                type="time"
                step={300}
                value={other}
                onChange={(e) => (setOther(e.target.value), setAsk(null))}
                aria-describedby="book-time-hint"
                className="h-9 rounded-md border border-input bg-card px-3 text-sm"
              />
              <p id="book-time-hint" className="meta">
                {move ? SERIES_WORDS.anotherTime : "A time the calendar does not offer asks you to confirm first."}
              </p>
            </div>
          )}
        </fieldset>

        {!move &&
          (ctx.contact ? (
            <p className="text-sm">
              <span className="font-medium">Contact: </span>
              {ctx.contact.name}
            </p>
          ) : (
            <ContactPicker clientId={clientId} create onPick={setPicked} />
          ))}
        {!move && <TextAreaField label="Notes (optional)" id="book-notes" rows={2} maxLength={2000} hint={BOARD_WORDS.notesHint} />}
        {!move && (
          <RepeatFields value={repeat} onChange={setRepeat} day={day} time={when ? isoToWallClock(when, timeZone).slice(11, 16) : ""} disabledWhy={takesDeposit ? SERIES_WORDS.noDeposit : null} />
        )}
        {move?.series && (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm font-medium">{SERIES_WORDS.scope}</legend>
            {(["one", "following", "all"] as const).map((s) => (
              <label key={s} className="flex min-h-8 items-center gap-2 text-sm">
                <input type="radio" name="book-scope" className="size-4 shrink-0 accent-primary" checked={scope === s} onChange={() => setScope(s)} />
                {SERIES_WORDS.scopes[s]}
              </label>
            ))}
            {!move.held && !ctx.demo && (
              <label className="mt-1 flex min-h-8 items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={tell} onChange={(e) => setTell(e.target.checked)} />
                {SERIES_WORDS.tell(move.who)}
              </label>
            )}
          </fieldset>
        )}
        {series && plan && plan.inputs === planFor && (
          <div ref={planHeading} tabIndex={-1} className="focus-visible:outline-none">
            <PlanList
              visits={plan.visits}
              when={(iso) => `${dayShort(localSpot(iso, timeZone).day)}, ${clock(iso, timeZone)}`}
              action={move ? "move" : "make"}
              again={move ? "Move" : "Book"}
              taken={taken}
              busy={busy}
              onTaken={(t) => {
                setTaken(t);
                const form = dialog.current?.querySelector("form");
                if (form) void send(form, false, t);
              }}
            />
          </div>
        )}
        {takesDeposit && !ctx.demo && (
          <SelectField label="Deposit" id="book-deposit" value={deposit} onChange={(e) => setDeposit(e.target.value as "" | "email" | "sms")}
            hint="This service takes a deposit. Its pay link goes once the time is booked; the booking shows Pending payment until it is paid.">
            <option value="">Do not ask now</option>
            <option value="email">Ask for it by email</option>
            <option value="sms">Ask for it by text</option>
          </SelectField>
        )}

        <FormError id="book-error" message={error} />
        {ask && (
          <div role="alert" className="flex flex-col gap-2 rounded-md border border-[var(--warning)] bg-[var(--warning-soft)] p-3 text-sm">
            <p className="font-medium">{ask}</p>
            <div className="flex flex-wrap gap-2">
              <Button ref={anywayButton} type="button" size="sm" disabled={busy} onClick={(e) => void send(e.currentTarget.form!, true)}>
                Book anyway
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setAsk(null)}>
                Choose another time
              </Button>
            </div>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !!ask}>
            {when ? `${move ? "Move to" : "Book"} ${clock(when, timeZone)}${!move && repeat.on && !takesDeposit ? " and repeat" : ""}` : move ? "Move" : "Book"}
          </Button>
        </div>
      </form>
      {ctx.demo ? (
        sendRemoved && <p className="meta border-t px-5 py-4 max-md:px-4">{DEMO_WORDS.noLive}</p>
      ) : (
        onceLink && (
          <OnceLink
            clientId={clientId}
            calendarId={cal!.id}
            contact={ctx.contact!}
            onSent={(words) => {
              close();
              onDone(words);
            }}
          />
        )
      )}
    </Modal>
  );
}

// "Send a one-time link" (Task R5b-3): one request id per channel while the dialog is open, so a second press sends nothing twice.
function OnceLink({ clientId, calendarId, contact, onSent }: { clientId: number; calendarId: number; contact: { id: number; name: string }; onSent: (words: string) => void }) {
  const ids = useRef({ sms: crypto.randomUUID(), email: crypto.randomUUID() });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(channel: "sms" | "email") {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await sendOnceLink({ clientId, calendarId, contactId: contact.id, channel, requestId: ids.current[channel] });
      if (result.ok) return onSent(`Sent ${contact.name} a one-time link by ${channel === "sms" ? "text" : "email"}. It books one time within 7 days.`);
      setError(result.error);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-labelledby="once-title" className="flex flex-col gap-2 border-t px-5 py-4 max-md:px-4">
      <h3 id="once-title" className="text-sm font-medium">Send a one-time link</h3>
      <p className="meta">{`Or let ${contact.name} pick a time on this calendar's page: a link that books one time within 7 days.`}</p>
      <FormError id="once-error" message={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void send("sms")}>
          By text
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void send("email")}>
          By email
        </Button>
      </div>
    </section>
  );
}

function SlotChoice({ value, checked, label, name, onPick }: { value: string; checked: boolean; label: string; name: string; onPick: (v: string) => void }) {
  return (
    <label
      className={cn(
        "flex min-h-9 cursor-pointer items-center justify-center rounded-md border px-2 text-sm font-medium tabular-nums has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--ring)]",
        checked ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent",
      )}
    >
      <input type="radio" name="book-slot" value={value} checked={checked} onChange={() => onPick(value)} aria-label={name} className="sr-only" />
      {label}
    </label>
  );
}

/** The record pages' Book (contact, deal, Conversations): the button, the dialog, and the line that says what was booked. */
export function BookButton({ ctx, admin, className }: { ctx: BookContext; admin: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState("");
  return (
    <div className={cn("flex flex-col items-start gap-1.5", className)}>
      {ctx.calendars.length === 0 ? (
        <p className="meta">
          {admin ? "No calendar takes bookings yet. " : BOARD_WORDS.noCalendars}
          {admin && <AppLink href={`/clients/${ctx.clientId}/settings/calendars`}>Set one up in Settings, Calendars</AppLink>}
        </p>
      ) : (
        <Button type="button" variant="outline" size="sm" onClick={() => (setDone(""), setOpen(true))}>
          <CalendarPlus aria-hidden="true" />
          {BOARD_WORDS.book}
        </Button>
      )}
      <p role="status" className="text-sm empty:sr-only">
        {done}
      </p>
      {open && <BookDialog ctx={ctx} onClose={() => setOpen(false)} onDone={setDone} />}
    </div>
  );
}

// Task R5d-2: whether the contact was told of a change to a repeating booking (one message for the whole change).
function toldWords(data: unknown, name: string): string {
  const told = (data ?? {}) as { told?: "email" | "sms" | null; toldError?: string | null };
  if (told.told) return ` ${name} was told by ${told.told === "sms" ? "text" : "email"}.`;
  return told.toldError ? ` ${name} was not told: ${told.toldError}` : "";
}
