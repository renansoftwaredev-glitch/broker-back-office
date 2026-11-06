import { expect, test } from "vitest";
import { type AuditBlock, INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import type { AuditCheck, AuditDetail, AuditFinding } from "@/lib/business-audit/load";
import { auditFactsCheck, type AuditReport, buildAuditReport, REPORT_CAPS } from "@/lib/business-audit/report";
import { CATALOG, type CatalogRow } from "@/lib/proposals/catalog";
import { live, roiPack } from "../../fixtures/proposal";

// Audit Task 12 (spec §3, §6, §8): the one-page report from the stored findings. A registry fixture, never MODULES (the calendar module
// went live with R5a-3, and others follow).
let nextId = 1;
const evidence = (kind = "pages_read") => ({ id: nextId++, kind, url: "https://lumen.example/", pages: ["https://lumen.example/"], capturedAt: "2026-10-10T15:00:00Z", quote: null, note: null, file: false });
const finding = (key: string, check: AuditFinding["check"], severity: number, sentence = `Sentence for ${key}.`, over: Partial<AuditFinding> = {}): AuditFinding => ({
  id: nextId++, check, key, kind: "lack", severity, sentence, measuredAt: "2026-10-10T15:00:00Z", reason: null, evidence: [evidence()], tool: null, origin: "automatic", metBy: null, ...over,
});
const tool = (name: string, catalog: string | null) =>
  finding("tool_seen", "tools", 1, "We saw a booking tool on your home page on Oct 10, 2026.", { kind: "info", tool: { name, catalog }, evidence: [evidence("page")] });
const checks = (over: Partial<Record<string, AuditCheck["status"]>> = {}): AuditCheck[] =>
  ["speed", "search", "answers", "booking", "response", "reviews", "profile", "ads", "social", "competitors", "tools", "offers", "basics", "industry"]
    .map((key) => ({ key: key as AuditCheck["key"], label: key, status: over[key] ?? "done", reason: null, reasonCode: null }));

function audit(findings: AuditFinding[], over: Partial<AuditDetail> = {}): AuditDetail {
  return {
    id: 9, url: "https://lumen.example/", status: "review", packKey: "med-spa", placeId: null, city: "Austin, TX", startedAt: "2026-10-10T15:00:00Z", reviewedAt: null,
    requestedBy: null, company: "Lumen Aesthetics", domain: "lumen.example", deal: null, checks: checks(), automated: { done: 9, total: 9 },
    parts: [{ key: "booking", label: "booking", findings }], dismissed: [],
    people: { tests: [], observations: {}, phones: [], texting: false, profiles: [], pagesRead: 9 }, report: null,
    found: [], unsure: [], picture: null, walkReady: false, builder: null, requestPages: [], items: { packKey: "med-spa", place: null, texting: false, profiles: 0, checks: [], findings: [], tests: [] },
    ...over,
  };
}
const build = (
  a: AuditDetail,
  over: { modules?: ReturnType<typeof live>; show?: Record<string, boolean>; pack?: ReturnType<typeof roiPack>; block?: AuditBlock; catalog?: CatalogRow[] } = {},
) =>
  buildAuditReport({
    audit: a, pack: over.pack ?? roiPack("med-spa"), audit_block: over.block ?? INDUSTRY_AUDITS["med-spa"] ?? null, catalog: over.catalog ?? CATALOG, modules: over.modules ?? live("crm"),
    prepared_by: "Dana", show_estimates: over.show ?? {}, today: "2026-10-12", zone: "America/Chicago",
  });
const report = (r: ReturnType<typeof build>): AuditReport => {
  if (!r.report) throw new Error(`no report: ${r.blockers.join("; ")}`);
  return r.report;
};

test("lacks are capped at 6 by severity, and the rest are counted as more", () => {
  const lacks = [
    finding("no_title", "search", 2), finding("call_not_answered", "response", 4), finding("no_online_booking", "booking", 3), finding("no_web_form", "booking", 2),
    finding("no_privacy_policy", "basics", 2), finding("no_callback", "response", 4), finding("no_faq", "answers", 2), finding("no_description", "search", 2),
  ];
  const r = report(build(audit(lacks)));
  expect(r.lacks).toHaveLength(REPORT_CAPS.lacks);
  expect(r.lacks.map((l) => l.key).slice(0, 3)).toEqual(["call_not_answered", "no_callback", "no_online_booking"]);
  expect(r.lacks.map((l) => l.n)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(r.more).toBe(2);
  expect(r.glance.gaps).toBe(8);
});

test("a need shared by two lacks is shown once with both lack numbers", () => {
  const r = report(build(audit([finding("call_not_answered", "response", 4), finding("after_hours_not_answered", "response", 4)])));
  expect(r.needs).toEqual([{ lacks: [1, 2], sentence: "Every call answered or returned within minutes, day and night" }]);
});

test("a T, NP or unverified lowest price counts nothing", () => {
  const r = report(build(audit([tool("Podium", "Podium"), tool("Tidio", "Tidio")]), { modules: live(...(["crm", "inbox", "campaigns", "calendar", "ai_agents"] as const)) }));
  const notChecked = "not checked on the vendor's page";
  expect(r.save.map((s) => [s.tool, s.counted, s.reason])).toEqual([["Podium", false, notChecked], ["Tidio", false, notChecked]]);
  expect(r.save_total).toBeNull();
});

// fix round 2, R-M3: a price our catalog did not read on the vendor's own page is never cited to that page; its label keeps the basis words
test("a tool whose cheaper plan is unverified counts nothing and cites no source", () => {
  const r = report(build(audit([tool("HubSpot", "HubSpot")]), { modules: live("crm", "inbox", "campaigns", "website_forms") }));
  expect(r.save[0]).toMatchObject({ tool: "HubSpot", counted: false, reason: "not checked on the vendor's page", price: { value: 2000, unit: "money", kind: "assumption" } });
  expect(r.save[0]!.price!.source).toBeUndefined();
  expect(r.save[0]!.price_label).toMatch(/not verified on the vendor page/);
  expect(r.sources.filter((s) => s.kind === "catalog price")).toEqual([]);
  expect(auditFactsCheck(r)).toEqual([]);
});

test("a tool on a planned module is listed, not counted", () => {
  const r = report(build(audit([tool("Calendly", "Calendly")]), { modules: live("crm") }));
  expect(r.save[0]).toMatchObject({ tool: "Calendly", counted: false, reason: "replaced once ours is ready" });
});

// Task AR-4b fix round 1, carry C379 (EN595): the reason named the module's roadmap ("Replaced when the AI receptionist ship"), which the
// report's own word check refuses, so an audit that saw an answering service could not be frozen. It now names no module.
test("a checked replace row on a planned module freezes, and its reason names no module and no AI word", () => {
  const built = build(audit([tool("Goodcall", "Goodcall")]), { modules: live("crm") });
  expect(built.blockers).toEqual([]);
  expect(built.report!.save[0]).toMatchObject({ tool: "Goodcall", counted: false, reason: "replaced once ours is ready" });
  expect(built.report!.save[0]!.reason).not.toMatch(/\bAI\b|receptionist|ship/);
});

test("a V tool on a live module counts its lowest price, labelled if you pay for it", () => {
  const r = report(build(audit([tool("Calendly", "Calendly")]), { modules: live("crm", "calendar") }));
  expect(r.save[0]).toMatchObject({ tool: "Calendly", counted: true, reason: null, price: { value: 1000, unit: "money", kind: "sourced" } });
  expect(r.save[0]!.price_label).toMatch(/List price/);
  expect(r.save_total).toMatchObject({ value: 1000, kind: "computed" });
  expect(r.sources[r.save[0]!.price!.source! - 1]).toMatchObject({ kind: "catalog price", url: expect.stringMatching(/^https:\/\//) });
  // a tool the catalog does not price is listed as not published
  expect(report(build(audit([tool("Vagaro", null)]))).save[0]).toMatchObject({ counted: false, reason: "price not published", price: null });
});

// fix round 1, I2 (EN396 (7)): a total never adds prices of different units; each row keeps its unit
test("counted savings are added only when their units match; a per-seat price is never added to a flat one", () => {
  const modules = live("crm", "calendar", "automations", "inbox", "campaigns", "website_forms", "billing");
  const flat = report(build(audit([tool("Acuity Scheduling", "Acuity Scheduling")]), { modules }));
  expect(flat.save[0]).toMatchObject({ counted: true, per_user: false, unit: "flat, 1 calendar" });
  expect(flat.save_total).toMatchObject({ value: 1600 });
  const seat = report(build(audit([tool("Calendly", "Calendly")]), { modules }));
  expect(seat.save_total).toMatchObject({ value: 1000 });
  expect(seat.save_total_unit).toBe("per seat");
  expect(flat.save_total_unit).toBeNull();
  const mixed = report(build(audit([tool("Calendly", "Calendly"), tool("Acuity Scheduling", "Acuity Scheduling")]), { modules }));
  expect(mixed.save.filter((s) => s.counted)).toHaveLength(2);
  expect(mixed.save_total).toBeNull(); // shown apart, no single sum
  expect(auditFactsCheck(mixed)).toEqual([]);
  // a total over mixed units is refused at freeze time
  const forced = { ...mixed, save_total: { value: 2600, unit: "money" as const, kind: "computed" as const, formula: "Calendly + Acuity Scheduling" } };
  expect(auditFactsCheck(forced)).toContain("The savings total adds prices of different units.");
  expect(auditFactsCheck({ ...flat, save_total: { ...flat.save_total!, value: 999 } })).toContain("The savings total is not the sum of the counted prices.");
});

// fix round 2, R-M1: units are compared by the whole unit, not per_user alone: a per-location price (per_user false) is its own unit too
test("a per-location price is never added to a flat one, and alone it keeps its unit", () => {
  const modules = live("crm", "calendar", "automations", "inbox", "campaigns", "website_forms", "billing");
  const acuity = CATALOG.filter((r) => r.tool === "Acuity Scheduling" && r.price_cents !== null).sort((a, b) => a.price_cents! - b.price_cents!)[0]!;
  const branch: CatalogRow = { ...acuity, id: "branch-booker-basic", tool: "Branch Booker", plan: "Basic", unit: "per location", per_user: false, price_cents: 3000 };
  const catalog = [...CATALOG, branch];
  const both = report(build(audit([tool("Acuity Scheduling", "Acuity Scheduling"), tool("Branch Booker", "Branch Booker")]), { modules, catalog }));
  expect(both.save.filter((s) => s.counted).map((s) => s.unit).sort()).toEqual(["flat, 1 calendar", "per location"]);
  expect(both.save_total).toBeNull();
  expect(auditFactsCheck({ ...both, save_total: { value: 4600, unit: "money", kind: "computed", formula: "Acuity Scheduling + Branch Booker" } }))
    .toContain("The savings total adds prices of different units.");
  const alone = report(build(audit([tool("Branch Booker", "Branch Booker")]), { modules, catalog }));
  expect(alone.save_total).toMatchObject({ value: 3000 });
  expect(alone.save_total_unit).toBe("per location");
});

test("gains are never summed and assumption-based gains stay hidden until shown", () => {
  const lacks = [finding("call_not_answered", "response", 4), finding("no_callback", "response", 4), finding("no_online_booking", "booking", 3)];
  const hidden = report(build(audit(lacks)));
  const shown = report(build(audit(lacks), { show: { faster_lead_response: true, no_show_savings: true, reactivation_revenue: true } }));
  expect(shown.gains.length).toBeGreaterThanOrEqual(hidden.gains.length);
  expect(shown.gains.length).toBeLessThanOrEqual(REPORT_CAPS.gain);
  for (const g of hidden.gains) expect(g.label).toBe("Estimate");
  expect(shown.gains.some((g) => g.label === "Assumption")).toBe(true);
  expect(new Set(shown.gains.map((g) => g.need)).size).toBe(shown.gains.length); // one estimate once
  // the glance shows the single largest range, never a sum
  const largest = Math.max(...shown.gains.map((g) => g.estimate.base.value));
  expect(shown.glance.largest_gain?.base.value).toBe(largest);
  expect(auditFactsCheck(shown)).toEqual([]);
});

// fix round 1, M8: with two gains shown, the headline is the larger one, never their sum (kills the review's mutant H in the builder)
test("with two gains shown, the headline is the larger one and never their sum", () => {
  const block: AuditBlock = { ...INDUSTRY_AUDITS["med-spa"]!, gains: [{ finding: "call_not_answered", estimates: ["faster_lead_response", "no_show_savings"] }] };
  const r = report(build(audit([finding("call_not_answered", "response", 4)]), { block, show: { faster_lead_response: true, no_show_savings: true } }));
  expect(r.gains.map((g) => g.key)).toEqual(["faster_lead_response", "no_show_savings"]);
  const bases = r.gains.map((g) => g.estimate.base.value);
  expect(r.glance.largest_gain!.base.value).toBe(Math.max(...bases));
  expect(r.glance.largest_gain!.base.value).not.toBe(bases[0]! + bases[1]!);
  expect(auditFactsCheck(r)).toEqual([]);
});

test("med spa: the faster-replies gain shows $1,166–$4,663 with its formula when shown", () => {
  const r = report(build(audit([finding("call_not_answered", "response", 4)]), { show: { faster_lead_response: true } }));
  const g = r.gains.find((x) => x.key === "faster_lead_response")!;
  expect([g.estimate.conservative.value, g.estimate.base.value]).toEqual([116_600, 466_300]);
  expect(g.formula).toMatch(/\$1,398,833/);
});

// fix round 1, I3: a gain cites the sources of its sourced figures, and a figure whose source names AI or a tool (EN374) makes it an assumption
test("a gain cites its sourced figures' sources and only those; the Assumption flag follows its figures", () => {
  const r = report(build(audit([finding("call_not_answered", "response", 4)]), { show: { faster_lead_response: true } }));
  const g = r.gains.find((x) => x.key === "faster_lead_response")!;
  expect(g.label).toBe("Assumption");
  expect(g.sources.map((n) => r.sources[n - 1]!.name)).toEqual([expect.stringMatching(/^AmSpa 2024/)]); // its sourced factor (annual revenue)
  expect(r.sources.filter((s) => s.kind === "sourced")).toHaveLength(1); // no source of a figure the page does not use
  // with the growth share sourced too, the gain is an Estimate citing both
  const sourcedPack = roiPack("med-spa");
  const growth = sourcedPack.roi.inputs.find((i) => i.key === "extra_growth_share")!;
  Object.assign(growth, { basis: "sourced", source: "Med spa growth survey (association)", url: "https://www.americanmedspa.org/growth-survey" });
  const estimate = report(build(audit([finding("call_not_answered", "response", 4)]), { pack: sourcedPack }));
  expect(estimate.gains[0]).toMatchObject({ key: "faster_lead_response", label: "Estimate" });
  expect(estimate.gains[0]!.sources).toHaveLength(2);
  // the same with a source that names AI, or a software vendor (EN405: the probe's Zenoti page): dropped from Sources, so the gain is an
  // assumption, hidden until shown
  for (const [source, url] of [["ChatGPT growth survey", "https://openai.example/survey"], ["Zenoti med spa trends 2026", "https://www.zenoti.com/thecheckin/medspa-trends-2026"]]) {
    Object.assign(growth, { source, url });
    const dropped = report(build(audit([finding("call_not_answered", "response", 4)]), { pack: sourcedPack }));
    expect(dropped.gains, source).toEqual([]);
    const shown = report(build(audit([finding("call_not_answered", "response", 4)]), { pack: sourcedPack, show: { faster_lead_response: true } }));
    expect(shown.gains[0], source).toMatchObject({ label: "Assumption" });
    expect(shown.sources.map((s) => `${s.name} ${s.url}`).join(" "), source).not.toMatch(/ChatGPT|openai|Zenoti/i);
    expect(auditFactsCheck(shown), source).toEqual([]);
  }
});

// EN405 on the report (Audit D review I-1): an hvac call gain, switched on, cited Invoca. The pack's call figure is now our assumption.
test("an hvac or plumbing call gain cites no tool or vendor (EN405)", () => {
  for (const key of ["hvac", "plumbing"]) {
    const r = report(build(audit([finding("call_not_answered", "response", 4)], { packKey: key }), { pack: roiPack(key), block: INDUSTRY_AUDITS[key], show: { missed_calls_recovered: true } }));
    expect(r.gains.map((g) => [g.key, g.label]), key).toEqual([["missed_calls_recovered", "Assumption"]]);
    expect(r.sources.map((s) => `${s.name} ${s.url}`).join(" | "), key).not.toMatch(/invoca/i);
    expect(auditFactsCheck(r), key).toEqual([]);
  }
});

// Audit D review I-2: the tool check reads outside sources only. A business whose own address holds a tool word is audited and frozen as any
// other: its pages are what we observed, and a tool seen there is "seen on" its own address.
test("an audit of gemini-roofing.com freezes: the business's own address is never checked for tool words", () => {
  const own = () => ({ ...evidence("page"), url: "https://gemini-roofing.com/contact", pages: ["https://gemini-roofing.com/contact"] });
  const seen = tool("Calendly", "Calendly");
  seen.evidence = [own()];
  const a = audit([finding("no_online_booking", "booking", 3, undefined, { evidence: [own()] }), seen], { url: "https://gemini-roofing.com/", domain: "gemini-roofing.com", company: "Gemini Roofing" });
  const r = build(a);
  expect(r.blockers).toEqual([]);
  expect(r.report!.lacks[0]!.source).toBe(1);
  expect(r.report!.sources[0]).toMatchObject({ url: "https://gemini-roofing.com/contact", kind: "what we observed" });
  expect(r.report!.save[0]).toMatchObject({ tool: "Calendly", seen_on: "gemini-roofing.com/contact" });
  expect(auditFactsCheck(r.report!)).toEqual([]);
  // an outside source with the same word is still refused
  expect(auditFactsCheck({ ...r.report!, sources: [...r.report!.sources, { name: "Gemini study", url: "https://example.com/s", date: null, kind: "sourced" }] })).not.toEqual([]);
});

// EN405's exemption: a catalog price names the prospect's own tool on purpose, and "AI" in a product's name is its name.
test("a catalog price of the prospect's own HighLevel plan is cited to its pricing page", () => {
  const r = report(build(audit([tool("HighLevel", "HighLevel (GoHighLevel)")]), { modules: live("crm", "inbox", "campaigns", "calendar", "website_forms", "ai_agents") }));
  expect(r.save[0]).toMatchObject({ tool: "HighLevel", counted: true, price: { kind: "sourced" } });
  expect(r.sources).toContainEqual(expect.objectContaining({ name: "HighLevel (GoHighLevel) Starter, list price", url: "https://www.gohighlevel.com/pricing", kind: "catalog price" }));
  expect(auditFactsCheck(r)).toEqual([]);
});

test("auditFactsCheck refuses an estimate with no source, and a gain source out of range", () => {
  const r = report(build(audit([finding("call_not_answered", "response", 4)]), { show: { faster_lead_response: true } }));
  const g = r.gains[0]!;
  expect(auditFactsCheck({ ...r, gains: [{ ...g, label: "Estimate", sources: [] }] })).toContain("The gain for gap 1 cites no source for its figures.");
  expect(auditFactsCheck({ ...r, gains: [{ ...g, sources: [99] }] })).toContain("The gain for gap 1 cites a source that is not listed.");
});

test("checks a person never logged are listed as not checked", () => {
  const r = report(build(audit([finding("no_title", "search", 2)], { checks: checks({ response: "person", ads: "person", reviews: "skipped", speed: "failed" }) })));
  expect(r.not_checked).toEqual(expect.arrayContaining(["Test call and text: not checked", "Ads running: not checked", "Reviews: not checked", "Site speed and mobile: not checked"]));
});

test("auditFactsCheck fails on a lack without evidence", () => {
  const r = report(build(audit([finding("no_title", "search", 2)])));
  expect(auditFactsCheck({ ...r, lacks: [{ ...r.lacks[0]!, source: 0 }] })).toEqual(['Gap 1 has no source.']);
  // and the builder blocks a lack whose evidence rows are gone
  const blocked = build(audit([finding("no_title", "search", 2, "No title.", { evidence: [] })]));
  expect(blocked.report).toBeNull();
  expect(blocked.blockers).toContain("A gap has no evidence: No title.");
});

test("auditFactsCheck fails on an unlabelled number", () => {
  const r = report(build(audit([tool("Calendly", "Calendly")]), { modules: live("crm", "calendar") }));
  const bad = { ...r, save: [{ ...r.save[0]!, price: { value: 1000, unit: "money" } as never }] };
  expect(auditFactsCheck(bad)).toContain("A price has no label.");
  const unsourced = { ...r, save: [{ ...r.save[0]!, price: { value: 1000, unit: "money" as const, kind: "sourced" as const, source: 99 } }] };
  expect(auditFactsCheck(unsourced)).toContain("A sourced price has no source.");
});

test("auditFactsCheck fails on a sentence that names AI or a tool, and on a percentage made from test calls", () => {
  const r = report(build(audit([finding("no_title", "search", 2)])));
  expect(auditFactsCheck({ ...r, lacks: [{ ...r.lacks[0]!, sentence: "Your AI chatbot did not answer." }] })[0]).toMatch(/AI/);
  expect(auditFactsCheck({ ...r, lacks: [{ ...r.lacks[0]!, key: "call_not_answered", sentence: "50% of our calls rang out." }] })).toContain("Gap 1 makes a rate from test calls.");
  expect(auditFactsCheck({ ...r, glance: { ...r.glance, largest_gain: { conservative: { value: 1, unit: "money", kind: "computed", formula: "a" }, base: { value: 2, unit: "money", kind: "computed", formula: "b" } } } }))
    .toContain("The headline gain is not one of the gains shown.");
});

// fix round 1, I1 and M10: the report's day and its sources' dates are the account's, in words
test("the report's date and its sources' dates are the account's day, in words", () => {
  const late = (f: AuditFinding) => ({ ...f, evidence: f.evidence.map((e) => ({ ...e, capturedAt: "2026-10-25T02:00:00Z" })) });
  const r = report(build(audit([late(finding("no_title", "search", 2))], { startedAt: "2026-10-25T02:00:00Z" })));
  expect(r.checked_on).toBe("2026-10-24");
  expect(r.sources[0]).toMatchObject({ date: "Oct 24, 2026" });
  const priced = report(build(audit([tool("Calendly", "Calendly")]), { modules: live("crm", "calendar") }));
  expect(priced.sources.find((s) => s.kind === "catalog price")!.date).toMatch(/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/);
});

// Audit D re-review R-1 (EN407): two observations of one source on different days are two sources, each with its own day. The call and
// the text, logged two days apart, both read "Our test calls and texts"; one entry dated by the first made the text read the call's day.
const callAndText = (): AuditFinding[] => {
  const on = (f: AuditFinding, capturedAt: string) => ({ ...f, evidence: f.evidence.map((e) => ({ ...e, kind: "person", capturedAt })) });
  return [
    on(finding("call_not_answered", "response", 4, "Our call on Oct 10, 2026 at 2:14 pm rang out."), "2026-10-10T19:14:00Z"),
    on(finding("text_no_reply", "response", 4, "Our text on Oct 13, 2026 at 10:02 am got no reply within a day."), "2026-10-13T15:02:00Z"),
  ];
};
test("a call and a text from the same source, two days apart, each cite a source with its own day (R-1)", () => {
  const r = report(build(audit(callAndText())));
  expect(r.sources).toEqual([
    { name: "Our test calls and texts", url: null, date: "Oct 10, 2026", kind: "what we observed" },
    { name: "Our test calls and texts", url: null, date: "Oct 13, 2026", kind: "what we observed" },
  ]);
  expect(r.lacks.map((l) => [l.key, l.source])).toEqual([["call_not_answered", 1], ["text_no_reply", 2]]);
  // the same source on the same day is still one entry
  const twice = callAndText().map((f) => ({ ...f, evidence: f.evidence.map((e) => ({ ...e, capturedAt: "2026-10-10T19:14:00Z" })) }));
  expect(report(build(audit(twice))).sources).toHaveLength(1);
});

test("the report holds no Google Places field", () => {
  const r = report(build(audit([finding("no_title", "search", 2)], { placeId: "ChIJ_x" })));
  const text = JSON.stringify(r);
  for (const field of ["ChIJ_x", "rating", "userRatingCount", "googleMapsUri", "nationalPhoneNumber", "regularOpeningHours", "businessStatus"]) expect(text).not.toContain(field);
  expect(r).toMatchObject({ v: 1, business: "Lumen Aesthetics", city: "Austin, TX", checked_on: "2026-10-10", prepared_by: "Dana" });
  expect(r.method).toMatch(/9 public pages/);
});
