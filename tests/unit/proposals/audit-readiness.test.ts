import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { ProposalView } from "@/components/proposal-view";
import { applyAuditToDraft, type AuditForProposal, auditForProposal } from "@/lib/business-audit/for-proposal";
import { buildReadiness } from "@/lib/business-audit/readiness";
import type { InterviewAnswers } from "@/lib/business-audit/readiness-registry";
import {
  type BuildInput, buildProposal, factsCheck, NO_TIME, NOT_COUNTED, type ProposalContent, SECTION_TITLES, TIME_HOURS_HIDDEN, TIME_WITH_ROLE_PRICES,
} from "@/lib/proposals/build";
import { CATALOG } from "@/lib/proposals/catalog";
import type { ProposalDraft } from "@/lib/proposals/draft";
import type { SourceRef } from "@/lib/proposals/figures";
import { draft, live, offer, own, roiPack } from "../../fixtures/proposal";

// Task AR-5 (ai-readiness-spec.md revision 2.1 §10.3, §19 "Unit (AR-5)"; I2, I4): "Use audit findings" takes only the owner's own office
// hours and wage from the frozen readiness part, where the draft is blank; and the proposal's time section in the three cases: no readiness
// part (as today), a part with the hours switch off, a part with it on (both: no time section, no headline hours, each its own warning).

// §8.2's shop: 30 office hours a week (130 a month) at $22 an hour
const SHOP: InterviewAnswers = {
  office_hours_week: 30, wage: 22, tasks: ["answering", "quotes"], hours_answering: 10, hours_quotes: 3, first_task: "quotes",
  business_line: "business_number", customer_records: "software", list_export: "yes", price_list: "yes", handover_person: "yes", kickoff: "yes", goal: "money",
};
const GAP = "We did not find a way to book online on the 9 pages we read.";
// A frozen report as the review stores it, with page 2 from AR-3b's builder (shown: the reviewer's switch), or none (null).
function report(shown: boolean | null, answers: InterviewAnswers = SHOP) {
  const sources: SourceRef[] = [{ name: "The pages of your site we read", url: "https://hartley.example/", date: "Oct 8, 2026", kind: "what we observed" }];
  const readiness = shown === null ? null : buildReadiness({ answers, business_type: "job_estimate", told_on: "Oct 8, 2026", shown, open_gaps: [], cite: (ref) => sources.push(ref) });
  return { v: 1, checked_on: "2026-10-08", lacks: [{ n: 1, sentence: GAP, source: 1 }], sources, readiness };
}
const feedOf = (shown: boolean | null, answers?: InterviewAnswers): AuditForProposal => auditForProposal(9, "2026-10-08T20:00:00Z", report(shown, answers), [], CATALOG)!;

test("the feed carries the readiness part's switch and the owner's own figures; a report without a part carries none", () => {
  expect(feedOf(false).readiness).toEqual({ shown: false, staff_hours_month: 130, wage_cents: 2200 });
  expect(feedOf(true).readiness).toEqual({ shown: true, staff_hours_month: 130, wage_cents: 2200 });
  expect(feedOf(false, { ...SHOP, wage: undefined }).readiness).toEqual({ shown: false, staff_hours_month: 130, wage_cents: null });
  expect(feedOf(null).readiness).toBeNull();
  // a report frozen before page 2 has no readiness key at all
  const old: Partial<ReturnType<typeof report>> = report(null);
  delete old.readiness;
  expect(auditForProposal(9, "2026-10-08T20:00:00Z", old, [], CATALOG)!.readiness).toBeNull();
  expect(feedOf(false).findings.map((f) => f.sentence)).toEqual([GAP]);
});

test("a readiness part that does not read is not trusted: the report feeds nothing", () => {
  const part = report(false).readiness!;
  for (const bad of [
    { ...part, shown: "yes" },
    { ...part, staff_hours_month: { value: 130, unit: "hours", kind: "assumption" } }, // the owner's own figures are kind business (C364)
    { ...part, staff_hours_month: { value: 130, unit: "money", kind: "business" } },
    { ...part, staff_hours_month: { value: -1, unit: "hours", kind: "business" } },
    { ...part, staff_hours_month: { value: 1734, unit: "hours", kind: "business" } }, // over 400 hours a week (§6.2)
    { ...part, wage_cents: { value: 2200.5, unit: "money", kind: "business" } },
    { ...part, wage_cents: { value: 50_001, unit: "money", kind: "business" } }, // over $500 an hour (§6.2)
    { ...part, wage_cents: undefined },
  ]) {
    expect(auditForProposal(9, "2026-10-08T20:00:00Z", { ...report(null), readiness: bad }, [], CATALOG), JSON.stringify(bad)).toBeNull();
  }
});

// §10.3 item 1: only where blank, basis business, with the switch on and off; the deal's own figures stay
test("Use audit findings fills a blank staff hours and wage from the owner's figures, with the hours switch off and on", () => {
  for (const shown of [false, true]) {
    const { draft: next } = applyAuditToDraft(draft, feedOf(shown), CATALOG);
    expect(next.staff_hours, `shown ${shown}`).toBe("130");
    expect(next.figures, `shown ${shown}`).toEqual({ ...draft.figures, cost_per_hour: { value: "22.00", basis: "business" } });
    expect(next.audit).toEqual({ id: 9, found: [1] });
  }
  expect(draft.staff_hours).toBe(""); // the draft it started from is unchanged
  expect(draft.figures.cost_per_hour).toBeUndefined();
  // a blank of spaces is blank; whole hours, rounded (office 32 a week: 138.67 a month); a wage in cents
  const { draft: rounded } = applyAuditToDraft({ ...draft, staff_hours: "  ", figures: { ...draft.figures, cost_per_hour: { value: " ", basis: "business" } } },
    feedOf(false, { ...SHOP, office_hours_week: 32, wage: 22.5 }), CATALOG);
  expect([rounded.staff_hours, rounded.figures.cost_per_hour]).toEqual(["139", { value: "22.50", basis: "business" }]);
  // no wage given: the wage stays blank
  expect(applyAuditToDraft(draft, feedOf(true, { ...SHOP, wage: undefined }), CATALOG).draft.figures).toEqual(draft.figures);
});

test("Use audit findings never overwrites a staff hours or wage the user typed, with the switch off and on", () => {
  const typed: ProposalDraft = { ...draft, staff_hours: "90", figures: { ...draft.figures, ...own({ cost_per_hour: "31.25" }) } };
  for (const shown of [false, true]) {
    const { draft: next } = applyAuditToDraft(typed, feedOf(shown), CATALOG);
    expect([next.staff_hours, next.figures], `shown ${shown}`).toEqual(["90", typed.figures]);
  }
  // each on its own: a typed wage keeps the hours' prefill, and typed hours keep the wage's
  expect(applyAuditToDraft({ ...draft, staff_hours: "90" }, feedOf(false), CATALOG).draft).toMatchObject({ staff_hours: "90", figures: { cost_per_hour: { value: "22.00" } } });
  expect(applyAuditToDraft({ ...typed, staff_hours: "" }, feedOf(true), CATALOG).draft).toMatchObject({ staff_hours: "130", figures: { cost_per_hour: { value: "31.25" } } });
  // M1: a typed 0 is a figure, not a blank, for each field on its own
  for (const shown of [false, true]) {
    expect(applyAuditToDraft({ ...draft, staff_hours: "0" }, feedOf(shown), CATALOG).draft, `shown ${shown}`).toMatchObject({ staff_hours: "0", figures: { cost_per_hour: { value: "22.00" } } });
    const zeroWage = { ...draft, figures: { ...draft.figures, ...own({ cost_per_hour: "0" }) } };
    expect(applyAuditToDraft(zeroWage, feedOf(shown), CATALOG).draft, `shown ${shown}`).toMatchObject({ staff_hours: "130", figures: { cost_per_hour: { value: "0" } } });
  }
});

test("an audit with no readiness part prefills nothing", () => {
  const { draft: next } = applyAuditToDraft(draft, feedOf(null), CATALOG);
  expect([next.staff_hours, next.figures]).toEqual([draft.staff_hours, draft.figures]);
});

// §10.3 item 2 (I4): the fixture switches the HVAC time estimate and the wage on, so today's proposal has a time section and headline hours
const input = (audit: AuditForProposal | null, over: Partial<ProposalDraft> = {}): BuildInput => ({
  number: 12, draft: { ...draft, audit: { id: 9, found: [1] }, ...over }, pack: roiPack("hvac"), offer, agencyName: "Trifecta", catalog: CATALOG,
  modules: live("crm", "ai_agents"), today: "2026-10-09", audit,
});
const build = (audit: AuditForProposal | null, over: Partial<ProposalDraft> = {}) => buildProposal(input(audit, over));
const WARNINGS = [TIME_HOURS_HIDDEN, TIME_WITH_ROLE_PRICES];

test("the two warnings are §10.3's words", () => {
  expect(WARNINGS).toEqual([
    "The audit's hours back were not shown, so Time given back is left out.",
    "Time given back from the owner interview comes with the role prices; page 2 of the audit report shows it.",
  ]);
});

test("case 1: no audit, or an audit with no readiness part: the time section, headline hours and snapshot are today's", () => {
  // today's feed has no readiness key
  const today = feedOf(null);
  delete today.readiness;
  const before = build(today);
  expect(before.content!.time).not.toBeNull();
  expect(before.content!.headline.hours).not.toBeNull();
  expect(before.content!.proposal_targets.hours_base).not.toBeNull();
  expect(build(feedOf(null))).toEqual(before);
  // no audit: none used, or a readiness audit loaded but not named by the draft
  const none = build(null, { audit: null });
  expect(none.content!.time).not.toBeNull();
  for (const shown of [false, true]) expect(build(feedOf(shown), { audit: null })).toEqual(none);
  // a draft naming an audit that no longer reads, or another audit: What we found goes (AUDIT_GONE), the time section stays
  for (const loaded of [null, { ...feedOf(false), id: 10 }]) {
    const r = build(loaded);
    expect(r.content!.time).toEqual(before.content!.time);
    expect(r.warnings.filter((w) => WARNINGS.includes(w))).toEqual([]);
  }
  for (const r of [before, none]) expect(r.warnings.filter((w) => WARNINGS.includes(w))).toEqual([]);
  // I1: no case 1 snapshot carries the marker, so it reads and renders as every snapshot already saved
  for (const r of [before, none, build(null), build({ ...feedOf(false), id: 10 })]) expect("time_left_out" in r.content!).toBe(false);
});

test.each([
  [2, "off", false, TIME_HOURS_HIDDEN],
  [3, "on", true, TIME_WITH_ROLE_PRICES],
])("case %i: a readiness part with the switch %s: no time section, no headline hours, its own warning, and nothing else changes", (_, _switch, shown, warning) => {
  const before = build(feedOf(null));
  const r = build(feedOf(shown));
  const c = r.content!;
  expect([c.time, c.headline.hours, c.proposal_targets.hours_base]).toEqual([null, null, null]);
  expect(c.time_left_out).toBe(true); // I1: the view can tell this from a time estimate switched off
  expect(r.warnings.filter((w) => WARNINGS.includes(w))).toEqual([warning]);
  expect(r.blockers).toEqual([]);
  expect(factsCheck(c)).toEqual([]);
  // the rest of the snapshot is today's: the money, its totals and break-even, the headline's money and software, the sources
  const b = before.content!;
  const same = { ...c, time: b.time, time_left_out: undefined, headline: { ...c.headline, hours: b.headline.hours }, proposal_targets: { ...c.proposal_targets, hours_base: b.proposal_targets.hours_base } };
  expect(same).toEqual(b);
  expect(r.warnings.filter((w) => !WARNINGS.includes(w))).toEqual(before.warnings);
});

// M3 with I1's gate: a pack with no time estimate (visit) never has a time section, so nothing is left out: no warning and no marker
test("a readiness part on a pack with no time estimate adds no warning and no marker", () => {
  const visit = roiPack("visit");
  expect(visit.roi.estimates.some((e) => e.section === "time")).toBe(false);
  for (const shown of [false, true]) {
    const r = buildProposal({ ...input(feedOf(shown), { pack_key: "visit", show_estimates: {} }), pack: visit });
    const plain = buildProposal({ ...input(feedOf(null), { pack_key: "visit", show_estimates: {} }), pack: visit });
    expect(r.warnings.filter((w) => WARNINGS.includes(w)), `shown ${shown}`).toEqual([]);
    expect("time_left_out" in r.content!, `shown ${shown}`).toBe(false);
    expect(r).toEqual(plain);
  }
});

// I1: the prospect's page (and the editor's preview) in cases 2 and 3 read the glance cell's "Not counted yet" under Time given back, never
// NO_TIME; a null time section without the marker (case 1 with the time estimate switched off, and every snapshot already saved) reads as today
test("the view: Time given back reads Not counted yet with the marker, and NO_TIME without it", () => {
  const markup = (content: ProposalContent) => {
    const html = renderToStaticMarkup(createElement(ProposalView, { content, validUntil: "2026-11-08" }));
    const at = html.indexOf(`<span>${SECTION_TITLES.time}</span>`);
    return html.slice(at, html.indexOf("</section>", at));
  };
  const timeSection = (content: ProposalContent) => markup(content).replace(/<[^>]+>/g, "");
  for (const shown of [false, true]) {
    const words = timeSection(build(feedOf(shown)).content!);
    expect(words, `shown ${shown}`).toBe(`${SECTION_TITLES.time}${NOT_COUNTED}`);
    // EN596: the section's plain paragraph, as NO_TIME prints, not the glance cell's big word
    expect(markup(build(feedOf(shown)).content!), `shown ${shown}`).toContain(`<p>${NOT_COUNTED}</p>`);
  }
  const off = build(feedOf(null), { show_estimates: {} }).content!; // case 1, the time estimate switched off (PG5b)
  expect(off.time).toBeNull();
  expect(timeSection(off)).toBe(`${SECTION_TITLES.time}${NO_TIME.replaceAll("'", "&#x27;")}`);
  expect(NOT_COUNTED).toBe("Not counted yet"); // the glance cell's words, unchanged
});

test("no readiness figure enters money in any case, also once the owner's own hours and wage are prefilled", () => {
  for (const shown of [null, false, true]) {
    const feed = feedOf(shown);
    const prefilled = applyAuditToDraft({ ...draft, audit: null }, feed, CATALOG).draft;
    const c = build(feed, prefilled).content!;
    const today = build(feedOf(null), prefilled).content!;
    expect(c.money, `shown ${shown}`).toEqual(today.money);
    expect(c.headline.money, `shown ${shown}`).toEqual(today.headline.money);
    expect(c.proposal_targets.money, `shown ${shown}`).toEqual(today.proposal_targets.money);
  }
  // with the switch on, page 2 carries its hours and money; neither reaches the proposal
  const part = report(true).readiness!;
  expect(part.money).not.toBeNull();
  const shown = JSON.stringify(build(feedOf(true)).content);
  for (const v of [part.hours!.low.value, part.hours!.high.value, part.money!.low.value, part.money!.high.value]) expect(shown).not.toContain(`"value":${v},`);
});
