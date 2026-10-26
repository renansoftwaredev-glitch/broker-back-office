// Task R6a-5 (spec "Evidence tiers"; Ruling EN414 point 5, EN442): a lead's strength and hook. Automatic tiers (2 and 3) take automatic
// findings from either audit mode; the person tier (4) takes a person's evidence (the lead's test-call facts) or a person's finding on a full
// audit, never an automatic one; a stale finding counts only once it is measured again.
import { expect, test } from "vitest";
import type { ContractFindingV2 } from "@/lib/business-audit/server";
import { type PersonEvidence, personEvidence, recheckFirst, signalsOf, tierOf } from "@/lib/outreach/tiers";

let id = 0;
const finding = (key: string, over: Partial<ContractFindingV2> = {}): ContractFindingV2 => ({
  v: 2, id: ++id, kind: "lack", severity: 2, measured_at: "2026-10-26T10:00:00Z", evidence_ids: [], sentence: "s", key, check_key: "booking", audit_id: 1,
  stale: false, mode: "light", origin: "automatic", status: "auto_done", ...over,
});

test("tierOf gives 3 with hook only_phone for no_online_booking + no_web_form", () => {
  expect(tierOf([finding("no_online_booking"), finding("no_web_form")], [])).toEqual({ strength: 3, hook: "only_phone" });
  expect(tierOf([finding("no_online_booking"), finding("no_chat_or_text")], [])).toEqual({ strength: 3, hook: "only_phone" });
  expect(tierOf([finding("no_online_booking")], [])).toEqual({ strength: 3, hook: "no_booking" });
});

test("tierOf gives 2 for speed_poor_field alone, and each site weakness", () => {
  expect(tierOf([finding("speed_poor_field")], [])).toEqual({ strength: 2, hook: "site_weakness" });
  for (const key of ["no_mobile_viewport", "not_indexable", "no_https", "certificate_problem"]) expect(tierOf([finding(key)], [])).toEqual({ strength: 2, hook: "site_weakness" });
  expect(tierOf([finding("no_web_form"), finding("no_title")], [])).toEqual({ strength: 1, hook: null }); // a form alone is no tier
  expect(tierOf([], [])).toEqual({ strength: 1, hook: null });
});

test("tierOf never gives 4 from an automatic finding, nor from a light audit", () => {
  for (const key of ["call_not_answered", "after_hours_not_answered", "no_callback", "reviews_unreplied"]) {
    expect(tierOf([finding(key, { origin: "automatic", mode: "full", status: "done" })], []).strength).toBe(1);
    expect(tierOf([finding(key, { origin: "person", mode: "light" })], []).strength).toBe(1);
  }
  expect(tierOf([finding("no_online_booking"), finding("call_not_answered", { origin: "automatic" })], [])).toEqual({ strength: 3, hook: "no_booking" });
});

test("a person's finding on a full audit, or the lead's test call, is 4; the prospect asking is 5", () => {
  expect(tierOf([finding("reviews_unreplied", { origin: "person", mode: "full", status: "done" })], [])).toEqual({ strength: 4, hook: "reviews" });
  expect(tierOf([finding("call_not_answered", { origin: "person", mode: "full", status: "done" })], [])).toEqual({ strength: 4, hook: "called" });
  const rang: PersonEvidence = { kind: "call_not_answered", at: "2026-10-26T15:00:00Z" };
  expect(tierOf([finding("no_online_booking")], [rang])).toEqual({ strength: 4, hook: "called" });
  expect(tierOf([], [{ kind: "no_callback", at: "2026-10-28T15:00:00Z" }])).toEqual({ strength: 4, hook: "called" });
  expect(tierOf([], [rang, { kind: "asked", at: "2026-10-29T15:00:00Z" }])).toEqual({ strength: 5, hook: "asked" });
});

test("a stale finding counts only once it is measured again", () => {
  expect(tierOf([finding("no_online_booking", { stale: true }), finding("no_web_form", { stale: true })], [])).toEqual({ strength: 1, hook: null });
});

// Fix round 1 (EN448, review m5): a new light audit measures again only what a light audit found. A full audit's stale finding (a person's)
// is never refreshed that way, so it never starts one light audit after another against the monthly limit.
test("only a light audit's stale finding asks for a new light audit first", () => {
  expect(recheckFirst([finding("no_online_booking", { stale: true })])).toBe(true);
  expect(recheckFirst([finding("call_not_answered", { stale: true, mode: "full", origin: "person", status: "done" }), finding("no_online_booking")])).toBe(false);
  expect(recheckFirst([finding("no_online_booking"), finding("no_web_form")])).toBe(false);
});

test("personEvidence reads the lead's test_call and call_back facts (EN442)", () => {
  expect(personEvidence([
    { kind: "test_call", value: { call_id: 1, outcome: "no_answer", placed_at: "2026-10-26T15:00:00Z", phone10: "8135550101" } },
    { kind: "test_call", value: { call_id: 2, outcome: "left_voicemail", placed_at: "2026-10-26T23:30:00Z", phone10: "8135550101" } },
    { kind: "test_call", value: { call_id: 3, outcome: "connected", placed_at: "2026-10-27T15:00:00Z", phone10: "8135550101" } },
    { kind: "call_back", value: { call_id: 1, called_back: false, at: "2026-10-28T15:00:00Z", rebuilt: true } },
    { kind: "call_back", value: { call_id: 2, called_back: true, at: "2026-10-27T01:00:00Z", rebuilt: true } },
    { kind: "phone", value: { phone: "+18135550101" } },
    { kind: "test_call", value: "not an object" },
  ])).toEqual([
    { kind: "call_not_answered", at: "2026-10-26T15:00:00Z" },
    { kind: "call_not_answered", at: "2026-10-26T23:30:00Z" },
    { kind: "no_callback", at: "2026-10-28T15:00:00Z" },
  ]);
});

test("signalsOf names each finding behind a tier, with the strength it supports", () => {
  const booking = finding("no_online_booking");
  const form = finding("no_web_form");
  const speed = finding("speed_poor_field", { check_key: "speed" });
  const title = finding("no_title", { check_key: "search" });
  const called = finding("call_not_answered", { origin: "person", mode: "full", status: "done" });
  expect(signalsOf([booking, form, speed, title, called, finding("no_https", { stale: true })], [{ kind: "no_callback", at: "2026-10-28T15:00:00Z" }])).toEqual([
    { kind: "no_online_booking", strength: 3, findingId: booking.id },
    { kind: "no_web_form", strength: 3, findingId: form.id },
    { kind: "speed_poor_field", strength: 2, findingId: speed.id },
    { kind: "call_not_answered", strength: 4, findingId: called.id },
    { kind: "no_callback", strength: 4, findingId: null },
  ]);
  expect(signalsOf([form], [])).toEqual([]); // a form alone supports no tier
});
