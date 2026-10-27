// Task R6a-7 (Screen decisions 13 and 14; R6a-5's report: words for lead_gen and check_failed): the prospecting screens' words. Every reason
// a business did not make it, every skip reason, hook, run state and fact source has plain words, and none names a vendor or a tool.
import { describe, expect, it } from "vitest";
import { AREAS, areaChoices, areaKey } from "@/lib/outreach/areas";
import {
  approvableShown, callBackWatch, DIDNT_WORDS, endedWords, didntRows, factSource, HOOK_WORDS, RUN_STATUS_WORDS, SKIP_WORDS, START_PROBLEM_WORDS, strengthWords, yieldWords,
} from "@/lib/outreach/lead-words";
import { DIDNT_MAKE_IT } from "@/lib/outreach/pipeline";
import { RUN_STATUSES, SKIP_REASONS } from "@/lib/outreach/types";

const VENDORS = /overture|openstreetmap|apollo|anthropic|claude|openai|gpt|sonnet|haiku|twilio|gmail|duckdb|places api|\bai\b/i;

describe("words", () => {
  it("says every Didn't make it reason, with lead_gen and check_failed, in plain words", () => {
    for (const reason of DIDNT_MAKE_IT) expect(DIDNT_WORDS[reason], reason).toMatch(/^[A-Z]/);
    expect(DIDNT_WORDS.lead_gen).toBe("Looks like a lead-generation or directory site");
    expect(DIDNT_WORDS.check_failed).toBe("We could not check it, twice");
    expect(DIDNT_WORDS.refused_reader).toBe("Site refused our reader (kept for a phone call)");
  });
  it("says the six skip reasons as Screen decision 13 does", () => {
    expect(SKIP_REASONS.map((r) => SKIP_WORDS[r])).toEqual(["Not our kind of business", "Wrong or lead-gen site", "Address looks wrong", "Weak finding", "Already talking to them", "Other"]);
  });
  it("names no vendor and no tool anywhere on the screens (Screen decision 14)", () => {
    const all = [...Object.values(DIDNT_WORDS), ...Object.values(SKIP_WORDS), ...Object.values(HOOK_WORDS), ...Object.values(RUN_STATUS_WORDS), ...Object.values(START_PROBLEM_WORDS),
      ...["overture", "osm", "state_record", "site", "audit", "person", "crm", "upload", "paid"].map((k) => factSource(k, null).source)];
    for (const words of all) expect(words, words).not.toMatch(VENDORS);
  });
  it("has words for every run state and every start problem lane 1 names", () => {
    for (const status of RUN_STATUSES) expect(RUN_STATUS_WORDS[status]).toBeTruthy();
    for (const problem of ["postal_address", "sequence", "company_name", "mailbox", "seed_test"]) expect(START_PROBLEM_WORDS[problem]).toBeTruthy();
  });
  it("credits each source where its data shows: open map data with its licence lines, the OpenStreetMap contributors, a state record", () => {
    expect(factSource("overture", "Data from Meta, Microsoft")).toEqual({ source: "Open map data", credit: "Data from Meta, Microsoft" });
    expect(factSource("osm", null)).toEqual({ source: "Open map data", credit: "© OpenStreetMap contributors" });
    expect(factSource("state_record", "State licence record")).toEqual({ source: "State licence record", credit: null });
    expect(factSource("site", null)).toEqual({ source: "Their website", credit: null });
    expect(factSource("person", null)).toEqual({ source: "Checked by a person", credit: null });
  });
  it("words a strength with its hook, and the yield gate's states", () => {
    expect(strengthWords(3, "only_phone")).toBe("Strength 3 · Only a phone after hours");
    expect(strengthWords(2, null)).toBe("Strength 2");
    expect(yieldWords("ok")).toBeNull();
    expect(yieldWords("low_yield")).toMatch(/^Free sources are running low for this run/);
    expect(yieldWords("low_address")).toMatch(/^Free sources are running low for this run/);
  });
  it("puts Didn't make it in order, largest first, with the person's skips and merged words once", () => {
    expect(didntRows({ no_site: 2, dead_site: 1, chain: 3, national_brand: 1, below_tier: 0 }, 4)).toEqual([
      { words: "Chain or national brand", count: 4 },
      { words: "Skipped by a person", count: 4 },
      { words: "No website of its own", count: 2 },
      { words: "Its site is dead or parked", count: 1 },
    ]);
  });
});

describe("the call-back watch (spec Screen decision 9: 48 clock hours from the test call)", () => {
  const placed = "2026-10-26T22:42:00Z";
  it("counts down from 48 hours while no call came back", () => {
    expect(callBackWatch({ placedAt: placed, outcome: "no_answer" }, null, new Date("2026-10-27T13:00:00Z"))).toEqual({ state: "watching", left: "33 h 42 min left", until: "2026-10-28T22:42:00.000Z" });
  });
  it("ends with no call back after 48 hours, or with the call back's time", () => {
    expect(callBackWatch({ placedAt: placed, outcome: "no_answer" }, null, new Date("2026-10-29T00:00:00Z"))).toMatchObject({ state: "waiting" });
    expect(callBackWatch({ placedAt: placed, outcome: "no_answer" }, { calledBack: false, at: "2026-10-28T22:42:00Z" }, new Date("2026-10-29T00:00:00Z"))).toMatchObject({ state: "none" });
    expect(callBackWatch({ placedAt: placed, outcome: "left_voicemail" }, { calledBack: true, at: "2026-10-27T15:00:00Z" }, new Date())).toMatchObject({ state: "called_back", at: "2026-10-27T15:00:00Z" });
  });
  it("has nothing to watch after an answered call", () => {
    expect(callBackWatch({ placedAt: placed, outcome: "answered" }, null, new Date("2026-10-27T13:00:00Z"))).toEqual({ state: "answered" });
  });
});

describe("areas", () => {
  it("lists Florida's metros and its 67 counties, and the Texas counties, each with one key", () => {
    expect(AREAS.filter((a) => a.state === "FL" && a.name.endsWith(" County"))).toHaveLength(67);
    expect(new Set(AREAS.map((a) => a.key)).size).toBe(AREAS.length);
    expect(AREAS.find((a) => a.key === "tampa-bay")).toEqual({ key: "tampa-bay", name: "Tampa Bay", state: "FL" });
    expect(areaKey("Glades County", "FL")).toBe("glades-county-fl");
    expect(AREAS.find((a) => a.key === "glades-county-fl")).toEqual({ key: "glades-county-fl", name: "Glades County", state: "FL" });
  });
  it("offers a Texas county only while Texas is on, and says why in words", () => {
    const off = areaChoices(false).find((c) => c.key === "harris-county-tx")!;
    expect(off).toMatchObject({ label: "Harris County, TX: Unavailable, Texas needs registration first", disabled: true });
    expect(areaChoices(true).find((c) => c.key === "harris-county-tx")).toMatchObject({ label: "Harris County, TX", disabled: false });
    expect(areaChoices(false).find((c) => c.key === "glades-county-fl")).toMatchObject({ label: "Glades County, FL", disabled: false });
  });
});

describe("Approve all shown (Screen decision 4)", () => {
  const lead = (id: number, passed = true, approvedAt: string | null = null, email = true) => ({ id, email1: email ? { passed, approvedAt } : null });
  const leads = [lead(1), lead(2), lead(3, false), lead(4, true, "2026-10-27T10:00:00Z"), lead(5, true, null, false), lead(6)];
  it("approves only the opened emails, in the order they were opened", () => {
    expect(approvableShown(leads, [6, 1]).map((l) => l.id)).toEqual([6, 1]);
    expect(approvableShown(leads, [])).toEqual([]);
  });
  it("never an email that did not pass both checks, one approved already, or a lead with no email", () => {
    expect(approvableShown(leads, [1, 2, 3, 4, 5, 6]).map((l) => l.id)).toEqual([1, 2, 6]);
  });
  it("never a lead that left the list (skipped or approved elsewhere)", () => {
    expect(approvableShown(leads.filter((l) => l.id !== 2), [2, 6]).map((l) => l.id)).toEqual([6]);
  });
});

// R6c-3 fix round 2 (EN460 I3; Ruling EN461): a released lead whose run ended before its email went is "ended", with the run's reason
describe("an ended lead (R6c-3's state ended)", () => {
  it("reads Ended: and its reason in plain words", () => {
    expect(endedWords("outreach_blocked")).toBe("Ended: its address or its domain asked not to get prospecting email");
    expect(endedWords("gmail_bad_recipient")).toBe("Ended: the address does not exist");
    expect(endedWords("completed")).toBe("Ended: its sequence finished before its first email went");
    expect(endedWords("exited")).toBe("Ended: its sequence was stopped before its first email went");
    expect(endedWords("failed")).toBe("Ended: its sending step failed");
  });
  it("says any other code in words, never a vendor's name", () => {
    expect(endedWords("contact_dnd")).toBe("Ended: its sequence stopped (contact dnd)");
    expect(endedWords(null)).toBe("Ended: its sequence stopped");
    for (const code of ["outreach_blocked", "gmail_bad_recipient", "completed", "exited", "failed", "outreach_not_approved", "outreach_no_lead", "outreach_step_gone"]) {
      expect(endedWords(code), code).not.toMatch(VENDORS);
    }
  });
});
