import { expect, test } from "vitest";
import { CHECK_KEYS, CHECK_LABELS, FINDINGS, isFindingKey } from "@/lib/business-audit/checks";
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
