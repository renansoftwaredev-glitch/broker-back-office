// The Conversations composer's rules and words (Task R4a-2). Pure, with no server imports: the composer (a client component), the actions,
// the template lint (tests/unit/packs/template-quality.test.ts) and the tests read the same lists.
import { cityOf } from "@/lib/time";
import { localDay } from "./words";

// ---- texts: GSM-7 or UCS-2 segments

// GSM-7 (3GPP 23.038): the basic set, and the extension set whose characters take two units (an escape and the character)
export const GSM_BASIC = new Set([..."@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"]);
export const GSM_EXTENDED = new Set([..."^{}\\[~]|€\f"]);

export type Segments = { encoding: "gsm" | "ucs2"; segments: number; left: number };

/**
 * How many texts a message takes: GSM-7 holds 160 units in one text, 153 in each of several; any character outside GSM-7 makes it UCS-2,
 * 70 UTF-16 units in one, 67 in each of several. An extension character (2 units) or an emoji (a surrogate pair) is never split across two
 * texts. `left`: the units still free in the last text. Placeholders count as typed; the business name and STOP line a contact's first
 * text gets are not counted (ponytail: the send adds them; count them here if the counter must be exact for a first text).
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

/** The counter under a text: "1 text · 98 left", or "3 texts". */
export function counterWords(text: string): string {
  const { segments, left } = smsSegments(text);
  return segments === 1 ? `1 text · ${left} left` : `${segments} texts`;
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
  noPhone: "No phone number",
  noEmail: "No email address",
  textsStopped: "They opted out of texts",
  textsDnd: "Do not disturb is on for texts",
  emailDnd: "Do not disturb is on for email",
  textingOff: "Texting is not connected",
  shortener: "Carriers often filter texts with public short links. Use the full address.",
  past: "Choose a time after now",
  noTime: "Choose a date and time",
  snippetsNone: "No saved replies match",
  snippetsHint: "Type / to insert a saved reply. Placeholders such as {{contact.first_name}} are filled in when it sends.",
  draftRestored: "Your unsent draft is back.",
  scheduled: "Scheduled.",
  cancelled: "Cancelled. It will not be sent.",
  edited: "Saved. It goes at the new time.",
} as const;
