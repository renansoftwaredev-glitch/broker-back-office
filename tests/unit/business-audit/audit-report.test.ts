import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { AuditReport, LiveStrip, liveMissing, paperCut, PRINT_CUT } from "@/components/business-audit/audit-report";
import type { AuditReport as Report } from "@/lib/business-audit/report";
import { claimProblems } from "@/lib/funding/claims";

// Audit Task 13 (spec §8): the report component, as the preview and the printed page render it.
const LONG = "When we asked 3 questions people ask about med spa in Austin on Oct 10, 2026, your business was not named in the answers to any of them.";
const report: Report = {
  v: 1, business: "Lumen Aesthetics", url: "https://lumen.example/", city: "Austin, TX", checked_on: "2026-10-10", prepared_by: "Trifecta",
  glance: { gaps: 7, save: { value: 1000, unit: "money", kind: "computed", formula: "Calendly" },
    largest_gain: { conservative: { value: 116_600, unit: "money", kind: "computed", formula: "a" }, base: { value: 466_300, unit: "money", kind: "computed", formula: "b" } } },
  lacks: [
    { n: 1, key: "call_not_answered", sentence: "Our call on Tue Oct 6 at 2:14 PM rang out.", source: 1 },
    { n: 2, key: "not_named_in_answers", sentence: LONG, source: 2 },
  ],
  needs: [{ lacks: [1], sentence: "Every call answered or returned within minutes, day and night" }, { lacks: [2], sentence: "Clear pages about each service" }],
  save: [
    { tool: "Calendly", seen_on: "lumen.example/book", price: { value: 1000, unit: "money", kind: "sourced", source: 3 }, unit: "per seat", per_user: true,
      price_label: "List price (billed annually), per seat (vendor pricing page, checked Oct 8, 2026)", counted: true, reason: null },
    { tool: "Vagaro", seen_on: "your home page", price: null, unit: "", per_user: false, price_label: "Not in our price list", counted: false, reason: "price not published" },
  ],
  save_total: { value: 1000, unit: "money", kind: "computed", formula: "Calendly" },
  save_total_unit: "per seat",
  gains: [{ lack: 1, key: "faster_lead_response", need: "Faster replies to new leads", estimate: {
    conservative: { value: 116_600, unit: "money", kind: "computed", formula: "$1,398,833 × 1% ÷ 12" }, base: { value: 466_300, unit: "money", kind: "computed", formula: "$1,398,833 × 4% ÷ 12" } },
    formula: "$1,398,833 × 1% ÷ 12 to $1,398,833 × 4% ÷ 12", label: "Assumption", sources: [2] }],
  not_checked: ["Ads running: not checked"],
  more: 1,
  sources: [{ name: "Our test calls and texts", url: null, date: "2026-10-06", kind: "what we observed" }, { name: "The answers to the questions we asked online", url: null, date: "2026-10-10", kind: "what we observed" },
    { name: "Calendly Standard, list price", url: "https://calendly.com/pricing", date: "2026-10-08", kind: "catalog price" }],
  method: "How we checked: we read 9 public pages of your site, following its robots.txt.",
  evidence_page: null,
};
const render = (r: Report, live?: unknown) => renderToStaticMarkup(createElement(AuditReport, { report: r, live: live as never }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const between = (html: string, from: string, to: string) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)));

// fix round 2, R-M1: with counted prices in different units the glance says so plainly, and a single price's unit is its own words
test("the glance's savings words are true to the counted units", () => {
  const seat = (tool: string) => ({ ...report.save[0]!, tool });
  const two = text(render({ ...report, glance: { ...report.glance, save: null }, save: [seat("Calendly"), seat("Zoom")], save_total: null, save_total_unit: null }));
  expect(two).toMatch(/2 tools counted priced in different units: see What you could save/);
  expect(two).not.toMatch(/per plan/);
  expect(text(render({ ...report, save_total_unit: "per location" }))).toMatch(/\$10 a month per location/);
});

// Audit D re-review R-2 (EN397, EN407): a person's checks are logged on later days, so the header names the day the checks began
test("the header reads Checked from the first day, true when checks are logged later", () => {
  const header = text(between(render(report), "<header", "</header>"));
  expect(header).toContain("Checked from Oct 10, 2026");
  expect(header).not.toMatch(/Checked Oct/);
});

test("the four parts render in order with lack numbers linked to needs and gains", () => {
  const html = render(report);
  const at = (s: string) => html.indexOf(s);
  expect(at("What you lack")).toBeLessThan(at("What you need"));
  expect(at("What you need")).toBeLessThan(at("What you could save"));
  expect(at("What you could save")).toBeLessThan(at("What you could gain"));
  expect(html.match(/<h1[ >]/g)).toHaveLength(1);
  expect(html.match(/<h2[ >]/g)!.length).toBeGreaterThanOrEqual(5);
  expect(html).toContain("<caption");
  expect(text(html)).toMatch(/L1 Every call answered/);
  expect(text(html)).toMatch(/L1 Faster replies to new leads: \$1,166 to \$4,663 a month/);
  expect(text(html)).toMatch(/Counted/);
  // fix round 1, I2: each price prints its unit and label; the glance names the per-seat unit
  expect(text(html)).toMatch(/\$10 \[3\] List price \(billed annually\), per seat \(vendor pricing page, checked Oct 8, 2026\)/);
  expect(text(html)).toMatch(/\$10 a month per seat/);
  // fix round 1, I3: the gain cites its figures' source, and the headline says the gain rests on an assumption
  expect(text(html)).toMatch(/4% ÷ 12\. \[2\] Assumption\./);
  expect(text(html)).toMatch(/a month at stake \(estimate, assumption\)\. Not a promise\./);
  expect(text(html)).toMatch(/Not counted: price not published/);
  expect(text(html)).toMatch(/1 more gap on the audit/);
  expect(claimProblems(text(html))).toEqual([]);
  expect(html).toContain('lang="en"');
});

test("an over-long sentence keeps its full text on screen and gets a print-only cut", () => {
  expect(LONG.length).toBeGreaterThan(PRINT_CUT);
  const html = render(report);
  expect(html).toContain(`<span data-full="true" class="print:hidden">${LONG}</span>`);
  const cut = /<span data-cut="true" class="hidden print:inline">([^<]+)<\/span>/.exec(html)![1]!;
  expect(cut.endsWith("…")).toBe(true);
  expect(cut.length).toBeLessThanOrEqual(PRINT_CUT);
  expect(LONG.startsWith(cut.slice(0, -1))).toBe(true);
  expect(LONG[cut.length - 1]).toBe(" "); // cut at a word
});

// fix round 1, M4: the printed page says plainly when its live Google part could not load (for staff; hidden on paper)
test("when the live Google part could not load, the page says why; when it loaded or no listing was chosen, nothing", () => {
  expect(liveMissing("busy")).toBe("Google's live data is not on this page: Google was read 10 times this minute. Reload in a minute to add it.");
  expect(liveMissing({ state: "error", code: "PLACES_HTTP_503" })).toBe("Google's live data is not on this page: Google did not answer. Reload to try again.");
  expect(liveMissing({ state: "not_set_up" })).toBe("Google's live data is not on this page: it is not set up yet.");
  expect(liveMissing({ state: "demo" })).toBe("Demo: Google data is not fetched for demo prospects.");
  expect(liveMissing(null)).toBeNull();
  expect(liveMissing({ state: "no_place" })).toBeNull();
  expect(liveMissing({ state: "ok", at: "2026-10-12T15:00:00Z", term: "med spa", place: null, nearby: [], findings: [] })).toBeNull();
});

// fix round 1, M10: the paper cut keeps a sentence's date (what we saw and when is the fact)
test("a long sentence cut on paper keeps its date", () => {
  const dated = "We did not find business name, address and phone marked up for search engines on the 9 pages we read on Oct 24, 2026.";
  const cut = paperCut(dated);
  expect(cut.length).toBeLessThanOrEqual(PRINT_CUT);
  expect(cut).toMatch(/… on Oct 24, 2026\.$/);
  expect(paperCut("We did not find a page of frequently asked questions on your home page or linked from it, as many sites do (read Oct 24, 2026)."))
    .toMatch(/… \(read Oct 24, 2026\)\.$/);
  expect(paperCut(LONG)).toMatch(/…$/); // no date at the end: cut at a word
  expect(paperCut("Short.")).toBe("Short.");
});

test("the nearby strip shows Google Maps attribution and the live date", () => {
  const strip = renderToStaticMarkup(createElement(LiveStrip, {
    zone: "America/Chicago",
    data: { state: "ok", at: "2026-10-12T15:00:00Z", term: "med spa", place: null, findings: [{ key: "profile_no_hours", check_key: "profile", severity: 2, need: null, sentence: "Your listing shows no opening hours on Google Maps now." }],
      nearby: [{ id: "a", name: "Glow Med Spa", address: null, status: "OPERATIONAL", rating: 4.7, reviews: 288, hours: true, website: "https://glow.example", phone: null, mapsUrl: null, type: null }] },
  }));
  expect(text(strip)).toMatch(/Google Maps · Google data shown live on Oct 12, 2026/);
  expect(text(strip)).toMatch(/1 nearby place Google lists for "med spa"/);
  expect(text(strip)).toMatch(/Glow Med Spa: 4\.7 stars from 288 reviews, website listed/);
  expect(text(strip)).toMatch(/Gap: Your listing shows no opening hours/);
  expect(renderToStaticMarkup(createElement(LiveStrip, { zone: "UTC", data: { state: "demo" } }))).toBe("");
});
