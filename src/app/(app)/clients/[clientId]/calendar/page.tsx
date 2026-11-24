import { CalendarBoard } from "@/components/calendars/calendar-board";
import { NotInPlan } from "@/components/not-in-plan";
import { isDay } from "@/lib/actions/common";
import { isView, localSpot, rangeTitle, spanWords, viewDays, zoneName } from "@/lib/calendars/board";
import { getCalendarBoard } from "@/lib/data/calendar-board";
import { canManageBilling, getClient, getDemoClient, getMemberRoles, param, parseId } from "@/lib/data/load";
import { moduleOn } from "@/lib/plans/entitlements";
import { addDays, daysBetween, localDate } from "@/lib/time";

export const metadata = { title: "Calendar" };

const MAX_LIST_DAYS = 366;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS_KEY = /^[a-z][a-z0-9_]{0,39}$/; // Task R5d-4: a system status or a custom status's key (the loader finds which)
const many = (value: string | string[] | undefined) => (Array.isArray(value) ? value : value === undefined ? [] : [value]);

// The Calendar (Task R5a-3; spec R5a "In-app screens"; the approved mockup design/mocks/r5/calendar-week.html): Day, Week, Month and List
// views of the client's appointments in its time zone, the week from its saved week start (Settings, Calendars, Preferences), filtered by
// calendar and person (the List also by status and dates). The address holds every choice (?view=&date=&cal=&who=), so a link opens the same
// view. Owners and admins see every calendar; staff their own calendars and what is assigned to them (getCalendarBoard; the database checks
// every change again). The calendar is a core module (EN368 #5): every client has it; the module check stays, as on every gated page.
// Task R5b-4: ?open=<appointment id> opens that appointment (the link in its Google Calendar event).
// Task R5d-4: the List's status is a system status or one of the client's own (by key); its saved lists open the List with their filters.
export default async function CalendarPage({ params, searchParams }: PageProps<"/clients/[clientId]/calendar">) {
  const client = await getClient(parseId((await params).clientId));
  if (!(await moduleOn(client.id, "calendar"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const q = await searchParams;
  const now = new Date();
  const today = localDate(now, client.timezone);
  const asked = param(q.view);
  const view = isView(asked) ? asked : "week";
  const date = isDay(param(q.date)) ? param(q.date) : today;
  const from = isDay(param(q.from)) ? param(q.from) : today;
  const askedTo = param(q.to);
  const to = isDay(askedTo) && askedTo >= from && daysBetween(from, askedTo) < MAX_LIST_DAYS ? askedTo : addDays(from, 30);
  const status = STATUS_KEY.test(param(q.status)) ? param(q.status) : "";
  // a calendar id, "none" (no calendar) or "-" (the chips were chosen); a person's id or "-"
  const cal = many(q.cal).filter((c) => /^\d{1,18}$/.test(c) || c === "none" || c === "-");
  const who = many(q.who).filter((w) => UUID.test(w) || w === "-");
  const query = { view, date, cal, who, status, from, to };
  const [data, demo] = await Promise.all([getCalendarBoard(client.id, client.timezone, query, now), getDemoClient(client.id)]);
  const asOpen = param(q.open);
  const openId = /^\d{1,18}$/.test(asOpen) ? Number(asOpen) : null;
  const title = view === "list" ? spanWords(from, to) : rangeTitle(view, data.days.length ? data.days : viewDays(view, date, data.weekStart), date);
  return (
    <CalendarBoard
      clientId={client.id}
      business={client.name}
      timeZone={client.timezone}
      zoneWords={zoneName(client.timezone, "longGeneric")}
      tzShort={zoneName(client.timezone, "shortGeneric")}
      params={query}
      title={title}
      nowIso={now.toISOString()}
      nowMin={localSpot(now.toISOString(), client.timezone).min}
      data={data}
      openId={openId}
      demo={demo}
    />
  );
}
