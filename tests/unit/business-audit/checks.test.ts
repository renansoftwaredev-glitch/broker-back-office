import { expect, test } from "vitest";
import { CHECK_KEYS, CHECK_LABELS, draftAs, FINDINGS, isFindingKey } from "@/lib/business-audit/checks";
import { claimProblems } from "@/lib/funding/claims";

const entries = Object.entries(FINDINGS);

test("every finding has a check, a kind, a severity from 1 to 5 and a need that passes the claims check", () => {
  expect(entries.length).toBeGreaterThan(30);
  for (const [key, f] of entries) {
    expect(key, key).toMatch(/^[a-z0-9_]+$/);
    expect(CHECK_KEYS, key).toContain(f.check);
    expect(["lack", "info"], key).toContain(f.kind);
    expect(f.severity, key).toBeGreaterThanOrEqual(1);
    expect(f.severity, key).toBeLessThanOrEqual(5);
    // A lack says what would fix it (a capability, not a product); information needs nothing.
    if (f.kind === "lack") {
      expect(f.need, key).toBeTruthy();
      expect(claimProblems(f.need!), key).toEqual([]);
      expect(f.need, key).not.toMatch(/\bCRM\b/i);
    } else {
      expect(f.need, key).toBeNull();
    }
  }
});

test("the 2e strengths: call, text and review lacks are 4, no online booking is 3, other lacks 2 and information 1", () => {
  const four = ["call_not_answered", "no_callback", "after_hours_not_answered", "text_no_reply", "reviews_unreplied"];
  for (const [key, f] of entries) {
    const expected = four.includes(key) ? 4 : key === "no_online_booking" ? 3 : f.kind === "lack" ? 2 : 1;
    expect(f.severity, key).toBe(expected);
  }
  for (const key of [...four, "no_online_booking"]) expect(FINDINGS[key as keyof typeof FINDINGS].kind, key).toBe("lack");
});

test("live findings are exactly the Google profile and nearby-review ones", () => {
  const live = entries.filter(([, f]) => f.live).map(([key]) => key).sort();
  expect(live).toEqual(["profile_no_hours", "profile_no_website", "profile_not_operational", "profile_phone_mismatch", "reviews_fewer_than_nearby"]);
  // "Not on Google" is the person's own observation, so it is stored.
  expect(FINDINGS.profile_not_found.live).toBeUndefined();
});

test("the spec's lacks and information findings are all in the registry, under their checks", () => {
  const byCheck: Record<string, string[]> = {
    speed: ["speed_poor_field", "speed_poor_lab", "no_mobile_viewport"],
    search: ["no_title", "no_description", "not_indexable", "no_local_data", "phone_not_on_site"],
    answers: ["not_named_in_answers", "no_faq"],
    booking: ["no_online_booking", "no_web_form", "no_chat_or_text", "after_hours_not_answered"],
    response: ["call_not_answered", "no_callback", "text_no_reply", "text_slow_reply"],
    reviews: ["reviews_unreplied", "reviews_stale", "reviews_fewer_than_nearby"],
    profile: ["profile_not_found", "profile_no_hours", "profile_no_website", "profile_phone_mismatch", "profile_not_operational"],
    social: ["social_inactive"],
    offers: ["no_prices_shown", "no_financing_shown", "no_membership_shown"],
    basics: ["no_https", "certificate_problem", "no_privacy_policy", "accessibility_low"],
  };
  for (const [check, keys] of Object.entries(byCheck)) {
    for (const key of keys) expect([key, FINDINGS[key as keyof typeof FINDINGS]?.check, FINDINGS[key as keyof typeof FINDINGS]?.kind]).toEqual([key, check, "lack"]);
  }
  for (const key of ["ads_running", "no_ads_seen", "no_social_links", "tool_seen", "no_hsts"]) expect(FINDINGS[key as keyof typeof FINDINGS]?.kind, key).toBe("info");
});

test("isFindingKey knows the registry and nothing else", () => {
  expect(isFindingKey("no_online_booking")).toBe(true);
  expect(isFindingKey("no_before_after_gallery")).toBe(false); // a pack signal, not a generic finding
  expect(isFindingKey("toString")).toBe(false);
});

test("the fourteen checks have prospect-facing names that pass the claims check; the answer check reads Assistant answers", () => {
  expect(CHECK_KEYS).toHaveLength(14);
  expect(Object.keys(CHECK_LABELS).sort()).toEqual([...CHECK_KEYS].sort());
  for (const label of Object.values(CHECK_LABELS)) expect(claimProblems(label), label).toEqual([]);
  expect(CHECK_LABELS.answers).toBe("Assistant answers");
});

// Audit Task 15 (spec §11): the finding contract outbound reads (business_audit_findings_for_company, version 1) promises stable keys. A
// key here is never renamed, removed, moved to another check or given a new meaning while the contract is version 1: a new finding gets a
// new key (add it below), and a change of meaning is a new contract version.
const CONTRACT_V1: Record<string, string> = {
  speed_poor_field: "speed", speed_poor_lab: "speed", no_mobile_viewport: "speed", speed_lab_fair: "speed", speed_no_field_data: "speed", no_title: "search",
  no_description: "search", not_indexable: "search", no_local_data: "search", phone_not_on_site: "search", seo_score: "search", not_named_in_answers: "answers",
  no_faq: "answers", no_online_booking: "booking", no_web_form: "booking", no_chat_or_text: "booking", after_hours_not_answered: "booking",
  call_not_answered: "response", no_callback: "response", text_no_reply: "response", text_slow_reply: "response", reviews_unreplied: "reviews",
  reviews_stale: "reviews", reviews_fewer_than_nearby: "reviews", profile_not_found: "profile", profile_no_hours: "profile", profile_no_website: "profile",
  profile_phone_mismatch: "profile", profile_not_operational: "profile", ads_running: "ads", no_ads_seen: "ads", social_inactive: "social",
  no_social_links: "social", tool_seen: "tools", no_prices_shown: "offers", no_financing_shown: "offers", no_membership_shown: "offers", no_https: "basics",
  certificate_problem: "basics", no_privacy_policy: "basics", accessibility_low: "basics", no_hsts: "basics", no_https_redirect: "basics", mixed_content: "basics",
  accessibility_score: "basics", site_not_readable: "basics",
};
test("the finding contract's keys are stable: every version 1 key is still in the registry, under the same check", () => {
  expect(Object.fromEntries(Object.keys(CONTRACT_V1).map((k) => [k, isFindingKey(k) ? FINDINGS[k].check : null]))).toEqual(CONTRACT_V1);
  expect(Object.keys(FINDINGS).filter((k) => !(k in CONTRACT_V1)), "a new key: add it to CONTRACT_V1").toEqual([]);
});

// Task AU-1 (spec §8.1; fix round 1, I2, EN628): a lack key's other two states, each with the lack's severity, so a person's No or "It is
// not there" ranks like the gap it becomes. Information has no other state.
test("draftAs makes a lack key's Found and still-to-check forms", () => {
  const page = [{ kind: "page" as const, url: "https://lumen.example/", captured_at: "2026-11-04T16:00:00Z" }];
  expect(draftAs("ok", "no_online_booking", "Found.", page)).toEqual({ check_key: "booking", key: "no_online_booking", kind: "ok", severity: 3, sentence: "Found.", values: [], evidence: page });
  expect(draftAs("unsure", "no_online_booking", "Unsure.", page)).toMatchObject({ kind: "unsure", severity: 3 });
  expect(() => draftAs("ok", "tool_seen", "x", page)).toThrow(/not a lack/);
});
