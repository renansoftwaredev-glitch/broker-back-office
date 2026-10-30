// Google busy times for booking (Task R5b-1; spec R5 amendment 1, EN368; GHL-PARITY D20). The client's one Google connection asks Google
// which times are busy for each person who takes bookings, as Google documents it (developers.google.com/workspace/calendar/api/v3/
// reference/freebusy/query and .../events/list, read 2026-10-24):
//  * Everyone through freeBusy.query (the busy scope: availability only), by their address in the app, which is their primary calendar's
//    id: the connected account's own calendar, or a colleague's that the account may see (a Google Workspace shares free/busy inside the
//    company by default). A calendar Google answers with an error for (notFound: it cannot see it) is "not seen": nothing blocks.
//  * The connected account's own calendar holds the events this app adds for appointments (calendar.create_event, EN105 ids), and free/busy
//    cannot tell them apart: that person is read event by event instead (events.list with calendar.events, which adding them needs), times
//    and status only, never a title, guest or description, and the app's own events are left out (their appointments hold that time).
// Busy or free is all that is kept (engine_busy_save). Nothing of a token, an event or an address goes into an error or a log.
// Task R5c-3: a person who connected their own Google (Settings → My calendar, person.ts) is read through it alone, event by event like the
// connected account's own calendar (their own events are ours to leave out), by the engine's own poll and the fresh read before a booking;
// the client's connection never asks about them. engine_busy_save keeps an answer only from the person's source now and leaves out their own
// appointments (C209).
import "server-only";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { providerFetch } from "@/lib/connectors/http";
import type { Json } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { wallClockToIso } from "@/lib/time";
import { calendarError, ownEvent, SLOW_DOWN } from "./calendar";
import { googleAccessToken, googleUrl } from "./oauth";
import { personToken } from "./person";
import { GOOGLE_SCOPES } from "./spec";

const CALENDAR = "https://www.googleapis.com";
const FREE_BUSY = "/calendar/v3/freeBusy";
const EVENTS = "/calendar/v3/calendars/primary/events";
const MAX_CALENDARS = 50; // Google's calendarExpansionMax
const MAX_PAGES = 10; // events.list pages of 250 per read: 2,500 events in the window
// Fix round 1, m2: freeBusy.query's page states no limit on its range (developers.google.com/workspace/calendar/api/v3/reference/
// freebusy/query, last updated 2026-05-12, read 2026-10-24) [R]; the poll asks for at most 62 days a request [A], as the slot engine
// reads, so an unwritten limit of Google's never refuses a calendar that books up to a year ahead.
const MAX_RANGE_MS = 62 * 86_400_000;
const DAY_MS = 86_400_000;
/** How long a booking waits for Google before it books on the busy times it already has [A]. */
export const BOOKING_WAIT_MS = 4_000;

export type BusyRange = { s: string; e: string };
export type BusyAnswer = { user_id: string; seen: boolean; busy: BusyRange[]; own?: boolean }; // own: through their own Google (Task R5c-3)
type Person = { user_id: string; email: string };
type Connection = { client_id: number; status: string; scopes: string[] | null; account_ref: string | null };

/** Busy times count for this connection: connected, with the busy scope. */
export const busyAllowed = (connection: { status: string; scopes: string[] | null } | null): boolean =>
  connection?.status === "connected" && (connection.scopes ?? []).includes(GOOGLE_SCOPES.busy);

// freeBusy and events.list errors by their reason (developers.google.com/workspace/calendar/api/guides/errors). Fix round 1, m1: Google's
// usage limits (rateLimitExceeded, userRateLimitExceeded, quotaExceeded, and the project's dailyLimitExceeded, Trifecta's own condition)
// are "slow down": a 429 to the engine, transient, never a reason to take the permission away; a 429 and a 5xx are already transient.
// Only a real refusal of the permission (403 insufficientPermissions, any other 401 or 403) takes the busy scope away (carry 8b), and
// that raises the Health problem and the daily email (private.google_busy_broken).
type ErrorBody = { error?: { errors?: { reason?: unknown }[] } };
export function busyError(status: number, body: unknown): string | null {
  const reason = (typeof body === "object" && body !== null ? (body as ErrorBody).error?.errors?.[0]?.reason : undefined) ?? null;
  if (status === 403 && SLOW_DOWN.has(reason)) return "CALENDAR_RATE_LIMIT";
  if (status === 403 && reason === "insufficientPermissions") return "BUSY_SCOPE_MISSING";
  return calendarError(status, body) === "CALENDAR_RATE_LIMIT" ? "CALENDAR_RATE_LIMIT" : null;
}
// being told to slow down is a 429 to the engine, whatever status Google used (never "auth")
function asSlowDown(error: unknown): never {
  if (error instanceof ProviderError && error.code === "CALENDAR_RATE_LIMIT") throw new ProviderError(error.code, 429, error.reached, error.retryAfterMs);
  throw error;
}

// A failure as a code for the log (as the engine's failureCode, without importing the engine into a server action)
const codeOf = (error: unknown): string =>
  error instanceof ProviderError ? error.code : error instanceof DbError ? `DB_${error.code ?? "UNKNOWN"}` : "UNEXPECTED";

const instant = (value: unknown): number => (typeof value === "string" ? Date.parse(value) : Number.NaN);
const range = (start: number, end: number): BusyRange[] => (start < end ? [{ s: new Date(start).toISOString(), e: new Date(end).toISOString() }] : []);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * freeBusy.query's answer for these calendar ids: an id's busy ranges; null when Google said it cannot see that calendar (every error
 * `notFound`): nothing of it blocks. An id with any other error (`internalError`, a reason added later) or no readable entry is left out
 * of the map, so its busy times already saved stand (fix round 1, I1: a passing Google failure never erases them). A range whose times
 * do not read, or that ends before it starts, is left out. An answer with no `calendars` object is BUSY_ANSWER_INVALID.
 */
export function readFreeBusy(body: unknown, ids: readonly string[]): Map<string, BusyRange[] | null> {
  if (!isObject(body) || !isObject(body.calendars)) throw new ProviderError("BUSY_ANSWER_INVALID", null, true, null);
  const byKey = new Map(Object.entries(body.calendars).map(([key, value]) => [key.toLowerCase(), value]));
  const found = new Map<string, BusyRange[] | null>();
  for (const id of ids) {
    const entry = byKey.get(id.toLowerCase());
    if (!isObject(entry)) continue;
    const errors = Array.isArray(entry.errors) ? entry.errors : [];
    if (errors.length > 0) {
      if (errors.every((e) => isObject(e) && e.reason === "notFound")) found.set(id, null);
      continue;
    }
    if (!Array.isArray(entry.busy)) continue;
    found.set(id, (entry.busy as unknown[]).flatMap((b) => (isObject(b) ? range(instant(b.start), instant(b.end)) : [])));
  }
  return found;
}

/** One events.list page: its items, the next page's token and the calendar's zone. Anything but an object with an array `items` is
 *  BUSY_ANSWER_INVALID (fix round 1, I1: an unreadable answer never reads as a free calendar). */
export function readEventsPage(body: unknown): { items: unknown[]; nextPageToken: string | undefined; timeZone: string } {
  if (!isObject(body) || !Array.isArray(body.items)) throw new ProviderError("BUSY_ANSWER_INVALID", null, true, null);
  return {
    items: body.items,
    nextPageToken: typeof body.nextPageToken === "string" && body.nextPageToken !== "" ? body.nextPageToken : undefined,
    timeZone: typeof body.timeZone === "string" && body.timeZone !== "" ? body.timeZone : "UTC",
  };
}

type GoogleEvent = {
  id?: unknown;
  status?: unknown;
  transparency?: unknown;
  start?: { dateTime?: unknown; date?: unknown };
  end?: { dateTime?: unknown; date?: unknown };
  attendees?: { self?: unknown; responseStatus?: unknown }[];
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// an all-day event's date, as the instant its day starts in the calendar's zone (null when either does not read)
function dayStart(date: unknown, timeZone: string): number {
  if (typeof date !== "string" || !DATE.test(date)) return Number.NaN;
  try {
    return instant(wallClockToIso(`${date}T00:00`, timeZone));
  } catch {
    return Number.NaN; // a zone the runtime does not know
  }
}

/**
 * The busy ranges of the connected account's own events (events.list items), as free/busy would count them: an event that is not
 * cancelled, not shown as free ("transparent") and not declined by the account; an all-day one from its first day to its end date in the
 * calendar's zone. The events this app added for client `clientId`'s appointments are left out: the appointment holds its own time, and
 * one moved or cancelled here must not keep blocking its old time.
 */
export function eventBusy(items: readonly unknown[], clientId: number, timeZone: string): BusyRange[] {
  return items.flatMap((item) => {
    if (typeof item !== "object" || item === null) return [];
    const e = item as GoogleEvent;
    if (e.status === "cancelled" || e.transparency === "transparent" || ownEvent(e.id, clientId)) return [];
    if (Array.isArray(e.attendees) && e.attendees.some((a) => a && a.self === true && a.responseStatus === "declined")) return [];
    if (typeof e.start?.dateTime === "string") return range(instant(e.start.dateTime), instant(e.end?.dateTime));
    return range(dayStart(e.start?.date, timeZone), dayStart(e.end?.date, timeZone));
  });
}

type Headers = { authorization: string; accept: string };

async function freeBusy(headers: Headers, ids: string[], from: number, to: number, deadline: number): Promise<Map<string, BusyRange[] | null>> {
  const body = { timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), items: ids.map((id) => ({ id })) };
  const response = await providerFetch(
    "busy",
    googleUrl(CALENDAR, FREE_BUSY),
    { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) },
    { mapError: busyError, deadline },
  ).catch(asSlowDown);
  return readFreeBusy(await response.json().catch(() => null), ids);
}

// The account's own events in the window, page by page (each instance of a repeating event on its own), soonest first (fix round 1, m3:
// orderBy startTime, which singleEvents allows, so a calendar past the cap loses its furthest events, never the near ones), fields limited
// to times and status.
async function ownBusy(headers: Headers, clientId: number, from: number, to: number, deadline: number): Promise<BusyRange[]> {
  const busy: BusyRange[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({
      timeMin: new Date(from).toISOString(),
      timeMax: new Date(to).toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "250",
      fields: "items(id,status,transparency,start,end,attendees(self,responseStatus)),nextPageToken,timeZone",
    });
    if (pageToken) query.set("pageToken", pageToken);
    const response = await providerFetch("busy", googleUrl(CALENDAR, `${EVENTS}?${query}`), { method: "GET", headers }, { mapError: busyError, deadline }).catch(asSlowDown);
    const answer = readEventsPage(await response.json().catch(() => null));
    busy.push(...eventBusy(answer.items, clientId, answer.timeZone));
    pageToken = answer.nextPageToken;
    if (!pageToken) return busy;
  }
  // ponytail: a calendar with more than 2,500 events in the window keeps the soonest 2,500; the log says so (codes and ids only)
  console.error("google busy: the account's own calendar has more events than one read takes", { code: "BUSY_EVENTS_CAPPED", clientId });
  return busy;
}

/** What Google says is busy for these people from `from` to `to` (epoch ms), by the rules at the top of this file. Throws ProviderError. */
export async function fetchBusy(db: ScopedDb, connection: Connection, people: readonly Person[], from: number, to: number, deadline: number): Promise<BusyAnswer[]> {
  const headers = { authorization: `Bearer ${await googleAccessToken(db)}`, accept: "application/json" };
  const account = connection.account_ref?.trim().toLowerCase() || null;
  const eventByEvent = account !== null && (connection.scopes ?? []).includes(GOOGLE_SCOPES.calendar);
  const answers: BusyAnswer[] = [];
  const rest: Person[] = [];
  for (const person of people) {
    if (eventByEvent && person.email === account) answers.push({ user_id: person.user_id, seen: true, busy: await ownBusy(headers, connection.client_id, from, to, deadline) });
    else rest.push(person);
  }
  for (let i = 0; i < rest.length; i += MAX_CALENDARS) {
    const chunk = rest.slice(i, i + MAX_CALENDARS);
    const found = await freeBusy(headers, chunk.map((p) => p.email), from, to, deadline);
    for (const person of chunk) {
      if (!found.has(person.email)) continue; // Google gave no answer for them: what is saved stands
      const busy = found.get(person.email)!;
      answers.push({ user_id: person.user_id, seen: busy !== null, busy: busy ?? [] });
    }
  }
  return answers;
}

type BusyPeople = { user_id: string; email: string; days: number; own: boolean }[];
async function people(db: ScopedDb, calendarId?: number): Promise<BusyPeople> {
  const { data, error } = await db.rpc("engine_busy_people", calendarId === undefined ? {} : { p_calendar: calendarId });
  if (error) throw new DbError("read who takes bookings", error.code);
  return (data ?? []) as BusyPeople;
}
async function save(db: ScopedDb, from: number, to: number, answers: BusyAnswer[]): Promise<void> {
  const { error } = await db.rpc("engine_busy_save", { p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString(), p_people: answers as unknown as Json });
  if (error) throw new DbError("save the busy times", error.code);
}

/**
 * The poll's part (polls.ts, every 5 minutes with the Google poll): everyone's busy times from now to a day past the furthest a calendar
 * books (engine_busy_people's days), in requests of at most 62 days, each saved as it comes. Nothing while busy times do not count for the
 * connection (no busy scope), or nobody takes bookings.
 */
export async function refreshBusy(db: ScopedDb, connection: Connection, deadline: number): Promise<void> {
  if (!busyAllowed(connection)) return;
  const who = (await people(db)).filter((p) => !p.own); // Task R5c-3: those with their own Google are read through it
  if (who.length === 0) return;
  const now = Date.now();
  const end = now + who[0]!.days * DAY_MS;
  for (let from = now; from < end; from += MAX_RANGE_MS) {
    const to = Math.min(from + MAX_RANGE_MS, end);
    await save(db, from, to, await fetchBusy(db, connection, who, from, to, deadline));
  }
}

/**
 * Task R5c-3: one person's busy times through their own Google (the engine's own poll, engine_person_google_claim): their own calendar from
 * now to `days` ahead, event by event, in requests of at most 62 days, each saved as it comes ("own"). Throws ProviderError.
 */
export async function refreshPersonBusy(db: ScopedDb, clientId: number, userId: string, days: number, deadline: number): Promise<void> {
  const headers = { authorization: `Bearer ${await personToken(db, userId)}`, accept: "application/json" };
  const now = Date.now();
  const end = now + days * DAY_MS;
  for (let from = now; from < end; from += MAX_RANGE_MS) {
    const to = Math.min(from + MAX_RANGE_MS, end);
    await save(db, from, to, [{ user_id: userId, seen: true, busy: await ownBusy(headers, clientId, from, to, deadline), own: true }]);
  }
}

/**
 * Just before a booking of calendar `calendarId` at `startsAt` (the Book dialog, and the booking page in R5b-2): the day around it read
 * again for the calendar's people, so a time that became busy in Google a minute ago is not booked. When Google cannot be reached, or
 * takes longer than BOOKING_WAIT_MS, the booking goes ahead on the busy times already saved and the booker is told nothing; the log says
 * so (codes and ids only). Never throws. `db`: the calendar's client through the service role (scopedDb), made by the caller only after
 * the member's own session read that calendar (or the booking page's own check).
 */
export async function busyBeforeBooking(db: ScopedDb, clientId: number, calendarId: number, startsAt: string): Promise<void> {
  const at = Date.parse(startsAt);
  if (!Number.isFinite(at)) return;
  const deadline = Date.now() + BOOKING_WAIT_MS;
  const work = (async () => {
    const { data, error } = await db.select("connections", "client_id, status, scopes, account_ref").eq("provider", "google").maybeSingle();
    if (error) throw new DbError("read the Google connection", error.code);
    const connection = data as Connection | null;
    const who = await people(db, calendarId);
    // Task R5c-3: each person with their own Google through it, the rest through the client's
    // fix round (EN497 M6): one person's failure is logged and never skips the others' read
    for (const person of who.filter((p) => p.own)) {
      try {
        const headers = { authorization: `Bearer ${await personToken(db, person.user_id)}`, accept: "application/json" };
        await save(db, at - DAY_MS, at + DAY_MS, [{ user_id: person.user_id, seen: true, busy: await ownBusy(headers, clientId, at - DAY_MS, at + DAY_MS, deadline), own: true }]);
      } catch (error) {
        console.error("google busy: one person's own Google was not read before the booking", { code: codeOf(error), clientId, calendarId });
      }
    }
    const rest = who.filter((p) => !p.own);
    if (!connection || !busyAllowed(connection) || rest.length === 0) return;
    await save(db, at - DAY_MS, at + DAY_MS, await fetchBusy(db, connection, rest, at - DAY_MS, at + DAY_MS, deadline));
  })().then(
    () => null,
    (error: unknown) => codeOf(error),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<string>((resolve) => (timer = setTimeout(() => resolve("GOOGLE_BUSY_SLOW"), BOOKING_WAIT_MS)));
  const code = await Promise.race([work, slow]);
  clearTimeout(timer);
  if (code) console.error("google busy: booked on the busy times already saved", { code, clientId, calendarId });
}
