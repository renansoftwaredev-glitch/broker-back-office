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
import { appUrl } from "@/lib/app-url";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { PollSpec } from "@/lib/automation/polls";
import { providerFetch } from "@/lib/connectors/http";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { localDate } from "@/lib/time";
import { bookingTitle } from "../booking";
import type { AppointmentUpsert, CalendarProvider } from "../calendar";
import { googleAccessToken, googleUrl } from "./oauth";
import { personToken } from "./person";
import { GOOGLE_SCOPES } from "./spec";

const CALENDAR = "https://www.googleapis.com";
const EVENTS = "/calendar/v3/calendars/primary/events";
const PAGE_SIZE = 250; // Google's maxResults default and our page
const MAX_PAGES = 40; // a hard bound per poll, whatever the deadline: 10,000 events

// ---------------------------------------------------------------- the event id and the cursor

/** The id of the event this app adds for an appointment (EN105): base32hex (a-v, 0-9), 5 to 1024 characters, from the ids alone. */
export const eventId = (clientId: number, appointmentId: number): string => `trc${clientId}a${appointmentId}`;
const OURS = /^trc([1-9][0-9]{0,17})a([1-9][0-9]{0,17})$/;
/** Task R5b-4: the id of the event write-back writes for the app's own appointment, its own prefix (base32hex, from the ids alone), so a
 *  retry finds it (409) and the poll knows it from its id alone, even cancelled. */
export const writtenId = (clientId: number, appointmentId: number): string => `trb${clientId}a${appointmentId}`;
const WRITTEN = /^trb([1-9][0-9]{0,17})a([1-9][0-9]{0,17})$/;
/** Whether `id` is an event this app added for an appointment of client `clientId`, by the step (EN105) or by write-back (Task R5b-1:
 *  its busy time is the appointment's own). */
export const ownEvent = (id: unknown, clientId: number): boolean =>
  typeof id === "string" && (OURS.exec(id)?.[1] ?? WRITTEN.exec(id)?.[1]) === String(clientId);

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
  if (WRITTEN.test(e.id)) return null; // Task R5b-4: write-back's own event is the appointment itself, never an import (a cancel too)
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

// Google's usage limits as a 403's reason (guides/errors; dailyLimitExceeded is the project's own), "slow down" like a 429 (Task R5b-1
// fix round 1, m1; busy.ts reads them too).
export const SLOW_DOWN: ReadonlySet<unknown> = new Set(["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "dailyLimitExceeded"]);

/** Task R5b-4: write-back's errors. Slow down is a rate limit (retried on the ladder). Any other 403 is a refusal of the write (a missing
 *  permission: insufficientPermissions; no write access to the calendar, or an admin's block), which carry 8b answers by taking calendar
 *  events away from the connection, never the whole connection. 409 is our own id already used (calendarError). */
export function writeError(status: number, body: unknown): string | null {
  const reason = (typeof body === "object" && body !== null ? (body as ErrorBody).error?.errors?.[0]?.reason : undefined) ?? null;
  if (status === 403 && SLOW_DOWN.has(reason)) return "CALENDAR_RATE_LIMIT";
  if (status === 403) return reason === "insufficientPermissions" ? "CALENDAR_SCOPE_MISSING" : "CALENDAR_WRITE_403";
  return calendarError(status, body);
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

// ---------------------------------------------------------------- Task R5b-4: the app's own appointments written to Google

/** One claimed job (google_events_claim): the app's own appointment as Google should hold it. */
export type WriteJob = {
  client_id: number;
  appointment_id: number;
  event_id: string | null;
  status: string;
  starts_at: string;
  ends_at: string;
  time_zone: string; // the appointment's zone, else the client's
  client_zone: string; // the Calendar page's day is the client's
  service: string; // the appointment's title: its service, else its calendar
  location: string | null;
  first_name: string | null;
  person: string | null; // the person booked: their name, else their sign-in address
  person_email: string | null; // only when the client invites them and they are not the connected account's own (EN412)
  own: boolean; // the person booked is the connected account's own (Task R5c-3: or the event goes on their own calendar)
  invite: boolean;
  // Task R5c-3: whose calendar holds the event now (null: the client's); whose own calendar takes it (null: the client's); whether it goes
  // to Google at all, and whether the calendar holding it can still be reached; a video booking (a Meet link); the link made already
  event_user: string | null;
  writer: string | null;
  target_on: boolean;
  holder_on: boolean;
  video: boolean;
  meeting_url: string | null;
};

/** What Google holds as the job's calls land (Task R5b-4; R5c-3: whose calendar, the Meet link, and the calendar a refusal came from). */
export type Held = { eventId: string | null; eventUser: string | null; meetingUrl: string | null; failedOn?: string | null };

/** Task R5c-3 (D22): a Google Meet link as Google writes it (hangoutLink, a video entry point): Google's own address, nothing else. */
export const MEET_LINK = /^https:\/\/meet\.google\.com\/[a-z0-9-]{3,100}$/;

/** The Meet link of one of Google's answers (events.insert, patch or get), or null while Google is still making it (or there is none). */
export function meetingOf(event: unknown): string | null {
  if (typeof event !== "object" || event === null) return null;
  const e = event as { hangoutLink?: unknown; conferenceData?: { entryPoints?: { entryPointType?: unknown; uri?: unknown }[] } };
  const video = Array.isArray(e.conferenceData?.entryPoints) ? e.conferenceData.entryPoints.find((p) => p?.entryPointType === "video")?.uri : undefined;
  const link = typeof e.hangoutLink === "string" ? e.hangoutLink : typeof video === "string" ? video : null;
  return link !== null && MEET_LINK.test(link) ? link : null;
}

/** Task R5c-3: the conferenceData of a video booking's event: a new Meet (its request id our event id, so a repeat is the same request,
 *  which Google ignores), or, for one moved to another calendar, the link it has, copied over (guides/create-events: "you can copy the entire
 *  conferenceData from one event to another"). */
export function conferenceOf(eventId: string, meetingUrl: string | null) {
  if (meetingUrl === null) return { createRequest: { requestId: eventId, conferenceSolutionKey: { type: "hangoutsMeet" } } };
  return {
    conferenceId: meetingUrl.slice(meetingUrl.lastIndexOf("/") + 1),
    conferenceSolution: { key: { type: "hangoutsMeet" } },
    entryPoints: [{ entryPointType: "video", uri: meetingUrl }],
  };
}

/**
 * The event for the app's own appointment (EN412), on the connected account's primary calendar: its title the service, the person booked
 * (left out when the event is their own) and the contact's first name; the appointment's times in its zone; the location when it has one;
 * a description with the contact's first name, the service and the way back to the appointment (the Calendar's day, opened on it).
 * Nothing else of the contact goes (no phone, email or notes: Google is outside the app's redaction). The person booked is a guest only
 * when the claim gave their address. `status: confirmed` brings back an event that was deleted (Google keeps the organizer's cancelled
 * events, which can be undeleted: v3/reference/events, "status").
 */
export function eventBody(job: WriteJob) {
  const day = localDate(new Date(job.starts_at), job.client_zone);
  const link = appUrl(`/clients/${job.client_id}/calendar?view=day&date=${day}&open=${job.appointment_id}`);
  return {
    summary: [job.service, job.own ? null : job.person, job.first_name].filter(Boolean).join(" — "),
    start: { dateTime: new Date(job.starts_at).toISOString(), timeZone: job.time_zone },
    end: { dateTime: new Date(job.ends_at).toISOString(), timeZone: job.time_zone },
    ...(job.location && { location: job.location }),
    description: [job.first_name && `Customer: ${job.first_name}`, `Service: ${job.service}`, `Open the appointment: ${link}`].filter(Boolean).join("\n"),
    attendees: job.person_email ? [{ email: job.person_email }] : [], // an array overwrites on a patch, so a guest the invite no longer wants goes
    // fix round 1 (I2): someone else's booking shows as free on the connected owner's calendar, so it never blocks the owner's own booking
    // times (freeBusy and busy.ts leave transparent events out); the owner's own booking is busy
    transparency: job.own ? "opaque" : "transparent",
    status: "confirmed",
    extendedProperties: { private: { trifecta_appointment_id: String(job.appointment_id) } },
  };
}

const gone = (error: unknown) => error instanceof ProviderError && (error.status === 404 || error.status === 410);

/** Fix round 1 (concern 1): the client of `db` has its bookings written to Google Calendar: its Google connection is connected with
 *  calendar events (as private.google_write_off; a demo agency's client is the caller's to leave out). */
export async function writeBackOn(db: ScopedDb): Promise<boolean> {
  const { data, error } = await db.select("connections", "status, scopes").eq("provider", "google").maybeSingle();
  if (error) throw new DbError("read the Google connection", error.code);
  const connection = data as { status: string; scopes: string[] | null } | null;
  return connection?.status === "connected" && (connection.scopes ?? []).includes(GOOGLE_SCOPES.calendar);
}

/**
 * Google brought to the app's own appointment (one job), as v3/reference/events/{insert,patch,delete} document it: a cancelled one's
 * event deleted; any other's event patched, or inserted with our id (writtenId), so a retry is a 409 and is patched instead: never a
 * second event. A 404 or 410 means the event is gone (guides/errors: 410 "deleted" when it was deleted already): a delete is done, and a
 * patch writes it again. sendUpdates is "all" only when the person booked is a guest (Google emails them, EN412), else "none".
 * Task R5c-3: each call goes to its calendar: the person's own (their token, person.ts) or the client's. A booking that goes nowhere now
 * is removed from the calendar holding it; one whose calendar changed (given to someone else, a person who connected or disconnected) is
 * removed from the old one, when the app still reaches it, and written in the new one. A video booking is written with
 * conferenceDataVersion=1 and conferenceData (a new Meet, or its link copied over), and the link Google answers is kept (`held.meetingUrl`);
 * while Google is still making it, MEET_PENDING (the retry reads it again).
 * `held` follows what Google holds as each call lands, also when a later one fails; `held.failedOn` names the calendar a refusal came from.
 * Throws ProviderError.
 */
export async function writeAppointment(db: ScopedDb, job: WriteJob, held: Held): Promise<void> {
  const updates = `sendUpdates=${job.person_email ? "all" : "none"}`;
  const send = async (user: string | null, method: string, path: string, body?: object, meet = false): Promise<unknown> => {
    try {
      const token = user ? await personToken(db, user) : await accessToken(db);
      const headers = { authorization: `Bearer ${token}`, accept: "application/json", "content-type": "application/json" };
      const response = await providerFetch(
        "calendar",
        googleUrl(CALENDAR, `${path}?${updates}${meet ? "&conferenceDataVersion=1" : ""}`),
        { method, headers, ...(body && { body: JSON.stringify(body) }) },
        { mapError: writeError },
      ).catch(asSlowDown);
      return method === "DELETE" ? null : await response.json().catch(() => null);
    } catch (error) {
      held.failedOn = user;
      throw error;
    }
  };
  const remove = (user: string | null, eventId: string) =>
    send(user, "DELETE", `${EVENTS}/${eventId}`).catch((error: unknown) => {
      if (!gone(error)) throw error;
      return null;
    });
  const id = writtenId(job.client_id, job.appointment_id);
  if (job.status === "cancelled" || !job.target_on) {
    // fix round 1 (I1): by the id stored, else ours, since an insert whose answer was lost may have stored it all the same (the claim gives
    // a cancel only for one that was in Google or on its way there). Task R5c-3: in the calendar holding it; with none stored, the one its
    // first write went to (its writer now, or, for one deleted with its contact, the one the claim names as holding it)
    const where = held.eventId || !job.target_on ? held.eventUser : job.writer;
    if (held.eventId || !job.target_on ? job.holder_on : true) await remove(where, held.eventId ?? id);
    held.eventId = null;
    held.eventUser = null;
    return;
  }
  if (held.eventId && held.eventUser !== job.writer) {
    if (job.holder_on) await remove(held.eventUser, held.eventId); // Task R5c-3: its calendar changed: out of the old one first
    held.eventId = null;
    held.eventUser = null;
  }
  const body = eventBody(job);
  // Task R5c-3 (D22): a video booking asks for its Meet on every write until it has one (the same request id: Google makes one only), and
  // one moved to another calendar takes its link with it
  const conference = job.video ? { conferenceData: conferenceOf(id, job.meeting_url) } : {};
  const asked = job.video && !job.meeting_url ? conference : {};
  const meetOn = (answer: unknown) => {
    held.meetingUrl = meetingOf(answer) ?? held.meetingUrl;
    if (job.video && !(held.meetingUrl ?? job.meeting_url)) throw new ProviderError("MEET_PENDING", null, false, null);
  };
  if (held.eventId) {
    try {
      return meetOn(await send(job.writer, "PATCH", `${EVENTS}/${held.eventId}`, { ...body, ...asked }, job.video));
    } catch (error) {
      if (!gone(error)) throw error;
      held.eventId = null; // gone (another Google account connected since, or removed for good): written again below
      held.eventUser = null;
    }
  }
  let answer: unknown;
  try {
    answer = await send(job.writer, "POST", EVENTS, { id, ...body, ...conference }, job.video);
  } catch (error) {
    if (!(error instanceof ProviderError && error.code === "CALENDAR_EXISTS")) throw error;
    // ours already: a lost answer, or an appointment booked again after a cancel
    answer = await send(job.writer, "PATCH", `${EVENTS}/${id}`, { ...body, ...asked }, job.video);
  }
  held.eventId = id;
  held.eventUser = job.writer;
  meetOn(answer);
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
