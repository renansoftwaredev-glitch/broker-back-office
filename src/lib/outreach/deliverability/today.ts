// Task R6c-4 (lead engine spec rev 8 "Today's sends"; mocks todays-sends and settings-sending): Sending today's words. Per mailbox: its health
// in words, cap and sends, what is held and why, the next try, why it is slowed, its ramp's next step, its pause and when its leads end; per
// domain, the gates' progress; for the account, what went today and the room left under the three caps (25 a mailbox, 50 a domain, 100).
import { reasonText } from "@/lib/automation/describe";
import { formatCount } from "@/lib/format";
import { addBusinessDays } from "@/lib/time/business-days";
import type { ChipTone } from "@/components/ui/chip";
import { healthLabel, type HealthWord, type SlowReason, THRESHOLDS, wordOf } from "./health";
import { nextStepAt, type RampHeld, RAMP_STEP, seedNeeded } from "./ramp";

const DAY_MS = 86_400_000;

export type TodayMailbox = {
  id: number;
  domainId: number;
  address: string | null;
  name: string;
  connected: boolean;
  readable: boolean;
  pausedReason: string | null;
  pausedAt: Date | null;
  cap: number; // cap_today
  rampCap: number;
  rampAt: Date | null;
  rampHeld: RampHeld | null;
  connectedAt: Date | null;
  slowedUntil: Date | null;
  slowedReason: SlowReason | null;
  signals: { sends?: number; bounces?: number; stops?: number; spam_rate?: number | null } | null;
  sentToday: number;
  held: { code: string; n: number; until: string | null }[];
  nextAt: string | null;
  seed: { sentAt: Date; passed: boolean; majorSpam: number; spam: number } | null; // its newest seed test
};

const day = (d: Date, zone: string, weekday = false) =>
  new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "short", day: "numeric", ...(weekday && { weekday: "long" }) }).format(d);
const time = (d: Date, zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(d).replace(":00", "");
const localDay = (d: Date, zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const count = (n: number) => (n === 1 ? "one" : formatCount(n));

/** When, as Sending today says it: a time today, "tomorrow, 9 AM", else the day and time. */
export function when(at: Date, now: Date, zone: string): string {
  if (localDay(at, zone) === localDay(now, zone)) return time(at, zone);
  if (localDay(at, zone) === localDay(new Date(now.getTime() + DAY_MS), zone)) return `tomorrow, ${time(at, zone)}`;
  return `${day(at, zone)}, ${time(at, zone)}`;
}

const isSlowed = (m: TodayMailbox, now: Date) => m.slowedUntil !== null && m.slowedUntil > now;
const wordFor = (m: TodayMailbox, now: Date): HealthWord =>
  wordOf({ connected: m.connected, readable: m.readable, paused: m.pausedReason !== null, slowed: isSlowed(m, now), rampCap: m.rampCap, connectedAt: m.connectedAt }, now);

const TONES: Record<HealthWord, ChipTone> = {
  not_connected: "neutral", warming_up: "info", ramping: "info", healthy: "success", slowed: "warning", paused: "danger", broken: "danger",
};
const HELD_WORDS: Record<RampHeld, string> = {
  seed_due: "a seed test is due",
  seed_spam: "a Gmail or Microsoft seed landed in Spam. A new seed test is due",
  not_clean: "last week was not clean",
  no_replies: "no replies of any kind in 150 sends. A seed test is due",
  gate: "a pilot gate failed. An owner chooses what happens next",
};

/** The health word, its chip's tone and the label Sending today and Settings → Sending show. */
export function healthChip(m: TodayMailbox, now: Date): { word: HealthWord; label: string; tone: ChipTone } {
  const word = wordFor(m, now);
  const dayNo = m.connectedAt ? Math.floor((now.getTime() - m.connectedAt.getTime()) / DAY_MS) + 1 : 1;
  return { word, label: healthLabel(word, { day: dayNo, cap: m.cap, slowedReason: m.slowedReason }), tone: TONES[word] };
}

export type MailboxView = {
  label: string;
  tone: ChipTone;
  used: string;
  held: string[];
  next: string;
  why: string | null;
  ramp: string | null;
  seedDue: boolean;
  paused: string | null;
};

function slowWhy(m: TodayMailbox, zone: string): string {
  const s = m.signals ?? {};
  const halved = `so the cap is halved to ${m.cap} a day until ${day(m.slowedUntil!, zone)}`;
  if (m.slowedReason === "stops") return `${s.stops ?? 0} stop replies or unsubscribes in the last ${Math.min(s.sends ?? 0, 100)} sends, ${halved}. 6 would pause the mailbox.`;
  if (m.slowedReason === "spam_rate") return `Google's spam rate for the domain is ${Number(s.spam_rate ?? 0).toFixed(2)}%, ${halved}. 0.30% or more stops the domain.`;
  return `${s.bounces ?? 0} hard bounces in the last 50 sends, ${halved}. ${THRESHOLDS.bouncePause} in the last 50 would pause the mailbox.`;
}

function rampWords(m: TodayMailbox, word: HealthWord, now: Date, zone: string): { ramp: string | null; seedDue: boolean } {
  const input = { connectedAt: m.connectedAt, rampCap: m.rampCap, rampAt: m.rampAt };
  const due = nextStepAt(input);
  if (due === null || word === "paused" || word === "broken") return { ramp: null, seedDue: false };
  const seedDue = seedNeeded(input, m.seed && { sentAt: m.seed.sentAt, passed: m.seed.passed, majorSpam: m.seed.majorSpam }, due) !== null;
  if (m.rampHeld) return { ramp: `The ramp is held at ${m.rampCap} a day: ${HELD_WORDS[m.rampHeld]}.`, seedDue };
  if (m.rampCap === 0 && word === "warming_up") {
    return {
      ramp: `Real mail by hand to people who know you, no prospecting. Prospecting email starts on ${day(due, zone, true)} at ${RAMP_STEP} a day${seedDue ? " once a seed test passes" : ""}.`,
      seedDue,
    };
  }
  return { ramp: `Goes to ${m.rampCap + RAMP_STEP} a day on ${day(due, zone, true)} if this week stays clean${seedDue ? " and a seed test passes first" : ""}.`, seedDue };
}

export function mailboxView(m: TodayMailbox, now: Date, zone: string): MailboxView {
  const chip = healthChip(m, now);
  const paused = chip.word === "paused";
  const broken = chip.word === "broken";
  const next = paused ? "Nothing until resumed" : broken ? "Held until it is reconnected" : m.nextAt ? `Next ${when(new Date(m.nextAt), now, zone)}` : "Nothing waiting";
  const pausedLine = paused
    ? `${m.pausedAt ? `Paused ${day(m.pausedAt, zone)} at ${time(m.pausedAt, zone)}: ` : "Paused: "}${m.pausedReason!.trim()}${/[.!?]$/.test(m.pausedReason!.trim()) ? "" : "."} ` +
      `This mailbox's leads wait up to 5 business days${m.pausedAt ? ` (until ${day(addBusinessDays(m.pausedAt, 5, zone), zone)})` : ""}, then end.`
    : null;
  return {
    label: chip.label,
    tone: chip.tone,
    used: `${m.sentToday} of ${m.cap} sent`,
    held: m.held.map((h) => `${h.n} · ${h.code === "OB011" && m.pausedReason ? "the mailbox is paused" : reasonText(h.code)}`),
    next,
    why: chip.word === "slowed" && isSlowed(m, now) ? slowWhy(m, zone) : null,
    ...rampWords(m, chip.word, now, zone),
    paused: pausedLine,
  };
}

/** The account's line: what went today, the room left under the caps (each mailbox's, its domain's 50, the account's 100), and the window. */
export function accountLine(mailboxes: TodayMailbox[], now: Date, zone: string): string {
  const sent = mailboxes.reduce((n, m) => n + m.sentToday, 0);
  const domains = new Map<number, { sent: number; room: number }>();
  for (const m of mailboxes) {
    const d = domains.get(m.domainId) ?? { sent: 0, room: 0 };
    d.sent += m.sentToday;
    d.room += Math.max(0, m.cap - m.sentToday);
    domains.set(m.domainId, d);
  }
  const room = Math.max(0, Math.min(100 - sent, [...domains.values()].reduce((n, d) => n + Math.max(0, Math.min(50 - d.sent, d.room)), 0)));
  const slowed = mailboxes.filter((m) => wordFor(m, now) === "slowed").length;
  const paused = mailboxes.filter((m) => wordFor(m, now) === "paused").length;
  const notes = [slowed && `${count(slowed)} mailbox${slowed === 1 ? "" : "es"} slowed`, paused && `${count(paused)} paused`].filter(Boolean).join(", ");
  return `${formatCount(sent)} sent for the account today, ${day(now, zone, true)}, with room for ${formatCount(room)} (cap 100${notes ? `; ${notes}` : ""}). ` +
    "Window: 9 am to 5 pm in each lead's time zone.";
}

// ---------------------------------------------------------------- the gates

export type GateRow = { result: string; counts: Record<string, unknown>; decided_at: string | null };
export type GateCondition = { ok: boolean; name: string; words: string };
const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0));

export function gate1View(g: GateRow, zone: string): { title: string; chip: string | null; failed: string | null; conditions: GateCondition[] } {
  const c = g.counts;
  const bounces = Object.values((c.bounces as Record<string, number> | undefined) ?? {});
  const worst = bounces.length ? Math.max(...bounces) : 0;
  const rate = c.spam_rate === null || c.spam_rate === undefined ? null : num(c.spam_rate);
  const conditions: GateCondition[] = [
    { ok: worst <= 10, name: "Hard bounces", words: `${worst} so far${bounces.length > 1 ? " from one address source" : ""}; fails above 10 of 200` },
    { ok: num(c.spam_replies) === 0, name: "Spam or abuse replies", words: `${num(c.spam_replies)}; fails at 1` },
    { ok: num(c.major_seed_spam) === 0, name: "Gmail and Microsoft seeds", words: num(c.major_seed_spam) === 0 ? "None in Spam" : `${num(c.major_seed_spam)} in Spam` },
    { ok: rate === null || rate < 0.1, name: "Google's spam rate", words: rate === null ? "No number yet; must stay below 0.10%" : `${rate.toFixed(2)}%; must stay below 0.10%` },
  ];
  const on = g.decided_at ? day(new Date(g.decided_at), zone) : "";
  return {
    title: `Gate 1: ${formatCount(Math.min(num(c.sends), 200))} of 200 sends`,
    chip: g.result === "pass" ? `Gate 1 passed ${on}` : null,
    failed: g.result === "fail"
      ? `Gate 1 failed on ${on}: ${conditions.filter((x) => !x.ok).map((x) => `${x.name.toLowerCase()}, ${x.words}`).join("; ")}. The ramp holds until an owner chooses what happens next.`
      : null,
    conditions,
  };
}

export function gate2View(g: GateRow, zone: string): { title: string; chip: string | null; pending: string | null; failed: string | null; conditions: GateCondition[] } {
  const c = g.counts;
  const positive = num(c.positive);
  const booked = num(c.booked);
  const judged = typeof c.judged_on === "string" ? `; judged on ${day(new Date(c.judged_on), zone)}` : "";
  return {
    title: `Gate 2: ${formatCount(Math.min(num(c.sends), 1000))} of 1,000 sends`,
    chip: g.result === "pass" && g.decided_at ? `Gate 2 passed ${day(new Date(g.decided_at), zone)}` : null,
    pending: g.result === "pending"
      ? `Gate 2 pending: ${formatCount(num(c.ready))} of ${formatCount(num(c.cohort))} leads ready to judge; ${formatCount(num(c.waiting))} still in their sequence or reply window${judged}.`
      : null,
    failed: g.result === "fail"
      ? `Gate 2 failed: ${positive} positive repl${positive === 1 ? "y" : "ies"} and ${booked} booked call${booked === 1 ? "" : "s"} in 1,000 sends (it needs at least 2 and at least 1), ` +
        `judged on all ${formatCount(num(c.cohort))} leads behind the first 1,000 sends, once each had finished its sequence and 10 business days had passed. ` +
        "Its mailboxes stay at their cap until an owner chooses what happens next."
      : null,
    conditions: [
      { ok: positive >= 2, name: "Positive replies", words: `${positive} so far, needs at least 2` },
      { ok: booked >= 1, name: "Booked calls", words: `${booked} so far, needs at least 1` },
    ],
  };
}
