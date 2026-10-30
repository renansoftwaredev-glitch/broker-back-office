// Task R6c-4 (spec "Today's sends"; mocks todays-sends, settings-sending): Sending today's words, from the mailboxes, today's sends and the gates.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { GATE2_CHOICES, roundWaitWords } from "@/lib/outreach/deliverability/gates";
import {
  accountLine, canResume, gate1View, gate2Now, gate2View, heldEndWords, mailboxView, stoppedWords, stopWords, type TodayMailbox,
} from "@/lib/outreach/deliverability/today";

// EN489: a domain whose email an owner stopped (on a failed round, or a pending later one) says so from its retirement
test("stopped email in words, from the day the domain was retired", () => {
  expect(stoppedWords("2027-01-15T15:00:00Z", "America/New_York")).toBe("An owner stopped email on this domain on Jan 15: prospecting email from it is off for good. Replies are still read.");
});

// Task R6e-1 fix round 2 (EN489): a later round still pending says what it waits for
test("a pending later round says what it waits for and how many leads are ready", () => {
  expect(roundWaitWords("strength_4", 3)).toBe("This round waits for strength 4 leads: 3 ready. A person's call or seen reviews makes one.");
  expect(roundWaitWords("strength_4", 1)).toBe("This round waits for strength 4 leads: 1 ready. A person's call or seen reviews makes one.");
  expect(roundWaitWords("new_offer", 0)).toBe("This round waits for first emails written without the old offer: 0 leads ready. Each one approved and sent counts.");
  expect(roundWaitWords("new_offer", 1)).toBe("This round waits for first emails written without the old offer: 1 lead ready. Each one approved and sent counts.");
});

// Task R6f-2 (carry C262): the Health line for a round with no first email in 10 business days says the same wait words, written in SQL.
// R6f-3 (M3): short fixed words (always within Health's 220 characters), the wait words in what to do; health_check's newest body
test("the stalled round's Health line says the round's wait words, as roundWaitWords says them", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261030180200_health_privacy.sql"), "utf8").replace(/\r\n/g, "\n");
  const quoted = (words: string) => words.replace(/'/g, "''");
  expect(sql).toContain(quoted(roundWaitWords("strength_4", 7).replace("7 ready", "%s ready")));
  expect(sql).toContain(quoted(roundWaitWords("new_offer", 7).replace("7 leads ready", "%s lead%s ready")));
  expect(sql).toContain("format('Gate 2 on %s: no first email in 10 business days.', left(x.domain, 100))");
});

const ZONE = "America/New_York";
const DAY = 86_400_000;
const NOW = new Date("2026-12-15T15:00:00Z"); // Tuesday, Dec 15, 10:00 in New York
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const mailbox = (over: Partial<TodayMailbox> = {}): TodayMailbox => ({
  id: 1, domainId: 1, address: "jordan@trifectateam.example", name: "Jordan Hale", connected: true, readable: true, pausedReason: null, pausedAt: null,
  cap: 25, rampCap: 25, rampAt: ago(60), rampHeld: null, connectedAt: ago(90), slowedUntil: null, slowedReason: null,
  signals: { sends: 400, bounces: 0, stops: 0 }, sentToday: 21, room: 4, held: [], nextAt: null, seed: null, seedRequired: false, pausedKind: null, ...over,
});

test("the account's line: sent today, the room under the three caps, the slowed and paused mailboxes, the window", () => {
  const boxes = [
    mailbox({ id: 1, sentToday: 21 }), mailbox({ id: 2, sentToday: 22 }),
    mailbox({ id: 3, domainId: 2, cap: 12, sentToday: 12, slowedUntil: new Date(NOW.getTime() + 6 * DAY), slowedReason: "bounces" }),
    mailbox({ id: 4, domainId: 2, cap: 0, sentToday: 0, pausedReason: "A reply called our email spam.", pausedAt: ago(1) }),
  ];
  expect(accountLine(boxes, NOW, ZONE)).toBe(
    "55 sent for the account today, Tuesday, Dec 15, with room for 7 (cap 100; one mailbox slowed, one paused). Window: 9 am to 5 pm in each lead's time zone.",
  );
  expect(accountLine([mailbox({ sentToday: 0, cap: 5, rampCap: 5 })], NOW, ZONE)).toBe(
    "0 sent for the account today, Tuesday, Dec 15, with room for 5 (cap 100). Window: 9 am to 5 pm in each lead's time zone.",
  );
  // the account's 100: four domains of two mailboxes, each sent 12 of 25 (each domain's room 26, 104 in all), the account 96 already
  const many = [1, 2, 3, 4].flatMap((d) => [mailbox({ id: d * 10, domainId: d, sentToday: 12 }), mailbox({ id: d * 10 + 1, domainId: d, sentToday: 12 })]);
  expect(accountLine(many, NOW, ZONE)).toContain("96 sent for the account today, Tuesday, Dec 15, with room for 4 (cap 100).");
  // a domain's 50: two mailboxes with room 25 each, the domain sent 30 already
  expect(accountLine([mailbox({ id: 1, sentToday: 15 }), mailbox({ id: 2, sentToday: 15 }), mailbox({ id: 5, sentToday: 0 })], NOW, ZONE)).toContain("with room for 20 (");
});

test("a healthy mailbox, a ramping one with its next step, a slowed one with its counts", () => {
  expect(mailboxView(mailbox(), NOW, ZONE)).toMatchObject({ label: "Healthy", tone: "success", used: "21 of 25 sent", why: null, ramp: null });
  const ramping = mailboxView(mailbox({ rampCap: 10, cap: 10, rampAt: ago(3), connectedAt: ago(24), sentToday: 6 }), NOW, ZONE);
  expect(ramping).toMatchObject({ label: "Ramping: 10 a day", used: "6 of 10 sent", seedDue: true }); // past 10: a seed test since the last step
  expect(ramping.ramp).toBe("Goes to 15 a day on Monday, Dec 21 if this week stays clean and a seed test passes first."); // EN463 D13: due Saturday, sends Monday
  const slowed = mailboxView(mailbox({ cap: 12, sentToday: 12, slowedUntil: new Date("2026-12-21T15:00:00Z"), slowedReason: "bounces", signals: { sends: 400, bounces: 4, stops: 0 } }), NOW, ZONE);
  expect(slowed).toMatchObject({ label: "Slowed: bounces", tone: "warning", used: "12 of 12 sent" });
  expect(slowed.why).toBe("4 hard bounces or rejections in the last 50 sends, so the cap is halved to 12 a day until Dec 21. 6 in the last 50 would pause the mailbox.");
});

test("warming up, a held ramp, a paused mailbox with when its leads end, a broken one", () => {
  const warming = mailboxView(mailbox({ rampCap: 0, cap: 0, rampAt: null, connectedAt: ago(8), sentToday: 0 }), NOW, ZONE);
  expect(warming).toMatchObject({ label: "Warming up, day 9 of 14", tone: "info", seedDue: true });
  expect(warming.ramp).toBe("Real mail by hand to people who know you, no prospecting. Prospecting email starts on Monday, Dec 21 at 5 a day once a seed test passes.");
  const held = mailboxView(mailbox({ rampCap: 10, cap: 10, rampAt: ago(9), rampHeld: "seed_spam" }), NOW, ZONE);
  expect(held.ramp).toBe("The ramp is held at 10 a day: a Gmail or Microsoft seed landed in Spam. A new seed test is due.");
  const paused = mailboxView(mailbox({ cap: 0, sentToday: 0, pausedReason: "A reply called our email spam.", pausedAt: new Date("2026-12-14T20:12:00Z") }), NOW, ZONE);
  expect(paused).toMatchObject({ label: "Paused: needs you", tone: "danger", used: "0 of 0 sent", next: "Nothing until resumed" });
  expect(paused.paused).toBe("Paused Dec 14 at 3:12 PM: A reply called our email spam. Held leads end 5 business days after each was held. Resume starts the 5 days again.");
  expect(mailboxView(mailbox({ readable: false, cap: 0 }), NOW, ZONE)).toMatchObject({ label: "Broken: reconnect", next: "Held until it is reconnected" });
});

test("the held leads in words and the next try", () => {
  const v = mailboxView(mailbox({ held: [{ code: "OUTREACH_CAP", n: 3, until: "2026-12-16T05:00:00Z", ends: null }], nextAt: "2026-12-16T14:00:00Z" }), NOW, ZONE);
  expect(v.held).toEqual(["3 · the mailbox, its domain or the account reached today's cap (25, 50, 100)"]);
  expect(v.next).toBe("Next tomorrow, 9 AM");
  expect(mailboxView(mailbox({ nextAt: "2026-12-15T18:48:00Z" }), NOW, ZONE).next).toBe("Next 1:48 PM");
});

test("gate 1 in progress, passed or failed; gate 2 pending with its waiting count, passed or failed", () => {
  const g1 = gate1View([{ result: "pending", counts: { sends: 143, bounces: { site: 3 }, spam_replies: 0, spam_rate: null, major_seed_spam: 0 }, decided_at: null }], ZONE);
  expect(g1).toMatchObject({ title: "Gate 1: 143 of 200 sends", chip: null });
  expect(g1.conditions).toEqual([
    { ok: true, name: "Hard bounces", words: "3 so far; fails above 10 of 200" },
    { ok: true, name: "Spam or abuse replies", words: "0; fails at 1" },
    { ok: true, name: "Gmail and Microsoft seeds", words: "None in Spam" },
    { ok: true, name: "Google's spam rate", words: "No number yet; must stay below 0.10%" },
  ]);
  expect(gate1View([{ result: "pass", counts: { sends: 200 }, decided_at: "2026-11-24T12:00:00Z" }], ZONE).chip).toBe("Gate 1 passed Nov 24");
  expect(gate1View([{ result: "fail", counts: { sends: 200, bounces: { paid: 11 } }, decided_at: "2026-11-24T12:00:00Z" }], ZONE).failed).toContain("Gate 1 failed");

  const g2 = gate2View({ result: "pending", counts: { sends: 1000, cohort: 357, ready: 287, waiting: 70, positive: 9, booked: 5, judged_on: null }, decided_at: null }, ZONE);
  expect(g2.title).toBe("Gate 2: 1,000 of 1,000 sends");
  expect(g2.pending).toBe("Gate 2 pending: 287 of 357 leads ready to judge; 70 still in their sequence or reply window.");
  expect(g2.conditions).toEqual([
    { ok: true, name: "Positive replies", words: "9 so far, needs at least 2" },
    { ok: true, name: "Booked calls", words: "5 so far, needs at least 1" },
  ]);
  expect(gate2View({ result: "pending", counts: { sends: 1000, cohort: 357, ready: 287, waiting: 70, positive: 9, booked: 5, judged_on: "2027-01-14T15:00:00Z" }, decided_at: null }, ZONE).pending)
    .toBe("Gate 2 pending: 287 of 357 leads ready to judge; 70 still in their sequence or reply window; judged on Jan 14.");
  const failed = gate2View({ result: "fail", counts: { sends: 1000, cohort: 357, ready: 357, waiting: 0, positive: 1, booked: 0, judged_on: null }, decided_at: "2027-01-14T12:00:00Z" }, ZONE);
  expect(failed.failed).toBe(
    "Gate 2 failed: 1 positive reply and 0 booked calls in 1,000 sends (it needs at least 2 and at least 1), judged on all 357 leads behind the first 1,000 sends, once each had finished its sequence and 10 business days had passed. Sending from this domain holds at its cap until an owner chooses what happens next.",
  );
});

// Task R6e-1 (carry C233): gate 2's owner choice, and the round it opens
test("gate 2: a failed round waits for an owner's choice; a new offer or strength 4 opens the next round; stop email ends it", () => {
  const fail = (round: number, choice: Record<string, unknown> = {}) =>
    ({ result: "fail", round, counts: { sends: round === 1 ? 1000 : 200, size: round === 1 ? 1000 : 200, cohort: 30, ready: 30, waiting: 0, positive: 1, booked: 0 }, decided_at: "2027-01-14T12:00:00Z", ...choice });
  expect(GATE2_CHOICES.map((c) => c.value)).toEqual(["new_offer", "strength_4", "stop_email"]);
  expect(GATE2_CHOICES.map((c) => c.label)).toEqual(["Change the offer and send another 1,000", "Strength 4 for the next 200 sends", "Stop email on this domain"]);
  expect(GATE2_CHOICES[0].detail).toContain("First emails of every run leave out"); // EN488 M3
  expect(GATE2_CHOICES[0].detail).toContain("go back for a new draft"); // EN488 I1
  expect(GATE2_CHOICES[1].detail).toContain("strength 4 leads (a person's call or seen reviews)"); // EN488 M9
  expect(GATE2_CHOICES[2].confirm).toBe("Stop email on this domain for good? Prospecting email from it stays off, and this cannot be undone."); // EN488 M1
  const waiting = gate2Now([fail(1)], ZONE);
  expect(waiting).toMatchObject({ choose: true, chose: null });
  expect(waiting.view?.failed).toContain("until an owner chooses what happens next");
  const offer = gate2Now([fail(1, { choice: "new_offer", choice_phrase: "offer_booking", chosen_at: "2027-01-15T15:00:00Z" })], ZONE);
  expect(offer.choose).toBe(false);
  expect(offer.view).toMatchObject({ title: "Gate 2, round 2: 0 of 1,000 sends", failed: null });
  // EN488 M2, M3: the offer by its name (never a raw {slot}), with its period; every run
  expect(offer.chose).toBe("An owner changed the offer on Jan 15: first emails of every run leave out the online booking offer. Gate 2 is judged again on the next 1,000 sends.");
  const answering = gate2Now([fail(1, { choice: "new_offer", choice_phrase: "offer_answering", chosen_at: "2027-01-15T15:00:00Z" })], ZONE).chose;
  expect(answering).toBe("An owner changed the offer on Jan 15: first emails of every run leave out the offer to answer or return every call. Gate 2 is judged again on the next 1,000 sends.");
  expect(answering).not.toContain("{");
  const pending = { result: "pending", round: 3, counts: { sends: 120, size: 200, cohort: 40, ready: 0, waiting: 40, positive: 0, booked: 0 }, decided_at: null };
  const strength = gate2Now([pending, fail(2, { choice: "strength_4", chosen_at: "2027-03-01T15:00:00Z" }), fail(1, { choice: "new_offer", choice_phrase: "offer_booking", chosen_at: "2027-01-15T15:00:00Z" })], ZONE);
  expect(strength.view?.title).toBe("Gate 2, round 3: 120 of 200 sends");
  expect(strength.chose).toBe("An owner chose strength 4 on Mar 1: the next 200 sends from this domain have first emails only to strength 4 leads (a person's call or seen reviews), then gate 2 is judged on those 200.");
  expect(strength.choose).toBe(false);
  // the strength 4 round before the gates job writes it: 0 of its 200
  expect(gate2Now([fail(2, { choice: "strength_4", chosen_at: "2027-03-01T15:00:00Z" })], ZONE).view?.title).toBe("Gate 2, round 3: 0 of 200 sends");
  const stopped = gate2Now([fail(1, { choice: "stop_email", chosen_at: "2027-01-15T15:00:00Z" })], ZONE);
  expect(stopped).toMatchObject({ choose: false, chose: "An owner stopped email on this domain on Jan 15: prospecting email from it is off for good. Replies are still read." });
  expect(stopped.view?.failed).toBeNull(); // the choice's words replace the failure
  expect(gate2Now([], ZONE)).toEqual({ view: null, choose: false, chose: null });
});

// ---------------------------------------------------------------- fix round 1 (Ruling EN463)

test("D12: each mailbox's last seed test in words, and a seed test due every 14 days at any cap", () => {
  const at25 = (seed: TodayMailbox["seed"], over: Partial<TodayMailbox> = {}) => mailboxView(mailbox({ seed, ...over }), NOW, ZONE);
  expect(at25(null)).toMatchObject({ seed: "No seed test yet", seedDue: true });
  expect(at25({ sentAt: ago(10), passed: true, majorSpam: 0, spam: 0 })).toMatchObject({ seed: "Last seed test Dec 5: passed", seedDue: false });
  expect(at25({ sentAt: ago(10), passed: true, majorSpam: 0, spam: 1 })).toMatchObject({ seed: "Last seed test Dec 5: passed, 1 in Spam", seedDue: false });
  expect(at25({ sentAt: ago(15), passed: true, majorSpam: 0, spam: 0 })).toMatchObject({ seedDue: true }); // over 14 days, at the top of the ramp
  expect(at25({ sentAt: ago(2), passed: false, majorSpam: 1, spam: 1 })).toMatchObject({ seed: "Last seed test Dec 13: not passed, 1 in Spam", seedDue: true });
  // D3: a gate's spam signal asks a new seed test, even after a recent pass
  expect(at25({ sentAt: ago(2), passed: true, majorSpam: 0, spam: 0 }, { seedRequired: true })).toMatchObject({ seedDue: true });
});

test("D6: held leads end on the job's own date, the earliest first", () => {
  const box = mailbox({ held: [{ code: "OB011", n: 2, until: null, ends: "2026-12-21T15:00:00Z" }, { code: "OUTREACH_WINDOW", n: 1, until: null, ends: "2026-12-18T15:00:00Z" }] });
  expect(heldEndWords(box, ZONE)).toBe("Held leads end 5 business days after each was held; the first on Friday, Dec 18.");
  const paused = mailboxView({ ...box, cap: 0, pausedReason: "A reply called our email spam.", pausedAt: ago(1) }, NOW, ZONE);
  expect(paused.paused).toContain("Held leads end 5 business days after each was held; the first on Friday, Dec 18. Resume starts the 5 days again.");
});

test("D3: gate 1's first failure says what its causes did and that it is judged again; the second stops the domain with a decision date", () => {
  const fail1 = { result: "fail", round: 1, counts: { sends: 200, bounces: { paid: 12, site: 2 }, spam_replies: 1, spam_rate: null, major_seed_spam: 0 }, decided_at: "2026-11-24T12:00:00Z" };
  const once = gate1View([fail1], ZONE);
  expect(once).toMatchObject({ title: "Gate 1, judged again: 0 of 200 sends", again: true, decision: false, chip: null });
  expect(once.failed).toBe(
    "Gate 1 failed on Nov 24: hard bounces, 12 so far from one address source; fails above 10 of 200; spam or abuse replies, 1; fails at 1. The ramp holds. " +
      "An address source above 10 hard bounces of the 200 is stopped (Stopped address sources, above). " +
      "A new seed test is required from each of its mailboxes. Gate 1 is judged again on the next 200 sends, 2 business days after the 200th; " +
      "a second failure stops prospecting email from this domain.",
  );
  const round2 = { result: "pending", round: 2, counts: { sends: 57, bounces: {}, spam_replies: 0, spam_rate: null, major_seed_spam: 0 }, decided_at: null };
  expect(gate1View([round2, fail1], ZONE)).toMatchObject({ title: "Gate 1, judged again: 57 of 200 sends", again: true });
  // EN465 N2, N3: the second failure stops the domain until an owner decides, by the date the domain's stop gives
  const fail2 = { ...round2, result: "fail", counts: { sends: 200, bounces: { site: 11 } }, decided_at: "2026-12-14T12:00:00Z" };
  const twice = gate1View([fail1, fail2], ZONE, { stoppedAt: "2026-12-14T12:00:00Z", retiredAt: null });
  expect(twice).toMatchObject({ again: false, decision: true, chip: null });
  expect(twice.failed).toBe(
    "Gate 1 failed twice, last on Dec 14: hard bounces, 11 so far; fails above 10 of 200. Prospecting email from this domain stopped: each of its mailboxes is paused. " +
      "An owner decides by Monday, Dec 28: keep the domain, and gate 1 is judged again on the next 200 sends, or retire it, and prospecting email from it stays off for good.",
  );
  expect(twice.failed).not.toContain("Renan");
  // kept: the next round runs
  const kept = gate1View([fail1, fail2], ZONE);
  expect(kept).toMatchObject({ title: "Gate 1, judged again: 0 of 200 sends", again: true, decision: false });
  expect(kept.failed).toBe(
    "Gate 1 failed twice, last on Dec 14: hard bounces, 11 so far; fails above 10 of 200. An owner kept the domain, so gate 1 is judged again on the next 200 sends, " +
      "2 business days after the 200th; another failure stops prospecting email from it again.",
  );
  const fail3 = { ...fail2, round: 3, decided_at: "2027-01-11T12:00:00Z" };
  expect(gate1View([fail1, fail2, fail3], ZONE, { stoppedAt: "2027-01-11T12:00:00Z", retiredAt: null }).failed)
    .toContain("Gate 1 failed 3 times, last on Jan 11: hard bounces, 11 so far; fails above 10 of 200. Prospecting email from this domain stopped");
  expect(gate1View([fail1, fail2], ZONE, { stoppedAt: "2026-12-14T12:00:00Z", retiredAt: "2026-12-16T15:00:00Z" })).toMatchObject({
    decision: false, failed: "An owner retired this domain on Dec 16, so prospecting email from it is off for good.",
  });
  expect(gate1View([fail1, fail2, { ...round2, round: 3, result: "pass", decided_at: "2027-01-11T12:00:00Z" }], ZONE).chip).toBe("Gate 1 passed Jan 11");
  // EN465 N1, N4: a stopped source in words, once for the account
  expect(stopWords({ address_source: "upload", reason: "bounces", stopped_at: "2026-12-14T12:00:00Z" }, ZONE)).toBe(
    "Uploaded addresses stopped on Dec 14: more than 10 hard bounces in a domain's last 200 sends. Their leads stay Ready (\"Its address source is stopped\") and get " +
      "no email until an owner or admin lifts the stop; a lead not emailed in 90 days expires as usual.",
  );
  expect(stopWords({ address_source: "paid", reason: "gate_1", stopped_at: "2026-11-24T12:00:00Z" }, ZONE)).toContain(
    "Addresses from paid lookups stopped on Nov 24: gate 1 failed with more than 10 hard bounces from them.",
  );
});

// ---------------------------------------------------------------- fix round 3 (Ruling EN466)

test("P2: a gate_stop pause offers no Resume and does not say Resume restarts the 5 days; another pause does", () => {
  const stoppedBox = mailbox({ cap: 0, sentToday: 0, pausedKind: "gate_stop", pausedAt: ago(1),
    pausedReason: "Gate 1 failed twice, so prospecting email from this domain stopped until an owner keeps or retires it." });
  const stopped = mailboxView(stoppedBox, NOW, ZONE);
  expect(stopped).toMatchObject({ label: "Paused: needs you", resumable: false });
  expect(stopped.paused).not.toContain("Resume");
  expect(stopped.paused).toContain("Held leads end 5 business days after each was held. An owner keeps or retires the domain below.");
  const spam = mailboxView(mailbox({ cap: 0, sentToday: 0, pausedKind: "spam_reply", pausedReason: "A reply called our email spam.", pausedAt: ago(1) }), NOW, ZONE);
  expect(spam).toMatchObject({ resumable: true });
  expect(spam.paused).toContain("Resume starts the 5 days again.");
  expect(canResume("gate_stop")).toBe(false);
  expect(canResume("bounces")).toBe(true);
});
