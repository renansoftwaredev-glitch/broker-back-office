import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { outsideSourceNamesTool } from "@/lib/funding/claims";
import { CATALOG, CATALOG_CHECKED } from "@/lib/proposals/catalog";
import type { DraftTool, ProposalDraft, RoiPack } from "@/lib/proposals/draft";
import { loadAllPacks } from "@/lib/packs/load";
import { MODULE_KEYS, MODULES, TEXT_BACK, TEXT_BACK_MESSAGE, type ModuleKey } from "@/lib/proposals/modules";
import { DEFAULT_OFFER, offerSchema } from "@/lib/proposals/offer";
import type { AuditForProposal } from "@/lib/business-audit/for-proposal";
import { AUDIT_GONE, buildProposal, factsCheck, NOT_PROMISED, NOT_PROMISED_AFTER_FOUND, planOption, readProposalView, renderedEstimates, type BuildInput, type ProposalContent } from "@/lib/proposals/build";
import { TEXTING_WAIT } from "@/lib/proposals/texting";
import { draft, live, offer, own, roiPack } from "../../fixtures/proposal";

const pack = roiPack("hvac");
const appointment = roiPack("appointment"); // its job value and wage are blank business figures
// The shared fixture (tests/fixtures/proposal.ts): PG5b switches every HVAC estimate on (the PG5b tests below switch them off), no typed
// job value, so the totals are the kit's checked $1,496 and $7,182 (FACT-CHECK row 101; F1).

const hubspot: DraftTool = { catalog_id: "hubspot-sales-hub-professional", name: "", plan: "", quantity: 1, monthly: null, modules: [] };
const input = (over: Partial<BuildInput> = {}): BuildInput =>
  ({ number: 12, draft, pack, offer, agencyName: "Trifecta", catalog: CATALOG, modules: live("crm", "ai_agents"), today: "2026-10-09", ...over });
const build = (over: Partial<BuildInput> = {}) => buildProposal(input(over));
const content = (over: Partial<BuildInput> = {}) => build(over).content!;
const withDraft = (over: Partial<ProposalDraft>) => content({ draft: { ...draft, ...over } });

// Every raw text leaf, one by one (TEXT_BACK.test is never run on JSON.stringify output).
const leaves = (node: unknown): string[] =>
  typeof node === "string" ? [node] : node !== null && typeof node === "object" ? Object.values(node).flatMap(leaves) : [];
// Every pack with an ROI block, every estimate switched on, built under every module registry and with tools of each status.
const everySnapshot = (): { key: string; c: ProposalContent; pack: RoiPack }[] =>
  loadAllPacks().filter((p) => p.roi).flatMap((p) => {
    const pack = roiPack(p.key);
    const show_estimates = Object.fromEntries(pack.roi.estimates.map((e) => [e.key, true]));
    const tools: DraftTool[] = [hubspot, { ...hubspot, catalog_id: "callrail-lead-tracking", monthly: "50" }, { catalog_id: null, name: "Booking", plan: "", quantity: 1, monthly: "30", modules: ["calendar"] }];
    return [live(...MODULE_KEYS), live("crm", "ai_agents"), MODULES].map((modules) => ({
      key: p.key,
      pack,
      c: buildProposal({ number: 12, draft: { ...draft, pack_key: pack.key, show_estimates, tools }, pack, offer, agencyName: "Trifecta", catalog: CATALOG, modules, today: "2026-10-09" }).content!,
    }));
  });

test("a full proposal: numbered sources, both options, the reply action with only a number in the subject", () => {
  const { content: c, blockers } = build();
  expect(blockers).toEqual([]);
  expect([c!.mode, c!.options!.a.name, c!.options!.b.name]).toEqual(["proposal", "Growth", "Starter"]);
  expect(c!.next_steps.actions).toEqual([
    { kind: "book_call", label: "Book a call", url: "https://cal.example.com/renan" },
    { kind: "reply", label: "Reply to accept", mailto: "mailto:renan@example.com?subject=Proposal%20P-12%3A%20I'd%20like%20to%20go%20ahead" }]);
  expect(new Set(c!.sources.map((s) => `${s.name}|${s.url}`)).size).toBe(c!.sources.length);
  expect(c!.next_steps.text).toEqual(["Onboarding: live within 7 days of the kickoff call.", "Pilot: 14 days, then you decide whether to continue."]);
  expect([c!.prepared_for, c!.prepared_by, c!.date, c!.locations, c!.number, c!.v]).toEqual([{ person: "Pat Hartley", business: "Hartley HVAC" }, "Trifecta", "2026-10-09", 1, 12, 1]);
});

// Task 25 (EF46): "Pay the setup fee" is offered only when the send made a payment link for it, and only on a proposal with options.
test("the pay action appears only when a link was made", () => {
  const url = "https://buy.stripe.com/test_setup";
  expect(content().next_steps.actions.map((a) => a.kind)).toEqual(["book_call", "reply"]);
  expect(content({ payUrl: null }).next_steps.actions.map((a) => a.kind)).toEqual(["book_call", "reply"]);
  expect(content({ payUrl: url }).next_steps.actions).toEqual([
    { kind: "pay", label: "Pay the setup fee", url },
    { kind: "book_call", label: "Book a call", url: "https://cal.example.com/renan" },
    expect.objectContaining({ kind: "reply" }),
  ]);
  // a breakdown has no options, so no setup fee to pay
  expect(content({ payUrl: url, draft: { ...draft, include_options: false } }).next_steps.actions.map((a) => a.kind)).toEqual(["book_call"]);
});

test("sources are cited in reading order, once per link, and only for figures that are shown", () => {
  const c = content();
  expect(c.sources.map((s) => s.name)).toEqual(["HomeAdvisor cost guide (vendor, lead marketplace)", "Vendor quoted in Contracting Business, Sept 2026 (vendor-biased)", expect.stringMatching(/^HomeAdvisor \(vendor, lead marketplace\)/)]);
  expect(new Set(c.sources.map((s) => s.url)).size).toBe(c.sources.length);
  // the calls row's and the hours row's evidence is ours: "Assumption", never a source (the calls row's since EN405)
  expect(c.needs.map((n) => n.source)).toEqual([null, 1, 2, null]);
  const factor = (key: string) => c.money.counted[0]!.factors.find((f) => f.key === key)!.base;
  expect(factor("leads_that_convert_when_answered")).toEqual({ value: 0.45, unit: "share", kind: "assumption" });
  expect(factor("value_of_a_recovered_job")).toMatchObject({ kind: "sourced", source: 3 });
  // A breakdown with every estimate switched off cites only the evidence under "What you need and why".
  const off = withDraft({ show_estimates: {}, include_options: false });
  expect(off.sources.map((s) => s.name)).toEqual(["HomeAdvisor cost guide (vendor, lead marketplace)", "Vendor quoted in Contracting Business, Sept 2026 (vendor-biased)"]);
});

// Ruling EN405 (Audit D review I-1, the reviewer's build probe): each pack the editor offers (loadRoiPacks: not internal, not ai-agency),
// every estimate switched on, in proposal mode with a tool of the prospect's: no pack source the prospect reads names a tool or a vendor.
test("no source a prospect reads names a tool or a vendor, in any pack the editor offers (EN405 probe)", () => {
  const offered = loadAllPacks().filter((p) => p.roi && p.key !== "ai-agency" && p.internal !== true);
  expect(offered.length).toBe(11);
  const named: string[] = [];
  for (const p of offered) {
    const pk = roiPack(p.key);
    const show_estimates = Object.fromEntries(pk.roi.estimates.map((e) => [e.key, true]));
    for (const modules of [live(...MODULE_KEYS), MODULES]) {
      const c = content({ pack: pk, modules, draft: { ...draft, pack_key: pk.key, show_estimates, tools: [hubspot] } });
      // the pack's own sources (kind null); the catalog price of the prospect's own tool is exempt on purpose
      for (const s of c.sources.filter((x) => x.kind === null)) if (outsideSourceNamesTool(s)) named.push(`${p.key}: ${s.name} ${s.url}`);
    }
  }
  expect(named).toEqual([]);
});

test("a pack source that names a vendor is never cited: its figure reads Assumption, and a why it backs is not shown (EN405)", () => {
  const vendorPack = roiPack("hvac");
  Object.assign(vendorPack.roi.inputs.find((i) => i.key === "value_of_a_recovered_job")!, { source: "ServiceTitan 2026 benchmark", url: "https://www.servicetitan.com/report" });
  Object.assign(vendorPack.roi.estimates.find((e) => e.key === "unsold_estimate_follow_up")!, { why_source: "Copilot study", why_url: "https://example.ai/study" });
  const c = content({ pack: vendorPack });
  expect(c.sources.map((s) => s.name).join(" | ")).not.toMatch(/ServiceTitan|Copilot/);
  expect(c.needs.find((n) => n.key === "unsold_estimate_follow_up")).toMatchObject({ why: null, source: null });
  expect(c.money.counted[0]!.factors.find((f) => f.key === "value_of_a_recovered_job")!.base).toMatchObject({ kind: "assumption" });
  expect(c.money.counted[0]!.factors.find((f) => f.key === "value_of_a_recovered_job")!.base.source).toBeUndefined();
  expect(factsCheck(c)).toEqual([]);
  // the break-even rests on the job value, so it is left out as on any assumption (PG5)
  const b = build({ pack: vendorPack, draft: { ...draft, figures: {} } });
  expect(b.content!.money.break_even).toBeNull();
  expect(b.warnings).toContain("Break-even needs Value of a recovered job.");
});

test("the catalog price of the prospect's own tool is cited by its vendor's name on purpose (EN405 exemption)", () => {
  const c = withDraft({ tools: [{ ...hubspot, catalog_id: "highlevel-gohighlevel-starter" }] });
  expect(c.sources).toContainEqual(expect.objectContaining({ name: "HighLevel (GoHighLevel) pricing page", url: "https://www.gohighlevel.com/pricing" }));
});

test("a need's why text reaches the snapshot only from verified (V) evidence or the prospect's own figure; any other need keeps its row with no why (PG16)", () => {
  let hidden = 0;
  let blank = 0;
  for (const { key, c, pack } of everySnapshot()) {
    const text = leaves(c);
    for (const est of pack.roi.estimates) {
      const row = c.needs.find((n) => n.key === est.key)!;
      expect([row.need, row.status !== ""], `${key} ${est.key}`).toEqual([est.need, true]);
      if (est.why_basis === "V") expect([row.why, "why_business" in row], `${key} ${est.key}`).toEqual([est.why, false]);
      else {
        // Assumption evidence, and business evidence whose figures were not given (these drafts type none of funding's).
        expect([row.why, row.source, "why_business" in row], `${key} ${est.key}`).toEqual([null, null, false]);
        expect(text.filter((s) => s.includes(est.why)), `${key} ${est.key}`).toEqual([]);
        hidden++;
        if (est.why_basis === "business") blank++;
      }
    }
    expect(factsCheck(c), key).toEqual([]);
  }
  expect(hidden).toBeGreaterThan(0);
  expect(blank).toBeGreaterThan(0);
  expect(content().needs.find((n) => n.key === "staff_hours_saved")).toEqual({
    key: "staff_hours_saved", need: "Office hours on phones, reminders and follow-up", module: "AI receptionist", status: "Live", why: null, source: null });
});

test("no internal roadmap number such as (#3) or phase label such as (F) reaches a snapshot", () => {
  for (const { key, c } of everySnapshot()) expect(leaves(c).filter((s) => /\(#\d+\)|\(F\d?\)/.test(s)), key).toEqual([]);
});

// The funding pack: every business figure typed, every estimate switched on.
const funding = roiPack("funding");
const fundingDraft: ProposalDraft = {
  ...draft,
  pack_key: "funding",
  figures: own({ funded_deals_per_month: "10", average_fee_per_deal: "2000", partner_share_of_fee: "25", share_of_partner_fee_kept: "50", deals_matched_per_month: "40", lender_replies_per_month: "200", cost_per_hour: "30" }),
  show_estimates: { partner_share_kept: true, lender_matching_hours: true, reply_logging_hours: true },
};
const allButLenderHub = live(...MODULE_KEYS.filter((k) => k !== "lender_hub"));

test("a business-evidence need reads Your figure and has no source", () => {
  const c = content({ pack: funding, draft: fundingDraft });
  expect(c.needs).toEqual([
    { key: "partner_share_kept", need: "Fees paid to a lender-side partner", module: "Lender matching, submissions and commissions", status: "Coming with lender matching", why: "Set from your own split", source: null, why_business: true },
    { key: "lender_matching_hours", need: "Checking lenders by hand for every deal", module: "Lender matching, submissions and commissions", status: "Coming with lender matching", why: "Vendor claim: 30+ minutes per deal", source: 1 },
    { key: "reply_logging_hours", need: "Logging lender replies by hand", module: "Lender matching, submissions and commissions", status: "Coming with lender matching", why: "Vendor claim: 2-5 minutes per reply", source: 2 },
  ]);
  expect(c.sources.slice(0, 2)).toEqual([
    { name: "Heron Data (vendor)", url: "https://www.herondata.io/brokers/lender-matching", date: null, kind: null },
    { name: "Heron Data (vendor)", url: "https://www.herondata.io/brokers/decision-intake", date: null, kind: null },
  ]);
  expect(c.sources.some((s) => s.name === "Your figure")).toBe(false); // the prospect's own figure is never a citation
  expect(factsCheck(c)).toEqual([]);
});

test("a business-evidence need whose figures were not given has no why and no why_business key, so it reads No published figure yet", () => {
  const blankRow = { key: "partner_share_kept", need: "Fees paid to a lender-side partner", module: "Lender matching, submissions and commissions", status: "Coming with lender matching", why: null, source: null };
  for (const figures of [{}, own({ funded_deals_per_month: "10", average_fee_per_deal: "2000", partner_share_of_fee: "25" })]) { // nothing, and all but the share kept
    const row = content({ pack: funding, draft: { ...fundingDraft, figures } }).needs[0]!;
    expect(row).toEqual(blankRow);
    expect("why_business" in row).toBe(false);
  }
});

test("the editor's switches cover what the builder renders: every money estimate and the first time estimate only", () => {
  expect(renderedEstimates(funding.roi.estimates).map((e) => e.key)).toEqual(["partner_share_kept", "lender_matching_hours"]);
  expect(renderedEstimates(pack.roi.estimates)).toEqual(pack.roi.estimates); // one time estimate: all of them
  // A switch on a later time estimate would change nothing, so the editor offers none.
  const withoutLater = { ...fundingDraft.show_estimates };
  delete withoutLater.reply_logging_hours;
  expect(content({ pack: funding, draft: { ...fundingDraft, show_estimates: withoutLater } })).toEqual(content({ pack: funding, draft: fundingDraft }));
  expect(readFileSync("src/components/proposal-editor.tsx", "utf8")).toMatch(/const assumed = renderedEstimates\(pack\?\.roi\.estimates \?\? \[\]\)/);
});

test("lender_hub estimates are listed, never counted, while the lender hub is planned", () => {
  for (const modules of [live("crm"), allButLenderHub]) {
    const c = content({ pack: funding, draft: fundingDraft, modules });
    expect(c.money.counted, "counted").toEqual([]);
    expect(c.money.planned.map((e) => [e.key, e.conservative.value, e.base.value, e.base.kind])).toEqual([["partner_share_kept", 250_000, 250_000, "computed"]]); // 10 × $2,000 × 25% × 50%
    expect([c.money.total, c.money.gross_profit, c.headline.money, c.headline.hours]).toEqual([null, null, null, null]);
    expect(c.time).toMatchObject({ key: "lender_matching_hours", planned: true });
    expect(c.proposal_targets).toEqual({ money: [], money_total_base_cents: null, hours_base: null });
    expect(c.modules.find((m) => m.key === "lender_hub")).toEqual({ key: "lender_hub", name: "Lender matching, submissions and commissions", status: "planned", delivered_on: null, roadmap: "lender matching" });
    expect(factsCheck(c)).toEqual([]);
  }
  // The lender hub is live (Funding Task 25): with the real registry the same estimate is counted.
  for (const modules of [MODULES, live(...MODULE_KEYS)]) {
    const shipped = content({ pack: funding, draft: fundingDraft, modules });
    expect([shipped.money.counted.map((e) => e.key), shipped.money.total!.base.value, shipped.time!.planned]).toEqual([["partner_share_kept"], 250_000, false]);
  }
});

test("funding's time section is its first time estimate, a product of three inputs that reads Assumption (FC24)", () => {
  const t = content({ pack: funding, draft: fundingDraft, modules: live(...MODULE_KEYS) }).time!;
  // 40 deals × 0.5 h × 50% / 80% saved
  expect([t.estimate.conservative.value, t.estimate.base.value, t.estimate.base.kind]).toEqual([10, 16, "assumption"]);
  expect(t.label).toBe("Checking lenders by hand for every deal");
});

test("an assumption never carries a source (PG5)", () => {
  const cited = (node: unknown): unknown[] =>
    node === null || typeof node !== "object" ? [] : [...((node as { kind?: unknown; source?: unknown }).kind === "assumption" && "source" in node ? [node] : []), ...Object.values(node).flatMap(cited)];
  const hours = own({ inbound_calls_per_month: "500", office_hours_saved_per_month: "30" });
  for (const c of [content(), content({ modules: MODULES }), withDraft({ staff_hours: "30", gross_margin: "50" }), withDraft({ figures: hours, show_estimates: { staff_hours_saved: true } })]) {
    expect(cited(c)).toEqual([]);
  }
});

test('planned estimates count nothing: they sit under "When these ship" and the headline is empty', () => {
  const c = content({ modules: MODULES });
  expect(c.money.counted).toEqual([]);
  expect(c.money.planned.map((e) => e.key)).toEqual(["missed_calls_recovered", "unsold_estimate_follow_up", "membership_renewals"]);
  expect([c.money.total, c.headline.money, c.headline.hours]).toEqual([null, null, null]);
  expect(c.time!.planned).toBe(true);
  expect(c.needs[0]).toMatchObject({ module: "AI receptionist", status: "Coming with the AI receptionist" });
});

test("with ai_agents live the counted total is the sum and the headline rounds down to $100", () => {
  const c = content();
  expect(c.money.counted.map((e) => e.key)).toEqual(["missed_calls_recovered"]);
  expect([c.money.total!.conservative.value, c.money.total!.base.value]).toEqual([149_600, 718_200]);
  expect([c.headline.money!.conservative.value, c.headline.money!.base.value]).toEqual([140_000, 710_000]); // F1
  expect(c.headline.money!.base.formula).toBe("Section 2 monthly total, rounded down to $100");
  expect([c.headline.hours!.conservative.value, c.headline.hours!.base.value, c.headline.hours!.base.formula]).toEqual([20, 40, "Section 4, rounded down to whole hours"]);
  // EN405: its evidence was a call-tracking vendor's, so it has no why
  expect(c.needs[0]).toMatchObject({ need: "Calls nobody answers (mid-job, nights, summer)", module: "AI receptionist", status: "Live", why: null, source: null });
});

test("estimates on an assumption stay hidden until switched on; when shown they and their totals read Assumption (PG5b)", () => {
  const off = withDraft({ show_estimates: {} });
  expect([off.money.counted, off.money.planned, off.money.total, off.headline.money, off.headline.hours, off.time]).toEqual([[], [], null, null, null, null]);
  expect(off.needs.map((n) => n.key)).toEqual(["missed_calls_recovered", "unsold_estimate_follow_up", "membership_renewals", "staff_hours_saved"]); // the needs stay, keyed
  expect(off.proposal_targets).toEqual({ money: [], money_total_base_cents: null, hours_base: null });
  const on = content();
  expect(on.money.counted[0]!.conservative).toEqual({ value: 149_600, unit: "money", kind: "assumption", formula: "500 × 14% × 38% × 50% × 45% × $250" });
  expect(on.money.counted[0]!.units!.base.kind).toBe("assumption");
  expect([on.money.total!.base.kind, on.headline.money!.base.kind]).toEqual(["assumption", "assumption"]);
});

test("the prospect's own figures unlock an estimate without the switch, and it reads Computed (PG8)", () => {
  const c = withDraft({ show_estimates: {}, figures: own({ inbound_calls_per_month: "500", share_of_calls_not_reaching_a_person: "20", share_of_calls_that_are_leads: "40", unanswered_callers_who_go_elsewhere: "50", leads_that_convert_when_answered: "45" }) });
  expect(c.money.counted.map((e) => [e.key, e.base.kind, e.assumption])).toEqual([["missed_calls_recovered", "computed", false]]);
  expect(c.money.total!.base).toMatchObject({ kind: "computed", formula: expect.stringMatching(/^\$[\d,]+$/) });
});

test("guarantee metrics and plan lines on planned modules are left out", () => {
  const { content: c, warnings } = build();
  expect(c!.guarantee!.metrics).toEqual(["At least 98% of calls that reach our line are answered, by the AI or by a person it transfers to."]);
  expect(c!.guarantee!.refund).toMatch(/^If we miss it in a calendar month/);
  expect(c!.options!.a.groups.flatMap((g) => g.lines.map((l) => l.title))).toEqual(["Every lead in one place"]);
  expect(warnings).toContain('Option A line "Estimate follow-up" is hidden until Reminders, follow-up and review campaigns is live.');
  expect(content({ modules: live("crm") }).guarantee).toMatchObject({ metrics: [], refund: null, not_promised: NOT_PROMISED }); // neither the AI receptionist nor the inbox live
});

test("options: grouped priced lines with subtotals, the 12-month price, and live within the onboarding days of signing (PG17)", () => {
  const { a, b, annual_discount_bp } = content().options!;
  expect(a.groups).toEqual([{ title: "Your new platform", subtotal_cents: 149_700, lines: [expect.objectContaining({ title: "Every lead in one place", monthly_cents: 149_700 })] }]); // "Follow-up" emptied, so dropped
  expect([a.prices.monthly_per_location, a.prices.twelve_months_per_location, b.prices.twelve_months_per_location]).toEqual([149_700, 1_796_400, 596_400]);
  // The days hold for any signing day; the date is the send day plus those days, for a prospect who signs that day.
  expect([a.live_within_days, b.live_within_days, a.live_by, b.live_by, a.live_by_note]).toEqual([7, 7, "2026-10-16", "2026-10-16", null]);
  const slow = content({ offer: { ...offer, terms: { ...offer.terms, onboarding_days: 21 } } }).options!.a;
  expect([slow.live_within_days, slow.live_by]).toEqual([21, "2026-10-30"]);
  expect([a.key, a.label, b.key, b.label, annual_discount_bp]).toEqual(["growth", "Option A", "starter", "Option B", 1667]);
});

test("a priced line on a module that is not live blocks the send, Option A first, then Option B", () => {
  // The stored offer (offerSchema does not check the registry): Growth 1497 = crm 997 + campaigns 500; Starter 497 = crm 397 + campaigns 100.
  const ln = (module: ModuleKey, title: string, monthly_cents: number) => ({ module, title, what: "w", why: "y", monthly_cents });
  const growth = { ...offer.plans.growth, groups: [{ title: "Your new platform", lines: [ln("crm", "Every lead in one place", 99_700), ln("campaigns", "Estimate follow-up", 50_000)] }] };
  const starter = { ...offer.plans.starter, groups: [{ title: "Your new platform", lines: [ln("crm", "Every lead in one place", 39_700), ln("campaigns", "Review requests", 10_000)] }] };
  const onlyA = offerSchema.parse({ ...offer, plans: { ...offer.plans, growth } });
  expect(build({ offer: onlyA }).blockers).toEqual(["Option A: the lines shown add up to $997, not the $1,497 monthly fee. Fix the line prices on Plans and prices."]);
  expect(content({ offer: onlyA }).options!.a.groups[0]!.subtotal_cents).toBe(99_700);
  const onlyB = offerSchema.parse({ ...offer, plans: { ...offer.plans, starter } });
  expect(build({ offer: onlyB }).blockers).toEqual(["Option B: the lines shown add up to $397, not the $497 monthly fee. Fix the line prices on Plans and prices."]);
  const both = offerSchema.parse({ ...offer, plans: { ...offer.plans, growth, starter } });
  const r = build({ offer: both });
  expect(r.blockers).toEqual([
    "Option A: the lines shown add up to $997, not the $1,497 monthly fee. Fix the line prices on Plans and prices.",
    "Option B: the lines shown add up to $397, not the $497 monthly fee. Fix the line prices on Plans and prices.",
  ]);
  expect(r.warnings).toContain('Option B line "Review requests" is hidden until Reminders, follow-up and review campaigns is live.');
});

test("a one-time estimate on a live module is shown apart and never added to the monthly total or the targets", () => {
  const oneTime: RoiPack = { ...pack, roi: { ...pack.roi, estimates: pack.roi.estimates.map((e) => (e.key === "unsold_estimate_follow_up" ? { ...e, period: "one_time" as const, module: "crm" as const } : e)) } };
  const c = content({ pack: oneTime });
  expect(c.money.one_time.map((e) => [e.key, e.period, e.conservative.value, e.base.value])).toEqual([["unsold_estimate_follow_up", "one_time", 187_500, 375_000]]);
  expect([c.money.counted.map((e) => e.key), c.money.planned.map((e) => e.key)]).toEqual([["missed_calls_recovered"], ["membership_renewals"]]);
  expect([c.money.total!.base.value, c.headline.money!.base.value, c.proposal_targets.money_total_base_cents, c.proposal_targets.money.map((m) => m.key)]).toEqual([718_200, 710_000, 718_200, ["missed_calls_recovered"]]);
  expect(factsCheck(c)).toEqual([]);
});

test("breakdown only: sections 1–4 and 7, no prices, and the next step reads 'Book a call to go through your options'", () => {
  const c = withDraft({ include_options: false, tools: [hubspot] });
  expect([c.mode, c.options, c.guarantee, c.money.break_even]).toEqual(["breakdown", null, null, null]);
  expect(c.next_steps.actions).toEqual([{ kind: "book_call", label: "Book a call to go through your options", url: "https://cal.example.com/renan" }]);
  expect(c.software!.after).toEqual([]);
  expect(c.software!.rows[0]).toMatchObject({ tool: "HubSpot", status: "replaced" });
  expect(c.headline.software).toMatchObject({ value: 9_000, kind: "computed" });
  expect(JSON.stringify(c)).not.toMatch(/49700|149700|250000/);
});

test("software after each option in proposal mode; no tools, no section", () => {
  const c = withDraft({ tools: [hubspot] });
  expect(c.software!.after.map((x) => [x.option, x.after.value, x.sentence])).toEqual([["Option A", 149_700, "Costs $1,407 a month more than your tools today"], ["Option B", 49_700, "Costs $407 a month more than your tools today"]]);
  expect([content().software, content().headline.software]).toEqual([null, null]);
});

test("a breakdown sends with no prices set (PG0, F7)", () => {
  // DEFAULT_OFFER carries the launch prices (FR72), so this offer clears them itself.
  const { starter, growth, complete } = DEFAULT_OFFER.plans;
  const clear = { monthly_cents: null, setup_cents: null, groups: [] };
  const plans = { starter: { ...starter, ...clear }, growth: { ...growth, ...clear }, complete: { ...complete, ...clear } };
  const noPrices = { ...DEFAULT_OFFER, plans, terms: { ...DEFAULT_OFFER.terms, booking_url: "https://cal.example.com/renan" } };
  expect(build({ offer: noPrices, draft: { ...draft, include_options: false } }).blockers).toEqual([]);
  expect(build({ offer: noPrices }).blockers[0]).toBe("Set your plan prices first");
  expect(build({ offer: null, draft: { ...draft, include_options: false } }).blockers).toEqual(["Set the booking link on Plans and prices first."]);
});

test("break-even rounds up to the next tenth, so the claim always holds (PG9): 'At your $350 per job, 1.5 jobs a month cover Option B ($497 a month).'", () => {
  const typed = (value: string, over: Partial<ProposalDraft> = {}) => withDraft({ figures: own({ inbound_calls_per_month: "500", value_of_a_recovered_job: value }), ...over }).money.break_even!;
  expect(typed("350").text).toBe("At your $350 per job, 1.5 jobs a month cover Option B ($497 a month)."); // 1.42, rounded up
  const benchmark = content().money.break_even!;
  expect(benchmark.text).toBe("At the benchmark $350 per job, 1.5 jobs a month cover Option B ($497 a month).");
  expect(benchmark.jobs).toEqual({ value: 1.5, unit: "count", kind: "computed", formula: "$497 ÷ $350, rounded up to the next tenth", source: 3 }); // the benchmark's source
  expect(typed("12000")).toMatchObject({ text: "At your $12,000 per job, 0.1 jobs a month cover Option B ($497 a month).", jobs: { value: 0.1 } }); // 0.04, never 0
  expect(typed("350", { locations: 3 }).text).toBe("At your $350 per job, 4.3 jobs a month cover Option B ($1,491 a month)."); // all locations: 4.26, rounded up
  // Exact multiples gain no tenth.
  expect(typed("248.50").text).toBe("At your $248.50 per job, 2 jobs a month cover Option B ($497 a month).");
  expect(typed("355").jobs.value).toBe(1.4);
  expect(typed("497").text).toBe("At your $497 per job, 1 job a month covers Option B ($497 a month).");
  // The jobs an estimate recovers is an estimate, not a coverage claim: it stays on nearest (20.52 → 20.5).
  expect(content().money.counted[0]!.units!.base.value).toBe(20.5);
});

test("blank business figures: hours without a wage, and no break-even without a job value (F12)", () => {
  const { content: c, warnings } = build({ pack: appointment, draft: { ...draft, pack_key: "appointment", figures: own({ office_hours_saved_per_month: "30" }) } });
  expect([c!.money.break_even, c!.time!.cost, c!.time!.wage]).toEqual([null, null, null]);
  expect(warnings).toEqual(expect.arrayContaining(["Break-even needs Value per new client.", '"Time given back" shows hours only: enter Hourly wage.']));
  expect(warnings).toContain('"Calls nobody answers, worst at lunch" is left out: enter Inbound calls per month.'); // a dropped estimate
});

test("a break-even on our assumed job value is left out, as a blank one is (PG5)", () => {
  const { content: c, warnings } = build({ pack: roiPack("plumbing"), draft: { ...draft, pack_key: "plumbing", figures: own({ inbound_calls_per_month: "300" }) } });
  expect(c!.money.break_even).toBeNull();
  expect(warnings).toContain("Break-even needs Value of a recovered job.");
});

test("with the inbox live, onboarding and Live by say that texting waits for carrier approval (F22b)", () => {
  const c = content({ modules: live("crm", "ai_agents", "inbox") });
  expect(c.next_steps.text[0]).toBe(`Onboarding: live within 7 days of the kickoff call. ${TEXTING_WAIT}`);
  expect(c.options!.a.live_by_note).toBe(TEXTING_WAIT);
  expect(c.guarantee!.metrics[1]).toBe("At least 95% of web-form text replies go out within 60 seconds.");
  expect(c.guarantee!.refund).toMatch(/^If we miss either in a calendar month/);
});

test("blockers come in order: business name, links, figures, software (text-back wording is no blocker, Task 93)", () => {
  const podium: DraftTool = { catalog_id: "podium-core", name: "", plan: "", quantity: 1, monthly: null, modules: [] };
  const noReply = { ...offer, terms: { ...offer.terms, reply_email: "" } };
  const { blockers, figureErrors } = build({ offer: noReply, draft: { ...draft, prepared_for: { person: "", business: "  " }, figures: own({ inbound_calls_per_month: "lots" }), tools: [podium], note: "We text back every caller" } });
  expect(blockers).toEqual([
    "Enter the business name.",
    "Set the booking link and reply email on Plans and prices first.",
    "Fix the highlighted figures.",
    "Enter what they pay for Podium (Core): the catalog has no published price.",
  ]);
  expect(figureErrors).toEqual({ inbound_calls_per_month: "Enter a number, 0 or more" });
});

test("blockers: no industry, no prices and a missing booking link", () => {
  const r = build({ pack: null });
  expect([r.content, r.blockers[0]]).toEqual([null, "Choose an industry with an ROI block."]);
  expect(build({ offer: null }).blockers).toEqual(["Set your plan prices first", "Set the booking link and reply email on Plans and prices first."]);
  expect(build({ offer: { ...offer, terms: { ...offer.terms, booking_url: "" } } }).blockers).toEqual(["Set the booking link and reply email on Plans and prices first."]);
});

test("text-back in the content blocks nothing now (Task 93, EN179)", () => {
  const typed: DraftTool = { catalog_id: null, name: "TextBack Pro", plan: "", quantity: 1, monthly: "20", modules: [] };
  expect(build({ draft: { ...draft, tools: [typed] } }).blockers).not.toContain(TEXT_BACK_MESSAGE);
  expect(build({ draft: { ...draft, note: "We text the caller back" } }).blockers).toEqual([]);
});

test("staff hours and gross margin that do not parse are highlighted", () => {
  const { figureErrors, blockers } = build({ draft: { ...draft, staff_hours: "lots", gross_margin: "120" } });
  expect(figureErrors).toEqual({ staff_hours: "Enter a number, 0 or more", gross_margin: "Use a percent from 0 to 100" });
  expect(blockers).toEqual(["Fix the highlighted figures."]);
});

test("proof appears only when filled, and its numbers are labelled", () => {
  expect(content().proof).toBeNull();
  const filled = { ...draft, missed_call_test: { date: "2026-10-07", placed: "10", answered: "4", recording_url: "https://example.com/rec.mp3" } };
  const withDemo = { ...offer, terms: { ...offer.terms, demo_url: "https://demo.example.com" } };
  const c = content({ draft: filled, offer: withDemo });
  const n = c.sources.findIndex((s) => s.name === "Our missed-call test") + 1;
  expect(c.sources[n - 1]).toEqual({ name: "Our missed-call test", url: "https://example.com/rec.mp3", date: "2026-10-07", kind: "test calls we placed" });
  expect(c.proof).toEqual({ demo_url: "https://demo.example.com", test: { date: "2026-10-07", recording_url: "https://example.com/rec.mp3",
    placed: { value: 10, unit: "count", kind: "sourced", source: n }, answered: { value: 4, unit: "count", kind: "sourced", source: n },
    unanswered: { value: 0.6, unit: "share", kind: "computed", formula: "(10 − 4) ÷ 10" } } });
  expect(factsCheck(c)).toEqual([]);
  expect(content({ offer: withDemo }).proof).toEqual({ demo_url: "https://demo.example.com", test: null });
  expect(content({ draft: { ...filled, missed_call_test: { ...filled.missed_call_test, recording_url: "" } } }).proof!.test!.recording_url).toBeNull();
});

test("a missed-call test dated after today is refused", () => {
  const r = build({ draft: { ...draft, missed_call_test: { date: "2026-10-10", placed: "10", answered: "4", recording_url: "" } } });
  expect(r.figureErrors).toEqual({ "missed_call_test.date": "The test date cannot be after today." });
  expect(r.blockers).toEqual(["Fix the highlighted figures."]);
  expect(r.content!.proof).toBeNull();
  expect(build({ draft: { ...draft, missed_call_test: { date: "2026-10-09", placed: "10", answered: "4", recording_url: "" } } }).content!.proof!.test).not.toBeNull(); // today is fine
});

test("proposal_targets hold the counted base case for the reporting project, and nothing planned", () => {
  expect(content().proposal_targets).toEqual({ money: [{ key: "missed_calls_recovered", need: "Calls nobody answers (mid-job, nights, summer)", base_cents: 718_200 }], money_total_base_cents: 718_200, hours_base: 40 });
  expect(content({ modules: MODULES }).proposal_targets).toEqual({ money: [], money_total_base_cents: null, hours_base: null });
});

test("the what-if keys and the time section carry what Task 13 recomputes", () => {
  const c = withDraft({ staff_hours: "30" });
  expect(c.what_if_keys).toEqual(["inbound_calls_per_month", "value_of_a_recovered_job", "office_hours_saved_per_month"]);
  expect(c.time).toMatchObject({ key: "office_hours_saved_per_month", label: "Office hours saved per month", estimate: { conservative: { value: 20 }, base: { value: 40 } }, cap: { value: 30, unit: "hours", kind: "business" }, capped: true });
  expect(c.time!.hours.base).toMatchObject({ value: 30, formula: "the lower of 40 h and the 30 h your team gave" });
});

test("time is labelled from its input, never Computed when uncapped, and dollars follow the wage and the switch (PG3, PG5b)", () => {
  const assumed = content().time!;
  expect([assumed.estimate.base.kind, assumed.hours.base.kind, assumed.cost!.base.kind, assumed.wage!.base.kind]).toEqual(["assumption", "assumption", "assumption", "assumption"]);
  expect([assumed.cost!.conservative.value, assumed.cost!.base.value, assumed.capped, assumed.cap]).toEqual([40_000, 100_000, false, null]); // 20 h × $20, 40 h × $25
  const hours = own({ inbound_calls_per_month: "500", office_hours_saved_per_month: "30" });
  const ownHours = withDraft({ figures: hours, show_estimates: {} }).time!;
  expect([ownHours.estimate.base, ownHours.hours.base.kind, ownHours.cost]).toEqual([{ value: 30, unit: "hours", kind: "business" }, "business", null]); // an assumed wage needs the switch
  expect(withDraft({ figures: hours, show_estimates: { staff_hours_saved: true } }).time!.cost).toMatchObject({ conservative: { value: 60_000, kind: "assumption" }, base: { value: 75_000, kind: "assumption" } });
  const wage = withDraft({ figures: own({ office_hours_saved_per_month: "30", cost_per_hour: "31.25" }), show_estimates: {} }).time!;
  expect(wage.cost!.base).toEqual({ value: 93_800, unit: "money", kind: "computed", formula: "30 h × $31.25" });
});

test("a time formula that is not one input name stays computed and borrows no label; a constant does not crash", () => {
  const timeFormula = (formula: string): RoiPack => ({ ...pack, roi: { ...pack.roi, estimates: pack.roi.estimates.map((e) => (e.key === "staff_hours_saved" ? { ...e, formula } : e)) } });
  const constant = content({ pack: timeFormula("10") }).time!;
  expect([constant.key, constant.label, constant.estimate.base]).toEqual(["staff_hours_saved", "Office hours on phones, reminders and follow-up", { value: 10, unit: "hours", kind: "computed", formula: "10" }]);
  const doubled = content({ pack: timeFormula("office_hours_saved_per_month * 2"), draft: { ...draft, figures: own({ inbound_calls_per_month: "500", office_hours_saved_per_month: "30" }) } });
  expect(doubled.time!.estimate.base).toEqual({ value: 60, unit: "hours", kind: "computed", formula: "30 h × 2" });
  expect([factsCheck(content({ pack: timeFormula("10") })), factsCheck(doubled)]).toEqual([[], []]);
  // Spaces around a single name still read as that input.
  expect(content({ pack: timeFormula(" office_hours_saved_per_month ") }).time).toMatchObject({ key: "office_hours_saved_per_month", estimate: { base: { value: 40, kind: "assumption" } } });
});

test("a hidden wage never enters the snapshot", () => {
  const { content: c, warnings } = build({ draft: { ...draft, figures: own({ inbound_calls_per_month: "500", cost_per_hour: "31.25" }), show_wage: false } });
  const json = JSON.stringify(c);
  expect(json).not.toContain("3125");
  expect(json).not.toContain("31.25");
  expect([c!.time!.cost, c!.time!.wage]).toEqual([null, null]);
  expect(warnings.filter((w) => w.includes("Hourly wage"))).toEqual([]); // hidden on purpose, so no warning
});

test("the gross-profit row appears only with the business's margin, in whole dollars", () => {
  expect(content().money.gross_profit).toBeNull();
  const half = withDraft({ gross_margin: "50" }).money.gross_profit!;
  expect([half.conservative.value, half.base.value, half.conservative.formula, half.base.formula]).toEqual([74_800, 359_100, "$1,496 × 50%", "$7,182 × 50%"]);
  const third = withDraft({ gross_margin: "33.3" }).money.gross_profit!;
  expect([third.conservative.value, third.base.value]).toEqual([49_800, 239_200]); // Math.round per case (F1)
  expect(withDraft({ gross_margin: "50", show_estimates: {} }).money.gross_profit).toBeNull(); // no total, no row
});

test("text-back appears nowhere in the content", () => {
  for (const c of [content(), content({ modules: live("crm", "ai_agents", "inbox") })]) expect(leaves(c).filter((s) => TEXT_BACK.test(s))).toEqual([]);
});

test("the snapshot holds the module statuses, pack version and catalog date, and never the pack's AI scripts", () => {
  const c = content({ pack: { ...pack, extensions: { ai_scripts: ["Text back missed calls"] } } as RoiPack });
  expect(c.modules.map((m) => m.key)).toEqual([...MODULE_KEYS]);
  expect(c.modules[0]).toEqual({ key: "crm", name: "CRM and pipelines", status: "live", delivered_on: "trifecta", roadmap: "the core CRM" });
  expect(c.modules.find((m) => m.key === "inbox")).toEqual({ key: "inbox", name: "Conversations inbox and texting", status: "planned", delivered_on: null, roadmap: "the conversations inbox" });
  expect([c.pack, c.catalog_checked]).toEqual([{ key: "hvac", name: "HVAC", version: 20 }, CATALOG_CHECKED]); // Task R5c-3: every pack one version up (the video link in the shared appointment reminders); Task R5d-4: the job-estimate packs (the On the way text)
  expect(JSON.stringify(c)).not.toMatch(/ai_scripts|evidence/);
  expect(build({ pack: { ...pack, extensions: { ai_scripts: ["Text back missed calls"] } } as RoiPack }).blockers).toEqual([]);
});

test("the note is trimmed or null", () => {
  expect(content().note).toBeNull();
  expect(withDraft({ note: "  See you Tuesday.  " }).note).toBe("See you Tuesday.");
});

test("a catalog checked more than 90 days ago warns", () => {
  expect(build({ today: "2027-01-07" }).warnings).toContain("Catalog prices were checked on 2026-10-08, more than 90 days ago. Re-check the vendor pages before sending.");
  expect(build({ today: "2027-01-06" }).warnings.filter((w) => w.startsWith("Catalog"))).toEqual([]);
});

test("factsCheck passes a built proposal", () => {
  expect(factsCheck(content())).toEqual([]);
  expect(factsCheck(withDraft({ include_options: false, tools: [hubspot], gross_margin: "50" }))).toEqual([]);
  // Catalog prices read on the vendor's page (V) and derived from such figures (D) may be cited.
  const highlevel: DraftTool = { ...hubspot, catalog_id: "highlevel-unlimited" };
  const tools = withDraft({ tools: [hubspot, highlevel] });
  expect(tools.sources.filter((s) => s.kind !== null).map((s) => s.kind)).toEqual(["vendor pricing page", "derived from vendor pricing page figures"]);
  expect(factsCheck(tools)).toEqual([]);
  expect(factsCheck(content({ modules: MODULES }))).toEqual([]);
});

test("factsCheck fails on one unlabelled number", () => {
  const c = structuredClone(content());
  (c.money.planned[0] as unknown as Record<string, unknown>).extra = 5;
  expect(factsCheck(c)).toEqual(["money.planned.0.extra: a number has no label"]);
});

test("factsCheck fails on a sourced number without a listed source, a computed number without a formula, and an estimate missing a case", () => {
  const c: ProposalContent = structuredClone(content());
  const factor = c.money.counted[0]!.factors.find((f) => f.key === "value_of_a_recovered_job")!; // sourced (HomeAdvisor)
  delete factor.conservative.source;
  factor.base.source = 99;
  delete c.money.break_even!.jobs.formula;
  delete (c.money.planned[0] as unknown as Record<string, unknown>).base;
  (c.headline.hours!.base as unknown as Record<string, unknown>).kind = "guess";
  c.needs[0]!.source = 0;
  expect(factsCheck(c)).toEqual([
    "headline.hours.base: unknown label kind",
    "needs.0.source: Source 0 is not in the Sources list",
    "money.counted.0.factors.5.conservative: a sourced number has no source",
    "money.counted.0.factors.5.base: Source 99 is not in the Sources list",
    "money.break_even.jobs: a computed number has no formula",
    "money.planned.0: an estimate needs a conservative and a base value",
  ]);
});

test("factsCheck finds faults under software, time and proof, a formula that is not text, and a source a proposal may not cite", () => {
  const mct = { date: "2026-10-07", placed: "10", answered: "4", recording_url: "" };
  const c: ProposalContent = structuredClone(content({ draft: { ...draft, tools: [hubspot], missed_call_test: mct } }));
  (c.money.total!.base as unknown as Record<string, unknown>).formula = 5;
  c.software!.rows[0]!.cost.source = 99;
  (c.time!.cost!.base as unknown as Record<string, unknown>).formula = ["30 h", "$25"];
  (c.time as unknown as Record<string, unknown>).capped = 3;
  delete c.proof!.test!.placed.source;
  c.sources[0]!.kind = "third-party figure";
  expect(factsCheck(c)).toEqual([
    "money.total.base: a formula is not text",
    "software.rows.0.cost: Source 99 is not in the Sources list",
    "time.cost.base: a formula is not text",
    "time.capped: a number has no label",
    "proof.test.placed: a sourced number has no source",
    'sources.0: Source 1 is "third-party figure", which a proposal may not cite',
  ]);
});

test("readProposalView accepts only version-1 content with a date", () => {
  const c = content();
  expect(readProposalView({ content: c, valid_until: "2026-11-08" })).toEqual({ content: c, valid_until: "2026-11-08" });
  for (const bad of [null, "x", 5, [], {}, { content: c }, { content: { ...c, v: 2 }, valid_until: "2026-11-08" }, { content: null, valid_until: "2026-11-08" }, { content: c, valid_until: "Nov 8" }, { content: c, valid_until: 20261108 }])
    expect(readProposalView(bad)).toBeNull();
});

test("the snapshot carries the plan the offer recommends (PG18), and none when the offer marks none", () => {
  expect(content().options).not.toHaveProperty("recommended");
  const mark = (key: "starter" | "growth" | "complete") => ({ ...offer, plans: { ...offer.plans, [key]: { ...offer.plans[key], recommended: true as const } } });
  expect(content({ offer: mark("starter") }).options!.recommended).toBe("starter");
  expect(content({ offer: mark("complete") }).options!.recommended).toBe("complete"); // written although neither option is Complete: the view then shows no badge (PG20)
});

test("planOption is the option the send builds, so the Plans and prices preview shows the same card", () => {
  const { a, b } = content().options!;
  const at = { locations: draft.locations, discountBp: offer.annual_discount_bp, onboardingDays: offer.terms.onboarding_days, today: "2026-10-09" };
  expect(planOption(offer.plans.growth, "growth", "Option A", at, live("crm", "ai_agents"))).toEqual(a);
  expect(planOption(offer.plans.starter, "starter", "Option B", at, live("crm", "ai_agents"))).toEqual(b);
});

test("a funding-pack proposal carries the same Option A and B cards as the Plans and prices preview", () => {
  const c = content({ pack: funding, draft: { ...draft, pack_key: funding.key } });
  const at = { locations: draft.locations, discountBp: offer.annual_discount_bp, onboardingDays: offer.terms.onboarding_days, today: "2026-10-09" };
  expect(c.options!.a).toEqual(planOption(offer.plans.growth, "growth", "Option A", at, live("crm", "ai_agents")));
  expect(c.options!.b).toEqual(planOption(offer.plans.starter, "starter", "Option B", at, live("crm", "ai_agents")));
});

// ---------------------------------------------------------------- Audit Task 14: What we found (spec §10.3)

const audit: AuditForProposal = {
  id: 9, checked_on: "2026-10-08", reviewed_at: "2026-10-08T20:00:00Z", tools: [],
  findings: [
    { id: 1, sentence: "Our call on Oct 8, 2026 at 2:14 pm rang out.", source: { name: "Our test calls and texts", url: null, date: "Oct 8, 2026", kind: "what we observed" } },
    { id: 2, sentence: "We did not find a way to book online on the 9 pages we read.", source: { name: "The pages of your site we read", url: "https://hartley.example/", date: "Oct 8, 2026", kind: "what we observed" } },
    { id: 3, sentence: "Your home page has no title.", source: { name: "A page of your site we read", url: "https://hartley.example/", date: "Oct 8, 2026", kind: "what we observed" } },
  ],
};
const usingAudit = (found: number[], over: Partial<BuildInput> = {}) => build({ draft: { ...draft, audit: { id: 9, found } }, audit, ...over });

test("found lists the chosen audit findings first, each citing what we observed, and its sources come first", () => {
  const { content: c, blockers, warnings } = usingAudit([1, 2, 3]);
  expect(blockers).toEqual([]);
  expect(warnings).not.toContain(AUDIT_GONE);
  expect(c!.found).toEqual({ checked_on: "2026-10-08", items: [
    { sentence: audit.findings[0]!.sentence, source: 1 }, { sentence: audit.findings[1]!.sentence, source: 2 }, { sentence: audit.findings[2]!.sentence, source: 3 },
  ] });
  // what we observed is one entry per name, link and day, as the report lists it (re-review R-1): the second and third gaps share the
  // address but not the name
  expect(c!.sources.slice(0, 3)).toEqual(audit.findings.map((f) => f.source));
  expect(c!.guarantee!.not_promised).toBe(NOT_PROMISED_AFTER_FOUND); // money is section 3 once What we found leads
  expect(NOT_PROMISED_AFTER_FOUND).toContain("The figures in section 3 are estimates");
  expect(factsCheck(c!)).toEqual([]);
  // the gap numbers chosen, in the report's order; a number the audit does not have is dropped
  expect(usingAudit([3, 7]).content!.found!.items.map((i) => i.sentence)).toEqual([audit.findings[2]!.sentence]);
  expect(usingAudit([]).content!.found).toBeUndefined();
});

test("factsCheck fails when a found item has no source, or cites one that is not what we observed", () => {
  const c = usingAudit([1, 2]).content!;
  expect(factsCheck({ ...c, found: { ...c.found!, items: [{ sentence: "x", source: 0 }] } })).toContain("found.items.0: a finding has no source");
  expect(factsCheck({ ...c, found: { ...c.found!, items: [{ sentence: "x", source: c.sources.length + 1 }] } })).toContain("found.items.0: a finding has no source");
  const sources = c.sources.map((s, i) => (i === 0 ? { ...s, kind: "third-party figure" } : s));
  expect(factsCheck({ ...c, sources })).toEqual(expect.arrayContaining(["found.items.0: a finding cites a source that is not what we observed"]));
});

test("a snapshot without found builds and renders as before: no found key, section 2 in what we do not promise", () => {
  const plain = content();
  expect("found" in plain).toBe(false);
  expect(plain.guarantee!.not_promised).toBe(NOT_PROMISED);
  // an audit loaded but not named by the draft changes nothing
  expect(content({ audit })).toEqual(plain);
});

test("a draft naming an audit that no longer reads (or another one) goes without What we found, with a warning", () => {
  for (const loaded of [null, { ...audit, id: 10 }]) {
    const r = usingAudit([1, 2], { audit: loaded });
    expect(r.content!.found).toBeUndefined();
    expect(r.warnings).toContain(AUDIT_GONE);
    expect(r.blockers).toEqual([]);
  }
});

test("with What we found first, the headline's formulas name the money and time sections by their new numbers", () => {
  const plain = content();
  const c = usingAudit([1]).content!;
  expect(plain.headline.money!.base.formula).toBe("Section 2 monthly total, rounded down to $100");
  expect(c.headline.money!.base.formula).toBe("Section 3 monthly total, rounded down to $100");
  expect(plain.headline.hours!.base.formula).toBe("Section 4, rounded down to whole hours");
  expect(c.headline.hours!.base.formula).toBe("Section 5, rounded down to whole hours");
});
