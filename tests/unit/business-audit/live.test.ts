import { expect, test } from "vitest";
import { FINDINGS } from "@/lib/business-audit/checks";
import { type LiveFinding, liveFindings, type PlaceLive, phoneKey } from "@/lib/business-audit/live";
import { claimProblems } from "@/lib/funding/claims";

// Audit Task 9 (spec §5.6, §5.7, §5.10, §7): the gaps read from Google's live data, computed at render and never stored.
const place = (over: Partial<PlaceLive> = {}): PlaceLive => ({
  id: "ChIJ_lumen", name: "Lumen Aesthetics", address: "1 Main St, Austin, TX", status: "OPERATIONAL", rating: 4.6, reviews: 40, hours: true,
  website: "https://lumen.example/", phone: "(512) 555-0100", mapsUrl: "https://maps.google.com/?cid=1", type: "medical_spa", ...over,
});
const near = (reviews: number, n = 1): PlaceLive => place({ id: `near-${n}`, name: `Nearby ${n}`, reviews });
const site = { url: "https://lumen.example/", phones: ["+15125550100"] };
const keys = (findings: LiveFinding[]) => findings.map((f) => f.key).sort();

test("no hours, no website, a different phone and a closed status are live gaps", () => {
  expect(liveFindings(place(), [], site, "med spa")).toEqual([]);
  expect(keys(liveFindings(place({ hours: false, website: null, phone: "(512) 555-0199", status: "CLOSED_TEMPORARILY" }), [], site, "med spa")))
    .toEqual(["profile_no_hours", "profile_no_website", "profile_not_operational", "profile_phone_mismatch"]);
  expect(keys(liveFindings(place({ status: "CLOSED_PERMANENTLY" }), [], site, "med spa"))).toEqual(["profile_not_operational"]);
  // no phone on the site, or none on the listing: nothing to compare
  expect(liveFindings(place({ phone: "(512) 555-0199" }), [], { ...site, phones: [] }, "med spa")).toEqual([]);
  expect(liveFindings(place({ phone: null }), [], site, "med spa")).toEqual([]);
  // the same number written another way matches
  expect(liveFindings(place({ phone: "+1 512-555-0100" }), [], site, "med spa")).toEqual([]);
  // no listing to read: nothing
  expect(liveFindings(null, [near(90)], site, "med spa")).toEqual([]);
});

test("fewer reviews than each of the 3 nearby places is a live gap; fewer than one of them is not", () => {
  const fewer = liveFindings(place({ reviews: 10 }), [near(11, 1), near(50, 2), near(90, 3)], site, "med spa");
  expect(keys(fewer)).toEqual(["reviews_fewer_than_nearby"]);
  expect(fewer[0]!.sentence).toBe('Your listing has fewer reviews than each of the 3 nearby places Google lists for "med spa", on Google Maps now.');
  expect(liveFindings(place({ reviews: 10 }), [near(9, 1), near(50, 2), near(90, 3)], site, "med spa")).toEqual([]);
  expect(liveFindings(place({ reviews: 10 }), [near(50, 1), near(90, 2)], site, "med spa")).toEqual([]); // fewer than 3 listed: no comparison
  expect(liveFindings(place({ reviews: null }), [near(11, 1), near(50, 2), near(90, 3)], site, "med spa")).toEqual([]);
});

test("live findings carry no evidence id and say 'on Google Maps now'", () => {
  const all = liveFindings(place({ hours: false, website: null, phone: "(512) 555-0199", status: "CLOSED_PERMANENTLY", reviews: 1 }), [near(5, 1), near(6, 2), near(7, 3)], site, "med spa");
  expect(all).toHaveLength(5);
  for (const f of all) {
    expect(f.sentence).toMatch(/on Google Maps now\.$/);
    expect(Object.keys(f).sort()).toEqual(["check_key", "key", "need", "sentence", "severity"]);
    expect(FINDINGS[f.key].live).toBe(true);
    expect(f.need).toBe(FINDINGS[f.key].need);
    expect(claimProblems(f.sentence)).toEqual([]);
  }
});

test("phoneKey reads a US number as its 10 digits, however it is written", () => {
  expect(phoneKey("tel:+1 (512) 555-0100")).toBe("5125550100");
  expect(phoneKey("512.555.0100")).toBe("5125550100");
  expect(phoneKey("15125550100")).toBe("5125550100");
  expect(phoneKey("555-0100")).toBeNull();
});
