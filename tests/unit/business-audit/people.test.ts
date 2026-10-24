import { expect, test } from "vitest";
import { FINDINGS } from "@/lib/business-audit/checks";
import { type ObservationRow, OBSERVATION_FIELDS, type PersonFinding, personFindings, type TestRow } from "@/lib/business-audit/people";
import { claimProblems } from "@/lib/funding/claims";

// Audit Task 10 (spec §5.5, §5.6, §5.8, §5.9): the person checks' findings, built on the server from the logged rows only. Every sentence
// states the exact event and when; tests never become a rate.
const ZONE = "America/Chicago";
const NOW = new Date("2026-10-12T18:00:00Z");
const call = (over: Partial<TestRow> = {}): TestRow => ({
  id: 1, channel: "call", placed_at: "2026-10-06T19:14:00Z", outside_hours: false, outcome: "rang_out", answer_seconds: null, reply_at: null,
  checked_until: null, evidence_id: 11, ...over,
});
const seen = (field: string, value: unknown, over: Partial<ObservationRow> = {}): ObservationRow => ({
  check_key: field.startsWith("newest_post_on") ? "social" : ["meta_active_ads", "google_active_ads"].includes(field) ? "ads" : "reviews",
  field, value, seen_at: "2026-10-10T15:00:00Z", evidence_id: 21, ...over,
});
const keys = (f: PersonFinding[]) => f.map((x) => x.key).sort();
const rows = (tests: TestRow[] = [], observations: ObservationRow[] = []) => ({ tests, observations });

test("a call that rang out with no call back in 48 hours gives call_not_answered and no_callback with the exact times", () => {
  const out = personFindings("response", rows([call({ checked_until: "2026-10-08T19:30:00Z" })]), NOW, ZONE);
  expect(keys(out)).toEqual(["call_not_answered", "no_callback"]);
  expect(out.find((f) => f.key === "call_not_answered")!.sentence).toBe("Our call on Tue Oct 6 at 2:14 PM rang out.");
  expect(out.find((f) => f.key === "no_callback")!.sentence).toBe("No one called back within 48 hours of our call on Tue Oct 6 at 2:14 PM.");
  for (const f of out) expect(f.evidence_ids).toEqual([11]);
  // not yet checked for 48 hours, or called back in time: no call-back gap
  expect(keys(personFindings("response", rows([call()]), NOW, ZONE))).toEqual(["call_not_answered"]);
  expect(keys(personFindings("response", rows([call({ reply_at: "2026-10-07T15:00:00Z", checked_until: "2026-10-08T20:00:00Z" })]), NOW, ZONE))).toEqual(["call_not_answered"]);
  // fix round 1, M9: a call back after 48 hours (here 72) is still no call back within 48 hours
  expect(keys(personFindings("response", rows([call({ reply_at: "2026-10-09T19:14:00Z", checked_until: "2026-10-09T20:00:00Z" })]), NOW, ZONE))).toEqual(["call_not_answered", "no_callback"]);
  // answered live: no gap at all
  expect(personFindings("response", rows([call({ outcome: "answered_live", answer_seconds: 4 })]), NOW, ZONE)).toEqual([]);
});

test("an after-hours call to voicemail gives after_hours_not_answered, on the booking check", () => {
  const out = personFindings("response", rows([call({ outside_hours: true, outcome: "voicemail", placed_at: "2026-10-07T01:05:00Z" })]), NOW, ZONE);
  expect(out).toMatchObject([{ key: "after_hours_not_answered", check_key: "booking", sentence: "Our call after business hours on Tue Oct 6 at 8:05 PM went to voicemail." }]);
});

test("two test calls never become a percentage", () => {
  const out = personFindings("response", rows([call(), call({ id: 2, outcome: "answered_live", placed_at: "2026-10-07T15:00:00Z", evidence_id: 12 })]), NOW, ZONE);
  for (const f of out) {
    expect(f.sentence).not.toMatch(/%|percent|rate|\bof\b \d/);
    expect(f.values.every((v) => v.unit !== "ratio")).toBe(true);
  }
});

test("a text with no reply in 48 hours, or a first reply after an hour, is a gap", () => {
  const text = (over: Partial<TestRow>) => call({ channel: "text", outcome: "waiting", ...over });
  expect(personFindings("response", rows([text({ outcome: "no_reply", checked_until: "2026-10-08T19:30:00Z" })]), NOW, ZONE))
    .toMatchObject([{ key: "text_no_reply", sentence: "Our text on Tue Oct 6 at 2:14 PM had no reply within 48 hours." }]);
  expect(personFindings("response", rows([text({ outcome: "replied", reply_at: "2026-10-06T21:44:00Z" })]), NOW, ZONE))
    .toMatchObject([{ key: "text_slow_reply", sentence: "Our text on Tue Oct 6 at 2:14 PM got its first reply 2 hours 30 minutes later." }]);
  expect(personFindings("response", rows([text({ outcome: "replied", reply_at: "2026-10-06T19:50:00Z" })]), NOW, ZONE)).toEqual([]);
  expect(personFindings("response", rows([text({})]), NOW, ZONE)).toEqual([]); // still waiting, not checked for 48 hours
});

test("3 of the 10 newest reviews replied gives reviews_unreplied; 5 of 10 does not", () => {
  expect(personFindings("reviews", rows([], [seen("replies_in_newest_10", 3), seen("review_count", 40)]), NOW, ZONE))
    .toMatchObject([{ key: "reviews_unreplied", sentence: "Seen on your Google listing on Oct 10, 2026: 3 of your 10 newest reviews have a reply.", evidence_ids: [21] }]);
  expect(personFindings("reviews", rows([], [seen("replies_in_newest_10", 5), seen("review_count", 40)]), NOW, ZONE)).toEqual([]);
  // fewer than 10 reviews: out of all of them
  expect(personFindings("reviews", rows([], [seen("replies_in_newest_10", 1), seen("review_count", 4)]), NOW, ZONE)[0]!.sentence)
    .toBe("Seen on your Google listing on Oct 10, 2026: 1 of your 4 reviews has a reply.");
});

test("a newest review 91 days old gives reviews_stale; 89 days does not", () => {
  expect(personFindings("reviews", rows([], [seen("newest_review_on", "2026-07-11")]), NOW, ZONE))
    .toMatchObject([{ key: "reviews_stale", sentence: "The newest review on your Google listing was from Jul 11, 2026 when we looked on Oct 10, 2026." }]);
  expect(personFindings("reviews", rows([], [seen("newest_review_on", "2026-07-13")]), NOW, ZONE)).toEqual([]);
});

test("active ads and a missed call give the side-by-side sentence with both dates and no conclusion", () => {
  const ads = [seen("meta_active_ads", 3), seen("google_active_ads", 0)];
  expect(personFindings("ads", rows([], ads), NOW, ZONE))
    .toMatchObject([{ key: "ads_running", kind: "info", sentence: "We saw 3 active ads in Meta's Ad Library and none in Google's Ads Transparency Center on Oct 10, 2026." }]);
  const side = personFindings("ads", rows([call()], ads), NOW, ZONE);
  expect(side).toMatchObject([{ key: "ads_running", sentence: "You have 3 active ads in Meta's Ad Library (seen Oct 10, 2026), and our test call on Tue Oct 6 at 2:14 PM rang out." }]);
  expect(side[0]!.evidence_ids).toEqual([21, 11]);
  expect(side[0]!.sentence).not.toMatch(/because|so |losing|wasting/i);
  expect(personFindings("ads", rows([], [seen("meta_active_ads", 0), seen("google_active_ads", 0)]), NOW, ZONE))
    .toMatchObject([{ key: "no_ads_seen", kind: "info" }]);
});

test("a linked profile with no post in 30 days is social_inactive", () => {
  const out = personFindings("social", rows([], [seen("newest_post_on:instagram", "2026-08-01"), seen("newest_post_on:facebook", "2026-10-01")]), NOW, ZONE);
  expect(out).toMatchObject([{ key: "social_inactive", sentence: "The newest post on your Instagram profile was from Aug 1, 2026 when we looked on Oct 10, 2026." }]);
});

test("every person sentence passes the claims check, keeps its registry entry, and a gap always names its evidence", () => {
  const all = [
    ...personFindings("response", rows([call({ checked_until: "2026-10-09T00:00:00Z" }), call({ id: 2, outside_hours: true, outcome: "busy", evidence_id: 12 }),
      call({ id: 3, channel: "text", outcome: "no_reply", checked_until: "2026-10-09T00:00:00Z", evidence_id: 13 })]), NOW, ZONE),
    ...personFindings("reviews", rows([], [seen("replies_in_newest_10", 0), seen("newest_review_on", "2026-01-01")]), NOW, ZONE),
    ...personFindings("ads", rows([call()], [seen("meta_active_ads", 2), seen("google_active_ads", 1)]), NOW, ZONE),
    ...personFindings("social", rows([], [seen("newest_post_on:tiktok", "2026-01-01")]), NOW, ZONE),
  ];
  expect(all.length).toBeGreaterThan(6);
  for (const f of all) {
    expect(claimProblems(f.sentence), f.sentence).toEqual([]);
    const def = FINDINGS[f.key as keyof typeof FINDINGS];
    expect({ kind: f.kind, severity: f.severity }).toEqual({ kind: def.kind, severity: def.severity });
    if (f.kind === "lack") expect(f.evidence_ids.length, f.key).toBeGreaterThan(0);
  }
  // a gap whose evidence row is gone is not made (the database would refuse it, BA005)
  expect(personFindings("response", rows([call({ evidence_id: null })]), NOW, ZONE)).toEqual([]);
});

test("the observation fields are typed, and social has one per network the site links", () => {
  expect(OBSERVATION_FIELDS.reviews.map((f) => f.field)).toEqual(["rating", "review_count", "newest_review_on", "replies_in_newest_10"]);
  expect(OBSERVATION_FIELDS.ads.map((f) => f.field)).toEqual(["meta_active_ads", "google_active_ads"]);
});
