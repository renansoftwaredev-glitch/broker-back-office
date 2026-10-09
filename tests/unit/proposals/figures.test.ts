import { expect, test } from "vitest";
import { loadAllPacks } from "@/lib/packs/load";
import type { RoiBlock } from "@/lib/packs/schema";
import { CATALOG } from "@/lib/proposals/catalog";
import type { DraftTool, OwnFigure } from "@/lib/proposals/draft";
import { evaluateFormula, parseFormula } from "@/lib/proposals/formula";
import { MODULE_KEYS, MODULES, type ModuleKey, type ModuleRegistry } from "@/lib/proposals/modules";
import { usdExact, type OfferPlan } from "@/lib/proposals/offer";
import {
  afterTrifecta,
  citations,
  computeEstimate,
  dollarsToCents,
  estimateShown,
  floorTo100,
  hoursCost,
  labelWord,
  optionPrices,
  pct,
  planGroups,
  resolveInputs,
  roundHours,
  showValue,
  softwareSection,
  sumRange,
  timeGivenBack,
  usd,
  whySource,
  type Labelled,
} from "@/lib/proposals/figures";

const roiOf = (key: string) => loadAllPacks().find((p) => p.key === key)!.roi!;
const est = (roi: RoiBlock, key: string) => roi.estimates.find((e) => e.key === key)!;
const live = (...keys: ModuleKey[]): ModuleRegistry =>
  Object.fromEntries(MODULE_KEYS.map((k) => [k, { ...MODULES[k], ...(keys.includes(k) ? { status: "live", delivered_on: "trifecta", evidence: "src/x" } : {}) }])) as ModuleRegistry;
// PG8: the draft stores each typed figure as the business's own.
const own = (typed: Record<string, string>): Record<string, OwnFigure> => Object.fromEntries(Object.entries(typed).map(([k, value]) => [k, { value, basis: "business" }]));
const run = (key: string, typed: Record<string, string>, estimate: string, roi: RoiBlock = roiOf(key)) => {
  const { inputs } = resolveInputs(roi, own(typed), citations().cite);
  return computeEstimate(est(roi, estimate), roi, inputs);
};
const money = (value: number): Labelled => ({ value, unit: "money", kind: "computed", formula: "x" });

test("HVAC at 500 calls: 6.0 and 20.5 jobs, $1,496 and $7,182 (FACT-CHECK row 101)", () => {
  const r = run("hvac", { inbound_calls_per_month: "500" }, "missed_calls_recovered");
  if (!r.ok) throw new Error(r.why);
  expect([r.estimate.units!.conservative.value, r.estimate.units!.base.value]).toEqual([6.0, 20.5]);
  expect(r.estimate.units).toMatchObject({ label: "job", conservative: { kind: "computed", formula: "$1,496 ÷ $250" } });
  expect([r.estimate.conservative.value, r.estimate.base.value]).toEqual([149_600, 718_200]);
  expect(r.estimate.conservative).toMatchObject({ unit: "money", kind: "computed", formula: "500 × 14% × 38% × 50% × 45% × $250" });
  expect(r.estimate.expression).toBe(est(roiOf("hvac"), "missed_calls_recovered").formula); // kept for the what-if (Task 13)
  expect(r.estimate.factors.map((f) => f.key)).toEqual(["inbound_calls_per_month", "share_of_calls_not_reaching_a_person", "share_of_calls_that_are_leads", "unanswered_callers_who_go_elsewhere", "leads_that_convert_when_answered", "value_of_a_recovered_job"]);
  expect(r.estimate.factors[0]).toMatchObject({ label: "Inbound calls per month", conservative: { value: 500, kind: "business" } });
});

test("plumbing at 300 calls: $898 and $2,274 (FACT-CHECK row 102)", () => {
  const r = run("plumbing", { inbound_calls_per_month: "300" }, "missed_calls_recovered");
  expect(r.ok && [r.estimate.conservative.value, r.estimate.base.value]).toEqual([89_800, 227_400]);
});

test("the business's figure wins in both cases; a blank keeps the labelled benchmark", () => {
  const { inputs, errors } = resolveInputs(roiOf("hvac"), own({ value_of_a_recovered_job: "$300", office_hours_saved_per_month: " " }), citations().cite);
  expect(errors).toEqual({});
  expect(inputs.get("value_of_a_recovered_job")).toMatchObject({ basis: "business", conservative: { value: 30_000, kind: "business" }, base: { value: 30_000, kind: "business" }, benchmark: null });
  // A sourced benchmark is cited; the first one cited is Source 1. Pack money is dollars, stored as cents.
  expect(inputs.get("leads_that_convert_when_answered")).toMatchObject({ basis: "sourced", conservative: { value: 0.45, kind: "sourced", source: 1 }, benchmark: "45%, Invoca 2026: 45% convert on the call" });
  expect(inputs.get("replacement_system_value")).toMatchObject({ conservative: { value: 750_000, kind: "sourced", source: 2 } });
  // PG5: an assumption is labelled "Assumption", never by the research it leans on; a blank figure keeps it.
  expect(inputs.get("share_of_calls_not_reaching_a_person")).toMatchObject({ basis: "assumption", conservative: { value: 0.14, kind: "assumption" }, benchmark: "14% to 48%, Assumption" });
  expect(inputs.get("share_of_calls_not_reaching_a_person")!.conservative!.source).toBeUndefined();
  expect(inputs.get("office_hours_saved_per_month")).toMatchObject({ conservative: { value: 20, unit: "hours", kind: "assumption" }, benchmark: "20 h to 40 h, Assumption" });
  const appointment = resolveInputs(roiOf("appointment"), {}, citations().cite).inputs.get("value_per_new_client");
  expect(appointment).toMatchObject({ basis: "business", conservative: null, base: null, benchmark: "Set per client" });
});

test("a figure that does not parse is an error and the pack value stays", () => {
  const { inputs, errors } = resolveInputs(roiOf("hvac"), own({ inbound_calls_per_month: "lots", share_of_calls_that_are_leads: "120" }), citations().cite);
  expect(errors).toEqual({ inbound_calls_per_month: "Enter a number, 0 or more", share_of_calls_that_are_leads: "Use a percent from 0 to 100" });
  expect(inputs.get("inbound_calls_per_month")!.conservative).toMatchObject({ value: 400, kind: "assumption" });
});

test("a missing figure drops the estimate and names it", () =>
  expect(run("appointment", {}, "missed_calls_recovered")).toEqual({ ok: false, reason: "missing", why: '"Calls nobody answers, worst at lunch" is left out: enter Inbound calls per month.' }));

const tiny = (formula: string): RoiBlock => ({
  unit: { input: "price", label: "sale" },
  inputs: [
    { key: "count_a", label: "Count A", unit: "count", conservative: null, base: null, basis: "business", source: "set per client" },
    { key: "count_b", label: "Count B", unit: "count", conservative: null, base: null, basis: "business", source: "set per client" },
    { key: "price", label: "Price", unit: "money", conservative: null, base: null, basis: "business", source: "set per client" },
  ],
  estimates: [{ key: "e", section: "money", period: "month", module: "crm", need: "Lost sales", why: "w", why_source: "Assumption", why_basis: "assumption", formula }],
});

test("a zero divisor drops the estimate", () =>
  expect(run("tiny", { count_a: "5", count_b: "0" }, "e", tiny("count_a / count_b"))).toEqual({ ok: false, reason: "zero_division", why: '"Lost sales" is left out: one of its figures is zero.' }));

test("a result too large to compute is labelled and never counted (PG4)", () => {
  const why = '"Lost sales" is left out: we could not compute it, because its figures are too large.';
  expect(run("tiny", { count_a: `1${"0".repeat(200)}` }, "e", tiny("count_a * count_a"))).toEqual({ ok: false, reason: "overflow", why });
  // Finite in dollars but past exact integer cents.
  expect(run("tiny", { count_a: `1${"0".repeat(15)}`, price: "1000000" }, "e", tiny("count_a * price"))).toEqual({ ok: false, reason: "overflow", why });
});

test("units is null when the unit input is not used, or is zero", () => {
  const unused = run("tiny", { count_a: "5", count_b: "2" }, "e", tiny("count_a * count_b")); // price left blank
  expect(unused.ok && [unused.estimate.conservative.value, unused.estimate.units]).toEqual([1_000, null]);
  const zero = run("tiny", { count_a: "5", price: "0" }, "e", tiny("count_a * price"));
  expect(zero.ok && [zero.estimate.base.value, zero.estimate.units]).toEqual([0, null]);
  // A blank unit input that the formula uses leaves the estimate out, so no ratio is ever NaN.
  expect(run("tiny", { count_a: "5" }, "e", tiny("count_a * price"))).toMatchObject({ ok: false, reason: "missing" });
});

test("the shared rounding gives the same cents for the same figures (Task 13 reuses it)", () => {
  const roi = roiOf("hvac");
  const r = run("hvac", { inbound_calls_per_month: "500" }, "missed_calls_recovered");
  if (!r.ok) throw new Error(r.why);
  const sent = Object.fromEntries(r.estimate.factors.map((f) => [f.key, f.base.unit === "money" ? f.base.value / 100 : f.base.value]));
  const again = evaluateFormula(parseFormula(est(roi, "missed_calls_recovered").formula), sent);
  expect(again.ok && dollarsToCents(again.value)).toBe(r.estimate.base.value);
  expect([dollarsToCents(937.5), dollarsToCents(-0.4), roundHours(20.05), roundHours(-0.04)]).toEqual([93_800, 0, 20.1, 0]);
  expect([hoursCost(30, 3_125), hoursCost(20.1, 2_500), hoursCost(0.1, 5)]).toEqual([93_800, 50_300, 0]);
});

test("an estimate on an assumption is hidden unless shown; the business's own figures unlock it (PG5b, PG8)", () => {
  const partly = run("hvac", { inbound_calls_per_month: "500" }, "missed_calls_recovered");
  if (!partly.ok) throw new Error(partly.why);
  expect(partly.estimate.assumption).toBe(true);
  expect(estimateShown(partly.estimate, {})).toBe(false);
  expect(estimateShown(partly.estimate, { missed_calls_recovered: false })).toBe(false);
  expect(estimateShown(partly.estimate, { missed_calls_recovered: true })).toBe(true);
  const answered = run("hvac", { inbound_calls_per_month: "500", share_of_calls_not_reaching_a_person: "20", share_of_calls_that_are_leads: "40", unanswered_callers_who_go_elsewhere: "50" }, "missed_calls_recovered");
  expect(answered.ok && [answered.estimate.assumption, estimateShown(answered.estimate, {})]).toEqual([false, true]);
});

test("why_source is a citation only when its basis is V (PG5)", () => {
  const { cite, list } = citations();
  expect(whySource(est(roiOf("hvac"), "missed_calls_recovered"), cite)).toBe(1);
  expect(whySource(est(roiOf("plumbing"), "missed_calls_recovered"), cite)).toBeNull(); // a second-hand reading, so not a source
  expect(whySource(est(roiOf("hvac"), "staff_hours_saved"), cite)).toBeNull();
  expect(list).toEqual([{ name: "Invoca 2026 (vendor)", url: "https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026", date: null, kind: null }]);
});

test("citations dedupe by name and link and number in first-cite order", () => {
  const { cite, list } = citations();
  expect([cite({ name: "A", url: null, date: null, kind: null }), cite({ name: "B", url: "https://b", date: null, kind: null }), cite({ name: "A", url: null, date: "2026-01-01", kind: "x" }), cite({ name: "A", url: "https://a", date: null, kind: null })]).toEqual([1, 2, 1, 3]);
  expect(list.map((s) => s.name)).toEqual(["A", "B", "A"]);
});

test("labels are words", () => {
  expect([
    labelWord({ value: 1, unit: "count", kind: "business" }),
    labelWord({ value: 1, unit: "count", kind: "sourced", source: 3 }),
    labelWord({ value: 1, unit: "count", kind: "assumption" }),
    labelWord(money(1)),
  ]).toEqual(["Your figure", "Source 3", "Assumption", "Computed"]);
  expect([showValue({ value: 0.25, unit: "count" }), showValue({ value: 1500, unit: "count" }), showValue({ value: 20.5, unit: "hours" }), showValue({ value: 0.333, unit: "share" }), showValue(money(3_125))])
    .toEqual(["0.25", "1,500", "20.5 h", "33.3%", "$31.25"]);
  expect(pct(0.14)).toBe("14%");
});

const hvacTime = (typed: Record<string, string>) => {
  const roi = roiOf("hvac");
  const { inputs } = resolveInputs(roi, own(typed), citations().cite);
  const r = computeEstimate(est(roi, "staff_hours_saved"), roi, inputs);
  if (!r.ok) throw new Error(r.why);
  return { estimate: r.estimate, wage: inputs.get("cost_per_hour")! };
};

test("hours are capped at the staff hours the business gave, and the wage stays out unless shown (PG3)", () => {
  const { estimate, wage } = hvacTime({ cost_per_hour: "31.25" });
  const hidden = timeGivenBack(estimate, wage, 30, false, true);
  expect([hidden.hours.conservative.value, hidden.hours.base.value, hidden.capped, hidden.cost, hidden.wage]).toEqual([20, 30, true, null, null]);
  expect(hidden.hours.base).toMatchObject({ unit: "hours", kind: "computed", formula: "the lower of 40 h and the 30 h your team gave" });
  const shown = timeGivenBack(estimate, wage, 30, true, true);
  expect([shown.cost!.conservative.value, shown.cost!.base.value]).toEqual([62_500, 93_800]); // 30 × $31.25 = $937.50, rounded once
  expect(shown.cost!.base).toMatchObject({ unit: "money", kind: "computed", formula: "30 h × $31.25" });
  expect(shown.wage).toMatchObject({ conservative: { value: 3_125, kind: "business" }, base: { value: 3_125, kind: "business" } });
  const uncapped = timeGivenBack(estimate, wage, null, false, true);
  expect([uncapped.hours.base.value, uncapped.capped]).toEqual([40, false]);
  expect(timeGivenBack(estimate, wage, 50, false, true).capped).toBe(false);
  const odd = timeGivenBack(estimate, wage, 30.25, true, true); // the team's hours, shown and costed at one decimal
  expect([odd.hours.base.value, odd.hours.base.formula, odd.cost!.base.value]).toEqual([30.3, "the lower of 40 h and the 30.3 h your team gave", hoursCost(30.3, 3_125)]);
});

test("an estimate on an assumption gives no cost while it is not shown, even with the business's wage (PG5b)", () => {
  const assumed = hvacTime({ cost_per_hour: "31.25" }); // hours still the pack's assumption
  expect(timeGivenBack(assumed.estimate, assumed.wage, null, true, false)).toMatchObject({ cost: null, wage: null, assumption: true });
  const own = hvacTime({ office_hours_saved_per_month: "30", cost_per_hour: "31.25" }); // nothing rests on an assumption
  expect(timeGivenBack(own.estimate, own.wage, null, true, false)).toMatchObject({ cost: { base: { value: 93_800 } }, assumption: false });
});

test("an assumed wage gives a dollar figure only when the estimate is shown, labelled Assumption (PG5b)", () => {
  const { estimate, wage } = hvacTime({ office_hours_saved_per_month: "30" });
  expect(estimate.assumption).toBe(false);
  expect(timeGivenBack(estimate, wage, null, true, false)).toMatchObject({ cost: null, wage: null, assumption: false });
  const shown = timeGivenBack(estimate, wage, null, true, true);
  expect([shown.cost!.conservative.value, shown.cost!.base.value, shown.wage!.base.kind, shown.assumption]).toEqual([60_000, 75_000, "assumption", true]);
});

test("a blank business wage leaves the hours and no cost (F12)", () => {
  const roi = roiOf("appointment");
  const { inputs } = resolveInputs(roi, own({ office_hours_saved_per_month: "30" }), citations().cite);
  const r = computeEstimate(est(roi, "staff_hours_saved"), roi, inputs);
  if (!r.ok) throw new Error(r.why);
  expect(timeGivenBack(r.estimate, inputs.get("cost_per_hour")!, null, true, true)).toMatchObject({ hours: { base: { value: 30 } }, cost: null, wage: null });
});

const tool = (catalog_id: string | null, over: Partial<DraftTool> = {}): DraftTool => ({ catalog_id, name: "", plan: "", quantity: 1, monthly: null, modules: [], ...over });
const tools = [
  tool("podium-pro", { monthly: "599" }),
  tool("hubspot-sales-hub-professional"),
  tool(null, { name: "Old CRM", plan: "Pro", monthly: "40", modules: ["crm"] }),
  tool(null, { name: "Paper", plan: "-", monthly: "5" }),
  tool("callrail-lead-tracking", { monthly: "50" }), // an unverified catalog price needs their figure
];

test("a tool is Replaced only when every module it needs is live", () => {
  const s = softwareSection(tools, CATALOG, live("crm", "inbox", "campaigns"), citations().cite);
  expect(s.errors).toEqual([]);
  expect(s.rows.map((r) => r.status)).toEqual(["planned", "replaced", "replaced", "stays", "connect"]);
  expect(s.rows.map((r) => r.status_text)).toEqual(["Planned: coming with calendar and booking (#8)", "Replaced", "Replaced", "Stays", "Stays (connection planned with vendor integrations (#10))"]); // F19
  expect(softwareSection(tools, CATALOG, live("crm", "integrations"), citations().cite).rows[4]!.status_text).toBe("Stays, we connect to it");
  expect(s.rows.map((r) => r.saving_month?.value ?? null)).toEqual([null, 9_000, 4_000, null, null]);
  expect(s.rows[1]!.saving_year).toEqual({ value: 108_000, unit: "money", kind: "computed", formula: "$90 × 12" });
});

test("planned tools add nothing to what you stop paying", () => {
  const s = softwareSection(tools, CATALOG, live("crm", "inbox", "campaigns"), citations().cite);
  expect(s.today).toMatchObject({ value: 59_900 + 9_000 + 4_000 + 500 + 5_000, kind: "computed", formula: "$599 + $90 + $40 + $5 + $50" });
  expect(s.stop).toMatchObject({ value: 9_000 + 4_000, kind: "computed", formula: "$90 + $40" });
  expect(s.stays).toMatchObject({ value: 59_900 + 500 + 5_000, kind: "computed", formula: "$784 − $130" });
});

test("T and NP rows and rows with no price need the business's figure; so do prices not read on the vendor page (PG5a)", () => {
  const errors = softwareSection(
    [tool("podium-core", { name: "Podium", plan: "Core" }), tool("highlevel-voice-ai-usage"), tool("ringcentral-ringex-core"), tool(null, { name: "Ledger" }), tool("hubspot-sales-hub-professional", { monthly: "lots" }), tool("no-such-tool"), tool("ruby-receptionists-50-min", { quantity: 2 }), tool("podium-pro", { quantity: 2, monthly: "599" })],
    CATALOG, MODULES, citations().cite,
  ).errors;
  expect(errors).toEqual([
    "Enter what they pay for Podium (Core): the catalog has no published price.",
    "Enter what they pay for HighLevel Voice AI (usage): the catalog has no monthly price.", // priced per minute
    "Enter what they pay for RingCentral RingEX (Core): the catalog price was not read on the vendor's pricing page.",
    "Enter what they pay for Ledger.",
    "Enter what they pay for HubSpot (Sales Hub Professional) as an amount like 350 or 349.99.",
    'The price catalog has no tool "no-such-tool". Type it in instead.',
    "Ruby Receptionists (50 min): this tool is priced per account, not per user. Set the quantity to 1.",
    "Podium (Pro): this tool is priced per account, not per user. Set the quantity to 1.",
  ]);
});

test("a catalog price × quantity is computed from its source; an edited cost is the business's figure", () => {
  const { cite, list } = citations();
  const s = softwareSection([tool("quo-business", { quantity: 3 }), tool("quo-business", { quantity: 3, monthly: "25" }), tool("ruby-receptionists-50-min"), tool("hubspot-sales-hub-professional"), tool(null, { name: "Old CRM", quantity: 3, monthly: "25" })], CATALOG, MODULES, cite);
  expect(s.rows[0]).toMatchObject({ tool: "Quo", plan: "Business, 3 × $23", cost: { value: 6_900, kind: "computed", formula: "3 × $23", source: 1 }, price_label: "List price (billed annually)" });
  expect(s.rows[1]).toMatchObject({ plan: "Business, 3 × $25", cost: { value: 7_500, kind: "business" }, price_label: null });
  expect(s.rows[2]).toMatchObject({ plan: "50 min", cost: { value: 25_000, kind: "sourced", source: 2 }, price_label: "List price" });
  expect(s.rows[3]!.cost).toEqual({ value: 9_000, unit: "money", kind: "sourced", source: 3 });
  // A tool typed by hand: its figure is per unit, so the quantity multiplies it; a blank plan has no leading comma.
  expect(s.rows[4]).toMatchObject({ tool: "Old CRM", plan: "3 × $25", cost: { value: 7_500, kind: "business" } });
  expect(list[0]).toEqual({ name: "Quo pricing page", url: "https://www.quo.com/pricing", date: "2026-10-08", kind: "vendor pricing page" });
  // D rows say how the figure was made (Task 2).
  softwareSection([tool("highlevel-unlimited")], CATALOG, MODULES, cite);
  expect(list[3]).toMatchObject({ name: "HighLevel pricing page", kind: "derived from vendor pricing page figures" });
});

test("a free plan costs $0 from its source, not a missing price", () => {
  const s = softwareSection([tool("smith-ai-free")], CATALOG, MODULES, citations().cite);
  expect([s.errors, s.rows[0]!.cost]).toEqual([[], { value: 0, unit: "money", kind: "sourced", source: 1 }]);
});

test("sumRange adds each case and is null for nothing", () => {
  expect(sumRange([{ conservative: money(100), base: money(300) }, { conservative: money(50), base: money(70) }], "Section 2 total")).toEqual({
    conservative: { value: 150, unit: "money", kind: "computed", formula: "Section 2 total" },
    base: { value: 370, unit: "money", kind: "computed", formula: "Section 2 total" },
  });
  expect(sumRange([], "x")).toBeNull();
});

test("totals: today, stop, stays and after for each option; the sentence says saves or costs more", () => {
  const stays = { value: 20_000, unit: "money", kind: "computed", formula: "x" } as const;
  expect(afterTrifecta(stays, 49_700, "Option B", 30_000)).toEqual({ option: "Option B", after: { value: 69_700, unit: "money", kind: "computed", formula: "$200 + $497" }, sentence: "Costs $397 a month more than your tools today" });
  expect(afterTrifecta(stays, 5_000, "Option B", 30_000).sentence).toBe("Saves $50 a month");
  expect(afterTrifecta(stays, 10_000, "Option B", 30_000).sentence).toBe("Costs the same as your tools today");
});

test("option prices per location and for all locations; annual prepay rounds once per location", () => {
  expect(optionPrices({ name: "Starter", monthly_cents: 49_700, setup_cents: 49_700, usage: "", term: "", groups: [] }, 3, 1667))
    .toEqual({ monthly_per_location: 49_700, setup_per_location: 49_700, monthly_all: 149_100, setup_all: 149_100, twelve_months_per_location: 596_400, annual_per_location: 496_980, annual_all: 1_490_940 });
  expect(optionPrices({ name: "Starter", monthly_cents: null, setup_cents: null, usage: "", term: "", groups: [] }, 2, 1667)).toEqual({ monthly_per_location: 0, setup_per_location: 0, monthly_all: 0, setup_all: 0, twelve_months_per_location: 0, annual_per_location: 0, annual_all: 0 });
});

test("the competitor's Option A adds up: four groups make $4,660.00, and 12 months make $55,920.00", () => {
  const one = (title: string, cents: number) => ({ title, lines: [{ module: "crm" as const, title, what: "w", why: "y", monthly_cents: cents }] });
  const plan: OfferPlan = { name: "Complete", monthly_cents: 466_000, setup_cents: 0, usage: "", term: "", groups: [one("Your new platform", 242_304), one("AI that handles the work", 98_318), one("Website and intake", 28_750), one("Ongoing support, hosting and usage", 96_628)] };
  const g = planGroups(plan, live("crm"));
  expect(g.groups.map((x) => usdExact(x.subtotal_cents))).toEqual(["$2,423.04", "$983.18", "$287.50", "$966.28"]);
  expect([g.shown_cents, g.hidden]).toEqual([466_000, []]);
  expect(usdExact(optionPrices(plan, 1, 0).twelve_months_per_location)).toBe("$55,920.00");
});

test("plan groups show only lines on live modules, drop emptied groups, and sum what they show", () => {
  const ln = (module: ModuleKey, title: string, cents: number) => ({ module, title, what: "w", why: "y", monthly_cents: cents });
  const plan: OfferPlan = { name: "Growth", monthly_cents: 149_700, setup_cents: 250_000, usage: "", term: "", groups: [
    { title: "Your new platform", lines: [ln("crm", "Every lead in one place", 99_700), ln("campaigns", "Estimate follow-up", 0), ln("crm", "Moving your data over", 50_000)] },
    { title: "AI that handles the work", lines: [ln("ai_agents", "AI receptionist", 0)] }] };
  const g = planGroups(plan, live("crm"));
  expect(g.groups).toEqual([{ title: "Your new platform", subtotal_cents: 149_700, lines: [
    { title: "Every lead in one place", what: "w", why: "y", monthly_cents: 99_700 }, { title: "Moving your data over", what: "w", why: "y", monthly_cents: 50_000 }] }]);
  expect(g.hidden).toEqual([{ group: "Your new platform", title: "Estimate follow-up", module: "campaigns" }, { group: "AI that handles the work", title: "AI receptionist", module: "ai_agents" }]);
  expect(g.shown_cents).toBe(149_700);
  expect(planGroups(plan, { ...live("crm"), ai_agents: { ...MODULES.ai_agents, status: "live", delivered_on: "managed_stack", evidence: "docs/offers/starter/delivery-stack.md#x" } }).groups).toHaveLength(2); // managed stack counts as live
});

test("headline ranges round down to $100", () => { expect(floorTo100(149_600)).toBe(140_000); expect(floorTo100(9_999)).toBe(0); });

test("usd shows whole dollars without cents and odd cents with two decimals", () => {
  expect(usd(149_600)).toBe("$1,496"); expect(usd(496_980)).toBe("$4,969.80"); expect(usd(1_005)).toBe("$10.05"); expect(usd(-39_700)).toBe("-$397"); expect(usd(0)).toBe("$0");
});
