// The Google connector (engine Task 20): one OAuth app for every client, which the client's owner connects to the client's own Google
// account. No server imports: the Connections card and the page read this file. Tasks 21 (Gmail), 22 (Calendar) and 31 (Business
// Profile) add their actions, triggers and polls; this task adds the connection only.
import type { ConnectorCard } from "@/lib/automation/catalog";
import { z } from "zod";
import { type ActionSpec, defineAction, defineTrigger, type TriggerSpec } from "@/lib/automation/registry";

// Google's own scope addresses (Gmail: Sensitive, verify row 1; calendar.events and business.manage: their class is read in the Cloud
// Console's Data access picker, verify rows 2 and 3a). The app asks for them by key.
// Task R5b-1 (busy): "See the availability on Google calendars you have access to", availability only, never an event's details
// (developers.google.com/workspace/calendar/api/auth, read 2026-10-24). freeBusy.query takes it (.../v3/reference/freebusy/query, read the
// same day); calendar.freebusy ("View your availability in your calendars") covers the account's own calendars only, so it could not
// block a colleague whose calendar the connected account sees, and calendar.readonly would read every event's details.
export const GOOGLE_SCOPES = {
  gmail: "https://www.googleapis.com/auth/gmail.send",
  calendar: "https://www.googleapis.com/auth/calendar.events",
  gbp: "https://www.googleapis.com/auth/business.manage",
  busy: "https://www.googleapis.com/auth/calendar.events.freebusy",
} as const;
export type GoogleScopeKey = keyof typeof GOOGLE_SCOPES;
export const GOOGLE_SCOPE_KEYS = Object.keys(GOOGLE_SCOPES) as GoogleScopeKey[];
// What "Connect Google" on the card asks for: email, calendar and busy times (Task R5b-1). The Business Profile is asked for by Task 31, in
// its own place.
export const GOOGLE_CONNECT_SCOPES: GoogleScopeKey[] = ["gmail", "calendar", "busy"];

// What each scope lets the app do, in the words of the card's "Allowed:" line.
const USES: Record<string, string> = {
  [GOOGLE_SCOPES.gmail]: "send email from Gmail",
  [GOOGLE_SCOPES.calendar]: "add events to Google Calendar",
  [GOOGLE_SCOPES.gbp]: "manage the Business Profile",
  [GOOGLE_SCOPES.busy]: "keep busy times in Google Calendar out of booking times",
};

/** The scope addresses of ours among those Google granted, in our order (Google may grant fewer than asked, or add older ones). */
export const knownScopes = (granted: readonly string[]): string[] => Object.values(GOOGLE_SCOPES).filter((scope) => granted.includes(scope));

/** "Allowed: send email from Gmail, add events to Google Calendar." for a connection's scopes, or null when none of ours is there. */
export function allowedLine(scopes: readonly string[]): string | null {
  const uses = knownScopes(scopes).map((scope) => USES[scope]!);
  return uses.length ? `Allowed: ${uses.join(", ")}.` : null;
}

/** For a connected Google: what "Connect Google" asks for that the connection is not allowed (Google may grant fewer, and carry 8b takes a
 *  failed one away), as "Not allowed: send email from Gmail. Connect Google again to allow it."; null when all are allowed. */
export function notAllowedLine(scopes: readonly string[]): string | null {
  const missing = GOOGLE_CONNECT_SCOPES.map((key) => GOOGLE_SCOPES[key]).filter((scope) => !scopes.includes(scope));
  return missing.length ? `Not allowed: ${missing.map((scope) => USES[scope]!).join(", ")}. Connect Google again to allow ${missing.length === 1 ? "it" : "them"}.` : null;
}

// Google charges nothing for standard use of these APIs: "All standard use of the Gmail API is available at no additional cost" and the
// same for the Calendar API (developers.google.com/workspace/gmail/api/reference/quota and .../calendar/api/guides/quota, read 2026-10-12).
// The client is never billed for it (PR1: nothing is metered or resold). The card says only what works today (Task 20's M1 ruling): Gmail
// sending (Task 21) with Google's own daily limits as Google states them (task-21-verify.md rows 8-10) and where bounces go (row 33: with
// gmail.send the app cannot read them); and Calendar (Task 22): bookings come in every 5 minutes [A] when a guest is a contact, personal
// events are never copied, and an event this app adds sends the guest no Google invite (EN106).
export const googleCard: ConnectorCard = {
  key: "google",
  label: "Google",
  does: "Sends workflow emails from the client's own Gmail. Google lets a personal Gmail account send 500 emails a day and a Google Workspace user 2,000, counted together with their own email. An email that bounces comes back to that inbox, not to this app. Bookings in the client's Google Calendar come in as appointments within about 5 minutes when a guest is one of the client's contacts; other events stay private. Events a workflow adds to the calendar send the guest no Google invite. Times that are busy in Google Calendar are left out of booking times; only busy or free is read, never what an event is. Bookings made in the app are added to the connected Google Calendar, with only the contact's first name.",
  outsideWait: null,
  billedBy: "Google does not charge for this.",
  // Task 26 (EN28 16): the saved refresh token is deleted here and revoked at Google (Task 20's carry); the person's Google account still
  // lists the app until Google drops it
  afterDisconnect: "Disconnected. We deleted the saved Google access. To remove Trifecta completely, check third-party access in your Google account.",
};

// A connection Google stopped (a revoked or expired refresh token: verify row 5a; a Testing app's tokens last 7 days, row 5b).
export const INVALID_WORDS: Readonly<Record<string, string>> = {
  GOOGLE_AUTH_REVOKED: "Google stopped this connection. Connect again.",
  GOOGLE_NOT_CONNECTED: "Google stopped this connection. Connect again.",
  // a Google Workspace admin restricted the app's scopes (verify row 5a: admin_policy_enforced)
  GOOGLE_ADMIN_BLOCKED: "The client's Google Workspace admin blocked this app. Ask them to allow it, then connect again.",
  // Gmail (Task 21, carry 8 and EN96): Gmail refused the access token; connected without "send email"; no account address saved
  GMAIL_HTTP_401: "Google stopped this connection. Connect again.",
  GMAIL_SCOPE_MISSING: "Connect Google again and allow sending email.",
  GOOGLE_EMAIL_MISSING: "Connect Google again.",
  // Calendar (Task 22): Calendar refused the access token; connected without "add events"
  CALENDAR_HTTP_401: "Connect Google again and allow adding events to Google Calendar.",
  CALENDAR_SCOPE_MISSING: "Connect Google again and allow adding events to Google Calendar.",
  // Task R5b-4: Google refused to add or change a booking's event (no write access to the calendar, an admin's restriction)
  CALENDAR_WRITE_403: "Connect Google again and allow adding events to Google Calendar.",
  // Business Profile (Task 31): Google refused the access token for it; connected without "manage the Business Profile"
  GBP_HTTP_401: "Connect Business Profile again to bring in reviews.",
  GBP_SCOPE_MISSING: "Connect Business Profile again to bring in reviews.",
  // busy times (Task R5b-1): Google refused the access token for them; connected without "keep busy times ... out of booking times"
  BUSY_HTTP_401: "Connect Google again and allow keeping busy times in Google Calendar out of booking times.",
  BUSY_SCOPE_MISSING: "Connect Google again and allow keeping busy times in Google Calendar out of booking times.",
  BUSY_HTTP_403: "Connect Google again and allow keeping busy times in Google Calendar out of booking times.",
};

// Carry 8b (Task 21 review M5): a failure that takes away one permission (Gmail's or Calendar's) is that permission's, not the connection's.
// The engine removes that permission from the connection and leaves it on, so the other part keeps working; connecting again gives it back.
// Any other auth failure (a refresh token Google stopped, an admin's block) stops the whole connection.
export const SCOPE_FAILURES: Readonly<Record<string, string>> = {
  GMAIL_SCOPE_MISSING: GOOGLE_SCOPES.gmail,
  GMAIL_HTTP_401: GOOGLE_SCOPES.gmail,
  GOOGLE_EMAIL_MISSING: GOOGLE_SCOPES.gmail,
  CALENDAR_SCOPE_MISSING: GOOGLE_SCOPES.calendar,
  CALENDAR_HTTP_401: GOOGLE_SCOPES.calendar,
  // Task R5b-4: any other refusal of a booking's event takes only calendar events away (write-back and the Calendar poll stop; Gmail and
  // busy times go on), never the whole connection
  CALENDAR_WRITE_403: GOOGLE_SCOPES.calendar,
  GBP_SCOPE_MISSING: GOOGLE_SCOPES.gbp,
  GBP_HTTP_401: GOOGLE_SCOPES.gbp,
  BUSY_SCOPE_MISSING: GOOGLE_SCOPES.busy,
  BUSY_HTTP_401: GOOGLE_SCOPES.busy,
  // any other refusal of busy times (an admin's restriction, the Calendar API off): busy times stop, Gmail and calendar events go on
  BUSY_HTTP_403: GOOGLE_SCOPES.busy,
};

// Google's own steps (Task 31 adds the Business Profile's). Gmail sends through the core "Send an email" step; the appointment triggers are core
// (an appointment booked by hand starts them too).
export const googleActions: ActionSpec[] = [
  // Task 22: the run's appointment into the client's Google Calendar, its contact as the guest with no invite email (EN106). At most once:
  // a lost answer is "not known" and never added again automatically (spec 4.3); the event's id comes from the ids (EN105), so a person's
  // retry finds it instead of adding a second.
  defineAction({
    kind: "calendar.create_event",
    connector: "google",
    group: "Calendar",
    label: "Create a calendar event",
    params: z.strictObject({}),
    delivery: "at_most_once",
    needs: "calendar_provider",
    defaultOnFail: "stop",
    fields: [],
    describe: () => "Add the appointment to Google Calendar",
  }),
  // Task 31: post a reply to the review that started the run ({{event.review_id}}). Only while the client's owner lets workflows post
  // replies (EN171, Google's policy: "prior specific and express consent"); else it stops with REVIEW_CONSENT. At most once: a lost answer
  // is settled by reading the review (gbp.ts), and is never sent again after that.
  defineAction({
    kind: "gbp.reply",
    connector: "google",
    group: "Messages",
    label: "Post a reply to the review",
    params: z.strictObject({ text: z.string("Write the reply").trim().min(1, "Write the reply").max(4096, "Use 4,096 characters or fewer") }),
    delivery: "at_most_once",
    defaultOnFail: "stop",
    textFields: ["text"],
    fields: [{ key: "text", label: "Reply", input: "textarea", help: "Posted on Google under the review, for everyone to see. Only while the owner lets workflows post replies (Reviews page)." }],
    describe: () => "Post a reply to the review on Google",
  }),
];
// Task 31: a new review on one of the client's chosen Business Profile locations (reviews_record, once per review); {{event.review_id}}
export const googleTriggers: TriggerSpec[] = [
  defineTrigger({
    kind: "review.received",
    connector: "google",
    label: "Review received",
    // Task 31b (EN183): the review is the run's subject (subject_id = reviews.id), so each review gets its own run
    subjects: ["review"],
    params: z.strictObject({}),
    vars: ["review_id"],
    help: "Each new review starts its own run, so reviews that come in together each get one.",
    fields: [],
    describe: () => "A new Google review comes in",
  }),
];

// A location's last check, in words (review_locations.note_code); a code with no entry reads as Google not answering.
export const LOCATION_NOTES: Readonly<Record<string, string>> = {
  // 429 RESOURCE_EXHAUSTED or 403 SERVICE_DISABLED (task-31-verify.md row 41): not an error
  GBP_WAITING_APPROVAL: "Waiting for Google's API approval",
  GBP_FORBIDDEN: "Google refused access to this location. Check that the connected Google account still manages it.",
  GBP_NOT_FOUND: "Google no longer finds this location. Choose the locations again.",
  GBP_HTTP_429: "Google asked to slow down. It tries again within 30 minutes.",
};
export const locationNote = (code: string | null): string | null =>
  code === null
    ? null
    : (LOCATION_NOTES[code] ??
      // Task 31b: a database failure on one location (DB_<code>) is noted on it, and the others are still checked
      (/^DB_/.test(code) ? "The last check's reviews could not be saved. It tries again within 30 minutes." : "Google did not answer the last check. It tries again within 30 minutes."));

/** A star rating in words: "5 of 5"; none: "No rating". */
export const ratingWords = (rating: number | null): string => (rating === null ? "No rating" : `${rating} of 5`);

// How a Google sign-in ended, from the callback's redirect (?connected=google or ?error=<kind>), in words for the Connections page. A
// value the callback never sends shows nothing.
const RETURN_ERRORS: Record<string, string> = {
  state: "That Google sign-in expired or was already used, so nothing was saved. Select Connect Google to try again.",
  denied: "Google was not connected: access was not allowed on Google's page, so nothing was saved. Select Connect Google to try again.",
  no_refresh_token: "Google did not give lasting access, so nothing was saved. Select Connect Google again and allow access.",
  scopes: "Google was not connected: no permission was left ticked on Google's page, so nothing was saved. Select Connect Google again and leave them ticked.",
  admin: "Google was not connected: the client's Google Workspace admin does not allow this app, so nothing was saved. Ask them to allow it, then select Connect Google again.",
  google: "Google did not finish connecting, so nothing was saved. Select Connect Google to try again.",
};
export type GoogleReturnError = keyof typeof RETURN_ERRORS;

export function googleReturnNotice(query: { connected?: unknown; error?: unknown }): { kind: "status" | "alert"; text: string } | null {
  if (query.connected === "google") return { kind: "status", text: "Google connected." };
  if (typeof query.error === "string" && Object.hasOwn(RETURN_ERRORS, query.error)) return { kind: "alert", text: RETURN_ERRORS[query.error]! };
  return null;
}
