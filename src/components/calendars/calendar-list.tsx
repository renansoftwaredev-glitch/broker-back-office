"use client";

import { CalendarPlus, Code, Copy, Search, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { type DataColumn, DataList } from "@/components/ui/data-list";
import { RowMenu } from "@/components/ui/row-menu";
import { useSubmit } from "@/components/use-submit";
import { archiveCalendar, deleteCalendar, duplicateCalendar, makeOnceLink } from "@/lib/actions/calendars";
import { CALENDAR_TYPES, CALENDAR_WORDS, type CalendarColor, type CalendarType, embedCode, hasBookingPage, type LocationKind, typeLabel, uniqueSlug } from "@/lib/calendars/words";
import { CalendarWizard, type WizardData } from "./calendar-wizard";
import { CalendarsHead, CalendarTabs, type CalendarRow, ConfirmDelete, emailOf, openModal, Panel, Swatch } from "./shared";

// The Calendars tab (Task R5a-2, the approved mockup): search and filters (status, type, owner), then each calendar with its booking link,
// type and people, length, status, last change and its actions: Edit, Copy link, Copy embed and ⋮ (Duplicate, Turn off or on, Delete).
// Task R5b-2: a personal calendar's line under its name is its booking link (/b/<client>/<calendar>), which Copy link copies (Task R5c-1:
// a round robin one too); class and service menu calendars get theirs later, so those say so instead of copying a dead link. Task R5b-3: Copy embed code copies
// an iframe of the calendar's page for the business's site, and ⋮ Copy one-time link a link that books it once within 7 days.

type Open = { calendar: CalendarRow | null; step: number; n: number } | null;

const UPDATED = (timeZone: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone });
const people = (c: CalendarRow) => (c.type === "personal" ? (c.owner_user_id ? [c.owner_user_id] : []) : c.members.map((m) => m.user_id));

// The page's title, its line (`intro`) and the tabs are drawn here, so the New calendar button sits beside the title, as in the mockup.
export function CalendarList({ calendars, data, timeZone, now, intro, base, servicesCount, groupsCount, statusesCount, notice, bookingBase }: {
  calendars: CalendarRow[]; data: WizardData; timeZone: string; now: string; intro: string; base: string; servicesCount: number; groupsCount?: number; statusesCount?: number;
  notice?: ReactNode; // Task R5b-1: the Google busy times line or banner, under the title
  bookingBase: string; // Task R5b-2: the client's booking links' start, "https://<app>/b/<client>/"
}) {
  const router = useRouter();
  const wizard = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState<Open>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [owner, setOwner] = useState("");
  const [said, setSaid] = useState("");
  const [deleting, setDeleting] = useState<CalendarRow | null>(null);

  useEffect(() => {
    if (open) openModal(wizard);
  }, [open]);

  const start = (calendar: CalendarRow | null, step: number) => {
    setSaid("");
    setOpen({ calendar, step, n: (open?.n ?? 0) + 1 });
  };
  const today = UPDATED(timeZone).format(new Date(now));
  const updatedWords = (iso: string) => (UPDATED(timeZone).format(new Date(iso)) === today ? "Today" : UPDATED(timeZone).format(new Date(iso)));
  const who = (c: CalendarRow) => {
    const emails = people(c).map((id) => emailOf(data.team, id));
    const named = emails.length > 2 ? `${emails.slice(0, 2).join(", ")} and ${emails.length - 2} more` : emails.join(", ");
    return c.type === "service_menu" ? [`${data.services.filter((s) => s.active).length} services`, named].filter(Boolean).join(" · ") : named;
  };
  const lengthOf = (c: CalendarRow) => (c.type === "service_menu" ? "Varies" : `${data.services.find((s) => s.id === c.service_id)?.duration_min ?? c.duration_min} min`);

  const needle = q.trim().toLowerCase();
  const shown = calendars.filter(
    (c) =>
      (!needle || `${c.name} ${c.slug}`.toLowerCase().includes(needle)) &&
      (!status || (status === "active") === c.active) &&
      (!type || c.type === type) &&
      (!owner || people(c).includes(owner)),
  );
  const filtered = !!(needle || status || type || owner);

  const { error: rowError, submit } = useSubmit();
  const linkOf = (c: CalendarRow) => `${bookingBase}${c.slug}`;
  async function copy(c: CalendarRow, text: string, words: string) {
    try {
      await navigator.clipboard.writeText(text);
      setSaid(`${c.name}: ${words}`);
    } catch {
      setSaid(CALENDAR_WORDS.copyFailed); // no clipboard (an insecure page, some embedded browsers)
    }
  }
  async function copyLink(c: CalendarRow) {
    if (!hasBookingPage(c.type)) return setSaid(`${c.name}: ${CALENDAR_WORDS.bookingSoon.toLowerCase()}.`);
    await copy(c, linkOf(c), CALENDAR_WORDS.linkCopied);
  }
  async function copyEmbed(c: CalendarRow) {
    if (!hasBookingPage(c.type)) return setSaid(`${c.name}: ${CALENDAR_WORDS.bookingSoon.toLowerCase()}.`);
    await copy(c, embedCode(linkOf(c), `Book ${c.name}`), CALENDAR_WORDS.embedCopied);
  }
  async function copyOnce(c: CalendarRow) {
    setSaid("");
    if (!hasBookingPage(c.type)) return setSaid(`${c.name}: ${CALENDAR_WORDS.bookingSoon.toLowerCase()}.`);
    const made = await submit(() => makeOnceLink({ clientId: data.clientId, calendarId: c.id }));
    if (made) await copy(c, made.url, CALENDAR_WORDS.onceCopied);
  }
  async function turn(c: CalendarRow) {
    setSaid("");
    if (await submit(() => archiveCalendar({ id: c.id, archived: c.active }))) setSaid(`${c.name} is ${c.active ? "off" : "on"}.`);
  }
  async function duplicate(c: CalendarRow) {
    setSaid("");
    const name = `${c.name.slice(0, 73)} (copy)`;
    // the copy and its people together, or no copy (fix round 1, m3)
    const made = await submit(() =>
      duplicateCalendar({
        calendar: {
          clientId: data.clientId, name, slug: uniqueSlug(c.slug, calendars.map((k) => k.slug)), type: c.type as CalendarType, ownerUserId: c.owner_user_id,
          description: c.description ?? "", serviceId: c.service_id, durationMin: c.duration_min, slotIntervalMin: c.slot_interval_min, bufferBeforeMin: c.buffer_before_min,
          bufferAfterMin: c.buffer_after_min, minNoticeMin: c.min_notice_min, maxDaysAhead: c.max_days_ahead, dailyCap: c.daily_cap,
          locationKind: c.location_kind as LocationKind, locationText: c.location_text ?? "", active: false, color: c.color as CalendarColor,
          searchListed: c.search_listed, confirmNewBookers: c.confirm_new_bookers, startedLeads: c.started_leads,
          questions: c.questions.filter((k) => data.fields.some((f) => f.key === k)),
          allowCancel: c.allow_cancel, allowReschedule: c.allow_reschedule, changeHours: c.change_hours, changeMessage: c.change_message ?? "",
          rrMode: c.rr_mode === "equal" ? "equal" : "availability", balanceInvoice: c.balance_invoice, repeatBooking: c.repeat_booking,
        },
        members: c.members.map((m) => ({ userId: m.user_id, scheduleId: m.schedule_id, priority: m.priority, dailyMax: m.daily_max })),
      }),
    );
    if (!made) return;
    setSaid(`Made ${name}. It is off until you turn it on.`);
  }

  const columns: DataColumn<CalendarRow>[] = [
    {
      header: "Calendar and booking link",
      phone: "title",
      cell: (c) => (
        <div className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <Swatch color={c.color} />
            <button type="button" className="row-link min-h-6 text-left [overflow-wrap:anywhere]" onClick={() => start(c, 2)}>
              {c.name}
            </button>
          </span>
          {hasBookingPage(c.type) ? (
            <a href={linkOf(c)} target="_blank" rel="noopener" className="relative z-10 ml-5 w-fit text-[0.8125rem] font-normal text-muted-foreground underline-offset-4 [overflow-wrap:anywhere] hover:underline max-md:text-xs">
              {linkOf(c).replace(/^https?:\/\//, "")}
            </a>
          ) : (
            <span className="ml-5 text-[0.8125rem] font-normal whitespace-nowrap text-muted-foreground max-md:text-xs">{CALENDAR_WORDS.bookingSoon}</span>
          )}
          {people(c).length === 0 && (
            <button type="button" className="relative z-10 mt-1 ml-5 flex w-fit items-start gap-1.5 text-left text-[0.8125rem] font-medium text-warning underline-offset-4 hover:underline" onClick={() => start(c, 3)}>
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              {CALENDAR_WORDS.noPeople}
            </button>
          )}
        </div>
      ),
    },
    {
      header: "Type",
      phone: "meta",
      cell: (c) => (
        <span className="flex flex-col">
          <span className="font-medium whitespace-nowrap">{typeLabel(c.type)}</span>
          {who(c) && <span className="max-w-56 text-[0.8125rem] font-normal text-muted-foreground [overflow-wrap:anywhere] max-md:hidden">{who(c)}</span>}
        </span>
      ),
    },
    { header: "Length", phone: "meta", num: true, className: "whitespace-nowrap", cell: lengthOf },
    {
      header: "Status",
      phone: "aside",
      cell: (c) => (
        <Chip tone={c.active ? "success" : "neutral"} dot>
          {c.active ? "Active" : "Off"}
        </Chip>
      ),
    },
    { header: "Updated", phone: "hide", className: "meta whitespace-nowrap tabular-nums", cell: (c) => updatedWords(c.updated_at) },
    {
      header: <span className="sr-only">Actions</span>,
      phone: "below",
      cell: (c) => (
        <div className="relative z-10 flex items-center justify-end gap-0.5 max-md:justify-start">
          <Button variant="outline" size="sm" className="mr-1" aria-label={`Edit ${c.name}`} onClick={() => start(c, 2)}>
            Edit
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Copy link to ${c.name}`} title="Copy link" onClick={() => void copyLink(c)}>
            <Copy aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Copy embed code for ${c.name}`} title="Copy embed code" onClick={() => void copyEmbed(c)}>
            <Code aria-hidden="true" />
          </Button>
          <RowMenu
            label={`More for ${c.name}`}
            items={[
              { label: CALENDAR_WORDS.onceLink, run: () => void copyOnce(c) },
              { label: "Duplicate", run: () => void duplicate(c) },
              { label: c.active ? "Turn off" : "Turn on", run: () => void turn(c) },
              { label: "Delete", destructive: true, opens: true, run: () => setDeleting(c) },
            ]}
          />
        </div>
      ),
    },
  ];

  const owners = data.team.filter((m) => calendars.some((c) => people(c).includes(m.userId)));
  return (
    <>
      <CalendarsHead intro={intro}>
        <Button className="max-md:h-11 max-md:w-full" onClick={() => start(null, 1)}>
          <CalendarPlus aria-hidden="true" />
          {CALENDAR_WORDS.newCalendar}
        </Button>
      </CalendarsHead>
      {notice}
      <CalendarTabs base={base} current="calendars" counts={{ calendars: calendars.length, services: servicesCount, groups: groupsCount, statuses: statusesCount }} />
      <Panel tab="calendars">
      {calendars.length === 0 ? (
        <EmptyState icon={CalendarPlus} title="No calendars yet">{CALENDAR_WORDS.none}</EmptyState>
      ) : (
        <div className="card min-w-0">
          <div className="flex flex-wrap gap-2 border-b p-3" role="search" aria-label="Filter calendars">
            <div className="relative max-w-80 flex-[1_1_13rem] max-md:max-w-none max-md:basis-full">
              <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={CALENDAR_WORDS.search} aria-label={CALENDAR_WORDS.search} className="h-9 w-full rounded-md border border-input bg-card pr-3 pl-8 text-sm placeholder:text-muted-foreground" />
            </div>
            <Filter label="Status" all="All statuses" value={status} onChange={setStatus} options={[["active", "Active"], ["off", "Off"]]} />
            <Filter label="Type" all="All types" value={type} onChange={setType} options={CALENDAR_TYPES.map((t) => [t.key, t.label])} />
            <Filter label="Owner" all="Anyone" value={owner} onChange={setOwner} options={owners.map((m) => [m.userId, m.email])} />
          </div>
          {shown.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">{CALENDAR_WORDS.noMatch}</p>
          ) : (
            <DataList bare caption="Calendars" rows={shown} rowKey={(c) => c.id} columns={columns} />
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t px-4 py-3">
            <span className="meta">
              {filtered ? `${shown.length} of ${calendars.length} calendars` : `${calendars.length} ${calendars.length === 1 ? "calendar" : "calendars"}`} · {calendars.filter((c) => c.active).length} active
            </span>
            <p role="status" className="meta min-h-5">{said}</p>
          </div>
          <div className="px-4 empty:hidden">
            <FormError id="calendar-row-error" message={rowError} />
          </div>
        </div>
      )}
      {open && (
        <CalendarWizard
          key={open.n}
          dialog={wizard}
          calendar={open.calendar}
          startStep={open.step}
          data={data}
          onClose={() => setOpen(null)}
          onDone={(message) => {
            setSaid(message);
            router.refresh();
          }}
        />
      )}
      {deleting && (
        <ConfirmDelete
          title={`Delete ${deleting.name}?`}
          body={CALENDAR_WORDS.deleteBody}
          action="Delete calendar"
          run={() => deleteCalendar({ id: deleting.id })}
          onClosed={() => setDeleting(null)}
          onDeleted={() => setSaid(`Deleted ${deleting.name}.`)}
        />
      )}
      </Panel>
    </>
  );
}

// Named by `label`; the empty choice says it shows them all (`all`), so it is never read as "Status, Status" (fix round 1, m5). Two to a
// row on a phone, where "All statuses" would not fit three to a row.
function Filter({ label, all, value, onChange, options }: { label: string; all: string; value: string; onChange: (value: string) => void; options: (readonly [string, string])[] }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="h-9 w-auto min-w-33 rounded-md border border-input bg-card px-3 text-sm max-md:min-w-0 max-md:flex-[1_1_calc(50%-0.25rem)]">
      <option value="">{all}</option>
      {options.map(([key, words]) => (
        <option key={key} value={key}>{words}</option>
      ))}
    </select>
  );
}
