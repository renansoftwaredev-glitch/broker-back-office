import { beforeEach, expect, test } from "vitest";
import { applyAuditToDraft, type AuditForProposal, auditForProposal, loadAuditForProposal } from "@/lib/business-audit/for-proposal";
import { INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import { liveFindings } from "@/lib/business-audit/live";
import type { AuditCheck, AuditDetail, AuditFinding } from "@/lib/business-audit/load";
import { type AuditReport, buildAuditReport } from "@/lib/business-audit/report";
import { CATALOG } from "@/lib/proposals/catalog";
import type { ProposalDraft } from "@/lib/proposals/draft";
import { fake } from "../actions/fake-supabase";
import { draft, live, roiPack } from "../../fixtures/proposal";

// Audit Task 14 (spec §10): a reviewed audit's frozen report feeds the proposal of the same business's deal.
let nextId = 1;
const evidence = (kind: string, url: string | null = "https://lumen.example/") =>
  ({ id: nextId++, kind, url, pages: ["https://lumen.example/"], capturedAt: "2026-10-10T15:00:00Z", quote: null, note: null, file: false });
const lack = (key: string, check: AuditFinding["check"], severity: number, sentence: string, kind = "pages_read"): AuditFinding =>
  ({ id: nextId++, check, key, kind: "lack", severity, sentence, measuredAt: "2026-10-10T15:00:00Z", reason: null, evidence: [evidence(kind, kind === "person" ? null : "https://lumen.example/")], tool: null,
    origin: "automatic", metBy: null });
const tool = (name: string, catalog: string | null): AuditFinding =>
  ({ ...lack("tool_seen", "tools", 1, "We saw a booking tool on your home page on Oct 10, 2026.", "page"), kind: "info", tool: { name, catalog } });
const checks: AuditCheck[] = ["speed", "search", "answers", "booking", "response", "reviews", "profile", "ads", "social", "competitors", "tools", "offers", "basics", "industry"]
  .map((key) => ({ key: key as AuditCheck["key"], label: key, status: "done", reason: null, reasonCode: null }));
const SENTENCES = [
  "Our call on Oct 10, 2026 at 2:14 pm rang out.", "We did not find a way to book online on the 9 pages we read.", "We did not find a web form on the 9 pages we read.",
  "Your home page has no title.", "We did not find a privacy policy on the 9 pages we read.", "We did not find questions and answers on your home page.",
  "Your home page has no description.",
];

function frozen(findings: AuditFinding[]): AuditReport {
  const audit: AuditDetail = {
    id: 9, url: "https://lumen.example/", status: "review", packKey: "med-spa", placeId: null, city: "Austin, TX", startedAt: "2026-10-10T15:00:00Z", reviewedAt: null,
    requestedBy: null, company: "Lumen Aesthetics", domain: "lumen.example", deal: null, checks, automated: { done: 9, total: 9 },
    parts: [{ key: "booking", label: "booking", findings }], dismissed: [], people: { tests: [], observations: {}, phones: [], texting: false, profiles: [], pagesRead: 9 }, report: null,
    found: [], unsure: [], picture: null, walkReady: false, builder: null, requestPages: [], items: { packKey: "med-spa", place: null, texting: false, profiles: 0, checks: [], findings: [], tests: [] },
  };
  const built = buildAuditReport({ audit, pack: roiPack("med-spa"), audit_block: INDUSTRY_AUDITS["med-spa"] ?? null, catalog: CATALOG, modules: live("crm"), prepared_by: "Dana",
    show_estimates: {}, today: "2026-10-12", zone: "America/Chicago" });
  if (!built.report) throw new Error(built.blockers.join("; "));
  return built.report;
}
const seven = () => [
  lack("call_not_answered", "response", 4, SENTENCES[0]!, "person"), lack("no_online_booking", "booking", 3, SENTENCES[1]!), lack("no_web_form", "booking", 2, SENTENCES[2]!),
  lack("no_title", "search", 2, SENTENCES[3]!), lack("no_privacy_policy", "basics", 2, SENTENCES[4]!), lack("no_faq", "answers", 2, SENTENCES[5]!), lack("no_description", "search", 2, SENTENCES[6]!),
];
const toolsOf = (findings: AuditFinding[]) => findings.filter((f) => f.tool).map((f) => f.tool);

test("the feed is the frozen report's gaps, by gap number, each with the source the report printed; tools: every catalog tool the audit saw", () => {
  const findings = [...seven(), tool("HubSpot", "HubSpot"), tool("Calendly", "Calendly"), tool("Vagaro", null)];
  const report = frozen(findings);
  const feed = auditForProposal(9, "2026-10-12T16:00:00Z", report, toolsOf(findings), CATALOG)!;
  expect(feed.findings.map((f) => f.id)).toEqual([1, 2, 3, 4, 5, 6]); // the report's 6, the seventh is only counted
  expect(feed.findings.map((f) => f.sentence)).toEqual(report.lacks.map((l) => l.sentence));
  expect(feed.findings[0]!.source).toEqual({ name: "Our test calls and texts", url: null, date: "Oct 10, 2026", kind: "what we observed" });
  expect(feed.findings[1]!.source).toMatchObject({ name: "The pages of your site we read", url: "https://lumen.example/", kind: "what we observed" });
  // each tool's lowest priced row (HubSpot's is the unverified $20 starter, so the proposal asks for their figure); Vagaro is not in the catalog
  expect(feed.tools).toEqual(["hubspot-customer-platform-starter", "calendly-standard"]);
  expect([feed.id, feed.checked_on, feed.reviewed_at]).toEqual([9, "2026-10-10", "2026-10-12T16:00:00Z"]);
});

// Review M-6, Ruling EN406 (spec §10.2): every detected catalog tool, not only those the report priced within its save cap of 4. ServiceTitan
// and the Podium rows the report could not price join at a row with no citable price, so the editor reads "Price not checked".
test("the feed lists every detected catalog tool: unpriced ones and those past the report's save cap too", () => {
  const seen = [tool("HubSpot", "HubSpot"), tool("Calendly", "Calendly"), tool("Jobber", "Jobber"), tool("Tidio", "Tidio"), tool("Podium", "Podium"), tool("ServiceTitan", "ServiceTitan")];
  const report = frozen([...seven(), ...seen]);
  expect(report.save.map((s) => s.tool)).toHaveLength(4); // the report's cap
  const feed = auditForProposal(9, "2026-10-12T16:00:00Z", report, toolsOf(seen), CATALOG)!;
  expect(feed.tools.map((id) => CATALOG.find((r) => r.id === id)!.tool)).toEqual(["HubSpot", "Calendly", "Jobber", "Tidio", "Podium", "ServiceTitan"]);
  expect(feed.tools.slice(-2)).toEqual(["podium-core", "servicetitan-starter-essentials-the-works"]); // Podium's lowest price is a T row; ServiceTitan has none
  const { draft: next, leftOut } = applyAuditToDraft(draft, feed, CATALOG);
  expect([next.tools.length, leftOut]).toEqual([6, 0]);
});

// Audit D re-review R-1 (EN407): the call and the text are both "Our test calls and texts", logged two days apart; each gap carries the
// source of its own day, so the proposal can show it
test("a call and a text from the same source, two days apart, feed each gap with its own day's source", () => {
  const at = (f: AuditFinding, capturedAt: string): AuditFinding => ({ ...f, evidence: f.evidence.map((e) => ({ ...e, capturedAt })) });
  const findings = [
    at(lack("call_not_answered", "response", 4, "Our call on Oct 10, 2026 at 2:14 pm rang out.", "person"), "2026-10-10T19:14:00Z"),
    at(lack("text_no_reply", "response", 4, "Our text on Oct 13, 2026 at 10:02 am got no reply within a day.", "person"), "2026-10-13T15:02:00Z"),
  ];
  const feed = auditForProposal(9, "2026-10-14T16:00:00Z", frozen(findings), [], CATALOG)!;
  expect(feed.findings.map((f) => [f.id, f.source.name, f.source.date])).toEqual([
    [1, "Our test calls and texts", "Oct 10, 2026"], [2, "Our test calls and texts", "Oct 13, 2026"],
  ]);
});

test("a stored report that does not read feeds nothing", () => {
  expect(auditForProposal(9, "2026-10-12T16:00:00Z", null, [], CATALOG)).toBeNull();
  expect(auditForProposal(9, "2026-10-12T16:00:00Z", { v: 2, lacks: [] }, [], CATALOG)).toBeNull();
  expect(auditForProposal(9, "2026-10-12T16:00:00Z", { ...frozen(seven()), lacks: [{ n: 1, sentence: "x", source: "1" }] }, [], CATALOG)).toBeNull();
});

test("live Google findings never reach the feed: it holds only the frozen report's own gaps", () => {
  const report = frozen(seven());
  const place = { id: "p", name: "Lumen", address: null, status: "CLOSED_TEMPORARILY", rating: 4, reviews: 3, hours: false, website: null, phone: null, mapsUrl: null, type: null };
  const nearby = [1, 2, 3].map((n) => ({ ...place, id: `n${n}`, reviews: 50 }));
  const liveSentences = liveFindings(place, nearby, { url: "https://lumen.example/", phones: [] }, "med spa").map((f) => f.sentence);
  expect(liveSentences.length).toBeGreaterThan(3);
  const feed = auditForProposal(9, "2026-10-12T16:00:00Z", report, [], CATALOG)!;
  for (const s of liveSentences) expect(feed.findings.map((f) => f.sentence)).not.toContain(s);
  expect(feed.findings.every((f) => !/on Google Maps now/.test(f.sentence))).toBe(true);
});

const feed: AuditForProposal = {
  id: 9, checked_on: "2026-10-10", reviewed_at: "2026-10-12T16:00:00Z",
  findings: [1, 2, 3].map((id) => ({ id, sentence: SENTENCES[id - 1]!, source: { name: "The pages of your site we read", url: "https://lumen.example/", date: "Oct 10, 2026", kind: "what we observed" } })),
  tools: ["hubspot-customer-platform-starter", "calendly-standard"],
};

test("applyAuditToDraft takes the report's gaps and appends each catalog tool once, at the catalog price", () => {
  const { draft: next, leftOut } = applyAuditToDraft(draft, feed, CATALOG);
  expect(next.audit).toEqual({ id: 9, found: [1, 2, 3] });
  expect(next.tools).toEqual([
    { catalog_id: "hubspot-customer-platform-starter", name: "", plan: "", quantity: 1, monthly: null, modules: [] },
    { catalog_id: "calendly-standard", name: "", plan: "", quantity: 1, monthly: null, modules: [] },
  ]);
  expect(leftOut).toBe(0);
  // again: nothing is added twice; the draft is not changed in place
  expect(applyAuditToDraft(next, feed, CATALOG).draft.tools).toHaveLength(2);
  expect(draft.tools).toEqual([]);
});

test("a tool already listed, by another plan of it or by its name typed in, is skipped; the 30-tool cap holds and counts what it left out", () => {
  const listed: ProposalDraft = { ...draft, tools: [
    { catalog_id: "hubspot-sales-hub-professional", name: "", plan: "", quantity: 2, monthly: null, modules: [] },
    { catalog_id: null, name: " calendly ", plan: "Pro", quantity: 1, monthly: "12", modules: ["calendar"] },
  ] };
  expect(applyAuditToDraft(listed, feed, CATALOG)).toEqual({ draft: expect.objectContaining({ tools: listed.tools }), leftOut: 0 }); // listed, not left out
  const tools = (n: number) => Array.from({ length: n }, (_, i) => ({ catalog_id: null, name: `Tool ${i}`, plan: "", quantity: 1, monthly: "1", modules: [] }));
  const full = applyAuditToDraft({ ...draft, tools: tools(30) }, feed, CATALOG);
  expect([full.draft.tools.length, full.leftOut]).toEqual([30, 2]);
  const room = applyAuditToDraft({ ...draft, tools: tools(29) }, feed, CATALOG);
  expect([room.draft.tools.length, room.leftOut, room.draft.tools[29]!.catalog_id]).toEqual([30, 1, "hubspot-customer-platform-starter"]);
});

test("the missed-call test is never filled from the audit's test calls (no rate from one or two calls), and a filled one stays", () => {
  expect(applyAuditToDraft(draft, feed, CATALOG).draft.missed_call_test).toEqual({ date: "", placed: "", answered: "", recording_url: "" });
  const filled: ProposalDraft = { ...draft, missed_call_test: { date: "2026-10-01", placed: "10", answered: "4", recording_url: "" } };
  expect(applyAuditToDraft(filled, feed, CATALOG).draft.missed_call_test).toEqual(filled.missed_call_test);
});

beforeEach(() => fake.reset());

test("the loader reads with the member's session: the deal's company, then a reviewed audit of that company or of the deal, in the same client", async () => {
  fake.ok("opportunities.select", { company_id: 31 });
  fake.ok("business_audits.select", {
    id: 9, report: frozen(seven()), reviewed_at: "2026-10-12T16:00:00Z",
    business_audit_findings: [{ key: "tool_seen", status: "open", tool: { name: "Calendly", catalog: "Calendly" } }, { key: "tool_seen", status: "dismissed", tool: { name: "HubSpot", catalog: "HubSpot" } }],
  });
  const got = await loadAuditForProposal(fake.client() as never, 7, 21, CATALOG, 9);
  expect(got).toMatchObject({ id: 9, findings: expect.any(Array) });
  expect(fake.one("opportunities.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 21]]));
  expect(fake.one("business_audits.select").filters).toEqual(expect.arrayContaining([
    ["eq", "client_id", 7], ["eq", "status", "done"], ["or", "company_id.eq.31,opportunity_id.eq.21"], ["eq", "id", 9],
  ]));
  // the open tool joins (EN406: priced in the report or not); a dismissed tool finding is not a tool the audit saw
  expect(got!.tools).toEqual(["calendly-standard"]);
});

test("the loader answers null for a deal it cannot read, a deal with no company reads only the deal's own audits, and no audit is null", async () => {
  fake.ok("opportunities.select", null);
  expect(await loadAuditForProposal(fake.client() as never, 7, 21, CATALOG)).toBeNull();
  expect(fake.all("business_audits.select")).toEqual([]);
  fake.ok("opportunities.select", { company_id: null });
  fake.ok("business_audits.select", null);
  expect(await loadAuditForProposal(fake.client() as never, 7, 21, CATALOG)).toBeNull();
  expect(fake.one("business_audits.select").filters).toContainEqual(["or", "opportunity_id.eq.21"]);
  expect(fake.one("business_audits.select").filters.some((f) => f[0] === "eq" && f[1] === "id")).toBe(false);
});
