// Task R6c-4 (lead engine spec rev 8 "Deliverability plan": thresholds as counts and the self-pause table; "Today's sends": health in words;
// EN428 C9, C32): from a mailbox's signals, whether it goes on, slows (half its cap for 7 days) or pauses (a person resumes it), and what the
// health job writes for it (planHealth: cap_today, the ramp, the slow, a pause). The job never touches send_gate: R6c-3's gate reads cap_today
// and paused_reason. The signals come from the database (outreach_health_read): a bounce is recorded on its send (bounce_code *_BOUNCED for
// a hard one; fix round 1, Ruling EN463 D2), which stays a send, so a send refused for Gmail's daily limit or a rate limit is never one; stops
// are stop replies plus unsubscribes (C226), one per person.
import { capFor, type RampHeld, rampStep } from "./ramp";

const DAY_MS = 86_400_000;
/** The spec's thresholds as counts [A] (recalibrated at gate 1). Windows: the last 50 sends for bounces, the last 100 for stops. */
export const THRESHOLDS = {
  bounceSlow: 4,
  bouncePause: 6,
  stopSlow: 3,
  stopPause: 6,
  spamReplyPause: 1,
  seedSpamPause: 2,
  spamRateSlow: 0.1, // Google's own lines, in percent
  spamRateStop: 0.3,
  slowDays: 7,
  noRepliesSends: 150,
} as const;

export type HealthWord = "not_connected" | "warming_up" | "ramping" | "healthy" | "slowed" | "paused" | "broken";
export type PauseKind = "bounces" | "stops" | "spam_reply" | "seeds" | "google_warning" | "dns" | "spam_rate";
export type SlowReason = "bounces" | "stops" | "spam_rate";

export type MailboxSignals = {
  connected: boolean;
  readable: boolean;
  paused: boolean;
  slowedUntil: Date | null;
  connectedAt: Date | null;
  rampCap: number;
  now: Date;
  sends: number;
  bounces: number; // hard bounces and rejections (5.7.x) in the last 50 sends
  stops: number; // stop replies and unsubscribes in the last 100 sends, one per person
  spamReplies: number;
  sends150: number;
  replies150: number; // replies of any kind since the oldest of the last 150 sends
  seed: { sentAt: Date; spam: number; majorSpam: number; passed: boolean } | null; // the newest seed test
  spamRate: number | null; // Google's spam rate for the domain, the newest week (percent)
  googleWarning: boolean;
  dnsFailing: boolean;
};

type Decision = { action: "none" | "slow" | "pause"; reason: PauseKind | SlowReason | null };

function decide(s: MailboxSignals): Decision {
  const t = THRESHOLDS;
  const rate = s.spamRate ?? 0;
  const pause: [boolean, PauseKind][] = [
    [s.googleWarning, "google_warning"],
    [s.dnsFailing, "dns"],
    [s.spamReplies >= t.spamReplyPause, "spam_reply"],
    [s.bounces >= t.bouncePause, "bounces"],
    [s.stops >= t.stopPause, "stops"],
    [(s.seed?.spam ?? 0) >= t.seedSpamPause, "seeds"],
    [rate >= t.spamRateStop, "spam_rate"],
  ];
  const paused = pause.find(([hit]) => hit);
  if (paused) return { action: "pause", reason: paused[1] };
  const slow: [boolean, SlowReason][] = [
    [s.bounces >= t.bounceSlow, "bounces"],
    [s.stops >= t.stopSlow, "stops"],
    [rate >= t.spamRateSlow, "spam_rate"],
  ];
  const slowed = slow.find(([hit]) => hit);
  return slowed ? { action: "slow", reason: slowed[1] } : { action: "none", reason: null };
}

export type HealthState = { connected: boolean; readable: boolean; paused: boolean; slowed: boolean; rampCap: number; connectedAt: Date | null };

/** The mailbox's health word: broken (we cannot read it) before paused, then slowed; warming up in its first 14 days at 0; ramping below 25. */
export function wordOf(m: HealthState, now: Date): HealthWord {
  if (!m.connected) return "not_connected";
  if (!m.readable) return "broken";
  if (m.paused) return "paused";
  if (m.slowed) return "slowed";
  if (m.rampCap === 0 && m.connectedAt !== null && now.getTime() - m.connectedAt.getTime() < 14 * DAY_MS) return "warming_up";
  return m.rampCap < 25 ? "ramping" : "healthy";
}

/** healthOf: the action the signals call for, its reason, and the mailbox's health word once it is taken. */
export function healthOf(s: MailboxSignals): { word: HealthWord; action: "none" | "slow" | "pause"; reason: PauseKind | SlowReason | null } {
  const d = decide(s);
  const slowed = d.action === "slow" || (s.slowedUntil !== null && s.slowedUntil > s.now);
  const word = wordOf({ connected: s.connected, readable: s.readable, paused: s.paused || d.action === "pause", slowed, rampCap: s.rampCap, connectedAt: s.connectedAt }, s.now);
  return { word, action: d.action, reason: d.reason };
}

const SLOW_WORDS: Record<SlowReason, string> = { bounces: "bounces", stops: "stop replies", spam_rate: "spam rate" };
/** The health word as Sending today and Settings → Sending show it. */
export function healthLabel(word: HealthWord, at: { day: number; cap: number; slowedReason: SlowReason | null }): string {
  switch (word) {
    case "not_connected": return "Not connected yet";
    case "warming_up": return `Warming up, day ${at.day} of 14`;
    case "ramping": return at.cap === 0 ? "Ramp held at 0 a day" : `Ramping: ${at.cap} a day`; // EN463 D13: past the warm-up, held at 0
    case "healthy": return "Healthy";
    case "slowed": return `Slowed: ${at.slowedReason ? SLOW_WORDS[at.slowedReason] : "signals"}`;
    case "paused": return "Paused: needs you";
    case "broken": return "Broken: reconnect";
  }
}

/** A pause's reason in words (sender_mailboxes.paused_reason; the gate's OB011 and Sending today show it). No vendor or tool names. */
export function pauseWords(kind: PauseKind, s: MailboxSignals): string {
  switch (kind) {
    case "bounces": return `${s.bounces} hard bounces or rejections in the last 50 sends.`; // fix round 2 (EN470 Z9)
    case "stops": return `${s.stops} stop replies or unsubscribes in the last ${Math.min(s.sends, 100)} sends.`;
    case "spam_reply": return "A reply called our email spam.";
    case "seeds": return `${s.seed?.spam ?? 0} seed inboxes put the seed test in Spam.`;
    case "google_warning": return "Google sent a warning to an outreach mailbox, so every outreach mailbox is paused and runs send by hand.";
    case "dns": return "The domain's records stopped passing. They are checked again every 6 hours.";
    case "spam_rate": return `Google's spam rate for the domain is ${(s.spamRate ?? 0).toFixed(2)}%, at or above 0.30%.`;
  }
}

// ---------------------------------------------------------------- what the job writes

/** The signals as the database reads them (private.mailbox_signals). */
export type RawSignals = {
  sends: number;
  bounces: number;
  stops: number;
  spam_replies: number;
  sends150: number;
  replies150: number;
  seed: { sent_at: string; spam: number; major_spam: number; passed: boolean } | null;
  spam_rate: number | null;
  google_warning: boolean;
  dns_failing: boolean;
};
export type HealthRow = {
  connectedAt: Date | null;
  readable: boolean;
  paused: boolean;
  pausedKind: string | null;
  rampCap: number;
  rampAt: Date | null;
  slowedUntil: Date | null;
  slowedReason: SlowReason | null;
  gateFailed: boolean;
  seedRequired: boolean; // gate 1 failed on a spam signal and no seed test passed since (EN463 D3)
  signals: RawSignals;
};
export type HealthPlan = {
  cap_today: number;
  ramp_cap: number;
  ramp_at: string | null;
  ramp_held: RampHeld | null;
  slowed_until: string | null;
  slowed_reason: SlowReason | null;
  pause: { kind: PauseKind; reason: string } | null;
  clear: boolean;
  signals: RawSignals;
};

const iso = (d: Date | null) => (d === null ? null : d.toISOString());

/**
 * What the health job writes for one connected mailbox now: a pause the signals call for (once; a standing pause keeps its reason), the lift
 * of a records pause once they pass (every other pause needs a person; fix round 1, Ruling EN463 D1: a lift hands over at once to a pause the
 * signals call for, so the cap stays 0), a slow of 7 days (one running keeps its end), the ramp's step, and cap_today from them.
 */
export function planHealth(m: HealthRow, now: Date): HealthPlan {
  const r = m.signals;
  const s: MailboxSignals = {
    connected: true, readable: m.readable, paused: m.paused, slowedUntil: m.slowedUntil, connectedAt: m.connectedAt, rampCap: m.rampCap, now,
    sends: r.sends, bounces: r.bounces, stops: r.stops, spamReplies: r.spam_replies, sends150: r.sends150, replies150: r.replies150,
    seed: r.seed && { sentAt: new Date(r.seed.sent_at), spam: r.seed.spam, majorSpam: r.seed.major_spam, passed: r.seed.passed },
    spamRate: r.spam_rate === null ? null : Number(r.spam_rate), googleWarning: r.google_warning, dnsFailing: r.dns_failing,
  };
  const d = decide(s);
  const clear = m.paused && m.pausedKind === "dns" && !s.dnsFailing;
  const pause = d.action === "pause" && (!m.paused || clear) ? { kind: d.reason as PauseKind, reason: pauseWords(d.reason as PauseKind, s) } : null;
  const paused = (m.paused && !clear) || pause !== null;
  const running = m.slowedUntil !== null && m.slowedUntil > now;
  let slowedUntil = running ? m.slowedUntil : null;
  let slowedReason = running ? m.slowedReason : null;
  if (d.action === "slow" && !running) {
    slowedUntil = new Date(now.getTime() + THRESHOLDS.slowDays * DAY_MS);
    slowedReason = d.reason as SlowReason;
  }
  // a clean previous week: nothing calls for a slow or a pause now, and no slow ran in the last 7 days
  const clean = d.action === "none" && !(m.slowedUntil !== null && m.slowedUntil.getTime() > now.getTime() - THRESHOLDS.slowDays * DAY_MS);
  const ramp = rampStep({ connectedAt: m.connectedAt, rampCap: m.rampCap, rampAt: m.rampAt }, now, {
    clean, gateFailed: m.gateFailed, seedRequired: m.seedRequired, noReplies: s.sends150 >= THRESHOLDS.noRepliesSends && s.replies150 === 0,
    seed: s.seed && { sentAt: s.seed.sentAt, passed: s.seed.passed, majorSpam: s.seed.majorSpam },
  });
  const cap = capFor({ connectedAt: m.connectedAt, readable: m.readable, pausedReason: paused ? "paused" : null, rampCap: ramp.rampCap, slowedUntil }, now);
  return {
    cap_today: cap, ramp_cap: ramp.rampCap, ramp_at: iso(ramp.rampAt), ramp_held: ramp.held, slowed_until: iso(slowedUntil), slowed_reason: slowedReason,
    pause, clear, signals: r,
  };
}
