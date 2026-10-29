// Task R6c-4 (lead engine spec rev 8 "Today's sends"; mocks todays-sends and settings-sending): Sending today's words. Per mailbox: its health
// in words, cap and sends, what is held and why, the next try, why it is slowed, its ramp's next step, its pause and when its leads end; per
// domain, the gates' progress; for the account, what went today and the room left under the three caps (25 a mailbox, 50 a domain, 100).
// Fix round 1 (Ruling EN463): when held leads end is the job's own computation (D6), said from when each was held; each mailbox's last seed
// test, and a seed test due every 14 days at any cap (D12); gate 1's failure path (D3); gate 2's failure holds sending at its cap until an
// owner chooses (Task R6e-1, C233: gate2Now, GATE2_CHOICES); the ramp's next step on a weekday, and a ramp held at 0 said so (D13). Fix round 2 (Ruling EN465): a stopped
// address source is said once for the account, with its Lift (N1, N4); a domain gate 1 stopped waits for an owner's Keep or Retire (N2, N3).
// Fix round 3 (Ruling EN466 P2): a gate_stop pause offers no Resume (only an owner's decision lifts it) and does not say Resume restarts.
import { reasonText } from "@/lib/automation/describe";
import { SOURCE_STOPPED_LINE } from "../lead-words";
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
  pausedKind: string | null; // gate_stop: gate 1 stopped the domain, or an owner retired it (EN465 N2)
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
  room: number; // its room today under its own cap (Move's rule, outreach_mailbox_room)
  held: { code: string; n: number; until: string | null; ends: string | null }[]; // ends: the earliest a held run of that kind ends (C226)
  nextAt: string | null;
  seed: { sentAt: Date; passed: boolean; majorSpam: number; spam: number } | null; // its newest seed test
  seedRequired: boolean; // gate 1 failed on a spam signal and no seed test passed since (EN463 D3)
};

const day = (d: Date, zone: string, weekday = false) =>
  new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "short", day: "numeric", ...(weekday && { weekday: "long" }) }).format(d);
const time = (d: Date, zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(d).replace(":00", "");
const localDay = (d: Date, zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const count = (n: number) => (n === 1 ? "one" : formatCount(n));
const isWeekend = (d: Date, zone: string) => ["Sat", "Sun"].includes(new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short" }).format(d));
/** The day a step takes effect for sending: the window is open on weekdays only, so a Saturday or Sunday reads as the Monday after. */
export const weekdayOn = (d: Date, zone: string): Date => (isWeekend(d, zone) ? addBusinessDays(d, 1, zone) : d);
/** A seed test runs every 2 weeks at any cap [A] (EN463 D12). */
export const SEED_EVERY_DAYS = 14;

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
  gate: "a pilot gate failed; the gate below says why",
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
  seed: string; // its last seed test, in words
  seedDue: boolean;
  paused: string | null;
  resumable: boolean; // a person may resume it (EN466 P2: never a gate_stop pause)
};

/** Whether a pause of this kind is a person's to resume: every one but gate_stop, which only an owner's Keep lifts (EN466 P2). */
export const canResume = (pausedKind: string | null): boolean => pausedKind !== "gate_stop";

function slowWhy(m: TodayMailbox, zone: string): string {
  const s = m.signals ?? {};
  const halved = `so the cap is halved to ${m.cap} a day until ${day(m.slowedUntil!, zone)}`;
  if (m.slowedReason === "stops") return `${s.stops ?? 0} stop replies or unsubscribes in the last ${Math.min(s.sends ?? 0, 100)} sends, ${halved}. 6 would pause the mailbox.`;
  if (m.slowedReason === "spam_rate") return `Google's spam rate for the domain is ${Number(s.spam_rate ?? 0).toFixed(2)}%, ${halved}. 0.30% or more stops the domain.`;
  return `${s.bounces ?? 0} hard bounces or rejections in the last 50 sends, ${halved}. ${THRESHOLDS.bouncePause} in the last 50 would pause the mailbox.`;
}

/** Its last seed test in words: the day and the verdict, or none yet. */
export function seedWords(seed: TodayMailbox["seed"], zone: string): string {
  if (seed === null) return "No seed test yet";
  const verdict = seed.passed ? (seed.spam > 0 ? `passed, ${seed.spam} in Spam` : "passed") : `not passed, ${seed.spam} in Spam`;
  return `Last seed test ${day(seed.sentAt, zone)}: ${verdict}`;
}

/** A seed test is due: none yet, the newest is over 14 days old or did not pass, or a gate's spam signal asked a new one (any cap). */
export function seedDue(m: TodayMailbox, now: Date): boolean {
  if (m.seedRequired || m.seed === null || !m.seed.passed) return true;
  return now.getTime() - m.seed.sentAt.getTime() > SEED_EVERY_DAYS * DAY_MS;
}

function rampWords(m: TodayMailbox, word: HealthWord, zone: string): { ramp: string | null; stepSeed: boolean } {
  const input = { connectedAt: m.connectedAt, rampCap: m.rampCap, rampAt: m.rampAt };
  const due = nextStepAt(input);
  if (due === null || word === "paused" || word === "broken") return { ramp: null, stepSeed: false };
  const stepSeed = m.seedRequired || seedNeeded(input, m.seed && { sentAt: m.seed.sentAt, passed: m.seed.passed, majorSpam: m.seed.majorSpam }, due) !== null;
  const on = day(weekdayOn(due, zone), zone, true);
  if (m.rampHeld) return { ramp: `The ramp is held at ${m.rampCap} a day: ${HELD_WORDS[m.rampHeld]}.`, stepSeed };
  if (m.rampCap === 0 && word === "warming_up") {
    return {
      ramp: `Real mail by hand to people who know you, no prospecting. Prospecting email starts on ${on} at ${RAMP_STEP} a day${stepSeed ? " once a seed test passes" : ""}.`,
      stepSeed,
    };
  }
  return { ramp: `Goes to ${m.rampCap + RAMP_STEP} a day on ${on} if this week stays clean${stepSeed ? " and a seed test passes first" : ""}.`, stepSeed };
}

/** When held leads end (C226; EN463 D6): 5 business days after each was held, the first on the job's own date. */
export function heldEndWords(m: TodayMailbox, zone: string): string {
  const ends = m.held.map((h) => h.ends).filter((e): e is string => e !== null).sort((a, b) => Date.parse(a) - Date.parse(b));
  return `Held leads end 5 business days after each was held${ends.length ? `; the first on ${day(new Date(ends[0]!), zone, true)}` : ""}.`;
}

export function mailboxView(m: TodayMailbox, now: Date, zone: string): MailboxView {
  const chip = healthChip(m, now);
  const paused = chip.word === "paused";
  const broken = chip.word === "broken";
  const next = paused ? "Nothing until resumed" : broken ? "Held until it is reconnected" : m.nextAt ? `Next ${when(new Date(m.nextAt), now, zone)}` : "Nothing waiting";
  const pausedLine = paused
    ? `${m.pausedAt ? `Paused ${day(m.pausedAt, zone)} at ${time(m.pausedAt, zone)}: ` : "Paused: "}${m.pausedReason!.trim()}${/[.!?]$/.test(m.pausedReason!.trim()) ? "" : "."} ` +
      `${heldEndWords(m, zone)} ${canResume(m.pausedKind) ? "Resume starts the 5 days again." : "An owner keeps or retires the domain below."}`
    : null;
  const ramp = rampWords(m, chip.word, zone);
  return {
    label: chip.label,
    tone: chip.tone,
    used: `${m.sentToday} of ${m.cap} sent`,
    held: m.held.map((h) => `${h.n} · ${h.code === "OB011" && m.pausedReason ? "the mailbox is paused" : reasonText(h.code)}`),
    next,
    why: chip.word === "slowed" && isSlowed(m, now) ? slowWhy(m, zone) : null,
    ramp: ramp.ramp,
    seed: seedWords(m.seed, zone),
    seedDue: chip.word !== "not_connected" && (ramp.stepSeed || seedDue(m, now)),
    paused: pausedLine,
    resumable: paused && canResume(m.pausedKind),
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

/** A gate round; Task R6e-1 (C233): an owner's choice on a failed gate 2 round, its offer phrase and when. */
export type GateRow = {
  result: string; counts: Record<string, unknown>; decided_at: string | null; round?: number; choice?: string | null; choice_phrase?: string | null; chosen_at?: string | null;
};
export type GateCondition = { ok: boolean; name: string; words: string };
/** An address source stopped for bounces (outreach_source_stops, not lifted): by gate 1, or the standing rule (more than 10 of a domain's last 200). */
export type SourceStop = { address_source: string; reason: string; stopped_at: string };
/** A domain gate 1 stopped (awaiting an owner's decision) or an owner retired (sender_domains). */
export type DomainStop = { stoppedAt: string | null; retiredAt: string | null };
/** Said beside each Lift (EN465 N1). */
export const LIFT_ONLY_WHEN = "Lift only after the cause is fixed.";
export const DECISION_DAYS = 14;
const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0));
const SOURCE_WORDS: Record<string, string> = {
  site: "Addresses found on business websites", paid: "Addresses from paid lookups", upload: "Uploaded addresses", unknown: "Addresses with no recorded source",
};

/** An address source in words: "Uploaded addresses". */
export const sourceLabel = (source: string): string => SOURCE_WORDS[source] ?? SOURCE_WORDS.unknown!;

/** An address source's stop, in words: what stopped and why, and that its leads get no email until an owner or admin lifts it. */
export const stopWords = (s: SourceStop, zone: string): string =>
  `${sourceLabel(s.address_source)} stopped on ${day(new Date(s.stopped_at), zone)}: ` +
  `${s.reason === "bounces" ? "more than 10 hard bounces in a domain's last 200 sends" : "gate 1 failed with more than 10 hard bounces from them"}. ` +
  `Their leads stay Ready ("${SOURCE_STOPPED_LINE}") and get no email until an owner or admin lifts the stop; a lead not emailed in 90 days expires as usual.`;

function gate1Conditions(c: Record<string, unknown>): GateCondition[] {
  const bounces = Object.values((c.bounces as Record<string, number> | undefined) ?? {});
  const worst = bounces.length ? Math.max(...bounces) : 0;
  const rate = c.spam_rate === null || c.spam_rate === undefined ? null : num(c.spam_rate);
  return [
    { ok: worst <= 10, name: "Hard bounces", words: `${worst} so far${bounces.length > 1 ? " from one address source" : ""}; fails above 10 of 200` },
    { ok: num(c.spam_replies) === 0, name: "Spam or abuse replies", words: `${num(c.spam_replies)}; fails at 1` },
    { ok: num(c.major_seed_spam) === 0, name: "Gmail and Microsoft seeds", words: num(c.major_seed_spam) === 0 ? "None in Spam" : `${num(c.major_seed_spam)} in Spam` },
    { ok: rate === null || rate < 0.1, name: "Google's spam rate", words: rate === null ? "No number yet; must stay below 0.10%" : `${rate.toFixed(2)}%; must stay below 0.10%` },
  ];
}

const failing = (list: GateCondition[]) => list.filter((x) => !x.ok).map((x) => `${x.name.toLowerCase()}, ${x.words}`).join("; ");
const spamSignal = (c: Record<string, unknown>) => num(c.spam_replies) > 0 || num(c.major_seed_spam) > 0 || (c.spam_rate !== null && c.spam_rate !== undefined && num(c.spam_rate) >= 0.1);

/**
 * Gate 1 from its rounds (EN463 D3; EN465 N2, N3): the current round's progress, its pass, or its failures in words. A first failure holds
 * the ramp, says what its causes did (an address source stopped, a new seed test) and that gate 1 is judged again on the next 200 sends; a
 * second failure stops the domain until an owner decides by the date Health shows (decision: Keep this domain judges gate 1 again, Retire
 * keeps it off for good); after a Keep, the next round runs, and its failure stops the domain again.
 */
export function gate1View(rounds: GateRow[], zone: string, domain: DomainStop = { stoppedAt: null, retiredAt: null }): {
  title: string; chip: string | null; failed: string | null; again: boolean; decision: boolean; conditions: GateCondition[];
} {
  const sorted = [...rounds].sort((a, b) => (a.round ?? 1) - (b.round ?? 1));
  const fails = sorted.filter((g) => g.result === "fail");
  const last: GateRow = sorted[sorted.length - 1] ?? { result: "pending", counts: { sends: 0 }, decided_at: null, round: 1 };
  const stopped = domain.stoppedAt !== null || domain.retiredAt !== null;
  const current: GateRow = last.result === "fail" && !stopped ? { result: "pending", counts: { sends: 0 }, decided_at: null, round: (last.round ?? 1) + 1 } : last;
  const conditions = gate1Conditions(current.counts);
  const on = (g: GateRow) => (g.decided_at ? day(new Date(g.decided_at), zone) : "");
  const title = `${fails.length ? "Gate 1, judged again" : "Gate 1"}: ${formatCount(Math.min(num(current.counts.sends), 200))} of 200 sends`;
  const view = { title, chip: null, failed: null, again: false, decision: false, conditions };
  const passed = sorted.find((g) => g.result === "pass");
  if (passed) return { ...view, chip: `Gate 1 passed ${on(passed)}` };
  if (domain.retiredAt) {
    return { ...view, failed: `An owner retired this domain on ${day(new Date(domain.retiredAt), zone)}, so prospecting email from it is off for good.` };
  }
  if (fails.length === 0) return view;
  const lastFail = fails[fails.length - 1]!;
  const why = failing(gate1Conditions(lastFail.counts));
  const times = fails.length === 2 ? "twice" : `${formatCount(fails.length)} times`;
  if (domain.stoppedAt) {
    const decideBy = day(new Date(Date.parse(domain.stoppedAt) + DECISION_DAYS * DAY_MS), zone, true);
    return {
      ...view, decision: true,
      failed: `Gate 1 failed ${times}, last on ${on(lastFail)}: ${why}. Prospecting email from this domain stopped: each of its mailboxes is paused. ` +
        `An owner decides by ${decideBy}: keep the domain, and gate 1 is judged again on the next 200 sends, or retire it, and prospecting email from it stays off for good.`,
    };
  }
  if (fails.length >= 2) {
    return {
      ...view, again: true,
      failed: `Gate 1 failed ${times}, last on ${on(lastFail)}: ${why}. An owner kept the domain, so gate 1 is judged again on the next 200 sends, ` +
        "2 business days after the 200th; another failure stops prospecting email from it again.",
    };
  }
  const acted = [
    "The ramp holds.",
    ...(gate1Conditions(lastFail.counts)[0]!.ok ? [] : ["An address source above 10 hard bounces of the 200 is stopped (Stopped address sources, above)."]),
    ...(spamSignal(lastFail.counts) ? ["A new seed test is required from each of its mailboxes."] : []),
  ];
  return {
    ...view, again: true,
    failed: `Gate 1 failed on ${on(lastFail)}: ${why}. ${acted.join(" ")} Gate 1 is judged again on the next 200 sends, ` +
      "2 business days after the 200th; a second failure stops prospecting email from this domain.",
  };
}

export function gate2View(g: GateRow, zone: string): {
  title: string; chip: string | null; pending: string | null; failed: string | null; conditions: GateCondition[]; sends: number; size: number;
} {
  const c = g.counts;
  const positive = num(c.positive);
  const booked = num(c.booked);
  const size = num(c.size ?? 1000) || 1000; // Task R6e-1 (C233): 1,000 sends, or 200 in the strength 4 round
  const judged = typeof c.judged_on === "string" ? `; judged on ${day(new Date(c.judged_on), zone)}` : "";
  return {
    title: `Gate 2${(g.round ?? 1) > 1 ? `, round ${g.round}` : ""}: ${formatCount(Math.min(num(c.sends), size))} of ${formatCount(size)} sends`,
    chip: g.result === "pass" && g.decided_at ? `Gate 2 passed ${day(new Date(g.decided_at), zone)}` : null,
    pending: g.result === "pending"
      ? `Gate 2 pending: ${formatCount(num(c.ready))} of ${formatCount(num(c.cohort))} leads ready to judge; ${formatCount(num(c.waiting))} still in their sequence or reply window${judged}.`
      : null,
    failed: g.result === "fail"
      ? `Gate 2 failed: ${positive} positive repl${positive === 1 ? "y" : "ies"} and ${booked} booked call${booked === 1 ? "" : "s"} in ${formatCount(size)} sends (it needs at least 2 and at least 1), ` +
        `judged on all ${formatCount(num(c.cohort))} leads behind ${(g.round ?? 1) > 1 ? "the round's" : "the first"} ${formatCount(size)} sends, once each had finished its sequence and 10 business days had passed. ` +
        "Sending from this domain holds at its cap until an owner chooses what happens next."
      : null,
    conditions: [
      { ok: positive >= 2, name: "Positive replies", words: `${positive} so far, needs at least 2` },
      { ok: booked >= 1, name: "Booked calls", words: `${booked} so far, needs at least 1` },
    ],
    sends: Math.min(num(c.sends), size),
    size,
  };
}

// The library's offers by name (phrases.ts), as an owner's gate 2 choice says them
const OFFER_NAMES: Record<string, string> = {
  offer_answering: "the offer to answer or return every call", offer_booking: "the online booking offer", offer_messages: "the offer of a way to message from the site",
  offer_reviews: "the reviews offer",
};

/** A domain whose prospecting email an owner stopped at gate 2 (EN489: on a failed round or a pending later one), from its retirement. */
export const stoppedWords = (retiredAt: string, zone: string): string =>
  `An owner stopped email on this domain on ${day(new Date(retiredAt), zone)}: prospecting email from it is off for good. Replies are still read.`;

/** An owner's gate 2 choice on a round, in words: what changed and when. */
function choiceWords(g: GateRow, zone: string): string | null {
  const on = g.chosen_at ? day(new Date(g.chosen_at), zone) : "";
  switch (g.choice) {
    case "new_offer": // fix round (EN488 M2, M3): the offer by its name, never its {slots}; every run
      return `An owner changed the offer on ${on}: first emails of every run leave out ${(g.choice_phrase && OFFER_NAMES[g.choice_phrase]) || "this round's offer"}. ` +
        "Gate 2 is judged again on the next 1,000 sends.";
    case "strength_4": // fix round (EN488 M9)
      return `An owner chose strength 4 on ${on}: the next 200 sends from this domain have first emails only to strength 4 leads (a person's call or seen reviews), ` +
        "then gate 2 is judged on those 200.";
    case "stop_email":
      return g.chosen_at ? stoppedWords(g.chosen_at, zone) : null;
    default:
      return null;
  }
}

/**
 * Gate 2 now, from its rounds (newest first or in any order): the current round's view (a choice that opens the next round shows that round,
 * not written yet, at 0 sends); whether it waits for an owner's choice; and the newest choice in words.
 */
export function gate2Now(rounds: GateRow[], zone: string): { view: ReturnType<typeof gate2View> | null; choose: boolean; chose: string | null } {
  const sorted = [...rounds].sort((a, b) => (b.round ?? 1) - (a.round ?? 1));
  const newest = sorted[0];
  if (!newest) return { view: null, choose: false, chose: null };
  const chosen = sorted.find((g) => g.choice);
  const opens = newest.choice === "new_offer" || newest.choice === "strength_4";
  const current: GateRow = opens
    ? { result: "pending", round: (newest.round ?? 1) + 1, counts: { sends: 0, size: newest.choice === "strength_4" ? 200 : 1000, cohort: 0, ready: 0, waiting: 0, positive: 0, booked: 0 }, decided_at: null }
    : newest;
  const view = gate2View(current, zone);
  return {
    view: newest.choice === "stop_email" ? { ...view, failed: null } : view,
    choose: newest.result === "fail" && !newest.choice,
    chose: chosen ? choiceWords(chosen, zone) : null,
  };
}
