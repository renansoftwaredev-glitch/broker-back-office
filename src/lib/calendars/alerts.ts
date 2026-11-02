// Task R5c-4 (C201; EN368 amendment 3): the words of an appointment alert to the team by email and by text, of the code that checks a
// person's cell, and of Settings, My appointment alerts. Pure, shared by the engine's send, the action and the page. A text holds the time,
// the service and a link into the app, never the customer; an email adds the calendar and the customer's name (what the person already sees
// in the app), never their phone, email or notes. Nothing names a tool or AI, and every string passes claimProblems
// (tests/unit/calendars/alerts.test.ts).
import { whenWords, zoneTitle } from "@/lib/booking/words";

export type AlertKind = "booked" | "cancelled" | "moved" | "confirmed" | "no_show";
// a job's kind: "again" is a booking set on again after a cancel, which the "New booking" setting covers
export type JobKind = AlertKind | "again";

export const ALERT_KINDS: { key: AlertKind; label: string }[] = [
  { key: "booked", label: "New booking" },
  { key: "cancelled", label: "Cancelled" },
  { key: "moved", label: "Rescheduled" },
  { key: "confirmed", label: "Confirmed by the customer" },
  { key: "no_show", label: "Marked no-show" },
];
// [A] the database's defaults (user_alert_settings, private.alert_kinds)
export const DEFAULT_ALERTS: { email: AlertKind[]; sms: AlertKind[] } = { email: ["booked", "cancelled"], sms: [] };
export const isAlertKind = (value: unknown): value is AlertKind => ALERT_KINDS.some((k) => k.key === value);

const HEADS: Record<JobKind, string> = {
  booked: "New booking",
  again: "Booked again",
  moved: "Rescheduled",
  cancelled: "Cancelled",
  confirmed: "Confirmed by the customer",
  no_show: "Marked no-show",
};

export type AlertFacts = {
  kind: JobKind;
  business: string;
  service: string;
  startsAt: string; // the time as the change left it
  zone: string; // the person's
  calendar: string | null;
  contactName: string | null;
  link: string; // the appointment on the Calendar
  settingsLink: string; // Settings, My appointment alerts
  meeting?: string | null; // Task R5c-3 (D22): the booking's Google Meet link
  noShow?: string | null; // Task R5d-4 fix round 1 (m4): what the client calls this no-show (its custom status, else its name for No-show)
};

const when = (f: AlertFacts) => `${f.kind === "moved" ? "now " : ""}${whenWords(f.startsAt, f.zone)}`;
const head = (f: AlertFacts) => (f.kind === "no_show" && f.noShow ? `Marked ${f.noShow}` : HEADS[f.kind]);

/** The text: "<business>: New booking: <service>, <when> (<zone>). Open it: <link>". */
export const alertText = (f: AlertFacts): string => `${f.business}: ${head(f)}: ${f.service}, ${when(f)} (${zoneTitle(f.zone)}). Open it: ${f.link}`;

/** The email: what happened at the business, what, when, the calendar and the customer when known, the link, and the way to change it.
 *  `stored`: the copy kept in the app (fix round EN494 M5), without the customer line, as every member of the client can read it. */
export function alertEmail(f: AlertFacts): { subject: string; body: string; stored: string } {
  const lines = (customer: boolean) =>
    [
      `${head(f)} at ${f.business}.`,
      "",
      `What: ${f.service}`,
      `When: ${when(f)} (${zoneTitle(f.zone)})`,
      ...(f.calendar ? [`Calendar: ${f.calendar}`] : []),
      ...(f.meeting ? [`Google Meet: ${f.meeting}`] : []), // Task R5c-3 (D22): the video booking's link, not the customer's details
      ...(customer && f.contactName ? [`Customer: ${f.contactName}`] : []),
      "",
      `Open it in the app: ${f.link}`,
      "",
      `You get this email because of your appointment alert settings. Change them: ${f.settingsLink}`,
      "",
    ].join("\n");
  return { subject: `${head(f)}: ${f.service}, ${whenWords(f.startsAt, f.zone)}`, body: lines(true), stored: lines(false) };
}

/** The code's text, from the business's own number. */
export const codeText = (business: string, code: string) =>
  `${business}: your code to get appointment texts is ${code}. It works for 10 minutes. If you did not ask for it, ignore this text.`;
/** Its stored copy: never the code. */
export const CODE_STORED = (business: string) => codeText(business, "[code]");

/** Why this business cannot text the team (private.staff_texts_off), or null when it can. */
export function textsOffWords(code: string | null): string | null {
  if (code === null) return null;
  if (code === "DEMO") return "This is a demo business: it sends no texts, so alerts by text are off here.";
  if (code === "A2P_NOT_APPROVED") return "Texts to the team start once this business's texting registration is approved. Alerts come by email and in the app until then.";
  if (code === "SMS_NOT_FOR_TEAM") return "This business's texting cannot reach the team. Alerts come by email and in the app.";
  return "This business cannot text the team now. Alerts come by email and in the app.";
}

export const MY_ALERTS_WORDS = {
  title: "My appointment alerts",
  // fix round (EN494 M10): the bell tells a person of their own appointments' changes (and their calendars' when they opt in), never their own
  intro: "The bell in the app tells you when your appointments change. Choose which changes also reach you by email and by text. These settings are yours: they apply on every client you work on.",
  who: "You get alerts for appointments that are yours. Bookings you make or change yourself never alert you.",
  email: "By email",
  emailHint: "To the address you sign in with.",
  sms: "By text",
  smsHint: "Texts wait from 9 PM to 8 AM in your time zone, then go.",
  others: "Also tell me about bookings on my calendars that go to someone else",
  othersHint: "For round robin and shared calendars you are on.",
  save: "Save alerts",
  saved: "Saved.",
  noCell: "Texts need your cell number. Add it in Settings, My calls, then check it here.",
  myCalls: "Go to My calls",
  unchecked: (ending: string) => `Your cell ending ${ending} is not checked yet. Texts go only to a checked cell.`,
  checked: (ending: string) => `Texts go to your cell ending ${ending}. It is checked.`,
  sendCode: "Text me a code",
  sendAgain: "Text me a new code",
  codeSent: (ending: string) => `We texted a code to your cell ending ${ending}. Enter it below.`,
  code: "Code",
  codeHint: "The 6 digits in the text. It works for 10 minutes.",
  check: "Check the code",
  codeWrong: "That code is not right or has expired. Text yourself a new one.",
  codeShape: "Enter the 6 digits from the text.",
  cellChecked: "Your cell is checked. Alerts you chose by text go to it.",
  tooSoon: "A code was just sent. Wait a minute before asking for another.",
  tooMany: "Too many codes today. Try again tomorrow.",
  optedOut: "Your cell texted STOP to this business, so no alerts go to it by text. Text START to the business's number to get them again.",
  notMember: "You do not work on this business.",
  codeFailed: "The code could not be sent. Try again in a minute.",
};
