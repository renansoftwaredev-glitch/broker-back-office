import "server-only";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { headers } from "next/headers";
import { after } from "next/server";
import { cache } from "react";
import { z } from "zod";
import { appUrl } from "@/lib/app-url";
import { stripBidi } from "@/lib/bidi";
import { readRecipient, sendOneOff } from "@/lib/automation/one-off";
import { writeNow } from "@/lib/automation/google-writes";
import { busyBeforeBooking } from "@/lib/connectors/google/busy";
import type { PlanVisit } from "@/lib/calendars/series";
import { normalizePhone } from "@/lib/contacts/phone";
import { findSensitive } from "@/lib/funding/sensitive";
import type { Json } from "@/lib/database.types";
import { fold } from "@/lib/proposals/modules";
import { isLinkToken, LINK_TOKEN, newLinkToken, tokenHash } from "@/lib/proposals/token";
import { isRecord } from "@/lib/record";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { eventUid, issueChangeToken, payToken } from "./links";
import { type BookAnswer, type BookingQuestion, BOOKING_WORDS, PAY_WORDS, consentText, consentWords, isMonth, isZone, monthSpan, moveSequence, stepMonth, todayIn, whenWords, zoneTitle } from "./words";

// Task R5b-2 (spec R5b; Rulings EN368 amendments 2 and 4, EN389, EN391): the public booking page's server side. Visitors have no session;
// every read and write goes through a service-role definer that takes the link's parts or a calendar the page resolved and decides for
// itself (booking_page_view, _take, _lead, _book, calendar_slots_service, booking_confirm_view, _use). The order of a booking is pinned in
// tests/unit/admin-client-guard.test.ts: counted per IP in the database first, then Google's busy times (a request), then the booking,
// which re-checks the slot. Nothing here logs an address, a name, an IP or a token; a failure is logged by its code.

export const MIN_FILL_MS = 3_000; // [A] from the page's load to a booking (EN368 #2)
const MAX_FILL_MS = 12 * 3_600_000; // [A] a page left open longer is loaded again first
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export type BookingView = {
  calendarId: number;
  clientId: number;
  business: string;
  timezone: string;
  statusOnly: boolean;
  logoUrl: string | null;
  phone: string | null;
  name: string;
  description: string | null;
  durationMin: number;
  priceCents: number | null;
  locationKind: string;
  locationText: string | null;
  maxDaysAhead: number;
  searchListed: boolean;
  startedLeads: boolean;
  confirmNewBookers: boolean;
  outreach: boolean; // Task R6d-2: a prospecting run's calendar (a discovery call: a video meeting, or they call us)
  questions: BookingQuestion[];
  allowCancel: boolean; // Task R5b-3: the calendar's change policy, so the booked step offers only the links it allows
  allowReschedule: boolean;
  changeHours: number;
  depositCents: number | null; // Task R5d-1: due now to hold the time (null: nothing), the rest after the visit, and whether it can be paid
  balanceCents: number | null;
  payReady: boolean;
  repeat: boolean; // Task R5d-2: the calendar lets bookers repeat a visit (never with a deposit)
};

const text = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : null);
const whole = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) ? v : null);

export function parseView(v: unknown): BookingView | null {
  if (!isRecord(v) || whole(v.calendar_id) === null || whole(v.client_id) === null || !text(v.business) || !text(v.name)) return null;
  return {
    calendarId: v.calendar_id as number,
    clientId: v.client_id as number,
    business: v.business as string,
    timezone: text(v.timezone) ?? "UTC",
    statusOnly: v.status_only === true,
    logoUrl: text(v.logo_url),
    phone: text(v.phone),
    name: v.name as string,
    description: text(v.description),
    durationMin: whole(v.duration_min) ?? 30,
    priceCents: whole(v.price_cents),
    locationKind: text(v.location_kind) ?? "in_person",
    locationText: text(v.location_text),
    maxDaysAhead: whole(v.max_days_ahead) ?? 60,
    searchListed: v.search_listed === true,
    startedLeads: v.started_leads === true,
    confirmNewBookers: v.confirm_new_bookers === true,
    outreach: false,
    allowCancel: v.allow_cancel !== false,
    allowReschedule: v.allow_reschedule !== false,
    changeHours: whole(v.change_hours) ?? 24,
    depositCents: whole(v.deposit_cents),
    balanceCents: whole(v.balance_cents),
    payReady: v.pay_ready === true,
    repeat: v.repeat === true,
    questions: (Array.isArray(v.questions) ? v.questions : []).flatMap((q) =>
      isRecord(q) && text(q.key) && text(q.label) && text(q.type)
        ? [{ key: q.key as string, label: q.label as string, type: q.type as string, options: Array.isArray(q.options) ? q.options.filter((o): o is string => typeof o === "string") : [] }]
        : [],
    ),
  };
}

/** The calendar a link books, or null for anything else (the same "not available" page). */
export const bookingView = cache(async (client: string, calendar: string): Promise<BookingView | null> => {
  if (!SLUG.test(client) || !SLUG.test(calendar) || client.length > 60 || calendar.length > 60) return null;
  const admin = createAdminSupabase();
  const { data, error } = await admin.rpc("booking_page_view", { p_client: client, p_calendar: calendar });
  if (error) throw Object.assign(new Error("Could not read the booking page"), { code: error.code });
  const view = parseView(data);
  if (!view) return null;
  // Task R6d-2 (spec R6d "Booking"): a prospecting run books this video calendar, so its confirmation carries the video link and our number
  // (fix round, EN479 M6: a calendar of another kind keeps its own place words)
  if (view.locationKind !== "video") return view;
  const runs = await scopedDb(admin, view.clientId).select("outbound_runs", "id").eq("calendar_id", view.calendarId).eq("kind", "prospecting").limit(1);
  if (runs.error) throw Object.assign(new Error("Could not read the booking page"), { code: runs.error.code });
  return { ...view, outreach: (runs.data ?? []).length > 0 };
});

export type MonthTimes = { days: Record<string, string[]>; reasons: Record<string, string> };

/** The slot engine's rows by the visitor's days: each free start once and in order (Task R5c-1: a round robin calendar has a row for each
 *  member free then; the page never says who), and why a day has none. */
export function timesOf(rows: { day: string; starts_at: string | null; reason: string | null }[]): MonthTimes {
  const starts: Record<string, Set<string>> = {};
  const reasons: Record<string, string> = {};
  for (const row of rows) {
    if (row.starts_at) (starts[row.day] ??= new Set()).add(new Date(row.starts_at).toISOString());
    else if (row.reason) reasons[row.day] = row.reason;
  }
  return { days: Object.fromEntries(Object.entries(starts).map(([day, set]) => [day, [...set].sort()])), reasons };
}

/** The calendar's free starts from `from` to `to` (at most 62 days, the engine's bound), by the visitor's days, and why a day has none.
 *  Task R5b-3: with a change link's token, the times its booking may move to (its own person and length, its own time not taken). */
export async function freeTimes(view: BookingView, from: string, to: string, zone: string, change?: string): Promise<MonthTimes> {
  const admin = createAdminSupabase();
  const { data, error } = change
    ? await admin.rpc("booking_change_slots", { p_hash: tokenHash(change), p_from: from, p_to: to, p_tz: zone })
    : await admin.rpc("calendar_slots_service", { p_calendar: view.calendarId, p_from: from, p_to: to, p_tz: zone });
  if (error) throw Object.assign(new Error("Could not read the free times"), { code: error.code });
  return timesOf(data ?? []);
}

// ---------------------------------------------------------------- a group's page (/b/<client>/g/<group>, Task R5c-1)

export type GroupCalendar = { slug: string; name: string; description: string | null; durationMin: number; priceCents: number | null; person: string | null };
export type GroupView = { business: string; phone: string | null; logoUrl: string | null; name: string; description: string | null; calendars: GroupCalendar[] };

export function parseGroupView(v: unknown): GroupView | null {
  if (!isRecord(v) || !text(v.business) || !text(v.name) || !Array.isArray(v.calendars)) return null;
  const calendars = v.calendars.flatMap((c): GroupCalendar[] =>
    isRecord(c) && text(c.slug) && SLUG.test(c.slug as string) && text(c.name)
      ? [{ slug: c.slug as string, name: c.name as string, description: text(c.description), durationMin: whole(c.duration_min) ?? 30, priceCents: whole(c.price_cents), person: text(c.person) }]
      : [],
  );
  if (calendars.length === 0) return null;
  return { business: v.business as string, phone: text(v.phone), logoUrl: text(v.logo_url), name: v.name as string, description: text(v.description), calendars };
}

/** A group's page by the link's two parts, or null for anything else (the same "not available" page as any link that books nothing). */
export const groupView = cache(async (client: string, group: string): Promise<GroupView | null> => {
  if (!SLUG.test(client) || !SLUG.test(group) || client.length > 60 || group.length > 60) return null;
  const admin = createAdminSupabase();
  const { data, error } = await admin.rpc("booking_group_view", { p_client: client, p_group: group });
  if (error) throw Object.assign(new Error("Could not read the booking page"), { code: error.code });
  return parseGroupView(data);
});

export type PageMonth = { month: string; prevMonth: string | null; nextMonth: string | null; today: string; times: MonthTimes };

/** The month the page shows in `zone` (asked, else this one, or the next when this one has no times left), its free times from now to the
 *  calendar's last bookable day, and which months the arrows go to. */
export async function pageMonth(view: BookingView, zone: string, wanted: string | undefined, change?: string): Promise<PageMonth> {
  const now = Date.now();
  const today = todayIn(zone, new Date(now));
  const thisMonth = today.slice(0, 7);
  const lastDay = now + (view.maxDaysAhead + 1) * 86_400_000;
  const lastMonth = todayIn(zone, new Date(lastDay)).slice(0, 7);
  let month = isMonth(wanted) && wanted >= thisMonth && wanted <= lastMonth ? wanted : thisMonth;
  const read = async (m: string): Promise<MonthTimes> => {
    const span = monthSpan(m, zone);
    const from = Math.max(Date.parse(span.from), now);
    const to = Math.min(Date.parse(span.to), lastDay);
    return from < to ? freeTimes(view, new Date(from).toISOString(), new Date(to).toISOString(), zone, change) : { days: {}, reasons: {} };
  };
  let times = await read(month);
  if (!isMonth(wanted) && Object.keys(times.days).length === 0 && month < lastMonth) {
    const next = await read(stepMonth(month, 1));
    if (Object.keys(next.days).length > 0) [month, times] = [stepMonth(month, 1), next];
  }
  return { month, prevMonth: month > thisMonth ? stepMonth(month, -1) : null, nextMonth: month < lastMonth ? stepMonth(month, 1) : null, today, times };
}

// ---------------------------------------------------------------- the load stamp (EN368 #2: at least 3 s from load to booking)

// "<loaded at, ms>.<HMAC>" under LINK_TOKEN_SECRET (32 bytes or more, as links.ts), with its own label so a stamp is never a link token.
const secret = () => {
  const s = process.env.LINK_TOKEN_SECRET;
  return s !== undefined && Buffer.byteLength(s, "utf8") >= 32 ? s : null;
};
const mac = (key: string, calendarId: number, at: number) => createHmac("sha256", key).update(`booking-load|${calendarId}|${at}`).digest("base64url");

/** The page's signed load time; null without a secret (the page then takes no booking). */
export function loadStamp(calendarId: number, now = Date.now()): string | null {
  const key = secret();
  return key ? `${now}.${mac(key, calendarId, now)}` : null;
}

/** How long ago this calendar's page was loaded, from its stamp; null for a stamp that is not genuine. */
export function stampAge(stamp: unknown, calendarId: number, now = Date.now()): number | null {
  const key = secret();
  const match = typeof stamp === "string" ? /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(stamp) : null;
  if (!key || !match) return null;
  const at = Number(match[1]);
  const [expected, given] = [Buffer.from(mac(key, calendarId, at)), Buffer.from(match[2]!)];
  return expected.length === given.length && timingSafeEqual(expected, given) ? now - at : null;
}

// a booking: at least 3 s after the load, and the page not left open for half a day; a partial lead: a genuine stamp of this calendar's page
const stampOk = (stamp: unknown, calendarId: number, min = MIN_FILL_MS) => {
  const age = stampAge(stamp, calendarId);
  return age !== null && age >= min && age <= MAX_FILL_MS;
};

// ---------------------------------------------------------------- the request

/** Whether the post came from the app's own pages, and the caller's IP (the platform's first x-forwarded-for entry) and user agent. */
async function caller(): Promise<{ sameOrigin: boolean; ip: string; userAgent: string }> {
  const h = await headers();
  return {
    sameOrigin: h.get("origin") === new URL(appUrl("/")).origin,
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 100) || "unknown",
    userAgent: h.get("user-agent")?.slice(0, 500) ?? "",
  };
}

// Fix round 1 (I1): a card or SSN shape in a typed field (read folded, as messages are: other scripts' digits, dashes, hidden characters),
// refused before anything is matched or counted, so the answer is the same whoever the booker is
const holdsSensitive = (texts: string[]) => texts.some((t) => findSensitive(fold(t)) !== null);

const consentSha = (words: { title: string; detail: string }) => createHash("sha256").update(consentText(words), "utf8").digest("hex");

// ---------------------------------------------------------------- booking

const link = { client: z.string().max(60).regex(SLUG), calendar: z.string().max(60).regex(SLUG) };
// QF-3 SI2: the booker's own words lose their direction controls (a typed name can never draw as another)
const typed = (max: number, message?: string) => z.string().overwrite(stripBidi).trim().max(max, message);
const answer = z.union([typed(200), z.array(z.string().overwrite(stripBidi).max(200)).max(20)]);
export const bookSchema = z.object({
  ...link,
  startsAt: z.iso.datetime({ offset: true, error: "Choose a time" }),
  timeZone: z.string().refine(isZone, "Choose a time zone"),
  name: typed(200, "Use 200 characters or fewer").min(1, "Enter your name"),
  phone: z.string().trim().max(40).transform((v, ctx) => normalizePhone(v) ?? (ctx.addIssue({ code: "custom", message: "Enter a mobile number we can reach" }), z.NEVER)),
  email: z.string().trim().max(254).pipe(z.email("Enter an email address")),
  address: typed(300, "Use 300 characters or fewer").default(""),
  answers: z.record(z.string().max(60), answer).default({}),
  notes: typed(1000, "Use 1,000 characters or fewer").default(""),
  reminders: z.boolean().default(false),
  offers: z.boolean().default(false),
  stamp: z.string().max(100),
  trap: z.string().max(200).default(""), // the honeypot: people never see it, and nothing fills it for them (fix round 1, m8)
  once: z.string().regex(LINK_TOKEN).optional(), // Task R5b-3: a one-time link's token; the calendar is then the link's
  // Task R5d-2: the booker's repeat: every week, 2 or 4 weeks, or every month, 2 to 12 visits [A] (booking_page_book checks it again, fix 1 M3)
  repeat: z
    .object({ freq: z.enum(["weekly", "monthly"]), every: z.union([z.literal(1), z.literal(2), z.literal(4)]), count: z.int().min(2).max(12) })
    .refine((r) => r.freq === "weekly" || r.every === 1)
    .nullish(),
});
export type BookInput = z.input<typeof bookSchema>;

const refused = (error: string, extra: Partial<Extract<BookAnswer, { ok: false }>> = {}): BookAnswer => ({ ok: false, error, ...extra });

// The answers to the calendar's questions as note lines ("Equipment type: AC"); a choice must be one of its options. Unknown keys are dropped.
export function answerLines(questions: BookingView["questions"], answers: Record<string, string | string[]>): { lines: string[]; errors: Record<string, string> } {
  const lines: string[] = [];
  const errors: Record<string, string> = {};
  for (const q of questions) {
    const given = answers[q.key];
    const values = (Array.isArray(given) ? given : [given ?? ""]).map((v) => v.trim()).filter(Boolean);
    if (values.length === 0) continue;
    if ((q.type === "dropdown" || q.type === "multi-select") && values.some((v) => !q.options.includes(v))) errors[`answers.${q.key}`] = "Choose one of the options";
    else if ((q.type === "number" || q.type === "money") && !/^\d{1,12}(\.\d{1,2})?$/.test(values[0]!)) errors[`answers.${q.key}`] = "Enter a number";
    else if (q.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(values[0]!)) errors[`answers.${q.key}`] = "Choose a date";
    else lines.push(`${q.label}: ${(q.type === "multi-select" ? values : values.slice(0, 1)).join(", ")}`);
  }
  return { lines, errors };
}

/** The page's booking. The same answer whoever the booker is (unknown, matched or new): only their chosen time and reminders. */
export async function bookOnPage(raw: unknown): Promise<BookAnswer> {
  const request = await caller();
  if (!request.sameOrigin) return refused(BOOKING_WORDS.failed);
  const parsed = bookSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[issue.path.join(".")] ??= issue.message;
    return refused(BOOKING_WORDS.checkFields, { fieldErrors });
  }
  const input = parsed.data;
  const view = input.once ? await onceBookingView(input.once) : await bookingView(input.client, input.calendar);
  if (!view) return refused(BOOKING_WORDS.unavailable, { gone: true });
  const endsAt = new Date(Date.parse(input.startsAt) + view.durationMin * 60_000).toISOString();
  // Task R5c-1: with, the first name of whoever took it (a round robin calendar's person is chosen at booking; nothing names them before)
  const booked = (change: string | null, withWhom: string | null = null, meeting: string | null = null): BookAnswer => ({
    ok: true,
    booked: { startsAt: input.startsAt, endsAt, timeZone: input.timeZone, reminders: input.reminders ? "text" : "email", change, uid: eventUid(change ?? newLinkToken().token), sequence: 0, with: withWhom, meeting },
  });
  // a filled hidden field (a bot) gets the booked answer (with links that read expired), and nothing is stored or counted. Task R5c-1 fix
  // round 1 (m3): its `with` is null, where a real booking names who took it; accepted: telling it apart costs a bot a booking it never
  // made, and naming the next person here would read the calendar's order for every bot
  // Task R5d-1: for a paid booking, the pay page of a token nobody holds (it reads as expired), the same shape a real one gets
  if (input.trap !== "") return view.depositCents ? { ok: true, booked: { ...(booked(null) as Extract<BookAnswer, { ok: true }>).booked, pay: `/b/pay/${newLinkToken().token.slice(0, 11)}.${newLinkToken().token}` } } : booked(newLinkToken().token);
  if (view.depositCents && !view.payReady) return refused(PAY_WORDS.noPay); // Task R5d-1: no provider takes it now
  if (input.repeat && !view.repeat) return refused(BOOKING_WORDS.repeatOff); // fix 1 (M4): turned off before Book: never one visit unasked
  if (holdsSensitive([input.name, input.email, input.address, input.notes, ...Object.values(input.answers).flat()])) return refused(BOOKING_WORDS.sensitive);
  if (!stampOk(input.stamp, view.calendarId)) return refused(BOOKING_WORDS.stale);
  const fieldErrors: Record<string, string> = {};
  if (view.locationKind === "customer_address" && input.address === "") fieldErrors.address = "Enter the address for the visit";
  const answers = answerLines(view.questions, input.answers);
  Object.assign(fieldErrors, answers.errors);
  if (Object.keys(fieldErrors).length > 0) return refused(BOOKING_WORDS.checkFields, { fieldErrors });

  const admin = createAdminSupabase();
  // 1. counted per IP and per calendar in the database, before anything costs a request
  const { data: limit, error: takeError } = await admin.rpc("booking_page_take", { p_calendar: view.calendarId, p_ip: request.ip });
  if (takeError) return failed(takeError.code);
  if (limit === "ip") return refused(BOOKING_WORDS.tooMany);
  if (limit === "calendar") return refused(BOOKING_WORDS.full);
  // 2. the person's Google busy times for that day, read again (one request; nothing at all when the business turned busy times off)
  await busyBeforeBooking(scopedDb(admin, view.clientId), view.clientId, view.calendarId, input.startsAt);
  // 3. the booking: appointment_book re-checks the slot under the person's lock and matches the booker inside the client only
  const words = consentWords(view.business, view.statusOnly);
  const notes = [...answers.lines, ...(input.notes ? [`${BOOKING_WORDS.notes} ${input.notes}`] : [])].join("\n");
  const confirm = newLinkToken();
  const { data, error } = await admin.rpc("booking_page_book", {
    p_calendar: view.calendarId,
    p_starts_at: input.startsAt,
    p_booker: {
      name: input.name, phone: input.phone, email: input.email, address: input.address, notes, reminders: input.reminders, offers: input.offers,
      reminders_sha256: consentSha(words.reminders), offers_sha256: consentSha(words.offers),
    },
    p_timezone: input.timeZone,
    p_evidence: { ip: request.ip, user_agent: request.userAgent },
    p_confirm_hash: confirm.hash,
    p_once_hash: input.once ? tokenHash(input.once) : undefined,
    p_repeat: input.repeat ? { freq: input.repeat.freq, every: input.repeat.every, count: input.repeat.count, month_by: "day" } : undefined,
  });
  if (error?.code === "BK001") return refused(BOOKING_WORDS.takenTitle, { taken: await nextTimes(view, input.startsAt, input.timeZone) });
  if (error?.code === "BK024") return refused(BOOKING_WORDS.full);
  if (error?.code === "BK002") return refused(BOOKING_WORDS.unavailable, { gone: true });
  if (error?.code === "CR020") return refused(BOOKING_WORDS.sensitive);
  if (error?.code === "BK025") return refused(BOOKING_WORDS.expired, { gone: true }); // a one-time link spent or out of date meanwhile
  if (error?.code === "BK028") return refused(PAY_WORDS.noPay); // Task R5d-1: its provider stopped meanwhile
  if (error?.code === "BK036" || error?.code === "BK033") return refused(BOOKING_WORDS.repeatOff); // Task R5d-2: turned off meanwhile
  if (error) return failed(error.code);
  const made = data as { appointment_id?: number; contact_id?: number; confirm?: "sms" | "email" | null; with?: string | null; pay?: unknown; series?: { visits?: PlanVisit[] } | null } | null;
  // Task R5d-2: the visits booked after the first, and those left out (their time taken), for the booked step
  const series = made?.series?.visits
    ? { visits: made.series.visits.filter((v) => !v.problem).map((v) => v.starts_at), left: made.series.visits.filter((v) => !!v.problem).map((v) => v.wanted) }
    : undefined;
  // Task R5d-1: held as Pending payment: the pay page next; its change links, its confirmation and its Google event wait for the payment
  // (the Meet link comes with the confirmation)
  if (made?.pay && made.appointment_id) {
    const answer = booked(null, text(made.with)) as Extract<BookAnswer, { ok: true }>;
    return { ok: true, booked: { ...answer.booked, pay: `/b/pay/${payToken(view.clientId, made.appointment_id)}` } };
  }
  // Task R5b-3: the booking's reschedule and cancel links, shown on the booked step (the same links its messages carry)
  const change = made?.appointment_id ? await changeTokenFor(scopedDb(admin, view.clientId), view.clientId, made.appointment_id) : null;
  // the confirmation link (Confirm new bookers) goes after the answer, so no booker waits on it or can time it
  if (made?.confirm && made.contact_id && made.appointment_id) {
    const link = { contactId: made.contact_id, appointmentId: made.appointment_id, channel: made.confirm, token: confirm.token };
    after(() => sendConfirm(admin, view, link, input.startsAt, input.timeZone));
  }
  // Task R5c-3 (D22): a video booking is written to Google at once (its person's own calendar, or the client's), so the booked step and its
  // calendar file carry the Meet link Google made; Google slower than 4 s [A]: the answer goes without it, and the messages carry it
  const meeting = view.locationKind === "video" && made?.appointment_id ? await writeNow(admin, view.clientId, made.appointment_id, (rest) => after(() => rest)) : null;
  const answer = booked(change, text(made?.with), meeting) as Extract<BookAnswer, { ok: true }>;
  return series ? { ok: true, booked: { ...answer.booked, series } } : answer;
}

// The appointment's change token, or null (logged by its code) when it could not be kept: the booked step then shows no change links.
async function changeTokenFor(db: ScopedDb, clientId: number, appointmentId: number): Promise<string | null> {
  try {
    return await issueChangeToken(db, clientId, appointmentId);
  } catch (error) {
    console.error("booking page: the change links were not made", { code: (error as { code?: string; message?: string })?.code ?? (error as Error)?.message, clientId });
    return null;
  }
}

const failed = (code: string | undefined): BookAnswer => {
  console.error("booking page: the booking failed", { code });
  return refused(BOOKING_WORDS.failed);
};

/** The next free starts after a taken one, up to 6, within 14 days (for a change link's move: the times its booking may move to). */
async function nextTimes(view: BookingView, taken: string, zone: string, change?: string): Promise<string[]> {
  const from = new Date(Date.parse(taken) + 60_000).toISOString();
  const to = new Date(Date.parse(taken) + 14 * 86_400_000).toISOString();
  try {
    const { days } = await freeTimes(view, from, to, zone, change);
    return Object.values(days).flat().sort().slice(0, 6);
  } catch {
    return [];
  }
}

// The confirmation link, through the send gate and quiet hours like any message (sendOneOff). Task R5c-4 (C204, EN423): by email whenever the
// contact has an address, and by text too when the booker ticked the reminders box (the gate needs that consent): the same link, used once.
// Whether it went, and how (by email, by text or both), is recorded (booking_confirm_sent: one that went nowhere leaves a line on the
// contact's timeline, with the first refusal's code). The link is masked in the stored copy (EN14). Never throws.
type ConfirmLink = { contactId: number; appointmentId: number; channel: "sms" | "email"; token: string };
type ConfirmOutcome = ["sms" | "email", { ok: true } | { ok: false; code: string }];
/** What booking_confirm_sent records of each way's outcome: "both", the one way that went, or, when none went, a code: SEND_UNKNOWN when a
 *  way's outcome was lost (the timeline then says it may have gone; fix round EN494 M11), else the first refusal's (NO_EMAIL with no way). */
export function confirmRecord(outcomes: ConfirmOutcome[]): { channel: "sms" | "email" | "both" | null; code: string | null } {
  const went = outcomes.filter(([, sent]) => sent.ok).map(([way]) => way);
  if (went.length > 0) return { channel: went.length === 2 ? "both" : went[0]!, code: null };
  const codes = outcomes.map(([, sent]) => (sent.ok ? "" : sent.code.slice(0, 64)));
  return { channel: null, code: codes.includes("SEND_UNKNOWN") ? "SEND_UNKNOWN" : (codes[0] ?? "NO_EMAIL") };
}
async function sendConfirm(admin: ReturnType<typeof createAdminSupabase>, view: BookingView, link: ConfirmLink, startsAt: string, zone: string): Promise<void> {
  const { contactId, appointmentId, channel, token } = link;
  try {
    const to = await readRecipient(admin, contactId);
    if (!to || to.clientId !== view.clientId) return;
    const db = scopedDb(admin, view.clientId);
    const when = `${whenWords(startsAt, zone)} (${zoneTitle(zone)})`;
    const values = { link: appUrl(`/b/confirm/${token}`) };
    const masked = { link: "[confirmation link]" };
    const send = (ch: "sms" | "email") =>
      sendOneOff(db, to, {
        channel: ch,
        subject: "Please confirm your booking with {{business.name}}",
        body: ch === "sms"
          ? `{{business.name}}: please confirm your booking for ${when}: {{event.link}}`
          : `Hello,\n\nPlease confirm your booking for ${view.name}, ${when}.\n\nConfirm it here: {{event.link}}\n\nIf you did not book this, you can ignore this email.\n\n{{business.name}}`,
        requestId: randomUUID(),
        userId: null,
        values,
        masked,
        contentClass: "appointment",
        sendAnyway: false,
      });
    const ways: ("sms" | "email")[] = [...(to.contact.email ? (["email"] as const) : []), ...(channel === "sms" ? (["sms"] as const) : [])];
    const outcomes: ConfirmOutcome[] = [];
    for (const way of ways) {
      const sent = await send(way);
      outcomes.push([way, sent]);
      // fix round 2 (n4): a lost outcome (SEND_UNKNOWN) may have gone
      if (!sent.ok) console.error(`booking page: the confirmation link by ${way} ${sent.code === "SEND_UNKNOWN" ? "may not have been sent" : "did not go"}`, { code: sent.code, clientId: view.clientId });
    }
    const record = confirmRecord(outcomes);
    const { error } = await db.rpc("booking_confirm_sent", { p_appointment_id: appointmentId, p_channel: record.channel as string, p_code: record.code as string });
    if (error) console.error("booking page: whether the confirmation link went was not recorded", { code: error.code, clientId: view.clientId });
  } catch (error) {
    console.error("booking page: the confirmation link did not go", { code: (error as { code?: string })?.code ?? "UNEXPECTED", clientId: view.clientId });
  }
}

// ---------------------------------------------------------------- the partial lead (D14 Better)

export const leadSchema = z.object({
  ...link,
  stamp: z.string().max(100),
  trap: z.string().max(200).default(""),
  name: typed(200).default(""),
  phone: z.string().trim().max(40).default(""),
  email: z.string().trim().max(254).default(""),
});

/** Saves a "Started a booking" lead once a valid phone or email was typed; answers nothing, whatever happened. */
export async function leadOnPage(raw: unknown): Promise<void> {
  const request = await caller();
  const parsed = leadSchema.safeParse(raw);
  if (!request.sameOrigin || !parsed.success || parsed.data.trap !== "") return;
  const input = parsed.data;
  if (holdsSensitive([input.name, input.email])) return; // fix round 1 (I1): never kept
  const phone = input.phone ? normalizePhone(input.phone) : null;
  const email = input.email && z.email().safeParse(input.email).success ? input.email : null;
  if (!phone && !email) return;
  const view = await bookingView(input.client, input.calendar);
  if (!view?.startedLeads || !stampOk(input.stamp, view.calendarId, 0)) return;
  const admin = createAdminSupabase();
  const { error } = await admin.rpc("booking_page_lead", { p_calendar: view.calendarId, p_lead: { name: input.name, phone, email } as Json, p_ip: request.ip });
  if (error) console.error("booking page: the started booking was not saved", { code: error.code });
}

// ---------------------------------------------------------------- the confirmation link (/b/confirm/<token>)

export type ConfirmView = { state: "open" | "done" | "expired"; business: string; phone: string | null; title: string; startsAt: string; endsAt: string; timeZone: string };

/** The link's booking, or null for a token nobody holds. */
export async function confirmView(token: string): Promise<ConfirmView | null> {
  if (!isLinkToken(token)) return null;
  const admin = createAdminSupabase();
  const { data, error } = await admin.rpc("booking_confirm_view", { p_hash: tokenHash(token) });
  if (error) throw Object.assign(new Error("Could not read the confirmation link"), { code: error.code });
  if (!isRecord(data) || !text(data.business) || !text(data.starts_at) || !text(data.ends_at)) return null;
  const state = data.state === "open" || data.state === "done" ? data.state : "expired";
  return {
    state, business: data.business as string, phone: text(data.phone), title: text(data.title) ?? "", startsAt: data.starts_at as string,
    endsAt: data.ends_at as string, timeZone: isZone(data.timezone) ? data.timezone : "UTC",
  };
}

/** The link's button: true once the booking is confirmed. */
export async function confirmUse(token: string): Promise<boolean> {
  if (!isLinkToken(token) || !(await caller()).sameOrigin) return false;
  const admin = createAdminSupabase();
  const { data, error } = await admin.rpc("booking_confirm_use", { p_hash: tokenHash(token) });
  if (error) {
    console.error("booking page: the confirmation failed", { code: error.code });
    return false;
  }
  return data === true;
}

// ---------------------------------------------------------------- one-time links (/b/t/<token>, Task R5b-3)

export type OnceView = { state: "open" | "expired"; business: string; phone: string | null; client: string; calendar: string };

/** A one-time link's page, or null for a token nobody holds. */
export async function onceView(token: string): Promise<OnceView | null> {
  if (!isLinkToken(token)) return null;
  const admin = createAdminSupabase();
  const { data, error } = await admin.rpc("booking_once_view", { p_hash: tokenHash(token) });
  if (error) throw Object.assign(new Error("Could not read the booking link"), { code: error.code });
  if (!isRecord(data) || !text(data.business) || !text(data.client) || !text(data.calendar)) return null;
  return { state: data.state === "open" ? "open" : "expired", business: data.business as string, phone: text(data.phone), client: data.client as string, calendar: data.calendar as string };
}

// The calendar a one-time link books while the link is open; null otherwise (the same as an unknown link).
async function onceBookingView(token: string): Promise<BookingView | null> {
  const once = await onceView(token);
  return once?.state === "open" ? bookingView(once.client, once.calendar) : null;
}

// ---------------------------------------------------------------- change links (/b/reschedule/<token>, /b/cancel/<token>, Task R5b-3)

export type ChangeState = "open" | "closed" | "expired";
export type ChangeView = {
  cancel: ChangeState; reschedule: ChangeState; message: string | null; hours: number; business: string; phone: string | null; title: string;
  startsAt: string; endsAt: string; timeZone: string; client: string | null; calendar: string | null;
  meeting: string | null; // fix round (EN497 M1): the booking's Google Meet link
};
const changeState = (v: unknown): ChangeState => (v === "open" || v === "closed" ? v : "expired");

/** A change link's booking and what the link may do now, or null for a token nobody holds. Opening it changes nothing. */
export async function changeView(token: string): Promise<ChangeView | null> {
  if (!isLinkToken(token)) return null;
  const admin = createAdminSupabase();
  const { data, error } = await admin.rpc("booking_change_view", { p_hash: tokenHash(token) });
  if (error) throw Object.assign(new Error("Could not read the change link"), { code: error.code });
  if (!isRecord(data) || !text(data.business) || !text(data.starts_at) || !text(data.ends_at)) return null;
  return {
    cancel: changeState(data.cancel), reschedule: changeState(data.reschedule), message: text(data.message), hours: whole(data.hours) ?? 24,
    business: data.business as string, phone: text(data.phone), title: text(data.title) ?? "", startsAt: new Date(data.starts_at as string).toISOString(),
    endsAt: new Date(data.ends_at as string).toISOString(), timeZone: isZone(data.timezone) ? data.timezone : "UTC", client: text(data.client), calendar: text(data.calendar),
    meeting: text(data.meeting),
  };
}

export const moveSchema = z.object({
  token: z.string().regex(LINK_TOKEN),
  startsAt: z.iso.datetime({ offset: true, error: "Choose a time" }),
  timeZone: z.string().refine(isZone, "Choose a time zone"),
});

const moveFailed = (code: string | undefined): BookAnswer => {
  console.error("booking page: the move failed", { code });
  return refused(BOOKING_WORDS.moveFailed);
};

/** The reschedule link's move (a POST), in a booking's order: counted per IP in the database first, then the person's Google busy times
 *  (a request), then booking_change_move, which re-checks the policy and the time under the person's lock. The booker's zone is kept. */
export async function moveOnPage(raw: unknown): Promise<BookAnswer> {
  const request = await caller();
  const parsed = moveSchema.safeParse(raw);
  if (!request.sameOrigin || !parsed.success) return refused(BOOKING_WORDS.moveFailed);
  const { token, startsAt, timeZone } = parsed.data;
  const now = await changeView(token);
  const view = now?.reschedule === "open" && now.client && now.calendar ? await bookingView(now.client, now.calendar) : null;
  if (!now || !view) return refused(BOOKING_WORDS.moveFailed, { gone: true });
  const admin = createAdminSupabase();
  const hash = tokenHash(token);
  const { data: limit, error: takeError } = await admin.rpc("booking_change_take", { p_hash: hash, p_what: "reschedule", p_ip: request.ip });
  if (takeError) return moveFailed(takeError.code);
  if (limit === "ip") return refused(BOOKING_WORDS.tooMany);
  if (limit) return refused(BOOKING_WORDS.moveFailed, { gone: true });
  await busyBeforeBooking(scopedDb(admin, view.clientId), view.clientId, view.calendarId, startsAt);
  const { data, error } = await admin.rpc("booking_change_move", { p_hash: hash, p_starts_at: startsAt });
  if (error?.code === "BK001") return refused(BOOKING_WORDS.takenTitle, { taken: await nextTimes(view, startsAt, timeZone, token) });
  if (error) return moveFailed(error.code);
  if (data) return refused(BOOKING_WORDS.moveFailed, { gone: true }); // closed or expired meanwhile
  const endsAt = new Date(Date.parse(startsAt) + (Date.parse(now.endsAt) - Date.parse(now.startsAt))).toISOString();
  // fix round (EN497 M1): the booking's Meet link, which a move keeps, so the moved step and its calendar file show the same link as its messages
  return { ok: true, booked: { startsAt, endsAt, timeZone, reminders: null, change: token, uid: eventUid(token), sequence: moveSequence(), with: null, meeting: now.meeting } };
}

export type CancelOutcome = "cancelled" | "gone" | "ip" | "failed";

/** The cancel link's button (a POST): counted per IP, then booking_change_cancel, which re-checks the policy ("Cancelled by the customer"). */
export async function cancelOnPage(token: string): Promise<CancelOutcome> {
  const request = await caller();
  if (!isLinkToken(token) || !request.sameOrigin) return "failed";
  const admin = createAdminSupabase();
  const hash = tokenHash(token);
  const { data: limit, error: takeError } = await admin.rpc("booking_change_take", { p_hash: hash, p_what: "cancel", p_ip: request.ip });
  if (takeError) {
    console.error("booking page: the cancel failed", { code: takeError.code });
    return "failed";
  }
  if (limit === "ip") return "ip";
  if (limit) return "gone";
  const { data, error } = await admin.rpc("booking_change_cancel", { p_hash: hash });
  if (error) {
    console.error("booking page: the cancel failed", { code: error.code });
    return "failed";
  }
  return data ? "gone" : "cancelled";
}

/** What the booking flow shows of a calendar (the calendar's page, a one-time link's, a reschedule link's). */
export const serviceOf = (view: BookingView) => ({
  name: view.name, description: view.description, durationMin: view.durationMin, priceCents: view.priceCents, locationKind: view.locationKind,
  locationText: view.locationText, business: view.business, phone: view.phone, questions: view.questions, startedLeads: view.startedLeads,
  confirmNewBookers: view.confirmNewBookers, allowCancel: view.allowCancel, allowReschedule: view.allowReschedule, changeHours: view.changeHours,
  outreach: view.outreach, depositCents: view.depositCents, payReady: view.payReady, repeat: view.repeat,
});
