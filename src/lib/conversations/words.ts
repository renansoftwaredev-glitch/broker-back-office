// The Conversations inbox's words and address (Task R4a-1). Pure, with no server imports: the page, the list (a client component) and the
// tests read the same lists.

/** The list's tabs (GHL's My inbox and Team inbox): the contacts I own, the ones nobody owns, everyone's. Archived is reached from the menu. */
export const TABS = [
  { key: "mine", words: "Mine" },
  { key: "unassigned", words: "Unassigned" },
  { key: "all", words: "All" },
] as const;
export type Tab = (typeof TABS)[number]["key"] | "archived";
export type Channel = "sms" | "email" | "call";
export const CHANNELS: { key: Channel; words: string }[] = [
  { key: "sms", words: "Texts" },
  { key: "email", words: "Emails" },
  { key: "call", words: "Calls" },
];

/** The window event the inbox sends when it marks a conversation read or unread (detail: its id and unread count), when a bulk action or a
 *  live update changes the list (no detail): the sidebar reads its unread count again. */
export const CONVERSATIONS_CHANGED = "conversations:changed";

/** At most this many conversations in one bulk action [A]; conversations_bulk holds the same (CV008). */
export const BULK_MAX = 100;

export const INTRO = "Every text, email and call with your customers, one thread per person.";

/** What the list says when it shows nothing, by why. */
export const EMPTY_WORDS = {
  none: { title: "No conversations yet", text: "Texts, emails and calls with your customers show here as they come in and go out." },
  tab: { title: "No conversations here", text: "Mine lists the contacts you own, Unassigned the contacts nobody owns. All lists everyone's." },
  unread: { title: "No unread conversations", text: "Every conversation here has been read." },
  filtered: { title: "No conversations match these filters", text: "Change the filters or clear them." },
  archived: { title: "Nothing archived", text: "Archived conversations show here. A new text or missed call from the customer brings one back." },
  search: { title: "No conversations match this search", text: "Search by name, phone number or email address." },
  texting: { title: "Texting is not connected yet", text: "Connect texting so your customers' replies reach this inbox." },
} as const;

// ---- the filters, as they live in the address (none of them is personal data; the search text never goes there, R48)

export type InboxFilters = { tab: Tab; unread: boolean; starred: boolean; awaiting: boolean; channel: Channel | null; tag: string | null };
type Query = Record<string, string | string[] | undefined>;
const TAG = /^[^,{}"\\]{1,50}$/; // as the contacts list's tag filter (TAG_FILTER)
const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

export function readFilters(query: Query): InboxFilters {
  const tab = one(query.tab);
  const channel = one(query.channel);
  const tag = one(query.tag);
  return {
    tab: tab === "mine" || tab === "unassigned" || tab === "archived" ? tab : "all",
    unread: one(query.unread) === "1",
    starred: one(query.starred) === "1",
    awaiting: one(query.awaiting) === "1",
    channel: CHANNELS.find((c) => c.key === channel)?.key ?? null,
    tag: TAG.test(tag) ? tag : null,
  };
}

/** The inbox's address with these filters changed (and a conversation open: `c`); defaults are left out. */
export function inboxHref(base: string, filters: InboxFilters, change: Partial<InboxFilters> & { c?: number | null }): string {
  const f = { ...filters, ...change };
  const q = new URLSearchParams();
  if (f.tab !== "all") q.set("tab", f.tab);
  if (f.unread) q.set("unread", "1");
  if (f.starred) q.set("starred", "1");
  if (f.awaiting) q.set("awaiting", "1");
  if (f.channel) q.set("channel", f.channel);
  if (f.tag) q.set("tag", f.tag);
  if (change.c) q.set("c", String(change.c));
  const s = q.toString();
  return s ? `${base}?${s}` : base;
}

export const isFiltered = (f: InboxFilters) => f.unread || f.starred || f.awaiting || f.channel !== null || f.tag !== null;

// ---- calls

// status: a call out's (Task R4b-1: demo, ringing_agent, connecting, ended, not_connected); none for a call in
export type CallFacts = { direction: "in" | "out"; answered: boolean | null; duration_seconds: number | null; voicemail_seconds: number | null; voicemail: boolean; status?: string | null };
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** A call in words, as the list's preview and the thread say it. private.call_preview (the conversations migration) says the same. */
export function callPreview(call: CallFacts): string {
  if (call.status === "demo") return "Demo call";
  if (call.status === "not_connected") return "Call, not connected";
  if (call.answered !== true && call.voicemail) return `Voicemail, ${clock(call.voicemail_seconds ?? 0)}`;
  if (call.answered === null) return "Call in progress";
  if (!call.answered) return call.direction === "in" ? "Missed call" : "Call, no answer";
  const d = call.duration_seconds;
  if (d === null) return "Call, answered";
  return d < 60 ? `Call, ${d} sec` : `Call, ${Math.ceil(d / 60)} min`;
}

// ---- time, in the client's zone

export function localDay(at: Date, timeZone: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(at).map((x) => [x.type, x.value]));
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) / 86_400_000;
}
const fmt = (at: Date, timeZone: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone, ...options }).format(at);
const sameYear = (a: Date, b: Date, timeZone: string) => fmt(a, timeZone, { year: "numeric" }) === fmt(b, timeZone, { year: "numeric" });

/** The list's time: "Now", "25 min", "3:29 PM" today, "Yesterday", a weekday this week, "Oct 10", "Oct 10, 2025". */
export function whenWords(iso: string, now: Date, timeZone: string): string {
  const at = new Date(iso);
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes} min`;
  const days = localDay(now, timeZone) - localDay(at, timeZone);
  if (days <= 0) return fmt(at, timeZone, { hour: "numeric", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  if (days < 7) return fmt(at, timeZone, { weekday: "short" });
  return fmt(at, timeZone, { month: "short", day: "numeric", ...(sameYear(at, now, timeZone) ? {} : { year: "numeric" }) });
}

/** A day of the thread: "Today", "Yesterday", "Wed, Oct 14", "Tue, Dec 30, 2025"; a scheduled message's day ahead: "Tomorrow", "Wed, Oct 21". */
export function dayWords(iso: string, now: Date, timeZone: string): string {
  const at = new Date(iso);
  const days = localDay(now, timeZone) - localDay(at, timeZone);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days === -1) return "Tomorrow";
  return fmt(at, timeZone, { weekday: "short", month: "short", day: "numeric", ...(sameYear(at, now, timeZone) ? {} : { year: "numeric" }) });
}

/** The day an entry belongs to, so the thread puts one heading over each day. */
export const dayKey = (iso: string, timeZone: string) => localDay(new Date(iso), timeZone);
/** An entry's time of day: "2:19 PM". */
export const timeWords = (iso: string, timeZone: string) => fmt(new Date(iso), timeZone, { hour: "numeric", minute: "2-digit" });

/** The composer's subject for a reply to the newest email's: "Re: " once, at most 200 characters. C600 fix round 1 (M1): none when the
 *  subject the member reads is masked ("[amount]"), so the mask is never sent back to the customer. */
export const replySubject = (subject: string): string =>
  subject.includes("[amount]") ? "" : (subject && !/^re:/i.test(subject) ? `Re: ${subject}` : subject).slice(0, 200);
