import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { FINDINGS } from "@/lib/business-audit/checks";
import { auditSchema, BOOK_WHAT_DEFAULT, BOOKING_TWINS, INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import { claimProblems } from "@/lib/funding/claims";
import { loadAllPacks } from "@/lib/packs/load";

const packs = loadAllPacks();
const blocks = Object.entries(INDUSTRY_AUDITS);

// A block that passes, to break one rule at a time.
const good = {
  search_term: "plumber",
  book_what: "book a visit",
  test_question: "Can someone come out this week?",
  questions: ["Who is a good plumber in {city}?"],
  offers: ["financing"],
  signals: [{ key: "no_emergency_service", name: "Emergency service", stop: 4, words: ["24/7"], lack: "emergency service", need: "Emergency service, stated on the site",
    why_basis: "assumption", severity: 2 }],
  needs: { no_online_booking: "A way to book a visit online" },
  gains: [{ finding: "call_not_answered", estimates: ["missed_calls_recovered"] }, { finding: "no_emergency_service", estimates: ["missed_calls_recovered"] }],
};
const messages = (block: unknown) => {
  const result = auditSchema.safeParse(block);
  return result.success ? [] : result.error.issues.map((i) => i.message);
};

test("the fixture block passes", () => expect(messages(good)).toEqual([]));

test("an audit question without {city} is refused", () => {
  expect(messages({ ...good, questions: ["Who is a good plumber near me?"] })).toEqual(['audit question "Who is a good plumber near me?" has no {city}']);
});

test("an audit need for an unknown finding key is refused", () => {
  expect(messages({ ...good, needs: { no_such_thing: "Something" } })).toEqual(['audit need "no_such_thing" names no finding or signal']);
});

test("a gain on an unknown finding is refused", () => {
  expect(messages({ ...good, gains: [{ finding: "no_such_thing", estimates: ["missed_calls_recovered"] }] })).toEqual(['audit gain "no_such_thing" names no finding or signal']);
});

test("a V signal without a source or link is refused", () => {
  const v = { ...good.signals[0]!, why: "A sourced fact", why_basis: "V" };
  expect(messages({ ...good, signals: [v] })).toEqual(['audit signal "no_emergency_service" is V, so it needs why_source and why_url']);
  expect(messages({ ...good, signals: [{ ...v, why_source: "Source", why_url: "https://example.com/page" }] })).toEqual([]);
});

test("a signal may not reuse a generic finding key", () => {
  expect(messages({ ...good, signals: [{ ...good.signals[0]!, key: "no_online_booking" }] })).toContain('audit signal "no_online_booking" is a generic finding key');
});

test("hvac, plumbing, roofing, law-firm and med-spa have an audit block, and the ai-agency industry list names each", () => {
  expect(Object.keys(INDUSTRY_AUDITS).sort()).toEqual(["hvac", "law-firm", "med-spa", "plumbing", "roofing"]);
  const industry = packs.find((p) => p.key === "ai-agency")!.fields.find((f) => f.key === "industry")!;
  for (const key of Object.keys(INDUSTRY_AUDITS)) {
    const pack = packs.find((p) => p.key === key);
    expect(pack, key).toBeDefined();
    expect(industry.options, key).toContain(pack!.name); // prefillDraft finds the pack by its name
  }
  expect(industry.options).toEqual(["HVAC", "Plumbing", "Roofing", "Law firm", "Med spa", "Other"]);
});

test("every audit gain names an ROI estimate of its pack", () => {
  for (const [key, block] of blocks) {
    const estimates = new Set(packs.find((p) => p.key === key)!.roi!.estimates.map((e) => e.key));
    for (const gain of block.gains) for (const e of gain.estimates) expect(estimates.has(e), `${key}: audit gain "${gain.finding}" names "${e}", which is not an ROI estimate of this pack`).toBe(true);
  }
});

test("the gains are the plan's: call lacks to the call estimate, law's form and text lacks to faster replies, and none for reviews", () => {
  const gains = (key: string) => Object.fromEntries(INDUSTRY_AUDITS[key]!.gains.map((g) => [g.finding, g.estimates.join(",")]));
  const calls = (estimate: string) => ({ call_not_answered: estimate, no_callback: estimate, after_hours_not_answered: estimate });
  expect(gains("hvac")).toEqual(calls("missed_calls_recovered"));
  expect(gains("plumbing")).toEqual(calls("missed_calls_recovered"));
  expect(gains("roofing")).toEqual(calls("speed_to_lead"));
  expect(gains("law-firm")).toEqual({ ...calls("missed_calls_recovered"), no_web_form: "faster_form_and_chat_response", text_no_reply: "faster_form_and_chat_response" });
  expect(gains("med-spa")).toEqual({
    call_not_answered: "faster_lead_response", after_hours_not_answered: "faster_lead_response", no_online_booking: "faster_lead_response", no_consult_booking: "faster_lead_response",
  });
  // docs/research/industries/appointment-based/_shared.md: "Reviews are not given a dollar value".
  for (const [key, block] of blocks) for (const g of block.gains) expect(g.finding, key).not.toMatch(/^reviews_/);
});

test("the signals are the spec's (§5.14), and the offers each pack checks (§5.12)", () => {
  const signals = Object.fromEntries(blocks.map(([key, b]) => [key, b.signals.map((s) => s.key)]));
  expect(signals).toEqual({
    "med-spa": ["no_before_after_gallery", "no_provider_credentials", "no_consult_booking"],
    hvac: ["no_maintenance_plan", "no_emergency_service"],
    plumbing: ["no_emergency_service", "no_maintenance_plan"],
    roofing: ["no_insurance_claim_help"],
    "law-firm": ["no_free_consultation_path", "no_practice_areas", "no_after_hours_intake"],
  });
  // The trades' maintenance plan is their own signal (no_maintenance_plan), so the generic membership offer is not checked twice.
  const offers = Object.fromEntries(blocks.map(([key, b]) => [key, [...b.offers].sort()]));
  expect(offers).toEqual({ "med-spa": ["financing", "membership"], hvac: ["financing"], plumbing: ["financing"], roofing: ["financing"], "law-firm": [] });
});

// Ruling EN374: a source whose address names AI or a tool is dropped, and its fact is our assumption, worded with no sourced figure.
test("med spa: the gallery need asks for written photo consent, and the consult why is our assumption with no link and no figure", () => {
  const spa = INDUSTRY_AUDITS["med-spa"]!;
  expect(spa.signals.find((s) => s.key === "no_before_after_gallery")!.need).toMatch(/with written photo consent$/);
  const consult = spa.signals.find((s) => s.key === "no_consult_booking")!;
  expect(consult).toMatchObject({ why_basis: "assumption", why_source: "Assumption" });
  expect(consult.why_url).toBeUndefined();
  expect(consult.why).not.toMatch(/\d/);
  expect(spa.test_question).toBe("Do you have consult openings this week?");
  expect(spa.search_term).toBe("med spa");
});

test("the consult signals are met by any booking the site shows (review I3)", () => {
  const metBy = Object.fromEntries(Object.values(INDUSTRY_AUDITS).flatMap((b) => b.signals.filter((s) => s.met_by).map((s) => [s.key, s.met_by])));
  expect(metBy).toEqual({ no_consult_booking: "booking", no_free_consultation_path: "booking" });
});

// EN374: claimProblems reads "AI" only in capitals, so a link is checked word by word in capitals: no link a report may print names AI or
// a tool (every audit signal's why_url, and the input urls and estimate why_urls of the five audit packs, whose gains the report shows).
test("no source link names AI or a tool (EN374)", () => {
  const toolWords = (url: string) =>
    claimProblems(url.split(/[^a-z0-9]+/i).filter(Boolean).join(" ").toUpperCase()).filter((p) => p.endsWith("names a tool. Client copy names only the business."));
  const links = [
    ...blocks.flatMap(([key, b]) => b.signals.flatMap((s) => (s.why_url ? [[key, s.why_url] as const] : []))),
    ...packs.filter((p) => Object.hasOwn(INDUSTRY_AUDITS, p.key))
      .flatMap((p) => [...p.roi!.inputs.map((i) => i.url), ...p.roi!.estimates.map((e) => e.why_url)].flatMap((u) => (u ? [[p.key, u] as const] : []))),
  ];
  expect(links.length).toBeGreaterThan(8); // 10 since EN405 dropped the vendor links (Invoca, Zenoti)
  for (const [key, url] of links) expect(toolWords(url), `${key}: ${url}`).toEqual([]);
  expect(toolWords("https://www.zenoti.com/thecheckin/ai-receptionist-medspa-survey-results")).not.toEqual([]); // the check reads it
});

test("roofing never suggests a deductible waiver or rebate", () => {
  expect(JSON.stringify(INDUSTRY_AUDITS.roofing)).not.toMatch(/deductible|rebate|waive/i);
});

test("every audit string passes the claims check, and no need says CRM", () => {
  for (const [key, b] of blocks) {
    const strings = [b.search_term, b.test_question, ...b.questions, ...Object.values(b.needs ?? {}),
      ...b.signals.flatMap((s) => [s.lack, s.need, s.why ?? "", s.why_source ?? ""])];
    for (const s of strings) expect(claimProblems(s), `${key}: ${s}`).toEqual([]);
    for (const s of [...Object.values(b.needs ?? {}), ...b.signals.map((x) => x.need)]) expect(s, key).not.toMatch(/\bCRM\b/i);
  }
});

test("the audit content lives in TypeScript, not in pack JSON (EN367)", () => {
  for (const key of Object.keys(INDUSTRY_AUDITS)) {
    expect(JSON.parse(readFileSync(`packs/overlays/${key}.json`, "utf8")), key).not.toHaveProperty("audit");
  }
  for (const key of Object.keys(FINDINGS)) expect(INDUSTRY_AUDITS["med-spa"]!.signals.some((s) => s.key === key), key).toBe(false);
});

// Task AU-1 (spec §9.1, §9.2): the walk-through's pack words. Each pack says what a visitor books; each signal has its item name and its stop
// (how to reach the business is stop 4, what a visitor weighs before booking stop 5).
test("each pack says what a visitor books, and the generic checks book an appointment", () => {
  expect(Object.fromEntries(blocks.map(([key, b]) => [key, b.book_what]))).toEqual({
    "med-spa": "book a consult", hvac: "book a visit", plumbing: "book a visit", roofing: "book an inspection", "law-firm": "book a consultation",
  });
  expect(BOOK_WHAT_DEFAULT).toBe("book an appointment");
  expect(messages({ ...good, book_what: undefined })).not.toEqual([]);
});

test("every signal has its item name and its stop, as the spec's table", () => {
  expect(Object.fromEntries(blocks.flatMap(([, b]) => b.signals.map((s) => [s.key, `${s.name} · ${s.stop}`])))).toEqual({
    no_before_after_gallery: "Before-and-after gallery · 5", no_provider_credentials: "Provider names and credentials · 5", no_consult_booking: "Book a consultation · 5",
    no_maintenance_plan: "Maintenance plan · 5", no_emergency_service: "Emergency service · 4", no_insurance_claim_help: "Storm and claim help · 5",
    no_free_consultation_path: "Request a consultation · 5", no_practice_areas: "Practice areas · 5", no_after_hours_intake: "After-hours contact · 4",
  });
  for (const [, b] of blocks) for (const s of [...b.signals.map((x) => x.name), b.book_what]) expect(claimProblems(s), s).toEqual([]);
  expect(messages({ ...good, signals: [{ ...good.signals[0]!, stop: 6 }] })).not.toEqual([]);
  expect(messages({ ...good, signals: [{ ...good.signals[0]!, name: undefined }] })).not.toEqual([]);
});

test("BOOKING_TWINS are the signals met by booking, in pack order", () => {
  expect(BOOKING_TWINS).toEqual(["no_consult_booking", "no_free_consultation_path"]);
});
