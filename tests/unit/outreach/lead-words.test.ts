// Task R6a-7 (Screen decisions 13 and 14; R6a-5's report: words for lead_gen and check_failed): the prospecting screens' words. Every reason
// a business did not make it, every skip reason, hook, run state and fact source has plain words, and none names a vendor or a tool.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AREAS, areaChoices, areaKey } from "@/lib/outreach/areas";
import {
  approvableShown, approveAllOf, callBackWatch, DIDNT_WORDS, endedWords, didntRows, erasedWords, factSource, firstEmailWords, HOOK_WORDS, RUN_STATUS_WORDS, SKIP_WORDS, START_PROBLEM_WORDS,
  pausedWords, SOURCE_STOPPED_LINE, sourceStopped, statedWords, strengthWords, tradesWords, yieldWords,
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
    for (const problem of ["postal_address", "sequence", "company_name", "mailbox"]) expect(START_PROBLEM_WORDS[problem]).toBeTruthy();
  });
  // R6c-4 merge gate (C232, R6a-7's review R7): exactly the codes private.outbound_start_problems answers; the mailbox's needs a passed seed test
  it("has words for exactly the start problems the database names, and the mailbox's say it needs a passed seed test", () => {
    const sql = readFileSync("supabase/migrations/20261027124254_outreach_deliverability.sql", "utf8");
    const start = sql.slice(sql.indexOf("create or replace function private.outbound_start_problems("));
    const codes = [...start.slice(0, start.indexOf("\n$$;")).matchAll(/then '([a-z_]+)' end/g)].map((m) => m[1]).sort();
    expect(Object.keys(START_PROBLEM_WORDS).sort()).toEqual(codes);
    expect(START_PROBLEM_WORDS.mailbox).toBe("An outreach mailbox that can be read and passed its newest seed test. Connect one and record a seed test in Settings, Sending.");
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
  // R6b-4 fix round 1 (EN467): never an email that quotes a site check over 30 days old (B4); at most 20 at once (B15)
  it("never an email that quotes a stale finding", () => {
    expect(approvableShown(leads.map((l) => (l.id === 1 && l.email1 ? { ...l, email1: { ...l.email1, stale: true } } : l)), [1, 6]).map((l) => l.id)).toEqual([6]);
  });
  // merge gate (EN469, N2): the cap is Approve all shown's only; every opened, passed card keeps its own Approve
  it("20 at a time for Approve all shown, never fewer cards with their own Approve", () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ id: 100 + i, email1: { passed: true, approvedAt: null } }));
    const shown = approvableShown(many, many.map((l) => l.id));
    expect(shown).toHaveLength(25);
    expect(approveAllOf(shown).map((l) => l.id)).toEqual(many.slice(0, 20).map((l) => l.id));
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
  // fix round 1 (EN462, review R4): the engine's stop codes and R6c-4's held_too_long:<hold> in words; an unknown code never shows
  it("says the engine's stops and a step held too long in words", () => {
    expect(endedWords("dnd")).toBe("Ended: it is on Do not disturb");
    expect(endedWords("opted_out")).toBe("Ended: it asked not to get more email");
    expect(endedWords("email_bounced")).toBe("Ended: an email to the address bounced");
    expect(endedWords("held_too_long:ob011")).toBe("Ended: it waited more than 5 business days to send, because its mailbox was paused");
    expect(endedWords("held_too_long:ob099")).toBe("Ended: it waited more than 5 business days to send");
    expect(endedWords("held_too_long")).toBe("Ended: it waited more than 5 business days to send");
  });
  // R6c-4 merge gate (C232): every hold that can end a prospecting lead (held_too_long:<code>): the outreach gate's holds, read from the send
  // gate's outreach branch, and the engine's own holds of an outreach step
  it("says every hold R6c-4 can end a lead with, in words", () => {
    const sql = readFileSync("supabase/migrations/20261029032540_outreach_answers.sql", "utf8"); // R6d-2's outbound_held_end (EN479 M1)
    const newest = readFileSync("supabase/migrations/20261029141220_outreach_send_later.sql", "utf8"); // the newest send gate (R6f-1)
    const gate = newest.slice(newest.indexOf("create or replace function private.send_gate("));
    const branch = gate.slice(gate.indexOf("if p_purpose = 'outreach' then"), gate.indexOf("return private.gate_result('send', null, null, null, false);"));
    // a wait the prospect asked for (OB054) never ends a lead: outbound_held_end passes it over, so it needs no words here
    const heldEnd = sql.slice(sql.indexOf("create or replace function public.outbound_held_end("));
    expect(heldEnd).toContain("and e.error_code is distinct from 'OB054'");
    const fromGate = [...branch.matchAll(/gate_result\('hold', '([A-Z0-9_]+)'/g)].map((m) => m[1]!).filter((code) => code !== "OB054");
    expect(fromGate).toEqual(expect.arrayContaining(["OB049", "OB052", "OB033"]));
    const engine = ["TRANSIENT", "CLOSED_DAY", "OB015", "OB011", "CONNECTION_INVALID", "GATE_ERROR", "ZONE_NEEDED"]; // step.ts holds of an outreach send
    for (const code of [...fromGate, ...engine]) {
      const words = endedWords(`held_too_long:${code.toLowerCase()}`);
      expect(words, code).toMatch(/^Ended: it waited more than 5 business days to send, because [a-z]/);
      expect(words, code).not.toMatch(/_|\bob\d/i);
    }
    expect(endedWords("held_too_long:ob049")).toBe("Ended: it waited more than 5 business days to send, because its address source was stopped");
    expect(endedWords("held_too_long:ob033")).toBe("Ended: it waited more than 5 business days to send, because a fact it quoted was out of date or no longer open");
    // EN472 W3: OB015 also holds a mailbox whose mail could not be read for 30 minutes
    expect(endedWords("held_too_long:ob015")).toBe("Ended: it waited more than 5 business days to send, because its mailbox was not connected or its mail could not be read");
  });
  // R6c-4 merge gate (C232, EN465 N1): a Ready or approved lead whose address source is stopped says so; a lifted stop or a contacted lead does not
  it("says a lead's address source is stopped while the stop stands and its first email has not gone", () => {
    expect(SOURCE_STOPPED_LINE).toBe("Its address source is stopped");
    const stops = new Set(["upload", "unknown"]);
    expect(sourceStopped(stops, "upload", "ready")).toBe(true);
    expect(sourceStopped(stops, "upload", "approved")).toBe(true);
    expect(sourceStopped(stops, null, "approved")).toBe(true); // no recorded source reads as unknown
    expect(sourceStopped(stops, "site", "approved")).toBe(false);
    expect(sourceStopped(stops, "upload", "contacted")).toBe(false);
    expect(sourceStopped(new Set(), "upload", "ready")).toBe(false);
  });
  it("says any other code in plain words with no code, never a vendor's name", () => {
    expect(endedWords("contact_dnd")).toBe("Ended: its sequence stopped");
    expect(endedWords(null)).toBe("Ended: its sequence stopped");
    for (const code of ["outreach_blocked", "gmail_bad_recipient", "completed", "exited", "failed", "outreach_not_approved", "outreach_no_lead", "outreach_step_gone",
      "dnd", "opted_out", "email_bounced", "held_too_long:ob011", "held_too_long:ob099", "something_new"]) {
      expect(endedWords(code), code).not.toMatch(VENDORS);
      expect(endedWords(code), code).not.toMatch(/_|\bob\d/i);
    }
  });
});

// Fix round 1 (EN462, review R1): a Ready lead's missing first email says whether it is still coming or could not be written
describe("a lead's first email that is not there", () => {
  it("says it is being written, it could not be written, or it comes at Ready", () => {
    expect(firstEmailWords("ready", false)).toBe("Its first email is being written.");
    expect(firstEmailWords("ready", true)).toBe("We could not write this email.");
    expect(firstEmailWords("check", false)).toBe("Its first email is written once the lead is ready.");
    expect(firstEmailWords("check", true)).toBe("Its first email is written once the lead is ready.");
  });
});

// Fix round 1 (EN462, review R2): after Erase, what went and what stayed, and why
describe("what Erase removed and kept", () => {
  it("says what went", () => {
    expect(erasedWords({ contact: "removed", company: "removed" })).toEqual(["The lead was erased.", "Its contact was removed from Contacts.", "Its company was removed from Companies."]);
    expect(erasedWords({})).toEqual(["The lead was erased."]);
  });
  it("says what stayed and why, in words", () => {
    expect(erasedWords({ contact: "message", company: "contact" })).toEqual([
      "The lead was erased.",
      "Its contact stays in Contacts: a message was sent to it or came from it, and send records are kept for the sending limits.",
      "Its company stays in Companies: a contact still belongs to it.",
    ]);
    expect(erasedWords({ contact: "not_asked", company: "not_asked" }).slice(1)).toEqual(["Its contact stays in Contacts, as you chose.", "Its company stays in Companies, as you chose."]);
    expect(erasedWords({ contact: "not_made" })[1]).toBe("Its contact stays in Contacts: it was there before this lead.");
    expect(erasedWords({ contact: "deal" })[1]).toBe("Its contact stays in Contacts: it has a deal.");
    expect(erasedWords({ contact: "appointment" })[1]).toBe("Its contact stays in Contacts: it has an appointment.");
    expect(erasedWords({ contact: "workflow" })[1]).toBe("Its contact stays in Contacts: it is in another workflow.");
    expect(erasedWords({ contact: "other_lead" })[1]).toBe("Its contact stays in Contacts: another lead uses it.");
    expect(erasedWords({ company: "audit" })[1]).toBe("Its company stays in Companies: it has a full audit.");
    expect(erasedWords({ company: "grant_workspace" })[1]).toBe("Its company stays in Companies: it has a grant workspace.");
    expect(erasedWords({ contact: "nonsense", company: "nonsense" }).slice(1)).toEqual(["Its contact stays in Contacts.", "Its company stays in Companies."]);
  });
});

// Fix round 1 (EN462, review R8): the run page's setup in words, never a key or a code
describe("the run's setup", () => {
  it("names the trades as New run offers them", () => {
    expect(tradesWords(["hvac", "plumbing", "law"])).toBe("HVAC, Plumbing, Law firms");
    expect(tradesWords([])).toBe("None");
  });
  it("says a run paused by itself in words, and nothing for a person's pause", () => {
    expect(pausedWords("manual")).toBeNull();
    expect(pausedWords(null)).toBeNull();
    expect(pausedWords("some_new_reason")).toBe("This run paused by itself. An owner or admin can resume it.");
  });
});

// Fix round 1 (EN462, review R8): which of the lead's facts the email states, with the right noun
describe("the facts an email states", () => {
  it("says fact for one and facts for more", () => {
    expect(statedWords([2])).toBe("It states fact 2 of this lead.");
    expect(statedWords([2, 3])).toBe("It states facts 2 and 3 of this lead.");
    expect(statedWords([1, 2, 4])).toBe("It states facts 1, 2, and 4 of this lead.");
    expect(statedWords([])).toBeNull();
  });
});
