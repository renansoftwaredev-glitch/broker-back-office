// The Google connector (engine Task 20): one OAuth app for every client, which the client's owner connects to the client's own Google
// account. No server imports: the Connections card and the page read this file. Tasks 21 (Gmail), 22 (Calendar) and 31 (Business
// Profile) add their actions, triggers and polls; this task adds the connection only.
import type { ConnectorCard } from "@/lib/automation/catalog";
import type { ActionSpec, TriggerSpec } from "@/lib/automation/registry";

// Google's own scope addresses (Gmail: Sensitive, verify row 1; calendar.events and business.manage: their class is read in the Cloud
// Console's Data access picker, verify rows 2 and 3a). The app asks for them by key.
export const GOOGLE_SCOPES = {
  gmail: "https://www.googleapis.com/auth/gmail.send",
  calendar: "https://www.googleapis.com/auth/calendar.events",
  gbp: "https://www.googleapis.com/auth/business.manage",
} as const;
export type GoogleScopeKey = keyof typeof GOOGLE_SCOPES;
export const GOOGLE_SCOPE_KEYS = Object.keys(GOOGLE_SCOPES) as GoogleScopeKey[];
// What "Connect Google" on the card asks for: email and calendar. The Business Profile is asked for by Task 31, in its own place.
export const GOOGLE_CONNECT_SCOPES: GoogleScopeKey[] = ["gmail", "calendar"];

// What each scope lets the app do, in the words of the card's "Allowed:" line.
const USES: Record<string, string> = {
  [GOOGLE_SCOPES.gmail]: "send email from Gmail",
  [GOOGLE_SCOPES.calendar]: "add events to Google Calendar",
  [GOOGLE_SCOPES.gbp]: "manage the Business Profile",
};

/** The scope addresses of ours among those Google granted, in our order (Google may grant fewer than asked, or add older ones). */
export const knownScopes = (granted: readonly string[]): string[] => Object.values(GOOGLE_SCOPES).filter((scope) => granted.includes(scope));

/** "Allowed: send email from Gmail, add events to Google Calendar." for a connection's scopes, or null when none of ours is there. */
export function allowedLine(scopes: readonly string[]): string | null {
  const uses = knownScopes(scopes).map((scope) => USES[scope]!);
  return uses.length ? `Allowed: ${uses.join(", ")}.` : null;
}

// Google charges nothing for standard use of these APIs: "All standard use of the Gmail API is available at no additional cost" and the
// same for the Calendar API (developers.google.com/workspace/gmail/api/reference/quota and .../calendar/api/guides/quota, read 2026-10-12).
// The client is never billed for it (PR1: nothing is metered or resold). The card says only what works today (Task 20's M1 ruling): Gmail
// sending (Task 21) with Google's own daily limits as Google states them (task-21-verify.md rows 8-10) and where bounces go (row 33: with
// gmail.send the app cannot read them); Task 22 (Calendar) changes the last sentence when it ships.
export const googleCard: ConnectorCard = {
  key: "google",
  label: "Google",
  does: "Sends workflow emails from the client's own Gmail. Google lets a personal Gmail account send 500 emails a day and a Google Workspace user 2,000, counted together with their own email. An email that bounces comes back to that inbox, not to this app. Adding appointments to Google Calendar arrives with a later update.",
  outsideWait: null,
  billedBy: "Google does not charge for this.",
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
};

// Google adds no steps or triggers in this task; Tasks 21, 22 and 31 add theirs here (one spread line each in catalog.ts already).
export const googleActions: ActionSpec[] = [];
export const googleTriggers: TriggerSpec[] = [];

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
