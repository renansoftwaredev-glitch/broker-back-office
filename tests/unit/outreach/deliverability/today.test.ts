// Task R6c-4 (spec "Today's sends"; mocks todays-sends, settings-sending): Sending today's words, from the mailboxes, today's sends and the gates.
import { expect, test } from "vitest";
import { accountLine, gate1View, gate2View, mailboxView, type TodayMailbox } from "@/lib/outreach/deliverability/today";

const ZONE = "America/New_York";
const DAY = 86_400_000;
const NOW = new Date("2026-12-15T15:00:00Z"); // Tuesday, Dec 15, 10:00 in New York
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const mailbox = (over: Partial<TodayMailbox> = {}): TodayMailbox => ({
  id: 1, domainId: 1, address: "jordan@trifectateam.example", name: "Jordan Hale", connected: true, readable: true, pausedReason: null, pausedAt: null,
  cap: 25, rampCap: 25, rampAt: ago(60), rampHeld: null, connectedAt: ago(90), slowedUntil: null, slowedReason: null,
  signals: { sends: 400, bounces: 0, stops: 0 }, sentToday: 21, held: [], nextAt: null, seed: null, ...over,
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
  expect(ramping.ramp).toBe("Goes to 15 a day on Saturday, Dec 19 if this week stays clean and a seed test passes first.");
  const slowed = mailboxView(mailbox({ cap: 12, sentToday: 12, slowedUntil: new Date("2026-12-21T15:00:00Z"), slowedReason: "bounces", signals: { sends: 400, bounces: 4, stops: 0 } }), NOW, ZONE);
  expect(slowed).toMatchObject({ label: "Slowed: bounces", tone: "warning", used: "12 of 12 sent" });
  expect(slowed.why).toBe("4 hard bounces in the last 50 sends, so the cap is halved to 12 a day until Dec 21. 6 in the last 50 would pause the mailbox.");
});

test("warming up, a held ramp, a paused mailbox with when its leads end, a broken one", () => {
  const warming = mailboxView(mailbox({ rampCap: 0, cap: 0, rampAt: null, connectedAt: ago(8), sentToday: 0 }), NOW, ZONE);
  expect(warming).toMatchObject({ label: "Warming up, day 9 of 14", tone: "info", seedDue: true });
  expect(warming.ramp).toBe("Real mail by hand to people who know you, no prospecting. Prospecting email starts on Monday, Dec 21 at 5 a day once a seed test passes.");
  const held = mailboxView(mailbox({ rampCap: 10, cap: 10, rampAt: ago(9), rampHeld: "seed_spam" }), NOW, ZONE);
  expect(held.ramp).toBe("The ramp is held at 10 a day: a Gmail or Microsoft seed landed in Spam. A new seed test is due.");
  const paused = mailboxView(mailbox({ cap: 0, sentToday: 0, pausedReason: "A reply called our email spam.", pausedAt: new Date("2026-12-14T20:12:00Z") }), NOW, ZONE);
  expect(paused).toMatchObject({ label: "Paused: needs you", tone: "danger", used: "0 of 0 sent", next: "Nothing until resumed" });
  expect(paused.paused).toBe("Paused Dec 14 at 3:12 PM: A reply called our email spam. This mailbox's leads wait up to 5 business days (until Dec 21), then end.");
  expect(mailboxView(mailbox({ readable: false, cap: 0 }), NOW, ZONE)).toMatchObject({ label: "Broken: reconnect", next: "Held until it is reconnected" });
});

test("the held leads in words and the next try", () => {
  const v = mailboxView(mailbox({ held: [{ code: "OUTREACH_CAP", n: 3, until: "2026-12-16T05:00:00Z" }], nextAt: "2026-12-16T14:00:00Z" }), NOW, ZONE);
  expect(v.held).toEqual(["3 · the mailbox, its domain or the account reached today's cap (25, 50, 100)"]);
  expect(v.next).toBe("Next tomorrow, 9 AM");
  expect(mailboxView(mailbox({ nextAt: "2026-12-15T18:48:00Z" }), NOW, ZONE).next).toBe("Next 1:48 PM");
});

test("gate 1 in progress, passed or failed; gate 2 pending with its waiting count, passed or failed", () => {
  const g1 = gate1View({ result: "pending", counts: { sends: 143, bounces: { site: 3 }, spam_replies: 0, spam_rate: null, major_seed_spam: 0 }, decided_at: null }, ZONE);
  expect(g1).toMatchObject({ title: "Gate 1: 143 of 200 sends", chip: null });
  expect(g1.conditions).toEqual([
    { ok: true, name: "Hard bounces", words: "3 so far; fails above 10 of 200" },
    { ok: true, name: "Spam or abuse replies", words: "0; fails at 1" },
    { ok: true, name: "Gmail and Microsoft seeds", words: "None in Spam" },
    { ok: true, name: "Google's spam rate", words: "No number yet; must stay below 0.10%" },
  ]);
  expect(gate1View({ result: "pass", counts: { sends: 200 }, decided_at: "2026-11-24T12:00:00Z" }, ZONE).chip).toBe("Gate 1 passed Nov 24");
  expect(gate1View({ result: "fail", counts: { sends: 200, bounces: { paid: 11 } }, decided_at: "2026-11-24T12:00:00Z" }, ZONE).failed).toContain("Gate 1 failed");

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
    "Gate 2 failed: 1 positive reply and 0 booked calls in 1,000 sends (it needs at least 2 and at least 1), judged on all 357 leads behind the first 1,000 sends, once each had finished its sequence and 10 business days had passed. Its mailboxes stay at their cap until an owner chooses what happens next.",
  );
});
