// Task R6c-4 (spec "Deliverability plan": thresholds as counts, the self-pause table; Today's sends' health words): healthOf decides from a
// mailbox's signals whether it goes on, slows (half its cap for 7 days) or pauses (a person resumes it), and its health in words; planHealth
// is what the health job writes (cap_today, the ramp, the slow, a pause), never send_gate (EN428 C32).
import { expect, test } from "vitest";
import { healthLabel, healthOf, type HealthRow, type MailboxSignals, planHealth, wordOf } from "@/lib/outreach/deliverability/health";

const DAY = 86_400_000;
const NOW = new Date("2026-10-27T14:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const signals = (over: Partial<MailboxSignals> = {}): MailboxSignals => ({
  connected: true, readable: true, paused: false, slowedUntil: null, connectedAt: ago(90), rampCap: 25, now: NOW,
  sends: 100, bounces: 0, stops: 0, spamReplies: 0, sends150: 100, replies150: 3, seed: { sentAt: ago(3), spam: 0, majorSpam: 0, passed: true },
  spamRate: null, googleWarning: false, dnsFailing: false, ...over,
});

test("healthOf slows at 4 hard bounces of the last 50 and pauses at 6", () => {
  expect(healthOf(signals({ bounces: 3 }))).toMatchObject({ action: "none", word: "healthy" });
  expect(healthOf(signals({ bounces: 4 }))).toEqual({ action: "slow", reason: "bounces", word: "slowed" });
  expect(healthOf(signals({ bounces: 5 })).action).toBe("slow");
  expect(healthOf(signals({ bounces: 6 }))).toEqual({ action: "pause", reason: "bounces", word: "paused" });
});

test("stop replies and unsubscribes: 3 of the window slow, 6 pause", () => {
  expect(healthOf(signals({ stops: 2 })).action).toBe("none");
  expect(healthOf(signals({ stops: 3 }))).toMatchObject({ action: "slow", reason: "stops" });
  expect(healthOf(signals({ stops: 5 })).action).toBe("slow");
  expect(healthOf(signals({ stops: 6 }))).toMatchObject({ action: "pause", reason: "stops" });
});

test("one spam or abuse reply pauses; so do a Google warning, failing records, 2 seeds in Spam, a spam rate of 0.30% or more", () => {
  expect(healthOf(signals({ spamReplies: 1 }))).toMatchObject({ action: "pause", reason: "spam_reply" });
  expect(healthOf(signals({ googleWarning: true }))).toMatchObject({ action: "pause", reason: "google_warning" });
  expect(healthOf(signals({ dnsFailing: true }))).toMatchObject({ action: "pause", reason: "dns" });
  expect(healthOf(signals({ seed: { sentAt: ago(1), spam: 2, majorSpam: 0, passed: false } }))).toMatchObject({ action: "pause", reason: "seeds" });
  expect(healthOf(signals({ seed: { sentAt: ago(1), spam: 1, majorSpam: 1, passed: false } })).action).toBe("none"); // one: the ramp holds
  expect(healthOf(signals({ spamRate: 0.3 }))).toMatchObject({ action: "pause", reason: "spam_rate" });
  expect(healthOf(signals({ spamRate: 0.29 }))).toMatchObject({ action: "slow", reason: "spam_rate" });
  expect(healthOf(signals({ spamRate: 0.1 }))).toMatchObject({ action: "slow", reason: "spam_rate" });
  expect(healthOf(signals({ spamRate: 0.09 })).action).toBe("none");
});

test("a pause outranks a slow, and a Google warning is named first", () => {
  expect(healthOf(signals({ bounces: 4, spamReplies: 1 }))).toMatchObject({ action: "pause", reason: "spam_reply" });
  expect(healthOf(signals({ bounces: 6, googleWarning: true })).reason).toBe("google_warning");
});

test("the health words: warming up, ramping, healthy, slowed, paused, broken", () => {
  const state = { connected: true, readable: true, paused: false, slowed: false, rampCap: 0, connectedAt: ago(8) };
  expect(wordOf(state, NOW)).toBe("warming_up");
  expect(wordOf({ ...state, rampCap: 10, connectedAt: ago(22) }, NOW)).toBe("ramping");
  expect(wordOf({ ...state, rampCap: 0, connectedAt: ago(20) }, NOW)).toBe("ramping"); // past the warm-up, held at 0 a day
  expect(wordOf({ ...state, rampCap: 25, connectedAt: ago(60) }, NOW)).toBe("healthy");
  expect(wordOf({ ...state, slowed: true }, NOW)).toBe("slowed");
  expect(wordOf({ ...state, paused: true, slowed: true }, NOW)).toBe("paused");
  expect(wordOf({ ...state, readable: false, paused: true }, NOW)).toBe("broken");
  expect(wordOf({ ...state, connected: false }, NOW)).toBe("not_connected");
  expect(healthLabel("warming_up", { day: 9, cap: 0, slowedReason: null })).toBe("Warming up, day 9 of 14");
  expect(healthLabel("ramping", { day: 25, cap: 10, slowedReason: null })).toBe("Ramping: 10 a day");
  expect(healthLabel("slowed", { day: 60, cap: 12, slowedReason: "bounces" })).toBe("Slowed: bounces");
  expect(healthLabel("slowed", { day: 60, cap: 12, slowedReason: "stops" })).toBe("Slowed: stop replies");
  expect(healthLabel("paused", { day: 60, cap: 0, slowedReason: null })).toBe("Paused: needs you");
  expect(healthLabel("broken", { day: 60, cap: 0, slowedReason: null })).toBe("Broken: reconnect");
});

// ---------------------------------------------------------------- what the job writes

const row = (over: Partial<HealthRow> = {}): HealthRow => ({
  connectedAt: ago(90), readable: true, paused: false, pausedKind: null, rampCap: 25, rampAt: ago(40), slowedUntil: null, slowedReason: null, gateFailed: false,
  seedRequired: false, signals: { sends: 100, bounces: 0, stops: 0, spam_replies: 0, sends150: 100, replies150: 3, seed: null, spam_rate: null, google_warning: false, dns_failing: false },
  ...over,
});

test("the health job writes cap_today: the ramp's, halved for 7 days when it slows, 0 when it pauses", () => {
  expect(planHealth(row(), NOW)).toMatchObject({ cap_today: 25, slowed_until: null, pause: null });
  const slowed = planHealth(row({ signals: { ...row().signals, bounces: 4 } }), NOW);
  expect(slowed).toMatchObject({ cap_today: 12, slowed_reason: "bounces", slowed_until: new Date(NOW.getTime() + 7 * DAY).toISOString(), pause: null });
  const paused = planHealth(row({ signals: { ...row().signals, bounces: 6 } }), NOW);
  expect(paused).toMatchObject({ cap_today: 0, pause: { kind: "bounces", reason: "6 hard bounces or rejections in the last 50 sends." } });
});

test("a slow already running keeps its end; one that ended is set again only while the signal stays", () => {
  const until = new Date(NOW.getTime() + 3 * DAY);
  expect(planHealth(row({ slowedUntil: until, slowedReason: "stops", signals: { ...row().signals, stops: 4 } }), NOW))
    .toMatchObject({ slowed_until: until.toISOString(), slowed_reason: "stops", cap_today: 12 });
  expect(planHealth(row({ slowedUntil: ago(1), slowedReason: "stops" }), NOW)).toMatchObject({ slowed_until: null, slowed_reason: null, cap_today: 25 });
});

test("the job pauses once, and lifts only a pause of the domain's records once they pass; a person resumes every other", () => {
  expect(planHealth(row({ paused: true, pausedKind: "bounces", signals: { ...row().signals, bounces: 6 } }), NOW)).toMatchObject({ pause: null, clear: false, cap_today: 0 });
  expect(planHealth(row({ paused: true, pausedKind: "dns" }), NOW)).toMatchObject({ pause: null, clear: true, cap_today: 25 });
  expect(planHealth(row({ paused: true, pausedKind: "dns", signals: { ...row().signals, dns_failing: true } }), NOW)).toMatchObject({ clear: false, cap_today: 0 });
  expect(planHealth(row({ paused: true, pausedKind: "spam_reply" }), NOW)).toMatchObject({ clear: false, cap_today: 0 });
});

test("each pause names its reason in words, with no vendor or tool name", () => {
  const words = (s: Partial<HealthRow["signals"]>) => planHealth(row({ signals: { ...row().signals, ...s } }), NOW).pause?.reason;
  expect(words({ stops: 6 })).toBe("6 stop replies or unsubscribes in the last 100 sends.");
  expect(words({ spam_replies: 1 })).toBe("A reply called our email spam.");
  expect(words({ seed: { sent_at: ago(1).toISOString(), spam: 3, major_spam: 2, passed: false } })).toBe("3 seed inboxes put the seed test in Spam.");
  expect(words({ google_warning: true })).toBe("Google sent a warning to an outreach mailbox, so every outreach mailbox is paused and runs send by hand.");
  expect(words({ dns_failing: true })).toBe("The domain's records stopped passing. They are checked again every 6 hours.");
  expect(words({ spam_rate: 0.32 })).toBe("Google's spam rate for the domain is 0.32%, at or above 0.30%.");
});

test("the ramp steps in the job: due, clean and with a passed seed test", () => {
  const m = row({ connectedAt: ago(21), rampCap: 5, rampAt: ago(7), signals: { ...row().signals, seed: { sent_at: ago(2).toISOString(), spam: 0, major_spam: 0, passed: true } } });
  expect(planHealth(m, NOW)).toMatchObject({ ramp_cap: 10, ramp_at: NOW.toISOString(), ramp_held: null, cap_today: 10 });
  expect(planHealth({ ...m, gateFailed: true }, NOW)).toMatchObject({ ramp_cap: 5, ramp_held: "gate", cap_today: 5 });
  expect(planHealth({ ...m, slowedUntil: ago(3), slowedReason: "bounces" }, NOW)).toMatchObject({ ramp_cap: 5, ramp_held: "not_clean" }); // slowed in the last week
  expect(planHealth({ ...m, signals: { ...m.signals, sends150: 150, replies150: 0 } }, NOW)).toMatchObject({ ramp_held: "no_replies" });
  expect(planHealth({ ...m, signals: { ...m.signals, sends150: 150, replies150: 1 } }, NOW)).toMatchObject({ ramp_held: null });
});


// ---------------------------------------------------------------- fix round 1 (Ruling EN463)

test("D1: lifting a records pause hands over at once to a pause the signals call for, so the cap stays 0", () => {
  const plan = planHealth(row({ paused: true, pausedKind: "dns", signals: { ...row().signals, bounces: 6 } }), NOW);
  expect(plan).toMatchObject({ clear: true, cap_today: 0, pause: { kind: "bounces", reason: "6 hard bounces or rejections in the last 50 sends." } });
  // and a slow the signals call for applies in the same run
  expect(planHealth(row({ paused: true, pausedKind: "dns", signals: { ...row().signals, bounces: 4 } }), NOW))
    .toMatchObject({ clear: true, pause: null, cap_today: 12, slowed_reason: "bounces" });
  // a standing pause of another kind is never replaced
  expect(planHealth(row({ paused: true, pausedKind: "stops", signals: { ...row().signals, bounces: 6 } }), NOW)).toMatchObject({ clear: false, pause: null, cap_today: 0 });
});

test("D13: a ramp held at 0 after the warm-up says so, not 'Ramping: 0 a day'", () => {
  expect(healthLabel("ramping", { day: 15, cap: 0, slowedReason: null })).toBe("Ramp held at 0 a day");
  expect(healthLabel("ramping", { day: 25, cap: 5, slowedReason: null })).toBe("Ramping: 5 a day");
});

test("D3: a new seed test a gate's spam signal asked for holds the ramp until one passes", () => {
  const m = row({ connectedAt: ago(21), rampCap: 5, rampAt: ago(7), signals: { ...row().signals, seed: { sent_at: ago(2).toISOString(), spam: 0, major_spam: 0, passed: true } } });
  expect(planHealth({ ...m, seedRequired: true }, NOW)).toMatchObject({ ramp_cap: 5, ramp_held: "seed_spam", cap_today: 5 });
  expect(planHealth(m, NOW)).toMatchObject({ ramp_cap: 10, ramp_held: null });
});
