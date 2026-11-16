"use client";

import { Bookmark, ChevronLeft, ChevronRight, Globe, Plus, Settings, X } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { FilterForm } from "@/components/filter-form";
import { PageHeader } from "@/components/page-header";
import { control, FormError, SelectField, TextField } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { type DataColumn, DataList } from "@/components/ui/data-list";
import { useSubmit } from "@/components/use-submit";
import { markAppointment } from "@/lib/actions/appointments";
import { deleteList, saveList } from "@/lib/actions/appointment-statuses";
import {
  appointmentName,
  BOARD_WORDS,
  type BoardAppointment,
  boardHref,
  type BoardParams,
  type BookCalendar,
  cellPreset,
  countWords,
  dayShort,
  type FreeCell,
  moveCalendars,
  stepDate,
  tint,
  VIEWS,
} from "@/lib/calendars/board";
import { filterChoices, LIST_WORDS, parseStatusValue, statusChoices, type Statuses, statusValue } from "@/lib/calendars/statuses";
import type { CalendarBoardData } from "@/lib/data/calendar-board";
import { addDays, daysBetween } from "@/lib/time";
import { cn } from "cn";
import type { BookContext, MoveTarget } from "./book-dialog";
import { Agenda, MonthGrid, statusChip, TimeGrid } from "./calendar-grid";
import { Modal, openModal } from "./shared";

// Task P-1 (EN867): the panel and the Book dialog open only on a click, so their code (about 1,000 lines) loads then, not with the page. Each
// has its own `loading`, so its Suspense boundary is its own and never the page's. The panel's first open says "Loading…" in its own frame
// (appointment-panel.tsx's aside); the dialog opens once loaded (the top layer, so nothing moves, and focus stays on what opened it).
const AppointmentPanel = dynamic(() => import("./appointment-panel").then((m) => m.AppointmentPanel), {
  loading: () => (
    <aside className="flex min-w-0 flex-col gap-4 bg-card p-5 max-md:px-4 xl:border-l max-xl:border-t">
      <p role="status" className="meta">Loading…</p>
    </aside>
  ),
});
const BookDialog = dynamic(() => import("./book-dialog").then((m) => m.BookDialog), { loading: () => null });

// The Calendar page (Task R5a-3): the header (Calendar settings for owners and admins, Book appointment), the toolbar (Today, back, the
// range, forward, its count, Day / Week / Month / List), the filters (calendars and people as chips; on a phone two choices; the List view's
// status, calendar, person and dates), the view, and the opened appointment. Filters are a GET form (the address keeps them, so they ride
// along between weeks and views). A view or range change is announced. Book opens from the header (pinned on a phone) or a free time.
// Task R5d-4 (D23): the List's status filter takes the client's own statuses; a row's status changes inline (members who may change it);
// each person saves the List's filters as a named list and opens it again in one click.

export type BoardProps = {
  clientId: number;
  business: string;
  timeZone: string;
  zoneWords: string; // "Central Time"
  tzShort: string; // "CT"
  params: BoardParams;
  title: string;
  nowIso: string;
  nowMin: number;
  data: CalendarBoardData;
  openId?: number | null; // Task R5b-4: the appointment opened by the address (?open=), as from its Google Calendar event
  demo?: boolean; // DS-9 fix round 1 (EN846 I1): a typed demo client: its Book dialog sends nothing
};

export function CalendarBoard({ clientId, business, timeZone, zoneWords, tzShort, params, title, nowIso, nowMin, data, openId = null, demo = false }: BoardProps) {
  const base = `/clients/${clientId}/calendar`;
  // P-1 fix round 1 (EN871): their code loads right after the page is up, so no first click waits for it and a later deploy cannot lose it
  useEffect(() => {
    void import("./book-dialog");
    void import("./appointment-panel");
  }, []);
  const [selected, setSelected] = useState<number | null>(openId);
  // the panel opens with focus on its name; closed, focus goes back to what opened it (the appointment on the grid, the agenda or the list)
  const opener = useRef<HTMLElement | null>(null);
  const openAppointment = (id: number) => {
    opener.current = document.activeElement as HTMLElement | null;
    setSelected(id);
  };
  // closed: back to its opener; when that is gone (a cancelled appointment leaves the grid and the agenda, fix round 1, M3) or not on screen,
  // the grid's tab stop; on a phone, where the grid is not drawn, the range's heading (fix round 2, m3): always something visible
  const closePanel = () => {
    // a cancelled one's row is leaving the agenda and the grid (perhaps not yet, if the page is still being read again): never back to it
    const leaving = kept !== null && kept.id === selected;
    setSelected(null);
    setKept(null);
    requestAnimationFrame(() => {
      const shown = (el: HTMLElement | null | undefined): el is HTMLElement => !!el && el.isConnected && el.getClientRects().length > 0;
      [leaving ? null : opener.current, document.querySelector<HTMLElement>('[data-col][tabindex="0"]'), document.getElementById("calendar-range")].find(shown)?.focus();
    });
  };
  // the opened appointment as it was when cancelled: the grid drops it, the panel stays on it with focus on its name (fix round 1, M3)
  const [kept, setKept] = useState<BoardAppointment | null>(null);
  // M8: Move's calendars are taken when it opens, so a page read again under the open dialog cannot take them away
  // `opened`: each opening is its own dialog (a key), so one opened right after another closed never reuses the closed one (which would stay
  // shut: the dialog opens itself as it mounts), whatever order the old one's close event comes in
  const [book, setBook] = useState<{ opened: number; preset?: { calendarId?: number; startsAt?: string; member?: string }; move?: MoveTarget; calendars?: BookCalendar[] } | null>(null);
  const [said, setSaid] = useState("");
  const href = (p: Partial<BoardParams>) => boardHref(base, { ...params, ...p });
  const who = useMemo(() => ({ calendars: new Map(data.calendars.map((c) => [c.id, c.name])), emails: new Map(Object.entries(data.emails)) }), [data]);
  const open = data.appointments.find((a) => a.id === selected) ?? (kept?.id === selected ? kept : null);
  const ctx: BookContext = { clientId, timeZone, business, calendars: data.booking, demo };
  const { view } = params;
  const viewWords = VIEWS.find((v) => v.key === view)!.words;
  const shown = data.appointments.filter((a) => a.status !== "cancelled");
  const noShows = shown.filter((a) => a.status === "no_show").length;
  const count = countWords(view, view === "list" ? data.appointments.length : shown.length, view === "list" ? 0 : noShows, data.more);

  const openBook = (preset?: { calendarId?: number; startsAt?: string; member?: string }) => {
    setSaid("");
    setBook({ opened: Date.now(), preset });
  };
  const fromCell = (cell: FreeCell) => openBook(cellPreset(cell)); // fix round 1 (m10): a cell of one person books that person
  const say = (words: string) => setSaid(words);
  const canBook = data.booking.length > 0;

  const header = (
    <PageHeader
      title={BOARD_WORDS.title}
      intro={`Every appointment for ${business}. Click an appointment to open it, or a free time to book one.`}
      className={cn(open && "max-md:hidden")}
      actions={
        <>
          {data.admin && (
            <Link href={`/clients/${clientId}/settings/calendars`} className={cn(buttonVariants({ variant: "outline" }), "max-md:hidden")}>
              <Settings aria-hidden="true" />
              {BOARD_WORDS.settings}
            </Link>
          )}
          {canBook && (
            <Button type="button" onClick={() => openBook()} data-pinned-bar className="max-md:fixed max-md:inset-x-4 max-md:bottom-4 max-md:z-20 max-md:h-12 max-md:shadow-md">
              <Plus aria-hidden="true" />
              {BOARD_WORDS.book}
            </Button>
          )}
        </>
      }
    />
  );

  return (
    <div className="flex min-w-0 flex-col gap-6 max-md:pb-20">
      {header}
      {!canBook && <p className="meta">{data.calendars.length === 0 && !data.admin ? BOARD_WORDS.noCalendars : BOARD_WORDS.roundRobinSoon}</p>}
      <p role="status" className="text-sm empty:sr-only">
        {said}
      </p>
      <div className={cn("card grid min-w-0 overflow-clip p-0", open && "xl:grid-cols-[minmax(0,1fr)_20rem]")}>
        <section aria-label={`Appointments, ${title}`} className={cn("flex min-w-0 flex-col", open && "max-md:hidden")}>
          <div className="flex flex-wrap items-center gap-2 px-4 py-3 max-md:pb-1">
            {view !== "list" && (
              <>
                <Link href={href({ date: data.today })} scroll={false} className={buttonVariants({ variant: "outline", size: "sm" })}>
                  {BOARD_WORDS.today}
                </Link>
                <Link href={href({ date: stepDate(view, params.date, -1) })} scroll={false} aria-label={`Previous ${viewWords.toLowerCase()}`} className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
                  <ChevronLeft aria-hidden="true" />
                </Link>
                <Link href={href({ date: stepDate(view, params.date, 1) })} scroll={false} aria-label={`Next ${viewWords.toLowerCase()}`} className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
                  <ChevronRight aria-hidden="true" />
                </Link>
              </>
            )}
            <h2 id="calendar-range" tabIndex={-1} className="ml-1.5 font-heading text-xl leading-7 font-semibold tracking-[-0.005em] whitespace-nowrap focus-visible:outline-none max-md:text-lg">
              {title}
            </h2>
            <span className="meta tabular-nums max-md:hidden">{count}</span>
            <nav aria-label="View" className="ml-auto inline-flex rounded-md bg-secondary p-0.5 max-md:ml-0 max-md:w-full">
              {VIEWS.map((v) => (
                <Link
                  key={v.key}
                  href={href({ view: v.key })}
                  scroll={false}
                  aria-current={v.key === view ? "page" : undefined}
                  className="inline-flex h-8 items-center justify-center rounded-[calc(var(--radius)*0.6)] px-3.5 font-medium text-muted-foreground hover:text-foreground aria-[current]:bg-card aria-[current]:text-foreground aria-[current]:shadow-xs max-md:flex-1 max-md:px-2"
                >
                  {v.words}
                </Link>
              ))}
            </nav>
          </div>
          {/* the view and range, announced when they change (the page is read again; this line stays and its words change) */}
          <p role="status" className="sr-only">{`${viewWords} view, ${title}: ${count}`}</p>
          {data.more && <p className="meta px-4 pb-2 md:hidden">{count}</p>}

          {view === "list" ? (
            <>
              <ListFilters base={base} params={params} data={data} />
              <SavedLists clientId={clientId} base={base} params={params} data={data} say={say} />
            </>
          ) : (
            <ChipFilters base={base} params={params} data={data} zoneWords={zoneWords} />
          )}

          {view === "list" ? (
            <List appointments={data.appointments} statuses={data.statuses} onOpen={openAppointment} say={say} />
          ) : view === "month" ? (
            <>
              <MonthGrid days={data.days} month={params.date.slice(0, 7)} today={data.today} appointments={shown} emptyDays={data.emptyDays} dayHref={(d) => href({ view: "day", date: d })} timeZone={timeZone} />
              <Agenda days={data.days.filter((d) => d.startsWith(params.date.slice(0, 7)))} today={data.today} appointments={shown} hours={data.hours} nowIso={nowIso} timeZone={timeZone} foldLabel={BOARD_WORDS.earlierMonth} onOpen={openAppointment} selected={selected} everyDay={false} />
            </>
          ) : (
            <>
              <TimeGrid
                days={data.days}
                today={data.today}
                appointments={shown}
                cells={data.cells}
                hours={data.hours}
                timeZone={timeZone}
                tzShort={tzShort}
                nowIso={nowIso}
                nowMin={nowMin}
                who={who}
                dayWords={data.dayWords}
                selected={selected}
                onOpen={openAppointment}
                onBook={fromCell}
              />
              <Agenda days={data.days} today={data.today} appointments={shown} hours={data.hours} nowIso={nowIso} timeZone={timeZone} foldLabel={BOARD_WORDS.earlierWeek} onOpen={openAppointment} selected={selected} everyDay />
            </>
          )}
        </section>
        {open && (
          <AppointmentPanel
            key={open.id}
            a={open}
            clientId={clientId}
            statuses={data.statuses}
            business={business}
            zoneWords={zoneWords}
            timeZone={timeZone}
            onClose={closePanel}
            demo={demo}
            onMove={() =>
              open.calendar &&
              open.person &&
              setBook({
                opened: Date.now(),
                move: { id: open.id, who: open.contact?.name ?? open.title, calendarId: open.calendar.id, member: open.person.userId, serviceId: open.service?.id ?? null, startsAt: open.startsAt, series: !!open.series, held: !!open.series?.held },
                calendars: moveCalendars(data.booking, { calendar: open.calendar, person: open.person, minutes: open.minutes }),
              })
            }
            onCancelled={(reason) =>
              setKept({ ...open, status: "cancelled", statusName: data.statuses.names.cancelled, customStatus: null, cancelReason: reason || null, canMove: false })
            }
            say={say}
          />
        )}
      </div>
      {book && (
        <BookDialog
          key={book.opened}
          ctx={book.calendars ? { ...ctx, calendars: book.calendars } : ctx}
          preset={book.preset}
          move={book.move}
          onClose={() => setBook((now) => (now?.opened === book.opened ? null : now))}
          onDone={say}
        />
      )}
    </div>
  );
}

function ChipFilters({ base, params, data, zoneWords }: { base: string; params: BoardParams; data: CalendarBoardData; zoneWords: string }) {
  const hidden = (
    <>
      <input type="hidden" name="view" value={params.view} />
      <input type="hidden" name="date" value={params.date} />
    </>
  );
  // "-": the chips were chosen (none ticked shows none); no cal or who at all: everything, as a fresh link shows it
  const chosen = (name: string) => <input type="hidden" name={name} value="-" />;
  const calOn = (id: string) => params.cal.length === 0 || params.cal.includes(id);
  const whoOn = (id: string) => params.who.length === 0 || params.who.includes(id);
  const chip = "inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-full border bg-card pr-2.5 pl-2 text-[0.8125rem] font-medium select-none hover:bg-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--ring)] has-[:not(:checked)]:text-muted-foreground";
  const box = (on: boolean, color?: string) => (
    <span aria-hidden="true" className="flex size-3.5 shrink-0 items-center justify-center rounded-[3px] text-[0.625rem] leading-none text-white" style={on ? { background: color ? tint(color)["--c-sw"] : "var(--primary)" } : { boxShadow: `inset 0 0 0 1.5px ${color ? tint(color)["--c-sw"] : "var(--input)"}` }}>
      {on ? "✓" : ""}
    </span>
  );
  return (
    <>
      <FilterForm action={base} label="Filter the calendar" quiet className="!items-center !gap-x-6 !gap-y-2 border-y bg-[var(--surface-2,var(--muted))] px-4 py-2.5 max-md:hidden">
        {hidden}
        {chosen("cal")}
        {chosen("who")}
        <fieldset className="flex flex-wrap items-center gap-1.5">
          <legend className="float-left mr-1 text-xs font-semibold text-muted-foreground">Calendars</legend>
          {data.calendars.map((c) => (
            <label key={c.id} className={chip}>
              <input type="checkbox" name="cal" value={c.id} defaultChecked={calOn(String(c.id))} className="sr-only" />
              {box(calOn(String(c.id)), c.color)}
              {c.name}
            </label>
          ))}
          {data.noCalendar && (
            <label className={chip}>
              <input type="checkbox" name="cal" value="none" defaultChecked={calOn("none")} className="sr-only" />
              {box(calOn("none"))}
              {BOARD_WORDS.noCalendar}
            </label>
          )}
        </fieldset>
        {data.people.length > 0 && (
          <fieldset className="flex flex-wrap items-center gap-1.5">
            <legend className="float-left mr-1 text-xs font-semibold text-muted-foreground">People</legend>
            {data.people.map((p) => (
              <label key={p.userId} className={chip}>
                <input type="checkbox" name="who" value={p.userId} defaultChecked={whoOn(p.userId)} className="sr-only" />
                {box(whoOn(p.userId))}
                {p.email}
              </label>
            ))}
          </fieldset>
        )}
        <span className="meta ml-auto inline-flex items-center gap-1.5">
          <Globe aria-hidden="true" className="size-3.5" />
          {zoneWords}
        </span>
      </FilterForm>
      <FilterForm action={base} label="Filter the calendar" quiet className="!flex-nowrap !gap-2 px-4 pt-2 md:hidden">
        {hidden}
        <PhoneSelect name="cal" label="Calendar" value={params.cal.filter((c) => c !== "-").length === 1 ? params.cal.find((c) => c !== "-")! : ""} all={BOARD_WORDS.allCalendars} options={[...data.calendars.map((c) => ({ value: String(c.id), words: c.name })), ...(data.noCalendar ? [{ value: "none", words: BOARD_WORDS.noCalendar }] : [])]} />
        <PhoneSelect name="who" label="Person" value={params.who.filter((w) => w !== "-").length === 1 ? params.who.find((w) => w !== "-")! : ""} all={BOARD_WORDS.everyone} options={data.people.map((p) => ({ value: p.userId, words: p.email }))} />
      </FilterForm>
    </>
  );
}

function PhoneSelect({ name, label, value, all, options }: { name: string; label: string; value: string; all: string; options: { value: string; words: string }[] }) {
  return (
    <div className="min-w-0 flex-1">
      <SelectField label={label} id={`phone-${name}`} name={name} defaultValue={value} className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-2 text-sm">
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.words}
          </option>
        ))}
      </SelectField>
    </div>
  );
}

function ListFilters({ base, params, data }: { base: string; params: BoardParams; data: CalendarBoardData }) {
  // Task R5d-4: the fields keep what was chosen while the page is read again (focus stays in them); a saved list's link changes the address
  // without them, so they are set to what the address now holds (setting a value starts no change event, so nothing is sent again)
  const status = params.status ?? "";
  const cal = params.cal.find((c) => c !== "-") ?? "";
  const who = params.who.find((w) => w !== "-") ?? "";
  const from = params.from ?? "";
  const to = params.to ?? "";
  useEffect(() => {
    for (const [id, value] of [["list-status", status], ["list-cal", cal], ["list-who", who], ["list-from", from], ["list-to", to]] as const) {
      const field = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
      if (field && field !== document.activeElement && field.value !== value) field.value = value; // never under the person's hands
    }
  }, [status, cal, who, from, to]);
  return (
    <FilterForm action={base} label="Filter the appointments" quiet filtered={!!params.status || params.cal.some((c) => c !== "-") || params.who.some((w) => w !== "-")} className="border-y bg-[var(--surface-2,var(--muted))] px-4 py-3">
      <input type="hidden" name="view" value="list" />
      <SelectField label="Status" id="list-status" name="status" defaultValue={params.status ?? ""}>
        <option value="">All statuses</option>
        {filterChoices(data.statuses, params.status ?? "").map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </SelectField>
      <SelectField label="Calendar" id="list-cal" name="cal" defaultValue={params.cal.find((c) => c !== "-") ?? ""}>
        <option value="">{BOARD_WORDS.allCalendars}</option>
        {data.calendars.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        {data.noCalendar && <option value="none">{BOARD_WORDS.noCalendar}</option>}
      </SelectField>
      <SelectField label="Person" id="list-who" name="who" defaultValue={params.who.find((w) => w !== "-") ?? ""}>
        <option value="">{BOARD_WORDS.everyone}</option>
        {data.people.map((p) => (
          <option key={p.userId} value={p.userId}>
            {p.email}
          </option>
        ))}
      </SelectField>
      <TextField label="From" id="list-from" name="from" type="date" defaultValue={params.from} />
      <TextField label="To" id="list-to" name="to" type="date" defaultValue={params.to} />
    </FilterForm>
  );
}

function List({ appointments, statuses, onOpen, say }: { appointments: BoardAppointment[]; statuses: Statuses; onOpen: (id: number) => void; say: (words: string) => void }) {
  const columns: DataColumn<BoardAppointment>[] = [
    {
      header: "Contact",
      phone: "title",
      cell: (a) => (
        <button type="button" aria-label={appointmentName(a)} onClick={() => onOpen(a.id)} className="row-link text-left font-semibold underline-offset-4 hover:underline">
          {a.contact?.name ?? a.title}
        </button>
      ),
    },
    { header: "When", phone: "meta", cell: (a) => <span className="tabular-nums">{`${dayShort(a.day)} · ${a.when}`}</span> },
    {
      header: "Calendar",
      phone: "below",
      cell: (a) => (
        <span className="inline-flex items-center gap-1.5">
          {a.calendar && <span aria-hidden="true" className="size-2.5 rounded-[3px]" style={{ background: tint(a.calendar.color)["--c-sw"] }} />}
          {a.calendar?.name ?? BOARD_WORDS.noCalendar}
        </span>
      ),
    },
    { header: "Person", phone: "below", cell: (a) => <span className="[overflow-wrap:anywhere]">{a.person?.email ?? "Nobody"}</span> },
    // Task R5d-4: inline, for a member who may change it (a cancel stays the panel's, with its reason)
    { header: "Status", phone: "aside", cell: (a) => (a.canChange && a.status !== "cancelled" ? <InlineStatus key={a.id} a={a} statuses={statuses} say={say} /> : statusChip(a)) },
  ];
  if (appointments.length === 0) return <p className="meta p-4">{BOARD_WORDS.noneRange}</p>;
  return <DataList caption="Appointments" rows={appointments} rowKey={(a) => a.id} columns={columns} bare className="max-md:border-t" />;
}

// Task R5d-4: a row's status in the List, changed in place: the status, then Save (a select never saves by itself, so moving through its
// choices with the keyboard changes nothing until Save). The same choices as the panel's. Fix round 1: it sits above the row's stretched link
// to the panel (relative z-10, as every other control in a row-link row), so a click or a tap reaches it (I1); it is kept by the appointment,
// not its status, and focus goes back to the status after a save, so the next row is one Tab away (m3).
function InlineStatus({ a, statuses, say }: { a: BoardAppointment; statuses: Statuses; say: (words: string) => void }) {
  const current = statusValue(a.status, a.customStatus?.id ?? null);
  const [chosen, setChosen] = useState(current);
  const [was, setWas] = useState(current);
  if (was !== current) {
    // the page read again (this save, or another change): the select shows the appointment's status as it is now
    setWas(current);
    setChosen(current);
  }
  const field = useRef<HTMLSelectElement>(null);
  const { busy, error, submit } = useSubmit();
  const choices = statusChoices(statuses);
  const offered = choices.some((g) => g.options.some((o) => o.value === current));
  const name = a.contact?.name ?? a.title;
  const id = `row-status-${a.id}`;
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const picked = parseStatusValue(chosen);
    if (chosen === current || !picked) return;
    if ((await submit(() => markAppointment({ id: a.id, status: picked.status, customId: picked.customId }))) === null) return;
    field.current?.focus(); // Save goes once the page is read again
    say(`${name}: ${(choices.flatMap((g) => g.options).find((o) => o.value === chosen)?.label ?? picked.status).toLowerCase()}.`);
  }
  return (
    <form method="post" onSubmit={onSubmit} className="relative z-10 flex min-w-0 flex-wrap items-center gap-1.5">
      <label htmlFor={id} className="sr-only">{`Status of ${name}`}</label>
      <select ref={field} id={id} value={chosen} onChange={(e) => setChosen(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}
        className={`h-9 max-w-44 min-w-0 ${control}`}>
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
      </select>
      {chosen !== current && (
        <Button type="submit" size="sm" variant="outline" disabled={busy} aria-label={`Save status of ${name}`}>
          Save
        </Button>
      )}
      <FormError id={`${id}-error`} message={error} />
    </form>
  );
}

// Task R5d-4: the person's saved lists (theirs only), each a link to the List with its filters from today, with Remove; and Save this list,
// which names the filters shown now (its dates: as many days as shown, from the day it is opened [A]).
function SavedLists({ clientId, base, params, data, say }: { clientId: number; base: string; params: BoardParams; data: CalendarBoardData; say: (words: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [naming, setNaming] = useState(0);
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const removing = useSubmit();
  useEffect(() => {
    if (naming) openModal(dialog);
  }, [naming]);
  const days = params.from && params.to ? Math.min(366, Math.max(1, daysBetween(params.from, params.to) + 1)) : 30;
  const hrefOf = (l: CalendarBoardData["lists"][number]) =>
    boardHref(base, { view: "list", date: params.date, cal: l.cal, who: l.who, status: l.status ?? undefined, from: data.today, to: addDays(data.today, l.days - 1) });
  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("list-name") ?? "").trim();
    const saved = await submit(() =>
      saveList({ clientId, name, status: params.status || null, cal: params.cal.filter((c) => c !== "-"), who: params.who.filter((w) => w !== "-"), days }),
    );
    if (!saved) return;
    dialog.current?.close();
    say(`Saved the list ${name}.`);
  }
  async function remove(l: CalendarBoardData["lists"][number]) {
    if (await removing.submit(() => deleteList({ id: l.id }))) say(`Removed the list ${l.name}.`);
  }
  return (
    <section aria-labelledby="saved-lists" className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
      <h3 id="saved-lists" className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
        <Bookmark aria-hidden="true" className="size-3.5" />
        {LIST_WORDS.saved}
      </h3>
      {data.lists.length === 0 ? (
        <p className="meta">{LIST_WORDS.none}</p>
      ) : (
        <ul className="flex flex-wrap items-center gap-1.5">
          {data.lists.map((l) => (
            <li key={l.id} className="inline-flex items-center rounded-full border bg-card">
              <Link href={hrefOf(l)} scroll={false} className="inline-flex min-h-9 items-center px-3 text-[0.8125rem] font-medium hover:underline">
                {l.name}
              </Link>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove the list ${l.name}`} title="Remove" disabled={removing.busy} onClick={() => void remove(l)}>
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button type="button" variant="outline" size="sm" className="ml-auto max-md:ml-0" onClick={() => setNaming((n) => n + 1)}>
        {LIST_WORDS.save}
      </Button>
      <FormError id="saved-lists-error" message={removing.error} />
      {naming > 0 && (
        <Modal key={naming} dialog={dialog} title={LIST_WORDS.save} onClose={() => setNaming(0)}>
          <form ref={formRef} noValidate onSubmit={onSave} className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
            <TextField label={LIST_WORDS.name} id="list-name" autoComplete="off" maxLength={60} hint={LIST_WORDS.nameHint} error={fieldErrors.name ?? null} />
            <FormError id="list-error" message={error && !fieldErrors.name ? error : null} />
            <div className="flex justify-end gap-2 border-t pt-4">
              <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                Save list
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
