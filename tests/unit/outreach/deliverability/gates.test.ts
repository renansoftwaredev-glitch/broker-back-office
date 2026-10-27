// Task R6c-4 (spec "Pilot gates"; Rulings EN417, EN420; EN428 C22; carry C226): gate 1 judges deliverability only on the first 200 sends; gate 2
// judges the cohort behind the first 1,000 sends once every lead in it matured, 10 business days after its last step or its stop.
import { expect, test } from "vitest";
import { type CohortLead, cohortOf, gate2, leadMaturesAt } from "@/lib/outreach/deliverability/cohort";
import { gate1, type Gate1Counts } from "@/lib/outreach/deliverability/gates";

const ZONE = "America/New_York";
const counts = (over: Partial<Gate1Counts> = {}): Gate1Counts => ({ sends: 200, bounces: { site: 3 }, spamReplies: 0, spamRate: null, majorSeedSpam: 0, ...over });

test("gate 1 passes a domain with at most 10 hard bounces of 200 per address source, no spam reply, a spam rate under 0.10% and no Gmail or Microsoft seed in Spam", () => {
  expect(gate1(counts())).toBe("pass");
  expect(gate1(counts({ bounces: { site: 10, paid: 10 } }))).toBe("pass"); // per address source
  expect(gate1(counts({ bounces: { site: 3, paid: 11 } }))).toBe("fail");
  expect(gate1(counts({ spamReplies: 1 }))).toBe("fail");
  expect(gate1(counts({ spamRate: 0.09 }))).toBe("pass");
  expect(gate1(counts({ spamRate: 0.1 }))).toBe("fail");
  expect(gate1(counts({ majorSeedSpam: 1 }))).toBe("fail");
});

test("leadMaturesAt counts business days from the last step across DST", () => {
  // Thursday Oct 29, 2026, 10:00 in New York (EDT); 10 business days later is Thursday Nov 12, 10:00 (EST, after Nov 1's change)
  expect(leadMaturesAt(new Date("2026-10-29T14:00:00Z"), ZONE).toISOString()).toBe("2026-11-12T15:00:00.000Z");
  // a Friday step: the weekends do not count (Friday Oct 23 + 10 = Friday Nov 6)
  expect(leadMaturesAt(new Date("2026-10-23T18:00:00Z"), ZONE).toISOString()).toBe("2026-11-06T19:00:00.000Z");
});

test("a lead whose follow-up was held 5 business days matures later than one that was not", () => {
  const sent = new Date("2026-10-12T14:00:00Z"); // step 3 due on Monday
  const heldThenEnded = new Date("2026-10-19T14:00:00Z"); // held 5 business days, then ended by the health job (C226)
  expect(leadMaturesAt(heldThenEnded, ZONE).getTime()).toBeGreaterThan(leadMaturesAt(sent, ZONE).getTime());
  const now = new Date("2026-10-27T14:00:00Z"); // Oct 26 + 1: the first has matured, the held one not yet
  const { leads } = cohortOf([
    { contact_id: 1, last_at: sent.toISOString(), positive: false, booked: false },
    { contact_id: 2, last_at: heldThenEnded.toISOString(), positive: false, booked: false },
  ], ZONE, now);
  expect(leads.map((l) => l.matured)).toEqual([true, false]);
});

const lead = (over: Partial<CohortLead> = {}): CohortLead => ({ matured: true, positive: false, booked: false, ...over });

test("gate2 is pending while any cohort lead is inside its window and passes with 2 positive and 1 booked", () => {
  const cohort = [lead({ positive: true, booked: true }), lead({ positive: true }), lead(), lead({ matured: false })];
  expect(gate2(cohort)).toBe("pending");
  expect(gate2(cohort.map((l) => ({ ...l, matured: true })))).toBe("pass");
  expect(gate2([lead({ positive: true, booked: true }), lead()])).toBe("fail"); // 1 positive
  expect(gate2([lead({ positive: true }), lead({ positive: true })])).toBe("fail"); // none booked
  expect(gate2([])).toBe("pending"); // no cohort yet
});

test("a lead still in its sequence has no maturity yet; the gate's day is known once every sequence has ended", () => {
  const now = new Date("2026-10-27T14:00:00Z");
  const live = cohortOf([{ contact_id: 1, last_at: null, positive: false, booked: false }, { contact_id: 2, last_at: "2026-10-01T14:00:00Z", positive: true, booked: true }], ZONE, now);
  expect(live.leads.map((l) => l.matured)).toEqual([false, true]);
  expect(live.judgedOn).toBeNull();
  const ended = cohortOf([{ contact_id: 1, last_at: "2026-10-20T14:00:00Z", positive: false, booked: false }, { contact_id: 2, last_at: "2026-10-01T14:00:00Z", positive: true, booked: true }], ZONE, now);
  expect(ended.judgedOn?.toISOString()).toBe("2026-11-03T15:00:00.000Z"); // the latest maturity: Tue Oct 20 + 10 business days
});

// fix round 1 (Ruling EN463 Q5): gate 1 is judged 2 business days after the round's 200th send, in the account's zone
test("Q5: gate 1 waits 2 business days after its 200th send for late bounces", async () => {
  const { gate1JudgedAt } = await import("@/lib/outreach/deliverability/gates");
  expect(gate1JudgedAt(null, "America/New_York")).toBeNull();
  expect(gate1JudgedAt(new Date("2026-10-23T15:00:00Z"), "America/New_York")!.toISOString()).toBe("2026-10-27T15:00:00.000Z"); // Friday to Tuesday
  expect(gate1JudgedAt(new Date("2026-10-26T15:00:00Z"), "America/New_York")!.toISOString()).toBe("2026-10-28T15:00:00.000Z");
});
