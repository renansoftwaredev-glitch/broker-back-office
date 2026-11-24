"use client";

import { ArrowLeft, CalendarClock, CalendarSync, CircleCheck, Clock, MapPin, Receipt, Repeat, TriangleAlert, User, UserRoundCog, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { control, FormError, SelectField, TextAreaField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { markAppointment } from "@/lib/actions/appointments";
import { cancelAppointment, changeSeries, reassignAppointment, saveAppointmentNotes, startSeries } from "@/lib/actions/calendars";
import { BOARD_WORDS, type BoardAppointment, clock, dayShort, localSpot, reassignQuestion, tint } from "@/lib/calendars/board";
import { type PlanVisit, SERIES_WORDS, seriesWords, stopWords, type Taken } from "@/lib/calendars/series";
import { parseStatusValue, statusChoices, type Statuses, statusValue } from "@/lib/calendars/statuses";
import { DEMO_WORDS } from "@/lib/demo/words";
import { isoToWallClock } from "@/lib/time";
import { PlanList, REPEAT_START, RepeatFields, repeatProblem, type RepeatState, ruleOf } from "./repeat-fields";
import { Modal, openModal } from "./shared";

// The opened appointment (Task R5a-3, the mockup's right-hand panel): its calendar, the contact's name, when, with whom, where; its status
// (Save status; a cancelled one can be set on again unless its time was booked since, BK019); Move (the Book dialog on its own calendar and
// person) and Cancel (with a reason, appointment_cancel); the contact's phone and email, the service and its price; the deal; the team's
// notes; how it was booked, and whether it is in Google Calendar (Task R5b-4); and the contact page. Staff see the buttons only on
// appointments they may change (the database checks again). Task R5c-1: an appointment whose person left the account is flagged; owners and
// admins Reassign it (or any round robin booking ahead) to someone free then (appointment_reassign checks; the new person is told).
// From 1280 px it is the board's right-hand column, below the board under that, and on a phone it takes the screen with a way back.
// Task R5d-2 (D11): a repeating visit says its rule, and its Cancel asks which visits (this one, this and the following ones, all ahead) and
// whether to tell the contact (one message); a booked visit ahead that does not repeat has "Repeats every...".
// Task R5d-4 (D23): Status offers the client's own statuses under the main one each counts as (one archived since stays shown on its own).
export function AppointmentPanel({ a, clientId, statuses, business, zoneWords, timeZone, onClose, onMove, onCancelled, say, demo = false }: {
  a: BoardAppointment;
  clientId: number;
  statuses: Statuses;
  business: string; // the client's name, for "Assign anyway?" on a closed day
  zoneWords: string;
  timeZone: string; // the business's, whose local time a repeat keeps
  onClose: () => void;
  onMove: () => void;
  onCancelled: (reason: string) => void;
  say: (words: string) => void;
  demo?: boolean; // DS-10 (C549): a typed demo client: a repeating visit's Cancel tells no one, and says why
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // the status chosen in the select, until it is saved; otherwise the appointment's own (so a cancel or a save shows at once). Task R5d-4: a
  // value is the system status, or "status:id" for one of the client's own
  const [chosen, setChosen] = useState<string | null>(null);
  const current = statusValue(a.status, a.customStatus?.id ?? null);
  const status = chosen ?? current;
  const choices = statusChoices(statuses);
  const offered = choices.some((g) => g.options.some((o) => o.value === current));
  const [cancelling, setCancelling] = useState(false);
  const [repeating, setRepeating] = useState(false);
  const statusSave = useSubmit();
  const notesSave = useSubmit();
  const open = a.status === "booked" || a.status === "confirmed";
  const name = a.contact?.name ?? a.title;
  useEffect(() => heading.current?.focus(), [a.id]);

  async function saveStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const picked = parseStatusValue(status);
    if (status === current || !picked) return;
    if ((await statusSave.submit(() => markAppointment({ id: a.id, status: picked.status, customId: picked.customId }))) === null) return;
    setChosen(null);
    const words = choices.flatMap((g) => g.options).find((o) => o.value === status)?.label ?? picked.status;
    say(`${name}: ${words.toLowerCase()}.`);
  }
  async function saveNotes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const notes = String(new FormData(event.currentTarget).get("appointment-notes") ?? "");
    if ((await notesSave.submit(() => saveAppointmentNotes({ id: a.id, notes }))) !== null) say(`${name}: note saved.`);
  }

  return (
    <aside aria-labelledby="appointment-name" className="flex min-w-0 flex-col gap-4 bg-card p-5 max-md:px-4 xl:border-l max-xl:border-t">
      <Button type="button" variant="ghost" className="w-fit md:hidden" onClick={onClose}>
        <ArrowLeft aria-hidden="true" />
        {BOARD_WORDS.back}
      </Button>
      <div className="flex items-center justify-between gap-2">
        {a.calendar ? (
          <span className="inline-flex h-6.5 items-center gap-1.5 rounded-full border px-2.5 text-[0.8125rem] font-semibold" style={tint(a.calendar.color)}>
            <span aria-hidden="true" className="size-2.5 rounded-[3px] bg-[var(--c-sw)]" />
            {a.calendar.name}
          </span>
        ) : (
          <span className="meta">{BOARD_WORDS.noCalendar}</span>
        )}
        <Button type="button" variant="ghost" size="icon-sm" aria-label={BOARD_WORDS.close} title={BOARD_WORDS.close} className="max-md:hidden" onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <h2 id="appointment-name" ref={heading} tabIndex={-1} className="font-heading text-2xl leading-[1.875rem] font-medium tracking-[-0.01em] [overflow-wrap:anywhere] focus-visible:outline-none">
        {name}
      </h2>
      <div className="flex flex-col gap-2 text-sm">
        <p className="flex gap-2.5">
          <Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span>
            <b className="block font-semibold">{`${dayShort(a.day)} · ${a.when}`}</b>
            <span className="meta">{`${a.minutes} minutes, ${zoneWords}`}</span>
          </span>
        </p>
        {a.person && (
          <p className="flex gap-2.5">
            <User aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="[overflow-wrap:anywhere]">{`With ${a.person.email}`}</span>
          </p>
        )}
        {a.series && (
          <p className="flex gap-2.5">
            <Repeat aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="[overflow-wrap:anywhere]">{a.series.words}</span>
          </p>
        )}
        {a.location && (
          <p className="flex gap-2.5">
            <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="[overflow-wrap:anywhere]">{a.location}</span>
          </p>
        )}
      </div>

      {a.canChange ? (
        <form method="post" onSubmit={saveStatus} className="flex flex-col gap-2">
          <SelectField label="Status" id="appointment-status" value={status} onChange={(e) => setChosen(e.target.value)} error={statusSave.error}>
            {!offered && <option value={current}>{a.statusName}</option>}
            {choices.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </SelectField>
          {status !== current && (
            <Button type="submit" size="sm" variant="outline" className="w-fit" disabled={statusSave.busy}>
              Save status
            </Button>
          )}
        </form>
      ) : (
        <p className="text-sm">
          <span className="text-muted-foreground">Status: </span>
          {a.statusName}
        </p>
      )}
      {a.cancelReason && <p className="meta">{`Cancelled: ${a.cancelReason}`}</p>}
      {a.left && (
        <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2.5 text-[0.8125rem] leading-5 text-warning">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {BOARD_WORDS.left}
        </p>
      )}
      {a.series?.problem && (
        <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2.5 text-[0.8125rem] leading-5 text-warning">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {stopWords(a.series.problem)}
        </p>
      )}
      {a.reassign && <Reassign key={`${a.id}:${a.person?.userId ?? ""}`} a={a} name={name} business={business} say={say} />}
      {a.canChange && open && (
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="outline" disabled={!a.canMove} onClick={onMove}>
            <CalendarClock aria-hidden="true" />
            Move
          </Button>
          <Button type="button" variant="outline" className="text-destructive hover:bg-destructive-soft" onClick={() => setCancelling(true)}>
            <X aria-hidden="true" />
            Cancel
          </Button>
          {a.canRepeat && (
            <Button type="button" variant="outline" className="col-span-2" onClick={() => setRepeating(true)}>
              <Repeat aria-hidden="true" />
              Repeats every…
            </Button>
          )}
        </div>
      )}

      <section aria-labelledby="appointment-contact" className="flex flex-col gap-2.5 border-t pt-4">
        <h3 id="appointment-contact" className="text-xs font-semibold text-muted-foreground">
          Contact
        </h3>
        <dl className="grid grid-cols-[4.25rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Phone</dt>
          <dd className="tabular-nums">{a.contact?.phone || "No phone"}</dd>
          <dt className="text-muted-foreground">Email</dt>
          <dd className="[overflow-wrap:anywhere]">{a.contact?.email || "No email"}</dd>
          {a.service && (
            <>
              <dt className="text-muted-foreground">Service</dt>
              <dd>{`${a.service.name} · ${a.service.price}`}</dd>
            </>
          )}
        </dl>
      </section>

      {a.deal && (
        <section aria-labelledby="appointment-deal" className="flex flex-col gap-2.5 border-t pt-4">
          <h3 id="appointment-deal" className="text-xs font-semibold text-muted-foreground">
            Deal
          </h3>
          <AppLink href={`/clients/${clientId}/opportunities/${a.deal.id}`} className="w-fit font-semibold [overflow-wrap:anywhere]">
            {a.deal.name}
          </AppLink>
        </section>
      )}

      <section aria-labelledby="appointment-notes-h" className="flex flex-col gap-2.5 border-t pt-4">
        {/* the heading is the field's label (as the mockup), so "Notes" is said once */}
        <h3 id="appointment-notes-h" className="text-xs font-semibold text-muted-foreground">
          {a.canChange ? <label htmlFor="appointment-notes">Notes</label> : "Notes"}
        </h3>
        {a.canChange ? (
          <form method="post" onSubmit={saveNotes} className="flex flex-col gap-2">
            <textarea
              key={a.id}
              id="appointment-notes"
              name="appointment-notes"
              defaultValue={a.notes ?? ""}
              rows={3}
              maxLength={2000}
              aria-describedby={notesSave.error ? "appointment-notes-error appointment-notes-hint" : "appointment-notes-hint"}
              aria-invalid={notesSave.error ? true : undefined}
              className={`py-2 ${control}`}
            />
            <p id="appointment-notes-hint" className="meta">{BOARD_WORDS.notesHint}</p>
            <FormError id="appointment-notes-error" message={notesSave.error} />
            <Button type="submit" size="sm" variant="outline" className="w-fit" disabled={notesSave.busy}>
              Save note
            </Button>
          </form>
        ) : (
          <p className="text-sm [overflow-wrap:anywhere]">{a.notes || "No notes."}</p>
        )}
      </section>

      <section aria-label="How it was booked" className="flex flex-col gap-2.5 border-t pt-4">
        <p className="meta flex gap-2">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
          <span>{a.booked}</span>
        </p>
        {a.google && (
          <p className="meta flex gap-2">
            <CalendarSync aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>{a.google}</span>
          </p>
        )}
        {a.payment && (
          <p className="meta flex gap-2">
            <Receipt aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>{a.payment.text}</span>
          </p>
        )}
        {a.contact && (
          <AppLink href={`/clients/${clientId}/contacts/${a.contact.id}`} className="w-fit text-sm font-medium">
            Open the contact page
          </AppLink>
        )}
      </section>

      {repeating && (
        <RepeatDialog
          a={a}
          name={name}
          timeZone={timeZone}
          onClosed={() => setRepeating(false)}
          onMade={(words) => {
            say(words);
            requestAnimationFrame(() => heading.current?.focus());
          }}
        />
      )}
      {cancelling && (
        <CancelDialog
          a={a}
          name={name}
          demo={demo}
          onClosed={() => setCancelling(false)}
          onCancelled={(reason, words) => {
            onCancelled(reason);
            say(words ?? `${name}: cancelled.`);
            // fix round 1 (M3): its Cancel button is gone with its status, so focus goes to its name, not to the page
            requestAnimationFrame(() => heading.current?.focus());
          }}
        />
      )}
    </aside>
  );
}

// Task R5c-1: Reassign, a person and a button (a plain form; the database checks the person is free then, BK026 otherwise). Fix round 1
// (m1): when that person is outside the calendar's rules then (their hours, a closed day, their daily max), the panel says which and asks
// "Assign anyway?" with a reason, which goes past it (as Book anyway, EN373) and into the audit log.
function Reassign({ a, name, business, say }: { a: BoardAppointment; name: string; business: string; say: (words: string) => void }) {
  const choices = a.reassign ?? [];
  const [to, setTo] = useState(choices[0]?.userId ?? "");
  const [ask, setAsk] = useState<string | null>(null);
  const reasonBox = useRef<HTMLTextAreaElement>(null);
  const { busy, error, fieldErrors, submit } = useSubmit();
  const email = (userId: string) => choices.find((c) => c.userId === userId)?.email ?? "them";
  useEffect(() => {
    if (ask) reasonBox.current?.focus();
  }, [ask]);
  async function send(anyway: boolean) {
    const reason = reasonBox.current?.value ?? "";
    let outside: string | undefined;
    const done = await submit(async () => {
      const result = await reassignAppointment({ id: a.id, memberId: to, ...(anyway && { anyway: true, reason }) });
      if (!result.ok && result.anyway) outside = result.anyway;
      return result;
    });
    if (outside) return setAsk(reassignQuestion(outside, email(to), business));
    if (done === null) return;
    say(`${name}: given to ${email(to)}.`);
  }
  if (choices.length === 0) return <p className="meta">{BOARD_WORDS.reassignNone}</p>;
  return (
    <form method="post" noValidate onSubmit={(e) => (e.preventDefault(), void send(false))} className="flex flex-col gap-2">
      <SelectField label={BOARD_WORDS.reassignTo} id="appointment-reassign" value={to} onChange={(e) => (setTo(e.target.value), setAsk(null))} error={ask ? null : error}>
        {choices.map((c) => (
          <option key={c.userId} value={c.userId}>{c.email}</option>
        ))}
      </SelectField>
      {ask ? (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-[var(--warning)] bg-[var(--warning-soft)] p-3 text-sm">
          <p className="font-medium">{ask}</p>
          <TextAreaField ref={reasonBox} label={BOARD_WORDS.reassignReason} id="appointment-reassign-reason" rows={2} maxLength={300} error={fieldErrors.reason ?? null} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={busy} onClick={() => void send(true)}>
              {BOARD_WORDS.reassignAnyway}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setAsk(null)}>
              {BOARD_WORDS.reassignOther}
            </Button>
          </div>
        </div>
      ) : (
        <Button type="submit" size="sm" variant="outline" className="w-fit" disabled={busy}>
          <UserRoundCog aria-hidden="true" />
          {BOARD_WORDS.reassign}
        </Button>
      )}
    </form>
  );
}

function CancelDialog({ a, name, demo, onClosed, onCancelled }: { a: BoardAppointment; name: string; demo: boolean; onClosed: () => void; onCancelled: (reason: string, words?: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, fieldErrors, submit } = useSubmit();
  const [scope, setScope] = useState<"one" | "following" | "all">("one");
  const [tell, setTell] = useState(!demo);
  const requestId = useRef(crypto.randomUUID());
  useEffect(() => openModal(dialog), []);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("cancel-reason") ?? "");
    if (!a.series) {
      if ((await submit(() => cancelAppointment({ id: a.id, reason }))) === null) return;
      dialog.current?.close();
      return onCancelled(reason.trim());
    }
    // Task R5d-2: a repeating visit, its scope, and the contact told once
    // fix 1 (I3): a series waiting on Confirm new bookers tells nobody
    const done = await submit(() => changeSeries({ id: a.id, scope, action: "cancel", reason, taken: "skip", dryRun: false, tell: tell && !a.series?.held, requestId: requestId.current }));
    if (done === null) return;
    dialog.current?.close();
    const told = done.told ? ` ${name} was told by ${done.told === "sms" ? "text" : "email"}.` : done.toldError ? ` ${name} was not told: ${done.toldError}` : "";
    onCancelled(reason.trim(), `${name}: ${done.count === 1 ? "1 visit" : `${done.count} visits`} cancelled.${told}`);
  }
  return (
    <Modal dialog={dialog} title={`Cancel ${name}'s appointment?`} sub={`${dayShort(a.day)} · ${a.when}. Its time opens for booking again.`} onClose={onClosed}>
      <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3 px-5 pb-5 max-md:px-4">
        {a.series && (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm font-medium">{SERIES_WORDS.scope}</legend>
            {(["one", "following", "all"] as const).map((s) => (
              <label key={s} className="flex min-h-8 items-center gap-2 text-sm">
                <input type="radio" name="cancel-scope" className="size-4 shrink-0 accent-primary" checked={scope === s} onChange={() => setScope(s)} />
                {SERIES_WORDS.scopes[s]}
              </label>
            ))}
            {a.series.held && <p className="meta mt-1">{SERIES_WORDS.heldCancel}</p>}
            {!a.series.held && demo && <p className="meta mt-1">{DEMO_WORDS.noLive}</p>}
            {!a.series.held && !demo && (
              <label className="mt-1 flex min-h-8 items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={tell} onChange={(e) => setTell(e.target.checked)} />
                {SERIES_WORDS.tell(name)}
              </label>
            )}
          </fieldset>
        )}
        <TextAreaField label="Reason (optional)" id="cancel-reason" rows={2} maxLength={300} error={fieldErrors.reason} hint="Kept with the appointment. Customers do not see it." />
        <FormError id="cancel-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Keep it
          </Button>
          <Button type="submit" variant="destructive" disabled={busy}>
            {a.series && scope !== "one" ? "Cancel the visits" : "Cancel appointment"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// Task R5d-2: "Repeats every..." on a booked visit ahead: the rule, then its plan (each visit whose time is taken, and what happens to it) before
// it is made; one Save makes them all.
function RepeatDialog({ a, name, timeZone, onClosed, onMade }: { a: BoardAppointment; name: string; timeZone: string; onClosed: () => void; onMade: (words: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const planBox = useRef<HTMLDivElement>(null);
  const [repeat, setRepeat] = useState<RepeatState>({ ...REPEAT_START, on: true });
  const [taken, setTaken] = useState<Taken>("skip");
  const [plan, setPlan] = useState<{ key: string; rule: string; visits: PlanVisit[] } | null>(null);
  const { busy, error, fieldErrors, submit } = useSubmit();
  useEffect(() => openModal(dialog), []);
  const day = localSpot(a.startsAt, timeZone).day;
  const time = isoToWallClock(a.startsAt, timeZone).slice(11, 16);
  async function save(takenNow: Taken) {
    const problem = repeatProblem(repeat); // fix 1 (M7)
    if (problem) return void (await submit(async () => ({ ok: false as const, error: problem })));
    const rule = ruleOf(repeat, day);
    const key = JSON.stringify([rule, takenNow]);
    if (plan?.key !== key) {
      const dry = await submit(() => startSeries({ id: a.id, rule, taken: takenNow, dryRun: true }));
      if (dry === null) return;
      setPlan({ key, rule: JSON.stringify(rule), visits: dry.visits });
      if (dry.visits.some((v) => v.problem || v.moved)) return void (plan?.rule !== JSON.stringify(rule) && requestAnimationFrame(() => planBox.current?.focus()));
    }
    const made = await submit(() => startSeries({ id: a.id, rule, taken: takenNow, dryRun: false }));
    if (made === null) return;
    const done = made.visits.filter((v) => !v.problem).length;
    const out = made.visits.length - done;
    dialog.current?.close();
    onMade(`${name}: repeats. ${seriesWords(rule, { day, time })}. ${done} more ${done === 1 ? "visit" : "visits"} booked so far${out ? `; ${out} left out (taken)` : ""}.`);
  }
  return (
    <Modal dialog={dialog} title={`Repeat ${name}'s appointment`} sub={`From ${dayShort(day)} · ${a.when}.`} onClose={onClosed}>
      <form method="post" noValidate onSubmit={(e) => (e.preventDefault(), void save(taken))} className="flex flex-col gap-3 px-5 pb-5 max-md:px-4">
        <RepeatFields value={repeat} onChange={setRepeat} day={day} time={time} toggle={false} disabledWhy={a.payment ? SERIES_WORDS.noDeposit : null} />
        {plan && plan.rule === JSON.stringify(ruleOf(repeat, day)) && (
          <div ref={planBox} tabIndex={-1} className="focus-visible:outline-none">
            <PlanList
              visits={plan.visits}
              when={(iso) => `${dayShort(localSpot(iso, timeZone).day)}, ${clock(iso, timeZone)}`}
              action="make"
              again="Repeat it"
              taken={taken}
              busy={busy}
              onTaken={(t) => (setTaken(t), void save(t))}
            />
          </div>
        )}
        <FormError id="repeat-error" message={Object.values(fieldErrors)[0] ?? error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Keep it single
          </Button>
          <Button type="submit" disabled={busy || !!a.payment}>
            Repeat it
          </Button>
        </div>
      </form>
    </Modal>
  );
}
