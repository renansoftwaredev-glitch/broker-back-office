// The Conversations composer's rules and words (Task R4a-2). Pure, with no server imports: the composer (a client component), the actions,
// the template lint (tests/unit/packs/template-quality.test.ts) and the tests read the same lists.
import { firstSmsText } from "@/lib/automation/first-sms";
import { cityOf, isoToWallClock, wallClockToIso } from "@/lib/time";
import { localDay } from "./words";

// ---- texts: GSM-7 or UCS-2 segments

// GSM-7 (3GPP 23.038): the basic set, and the extension set whose characters take two units (an escape and the character)
export const GSM_BASIC = new Set([..."@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"]);
export const GSM_EXTENDED = new Set([..."^{}\\[~]|€\f"]);

export type Segments = { encoding: "gsm" | "ucs2"; segments: number; left: number };

/**
 * How many texts a message takes: GSM-7 holds 160 units in one text, 153 in each of several; any character outside GSM-7 makes it UCS-2,
 * 70 UTF-16 units in one, 67 in each of several. An extension character (2 units) or an emoji (a surrogate pair) is never split across two
 * texts. `left`: the units still free in the last text. Placeholders count as typed.
 */
export function smsSegments(text: string): Segments {
  const chars = [...text];
  const gsm = chars.every((ch) => GSM_BASIC.has(ch) || GSM_EXTENDED.has(ch));
  const units = chars.map((ch) => (gsm ? (GSM_EXTENDED.has(ch) ? 2 : 1) : ch.length));
  const [single, part] = gsm ? [160, 153] : [70, 67];
  const total = units.reduce((n, u) => n + u, 0);
  const encoding = gsm ? "gsm" : "ucs2";
  if (total <= single) return { encoding, segments: 1, left: single - total };
  let segments = 1;
  let used = 0;
  for (const u of units) {
    if (used + u > part) {
      segments++;
      used = 0;
    }
    used += u;
  }
  return { encoding, segments, left: part - used };
}

// fix round 1, M1: `firstFrom` is the business name when this will be the contact's first text, which goes with the business name and the
// STOP line (firstSmsText, the send path's own rule); null otherwise
const counted = (text: string, firstFrom: string | null) => smsSegments(firstFrom === null ? text : firstSmsText(text, firstFrom));
const ADDED = " (includes the business name and STOP line)";

/** The counter under a text: "1 text · 98 left", or "3 texts"; a first text's says it counts what the send adds. */
export function counterWords(text: string, firstFrom: string | null = null): string {
  const { segments, left } = counted(text, firstFrom);
  const added = firstFrom !== null && firstSmsText(text, firstFrom) !== text ? ADDED : "";
  return `${segments === 1 ? `1 text · ${left} left` : `${segments} texts`}${added}`;
}

/** What a screen reader hears (M6): the number of texts only, so it is read out when that number changes, not on every key. */
export function textsWords(text: string, firstFrom: string | null = null): string {
  const { segments } = counted(text, firstFrom);
  return segments === 1 ? "1 text" : `${segments} texts`;
}

// ---- links

// Public link shorteners: carriers filter texts that carry them (Twilio 30963). One list for the template lint (Task 100, Q10) and the
// composer's warning [A].
export const SHORTENER_DOMAINS = ["bit.ly", "tinyurl.com", "goo.gl", "t.co", "ow.ly", "is.gd", "buff.ly", "rebrand.ly", "cutt.ly", "shorturl.at", "tiny.cc", "rb.gy", "t.ly", "bl.ink"] as const;
export const SHORTENERS = new RegExp(`(?<![\\w-])(${SHORTENER_DOMAINS.map((d) => d.replaceAll(".", "\\.")).join("|")})(?![\\w-]|\\.\\w)`, "i");

/** The first public shortener a text names, or null. */
export const shortenerIn = (text: string): string | null => SHORTENERS.exec(text)?.[1]?.toLowerCase() ?? null;

// ---- email: CC and BCC

const ADDRESS = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
export const MAX_COPIES = 10; // [A] addresses in CC or BCC

/** A CC or BCC field: addresses split by commas, semicolons or spaces, repeats dropped; the first that is not an address is named. */
export function addressList(input: string): { ok: true; list: string[] } | { ok: false; error: string } {
  const list = [...new Set(input.split(/[\s,;]+/).filter(Boolean))];
  const bad = list.find((a) => !ADDRESS.test(a) || a.length > 254);
  if (bad) return { ok: false, error: `This is not an email address: ${bad}` };
  if (list.length > MAX_COPIES) return { ok: false, error: `Use ${MAX_COPIES} addresses or fewer` };
  return { ok: true, list };
}

// ---- Send later, in the client's zone

const fmt = (at: Date, timeZone: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone, ...options }).format(at);

/** Send later's first time (C161), as the date-and-time field holds it: the next whole hour after an hour from now in the client's zone,
 *  so 1 to 2 hours ahead, never minutes away inside the edit cut-off. */
export function laterDefault(now: number, timeZone: string): string {
  const hourAfter = (ms: number) => `${isoToWallClock(new Date(now + ms).toISOString(), timeZone).slice(0, 14)}00`;
  const first = hourAfter(7_200_000);
  // the hour before clocks fall back: the repeated hour reads as its first time, minutes away, so the next one is taken (C164 review m1)
  const at = wallClockToIso(first, timeZone);
  return at && Date.parse(at) - now >= 3_600_000 ? first : hourAfter(10_800_000);
}

/** A future time in words: "Today 6:00 PM, Chicago time", "Tomorrow 9:00 AM, Chicago time", "Wed, Oct 21, 9:30 AM, Chicago time". */
export function laterWords(iso: string, now: Date, timeZone: string): string {
  const at = new Date(iso);
  const days = localDay(at, timeZone) - localDay(now, timeZone);
  const time = fmt(at, timeZone, { hour: "numeric", minute: "2-digit" });
  const sameYear = fmt(at, timeZone, { year: "numeric" }) === fmt(now, timeZone, { year: "numeric" });
  const day =
    days === 0 ? "Today " : days === 1 ? "Tomorrow " : `${fmt(at, timeZone, { weekday: "short", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) })}, `;
  return `${day}${time}, ${cityOf(timeZone)} time`;
}

/** A text scheduled in the contact's quiet hours: say so, with the next time it may go. */
export const quietWords = (until: string, now: Date, timeZone: string) =>
  `That time is in this contact's quiet hours for texts. The next allowed time is ${laterWords(until, now, timeZone)}.`;

// The composer's fixed words, one place for the claims check
export const COMPOSE_WORDS = {
  // why a channel is off, said after "Text is off:" or "Email is off:"
  noPhone: "no phone number",
  noEmail: "no email address",
  textsStopped: "they opted out of texts",
  textsDnd: "Do not disturb is on for texts",
  emailDnd: "Do not disturb is on for email",
  textingOff: "texting is not connected",
  emailingOff: "email is not connected", // fix round 1, M5
  demoNumber: "Demo number", // EN283: a demo client's texts, which are never sent
  shortener: "Carriers often filter texts with public short links. Use the full address.",
  past: "Choose a time after now",
  noTime: "Choose a date and time",
  snippetsNone: "No saved replies match",
  snippetsHint: "Type / to insert a saved reply. Placeholders such as {{contact.first_name}} are filled in when it sends.",
  draftRestored: "Your unsent draft is back.",
  scheduled: "Scheduled.",
} as const;

// Task R4c-1: Suggest reply's words (the composer's button, label, question and refusals; the thread's staff-only mark)
export const SUGGEST_WORDS = {
  button: "Suggest reply",
  writing: "Writing a reply…",
  label: "Suggested by AI",
  filled: "A suggested reply is in the message box. Edit it, then send.",
  replace: "Replace your draft?",
  replaceHint: "Your words are replaced with a new suggestion.",
  replaceYes: "Replace it",
  replaceNo: "Keep my draft",
  failed: "A reply could not be written. Try again or write your own.",
  usedUp: "Your plan's AI replies for this month are used up.",
  busy: "That is a lot of suggestions in a minute. Wait a moment, then try again.",
  off: "Suggested replies are not available for this client.",
} as const;
