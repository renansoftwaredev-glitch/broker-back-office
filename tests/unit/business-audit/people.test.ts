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
// Task AU-1: the gaps only, and each finding as kind:key (passes are `ok` rows now)
const lacks = (f: PersonFinding[]) => keys(f.filter((x) => x.kind === "lack"));
const states = (f: PersonFinding[]) => f.map((x) => `${x.kind}:${x.key}`).sort();
const rows = (tests: TestRow[] = [], observations: ObservationRow[] = []) => ({ tests, observations });

test("a call that rang out with no call back in 48 hours gives call_not_answered and no_callback with the exact times", () => {
  const out = personFindings("response", rows([call({ checked_until: "2026-10-08T19:30:00Z" })]), NOW, ZONE);
  expect(keys(out)).toEqual(["call_not_answered", "no_callback"]);
  expect(out.find((f) => f.key === "call_not_answered")!.sentence).toBe("Our call on Tue Oct 6 at 2:14 PM rang out.");
  expect(out.find((f) => f.key === "no_callback")!.sentence).toBe("No one called back within 48 hours of our call on Tue Oct 6 at 2:14 PM.");
  for (const f of out) expect(f.evidence_ids).toEqual([11]);
  // not yet checked for 48 hours, or called back in time: no call-back gap
  expect(states(personFindings("response", rows([call()]), NOW, ZONE))).toEqual(["lack:call_not_answered"]);
  expect(states(personFindings("response", rows([call({ reply_at: "2026-10-07T15:00:00Z", checked_until: "2026-10-08T20:00:00Z" })]), NOW, ZONE)))
    .toEqual(["lack:call_not_answered", "ok:no_callback"]);
  // fix round 1, M9: a call back after 48 hours (here 72) is still no call back within 48 hours
  expect(lacks(personFindings("response", rows([call({ reply_at: "2026-10-09T19:14:00Z", checked_until: "2026-10-09T20:00:00Z" })]), NOW, ZONE))).toEqual(["call_not_answered", "no_callback"]);
  // answered live: no gap at all (Task AU-1: the call's Found)
  expect(lacks(personFindings("response", rows([call({ outcome: "answered_live", answer_seconds: 4 })]), NOW, ZONE))).toEqual([]);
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
  expect(lacks(personFindings("response", rows([text({ outcome: "replied", reply_at: "2026-10-06T19:50:00Z" })]), NOW, ZONE))).toEqual([]);
  expect(personFindings("response", rows([text({})]), NOW, ZONE)).toEqual([]); // still waiting, not checked for 48 hours
});

test("3 of the 10 newest reviews replied gives reviews_unreplied; 5 of 10 does not", () => {
  expect(personFindings("reviews", rows([], [seen("replies_in_newest_10", 3), seen("review_count", 40)]), NOW, ZONE))
    .toMatchObject([{ key: "reviews_unreplied", sentence: "Seen on your Google listing on Oct 10, 2026: 3 of your 10 newest reviews have a reply.", evidence_ids: [21] }]);
  expect(lacks(personFindings("reviews", rows([], [seen("replies_in_newest_10", 5), seen("review_count", 40)]), NOW, ZONE))).toEqual([]);
  // fewer than 10 reviews: out of all of them
  expect(personFindings("reviews", rows([], [seen("replies_in_newest_10", 1), seen("review_count", 4)]), NOW, ZONE)[0]!.sentence)
    .toBe("Seen on your Google listing on Oct 10, 2026: 1 of your 4 reviews has a reply.");
});

test("a newest review 91 days old gives reviews_stale; 89 days does not", () => {
  expect(personFindings("reviews", rows([], [seen("newest_review_on", "2026-07-11")]), NOW, ZONE))
    .toMatchObject([{ key: "reviews_stale", sentence: "The newest review on your Google listing was from Jul 11, 2026 when we looked on Oct 10, 2026." }]);
  expect(lacks(personFindings("reviews", rows([], [seen("newest_review_on", "2026-07-13")]), NOW, ZONE))).toEqual([]);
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
  expect(out.filter((f) => f.kind === "lack")).toMatchObject([{ key: "social_inactive", sentence: "The newest post on your Instagram profile was from Aug 1, 2026 when we looked on Oct 10, 2026." }]);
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
    // a Found is the lack key's ok form, with the lack's severity (Task AU-1; fix round 1, I2)
    expect({ kind: f.kind, severity: f.severity }).toEqual(f.kind === "ok" ? { kind: "ok", severity: def.severity } : { kind: def.kind, severity: def.severity });
    if (f.kind === "ok") expect(def.kind, f.key).toBe("lack");
    if (f.kind === "lack" || f.kind === "ok") expect(f.evidence_ids.length, f.key).toBeGreaterThan(0);
  }
  // a gap whose evidence row is gone is not made (the database would refuse it, BA005)
  expect(personFindings("response", rows([call({ evidence_id: null })]), NOW, ZONE)).toEqual([]);
});

test("the observation fields are typed, and social has one per network the site links", () => {
  expect(OBSERVATION_FIELDS.reviews.map((f) => f.field)).toEqual(["rating", "review_count", "newest_review_on", "replies_in_newest_10"]);
  expect(OBSERVATION_FIELDS.ads.map((f) => f.field)).toEqual(["meta_active_ads", "google_active_ads"]);
});

// Task AU-1 (spec §8.1, D24): a person check that passes is a Found (`ok`) on its lack key, with today's thresholds and the same evidence
// rule as a gap (BA014). Each sentence says what was seen.
test("a call answered live is a Found, in hours and after hours", () => {
  expect(personFindings("response", rows([call({ outcome: "answered_live", answer_seconds: 4 })]), NOW, ZONE))
    .toEqual([{ key: "call_not_answered", check_key: "response", kind: "ok", severity: 4, sentence: "Our call on Tue Oct 6 at 2:14 PM was answered.", values: [], evidence_ids: [11],
      measured_at: "2026-10-06T19:14:00Z" }]);
  expect(personFindings("response", rows([call({ outside_hours: true, outcome: "answered_live", placed_at: "2026-10-07T01:05:00Z" })]), NOW, ZONE))
    .toMatchObject([{ key: "after_hours_not_answered", check_key: "booking", kind: "ok", sentence: "Our call after business hours on Tue Oct 6 at 8:05 PM was answered." }]);
  // two calls, one missed and one answered: the gap and the Found side by side (the walk-through's "any open Gap" decides the item)
  expect(states(personFindings("response", rows([call(), call({ id: 2, outcome: "answered_live", placed_at: "2026-10-07T15:00:00Z", evidence_id: 12 })]), NOW, ZONE)))
    .toEqual(["lack:call_not_answered", "ok:call_not_answered"]);
});

test("a call back within 48 hours is a Found; at 48 hours still, after it a gap", () => {
  const back = (reply_at: string) => personFindings("response", rows([call({ reply_at, checked_until: "2026-10-09T00:00:00Z" })]), NOW, ZONE).find((f) => f.key === "no_callback");
  expect(back("2026-10-07T15:00:00Z")).toEqual({ key: "no_callback", check_key: "response", kind: "ok", severity: 4, values: [], evidence_ids: [11], measured_at: "2026-10-07T15:00:00Z",
    sentence: "Someone called back 19 hours 46 minutes after our call on Tue Oct 6 at 2:14 PM." });
  expect(back("2026-10-08T19:14:00Z")).toMatchObject({ kind: "ok", sentence: "Someone called back 48 hours after our call on Tue Oct 6 at 2:14 PM." });
  expect(back("2026-10-08T19:15:00Z")).toMatchObject({ kind: "lack" });
});

test("a text's first reply within 60 minutes is a Found; at 61 a slow reply", () => {
  const text = (reply_at: string, outcome = "replied") => personFindings("response", rows([call({ channel: "text", outcome, reply_at })]), NOW, ZONE);
  expect(text("2026-10-06T19:50:00Z")).toEqual([{ key: "text_no_reply", check_key: "response", kind: "ok", severity: 4, values: [], evidence_ids: [11],
    measured_at: "2026-10-06T19:50:00Z", sentence: "Our text on Tue Oct 6 at 2:14 PM got its first reply 36 minutes later." }]);
  expect(states(text("2026-10-06T20:14:00Z"))).toEqual(["ok:text_no_reply"]);
  expect(states(text("2026-10-06T20:15:00Z"))).toEqual(["lack:text_slow_reply"]);
  expect(states(text("2026-10-06T19:20:00Z", "auto_reply"))).toEqual(["ok:text_no_reply"]); // an auto-reply counts as today
});

test("replies on half the newest reviews, a newest review within 90 days and a post within 30 days are Founds", () => {
  const reviews = (replied: number, total = 40) => personFindings("reviews", rows([], [seen("replies_in_newest_10", replied), seen("review_count", total)]), NOW, ZONE);
  expect(reviews(5)).toEqual([{ key: "reviews_unreplied", check_key: "reviews", kind: "ok", severity: 4, values: [], evidence_ids: [21], measured_at: "2026-10-10T15:00:00Z",
    sentence: "Seen on your Google listing on Oct 10, 2026: 5 of your 10 newest reviews have a reply." }]);
  expect(states(reviews(4))).toEqual(["lack:reviews_unreplied"]);
  expect(states(reviews(2, 4))).toEqual(["ok:reviews_unreplied"]); // 2 of 4 is half
  expect(reviews(0, 0)).toEqual([]); // no review to reply to: nothing to judge
  const newest = (on: string) => states(personFindings("reviews", rows([], [seen("newest_review_on", on)]), NOW, ZONE));
  expect(newest("2026-07-13")).toEqual(["ok:reviews_stale"]); // 89 days and 15 hours before it was seen
  expect(newest("2026-07-12")).toEqual(["lack:reviews_stale"]); // 90 days and 15 hours: more than 90
  expect(personFindings("reviews", rows([], [seen("newest_review_on", "2026-07-13")]), NOW, ZONE)[0]!.sentence)
    .toBe("The newest review on your Google listing was from Jul 13, 2026 when we looked on Oct 10, 2026.");
  const post = (on: string) => personFindings("social", rows([], [seen("newest_post_on:facebook", on)]), NOW, ZONE);
  expect(post("2026-09-11")).toMatchObject([{ key: "social_inactive", kind: "ok", sentence: "The newest post on your Facebook profile was from Sep 11, 2026 when we looked on Oct 10, 2026." }]);
  expect(states(post("2026-09-10"))).toEqual(["lack:social_inactive"]);
});

test("a Found whose evidence row is gone is not made either (BA014)", () => {
  expect(personFindings("response", rows([call({ outcome: "answered_live", evidence_id: null })]), NOW, ZONE)).toEqual([]);
  expect(personFindings("reviews", rows([], [seen("replies_in_newest_10", 9, { evidence_id: null })]), NOW, ZONE)).toEqual([]);
});
