// The client's own Google Calendar (engine Task 22), as Google documents it (task-22-verify.md; developers.google.com/workspace/calendar/
// api, read 2026-10-12): events.list with a sync token for what changed (guides/sync), events.insert with an id of ours (v3/reference/
// events/insert), and the errors by their reason (guides/errors). The primary calendar only, one sync token for it (row 7).
//  * The poll (every 5 minutes [A], spread over the next minute, carry 15) lists with singleEvents=true (EN107: each instance of a repeating
//    event is an event of its own) and showDeleted=true, and nothing else that cannot go with a sync token (rows 4, 16): "made by this app"
//    is checked here, from the private property `trifecta`. A full sync (no sync token yet, a 410 fullSyncRequired, the first poll after a
//    restore) records what it finds without starting a workflow (EN104, carry 14); after it, every booking, move or cancellation is an
//    event. A poll stops at its deadline or after MAX_PAGES and keeps the page it got to; the next one goes on from there (carry 3).
//  * An event this app adds has the id `trc<client id>a<appointment id>` (EN105: Google's base32hex, made from the ids alone), so a retry
//    finds it (409) instead of adding a second one, and the poll knows its appointment even from a cancelled event's bare id (row 3b).
//    sendUpdates=none, always (EN106): reminders are the workflows' job, and Google's own default is not a value it accepts (row 13).
//  * Personal events are never read into the CRM: an event comes in only when this app made it or a guest is one of the client's contacts
//    (carry 7). No title or guest's address goes into an error or a log.
import "server-only";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { PollSpec } from "@/lib/automation/polls";
import { providerFetch } from "@/lib/connectors/http";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { bookingTitle } from "../booking";
import type { AppointmentUpsert, CalendarProvider } from "../calendar";
import { googleAccessToken, googleUrl } from "./oauth";
import { GOOGLE_SCOPES } from "./spec";

const CALENDAR = "https://www.googleapis.com";
const EVENTS = "/calendar/v3/calendars/primary/events";
const PAGE_SIZE = 250; // Google's maxResults default and our page
const MAX_PAGES = 40; // a hard bound per poll, whatever the deadline: 10,000 events

// ---------------------------------------------------------------- the event id and the cursor

/** The id of the event this app adds for an appointment (EN105): base32hex (a-v, 0-9), 5 to 1024 characters, from the ids alone. */
export const eventId = (clientId: number, appointmentId: number): string => `trc${clientId}a${appointmentId}`;
const OURS = /^trc([1-9][0-9]{0,17})a([1-9][0-9]{0,17})$/;
/** Whether `id` is the event this app added for an appointment of client `clientId` (Task R5b-1: its busy time is the appointment's own). */
export const ownEvent = (id: unknown, clientId: number): boolean => typeof id === "string" && OURS.exec(id)?.[1] === String(clientId);

type Cursor = { s?: string; p?: string };
/** The poll's cursor (connections.poll_cursor): Google's sync token (s) and the page it got to (p). Anything else starts a full sync. */
export function readCursor(raw: string | null): Cursor {
  try {
    const value = JSON.parse(raw ?? "null") as unknown;
    if (typeof value !== "object" || value === null) return {};
    const { s, p } = value as Record<string, unknown>;
    if ((s !== undefined && typeof s !== "string") || (p !== undefined && typeof p !== "string")) return {};
    return { ...(s && { s }), ...(p && { p }) };
  } catch {
    return {};
  }
}
const writeCursor = (cursor: Cursor): string | null => (cursor.s || cursor.p ? JSON.stringify(cursor) : null);

// ---------------------------------------------------------------- events in, as appointments

type GoogleTime = { dateTime?: unknown; date?: unknown };
type GoogleEvent = {
  id?: unknown;
  status?: unknown;
  summary?: unknown;
  start?: GoogleTime;
  end?: GoogleTime;
  attendees?: { email?: unknown; self?: unknown }[];
  extendedProperties?: { private?: Record<string, unknown> };
};

const lower = (email: unknown) => (typeof email === "string" ? email.trim().toLowerCase() : "");
// The guests' addresses, without the calendar's own account
const guests = (event: GoogleEvent): string[] => (Array.isArray(event.attendees) ? event.attendees.filter((a) => a && a.self !== true).map((a) => lower(a.email)).filter(Boolean) : []);
const instant = (time: GoogleTime | undefined): number => (typeof time?.dateTime === "string" ? Date.parse(time.dateTime) : Number.NaN);

/**
 * One of Google's events as an appointment change, or null when it is not one of the client's appointments: a personal event (not made by
 * this app, no guest who is a contact), an all-day one, or one with no time that reads. A cancelled event carries only its id (row 3b):
 * the database matches it to the appointment it was, or ignores it (carry 12). Google's own statuses never set the appointment's (EN107).
 * The title loses sensitive numbers and is cut to 200 characters; a blank one reads "Appointment".
 */
export function mapCalendarEvent(event: unknown, contactsByEmail: ReadonlyMap<string, number>): AppointmentUpsert | null {
  if (typeof event !== "object" || event === null) return null;
  const e = event as GoogleEvent;
  if (typeof e.id !== "string" || e.id === "" || e.id.length > 1024) return null;
  const ours = OURS.exec(e.id);
  const mine = ours ? { client_id: Number(ours[1]), appointment_id: Number(ours[2]) } : null;
  if (e.status === "cancelled") return { external_id: e.id, ...mine, cancelled: true };
  const made = mine !== null && typeof e.extendedProperties?.private?.trifecta === "string";
  const contactId = made ? undefined : guests(e).map((email) => contactsByEmail.get(email)).find((id) => id !== undefined);
  if (!made && contactId === undefined) return null;
  const starts = instant(e.start);
  const ends = instant(e.end);
  if (!(starts < ends)) return null; // an all-day event (start.date), a time that does not read, or one that ends before it starts
  const title = bookingTitle(typeof e.summary === "string" ? e.summary : "");
  return {
    external_id: e.id,
    ...(made ? mine : { contact_id: contactId }),
    title,
    starts_at: new Date(starts).toISOString(),
    ends_at: new Date(ends).toISOString(),
    cancelled: false,
  };
}

// ---------------------------------------------------------------- errors

// Calendar's errors by their reason (rows 5, 20): a 410 is a sync reset only with fullSyncRequired (a 410 "deleted" is not); rate limits
// come as 403 or 429 and are answered alike; quotaExceeded is the abuse limit, never retried; 409 is our id already used.
type ErrorBody = { error?: { errors?: { reason?: unknown }[] } };
export function calendarError(status: number, body: unknown): string | null {
  const errors = (typeof body === "object" && body !== null ? (body as ErrorBody).error?.errors : undefined) ?? [];
  const reason = Array.isArray(errors) ? errors[0]?.reason : undefined;
  if (status === 410 && reason === "fullSyncRequired") return "CALENDAR_SYNC_RESET";
  if (status === 429 || (status === 403 && (reason === "rateLimitExceeded" || reason === "userRateLimitExceeded"))) return "CALENDAR_RATE_LIMIT";
  if (status === 403 && reason === "quotaExceeded") return "CALENDAR_QUOTA_EXCEEDED";
  if (status === 409) return "CALENDAR_EXISTS";
  return null;
}

// Being told to slow down is a 429 to the engine, whatever status Google used: the ladder for a step, the next slot for a poll; never "auth".
function asSlowDown(error: unknown): never {
  if (error instanceof ProviderError && error.code === "CALENDAR_RATE_LIMIT") throw new ProviderError(error.code, 429, error.reached, error.retryAfterMs);
  throw error;
}

// ---------------------------------------------------------------- the provider

// The client's Google connection, with the Calendar permission (else nothing is asked of Google), and an access token for it. Both
// failures wait for the owner (401, auth); a missing permission takes nothing else away (carry 8b).
async function accessToken(db: ScopedDb): Promise<string> {
  const { data, error } = await db.select("connections", "status, scopes").eq("provider", "google").maybeSingle();
  if (error) throw new DbError("read the Google connection", error.code);
  const connection = data as { status: string; scopes: string[] | null } | null;
  if (connection?.status !== "connected") throw new ProviderError("GOOGLE_NOT_CONNECTED", 401, false, null);
  if (!connection.scopes?.includes(GOOGLE_SCOPES.calendar)) throw new ProviderError("CALENDAR_SCOPE_MISSING", 401, false, null);
  return googleAccessToken(db);
}

type EventsPage = { items: unknown[]; nextPageToken?: string; nextSyncToken?: string };
function readPage(value: unknown): EventsPage {
  const page = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const token = (key: string) => (typeof page[key] === "string" && page[key] !== "" ? (page[key] as string) : undefined);
  const nextPageToken = token("nextPageToken");
  const nextSyncToken = token("nextSyncToken");
  if (!Array.isArray(page.items ?? []) || (!nextPageToken && !nextSyncToken)) throw new ProviderError("CALENDAR_ANSWER_INVALID", null, true, null);
  return { items: (page.items as unknown[] | undefined) ?? [], nextPageToken, nextSyncToken };
}

/** A page of Google's events as the client's appointment changes. An event that says it is another client's appointment is not ours to
 *  change. A quiet full sync (review M3) leaves out events that have already ended: it reads the calendar years back, and an old visit
 *  is not a booking. */
export function syncRows(items: unknown[], contacts: ReadonlyMap<string, number>, clientId: number, quiet: boolean, now: number): AppointmentUpsert[] {
  return items
    .map((item) => mapCalendarEvent(item, contacts))
    .filter((row): row is AppointmentUpsert => row !== null && (row.client_id === undefined || row.client_id === clientId))
    .filter((row) => !quiet || row.cancelled || Date.parse(row.ends_at!) > now);
}

// One page of events into the client's appointments: the guests' contacts first, then the changes in one call.
async function record(db: ScopedDb, clientId: number, items: unknown[], quiet: boolean) {
  const emails = [...new Set(items.flatMap((item) => (typeof item === "object" && item !== null ? guests(item as GoogleEvent) : [])))];
  const contacts = new Map<string, number>();
  if (emails.length > 0) {
    const { data, error } = await db.rpc("engine_calendar_contacts", { p_emails: emails });
    if (error) throw new DbError("find the guests' contacts", error.code);
    for (const row of data ?? []) contacts.set(row.email, row.contact_id);
  }
  const rows = syncRows(items, contacts, clientId, quiet, Date.now());
  if (rows.length === 0) return;
  const { error } = await db.rpc("engine_appointments_sync", { p_events: rows, p_quiet: quiet });
  if (error) throw new DbError("record the calendar's events", error.code);
}

/** Google Calendar for the client of `db`. */
export function googleCalendar(db: ScopedDb): CalendarProvider {
  return {
    async createEvent({ clientId, appointmentId, title, startsAt, endsAt, attendeeEmail }) {
      const headers = { authorization: `Bearer ${await accessToken(db)}`, accept: "application/json" };
      const id = eventId(clientId, appointmentId);
      const event = {
        id,
        summary: title,
        start: { dateTime: startsAt },
        end: { dateTime: endsAt },
        ...(attendeeEmail && { attendees: [{ email: attendeeEmail }] }),
        extendedProperties: { private: { trifecta: `${clientId}.${appointmentId}` } },
      };
      try {
        await providerFetch(
          "calendar",
          googleUrl(CALENDAR, `${EVENTS}?sendUpdates=none`),
          { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(event) },
          { mapError: calendarError },
        ).catch(asSlowDown);
      } catch (error) {
        if (!(error instanceof ProviderError) || error.code !== "CALENDAR_EXISTS") throw error;
        // our own id is taken, so the event is there already (an answer that was lost, then a person's retry): it is read back, not added
        await providerFetch("calendar", googleUrl(CALENDAR, `${EVENTS}/${id}`), { method: "GET", headers }, { mapError: calendarError }).catch(asSlowDown);
      }
      return { providerId: id };
    },

    async poll({ clientId, cursor: raw, deadline }) {
      const headers = { authorization: `Bearer ${await accessToken(db)}`, accept: "application/json" };
      let cursor = readCursor(raw);
      for (let page = 0; page < MAX_PAGES && Date.now() < deadline; page++) {
        const query = new URLSearchParams({ singleEvents: "true", showDeleted: "true", maxResults: String(PAGE_SIZE) });
        if (cursor.s) query.set("syncToken", cursor.s);
        if (cursor.p) query.set("pageToken", cursor.p);
        let answer: EventsPage;
        try {
          const response = await providerFetch("calendar", googleUrl(CALENDAR, `${EVENTS}?${query}`), { method: "GET", headers }, { mapError: calendarError }).catch(asSlowDown);
          answer = readPage(await response.json().catch(() => null));
        } catch (error) {
          // the sync token is no longer valid: start again from a full sync (quiet), in this same poll (row 5)
          if (error instanceof ProviderError && error.code === "CALENDAR_SYNC_RESET") {
            cursor = {};
            continue;
          }
          throw error;
        }
        await record(db, clientId, answer.items, cursor.s === undefined);
        if (answer.nextPageToken) cursor = { ...(cursor.s && { s: cursor.s }), p: answer.nextPageToken };
        else return { cursor: writeCursor({ s: answer.nextSyncToken }) };
      }
      return { cursor: writeCursor(cursor) };
    },
  };
}

/** The calendar poll of a Google connection (polls.ts). A connection without the Calendar permission has nothing to poll. */
export const googleCalendarPoll: PollSpec = {
  provider: "google",
  everyMs: 5 * 60_000, // [A] CN section 8
  jitterMs: 60_000, // carry 15: polls spread over the next minute, never all at once (verify row 22)
  async run({ db, connection, deadline, providers }) {
    if (!connection.scopes?.includes(GOOGLE_SCOPES.calendar)) return { cursor: connection.poll_cursor };
    return (providers.calendar ?? googleCalendar(db)).poll({ clientId: connection.client_id, cursor: connection.poll_cursor, deadline });
  },
};
