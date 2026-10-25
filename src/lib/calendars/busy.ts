// Google busy times in words (Task R5b-1): the client's one Google connection and what it last saw of each person (calendar_busy), as
// Settings → Calendars and My availability show them. No server imports: the wizard (a client component) reads the words too.
import { GOOGLE_SCOPES } from "@/lib/connectors/google/spec";

/** The client's busy times: no Google connection; on; connected before busy times (Reconnect); Google stopped the connection (Fix this);
 *  the client's own switch off (fix round 2, R2). */
export type ClientBusy = "none" | "on" | "reconnect" | "broken" | "off";
export type PersonBusy = "on" | "not_connected" | "reconnect" | "off";
/** What the screens need: the client's state, whom Google last showed (user ids), and the connected account's address. */
export type Busy = { client: ClientBusy; seen: string[]; account: string | null };

export function busyOf(
  connection: { status: string; scopes: string[] | null; account_ref: string | null } | null,
  rows: { user_id: string; seen: boolean }[],
  switchOn = true, // clients.calendar_google_busy: "Block busy times from Google"
): Busy {
  const client: ClientBusy = !switchOn
    ? "off"
    : connection?.status === "invalid"
      ? "broken"
      : connection?.status !== "connected"
        ? "none"
        : (connection.scopes ?? []).includes(GOOGLE_SCOPES.busy)
          ? "on"
          : "reconnect";
  return { client, seen: rows.filter((r) => r.seen).map((r) => r.user_id), account: connection?.account_ref ?? null };
}

/** One person's state: on only once Google has shown their calendar through the connection. */
export const personBusy = (busy: Busy, userId: string): PersonBusy =>
  busy.client === "off"
    ? "off"
    : busy.client === "none"
      ? "not_connected"
      : busy.client === "on"
        ? busy.seen.includes(userId)
          ? "on"
          : "not_connected"
        : "reconnect";

export const PERSON_BUSY_WORDS: Record<PersonBusy, string> = {
  on: "Google busy times: on",
  not_connected: "Google busy times: not connected",
  reconnect: "Google busy times: needs reconnect",
  off: "Google busy times: off",
};

/** The line Settings shows for the client's state (the banner's words; `admin`: the reader can connect Google). */
export function clientBusyWords(busy: Busy, admin: boolean): string {
  switch (busy.client) {
    case "broken":
      return `Google stopped the connection, so busy times in Google Calendar no longer stay out of booking times. Until it is fixed, booking times come from each person's hours in the app only.${admin ? "" : " Ask an owner or admin to connect Google again."}`;
    case "reconnect":
      return `Reconnect Google to block busy times. Until then, booking times come from each person's hours in the app only.${admin ? "" : " Ask an owner or admin to reconnect Google."}`;
    case "none":
      return `Booking times come from each person's hours in the app only. Connect Google to keep busy times in Google Calendar out of them.${admin ? "" : " Ask an owner or admin to connect Google."}`;
    case "off":
      return `Busy times from Google are off for this business, so booking times come from each person's hours in the app only.${admin ? ' Turn on "Block busy times from Google" in Preferences to use them.' : " An owner or admin can turn them on."}`;
    case "on":
      return `Busy times in Google Calendar stay out of booking times. They are read through ${busy.account ?? "the connected Google account"}, which sees its own calendar and those shared with it (such as colleagues' in the same Google Workspace). Someone it cannot see shows "not connected" and is offered on their hours in the app only.`;
  }
}

// ---------------------------------------------------------------- Task R5b-4: bookings added to Google Calendar

/** Bookings into Google Calendar for the client: no Google connection; on (calendar events allowed); connected without them (Reconnect,
 *  also after Google refused a write: carry 8b takes them away); Google stopped the connection (Fix this). */
export type ClientWrite = "none" | "on" | "reconnect" | "broken";

export const writeOf = (connection: { status: string; scopes: string[] | null } | null): ClientWrite =>
  connection?.status === "invalid"
    ? "broken"
    : connection?.status !== "connected"
      ? "none"
      : (connection.scopes ?? []).includes(GOOGLE_SCOPES.calendar)
        ? "on"
        : "reconnect";

/** Settings → Calendars' line for write-back (`invite`: clients.calendar_google_invite, EN412). */
export function clientWriteWords(state: ClientWrite, account: string | null, invite: boolean): string {
  if (state !== "on") return "Bookings are not added to Google Calendar: connect Google with calendar access.";
  return `Bookings made in the app are added to the Google Calendar of ${account ?? "the connected Google account"}, with the name of the person booked when it is someone else.${invite ? " The person booked is invited by Google too." : ""}`;
}

// a refused write or a stopped connection (the owner reconnects) rather than an answer Google gave about the event itself
const REFUSED = new Set(["CALENDAR_WRITE_403", "CALENDAR_SCOPE_MISSING", "CALENDAR_HTTP_401"]);

/** The opened appointment's Google line, or null while write-back is off for it (or it is not the app's own: it came from Google).
 *  `admin`: the reader can connect Google (fix round 1, M5: staff are sent to an owner or admin). */
export function googleSyncWords(a: { google_sync: string | null; google_event_id: string | null; google_sync_code: string | null }, admin = true): string | null {
  switch (a.google_sync) {
    case "synced":
      return a.google_event_id ? "Added to Google Calendar" : "Removed from Google Calendar";
    case "pending":
      return a.google_event_id ? "Being updated in Google Calendar" : "Being added to Google Calendar";
    case "failed":
      return REFUSED.has(a.google_sync_code ?? "") || a.google_sync_code?.startsWith("GOOGLE_")
        ? `Not in Google Calendar: Google refused it. ${admin ? "Connect Google again with calendar access." : "Ask an owner or admin to connect Google again."}`
        : "Not in Google Calendar: Google did not take it.";
    default:
      return null;
  }
}
