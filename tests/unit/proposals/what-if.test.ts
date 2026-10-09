import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { buildProposal, type BuildInput } from "@/lib/proposals/build";
import { CATALOG } from "@/lib/proposals/catalog";
import { recompute, whatIfLines, whatIfModel, type WhatIfModel, type WhatIfResult } from "@/lib/proposals/what-if";
import { draft, live, offer, roiPack } from "../../fixtures/proposal";

// Task 6's fixture: HVAC, 500 calls typed, the CRM and AI receptionist live, every estimate switched on.
const input = (over: Partial<BuildInput> = {}): BuildInput =>
  ({ number: 12, draft, pack: roiPack("hvac"), offer, agencyName: "Trifecta", catalog: CATALOG, modules: live("crm", "ai_agents"), today: "2026-10-09", ...over });
const content = buildProposal(input()).content!;
const model = whatIfModel(content)!;
const missed = (r: WhatIfResult) => r.estimates.find((e) => e.key === "missed_calls_recovered");

test("the model offers the pack's what-if inputs that the shown figures use, with bounded ranges", () =>
  expect(model.inputs).toEqual([
    { key: "inbound_calls_per_month", label: "Inbound calls per month", unit: "count", sent: 500, min: 0, max: 1500, step: 1 },
    { key: "value_of_a_recovered_job", label: "Value of a recovered job", unit: "money", sent: 350, min: 0, max: 1050, step: 1 },
    { key: "office_hours_saved_per_month", label: "Office hours saved per month", unit: "hours", sent: 40, min: 0, max: 120, step: 1 }]));

test("with nothing changed, recompute reproduces the sent figures", () => {
  const r = recompute(model, {});
  expect(missed(r)).toMatchObject({ conservative: 149_600, base: 718_200 });
  expect(r.total).toEqual({ conservative: content.money.total!.conservative.value, base: content.money.total!.base.value });
  expect(r.time).toEqual({ hours: { conservative: 20, base: 40 }, cost: { conservative: 40_000, base: 100_000 } });
});

test("750 calls move the missed-call estimate and the total, in both cases", () => {
  const r = recompute(model, { inbound_calls_per_month: 750 });
  expect(missed(r)).toMatchObject({ conservative: 224_400, base: 1_077_300 });
  expect(r.total).toEqual({ conservative: 224_400, base: 1_077_300 });
});

test("one job value replaces both cases", () =>
  expect(missed(recompute(model, { value_of_a_recovered_job: 400 }))).toMatchObject({ conservative: 239_400, base: 820_800 }));

test("recompute clamps every value to its range", () => {
  expect(recompute(model, { inbound_calls_per_month: 99_999 })).toEqual(recompute(model, { inbound_calls_per_month: 1500 }));
  expect(recompute(model, { inbound_calls_per_month: -5 })).toEqual(recompute(model, { inbound_calls_per_month: 0 }));
  expect(recompute(model, { not_an_input: 3 })).toEqual(recompute(model, {}));
});

test("a value equal to the sent one changes nothing", () => expect(recompute(model, { inbound_calls_per_month: 500 })).toEqual(recompute(model, {})));

test("hours follow the slider, capped at the staff hours given, costed at the shown wage", () => {
  expect(recompute(model, { office_hours_saved_per_month: 10 }).time).toEqual({ hours: { conservative: 10, base: 10 }, cost: { conservative: 20_000, base: 25_000 } });
  const capped = whatIfModel(buildProposal(input({ draft: { ...draft, staff_hours: "30" } })).content!)!;
  expect(recompute(capped, { office_hours_saved_per_month: 100 }).time!.hours).toEqual({ conservative: 30, base: 30 });
});

test("the model never carries a hidden wage", () => {
  const hidden = whatIfModel(buildProposal(input({ draft: { ...draft, figures: { ...draft.figures, cost_per_hour: { value: "31.25", basis: "business" } }, show_wage: false } })).content!)!;
  expect([hidden.time!.wage, recompute(hidden, { office_hours_saved_per_month: 10 }).time!.cost]).toEqual([null, null]);
  expect(JSON.stringify(hidden)).not.toMatch(/31\.25|3125/);
});

test("a content with no what-if keys has no panel", () => expect(whatIfModel({ ...content, what_if_keys: [] })).toBeNull());

// PG4: a figure the evaluator cannot compute is left out, and the total that would need it is not shown; nothing throws.
test("an estimate that cannot be computed is left out, with no total, and never throws", () => {
  const broken = { ...model, estimates: model.estimates.map((e) => (e.key === "missed_calls_recovered" ? { ...e, expression: "inbound_calls_per_month / 0" } : e)) };
  const r = recompute(broken, { inbound_calls_per_month: 750 });
  expect([missed(r), r.total]).toEqual([undefined, null]);
  const garbage = { ...model, estimates: model.estimates.map((e) => ({ ...e, expression: "((" })) };
  expect(() => recompute(garbage, {})).not.toThrow();
  const huge = { ...model, estimates: model.estimates.map((e) => (e.key === "missed_calls_recovered" ? { ...e, expression: "inbound_calls_per_month * 99999999999999999" } : e)) };
  expect(missed(recompute(huge, {}))).toBeUndefined(); // past a safe whole number of cents
});

test("planned time is marked not counted, so its what-if says so", () => {
  const planned = whatIfModel(buildProposal(input({ modules: live("crm") })).content!)!;
  expect([model.time!.counted, planned.time!.counted]).toEqual([true, false]);
  expect(planned.estimates.map((e) => [e.key, e.counted])).toEqual([["missed_calls_recovered", false], ["unsold_estimate_follow_up", false], ["membership_renewals", false]]);
});

test("only changed figures get a Your what-if line beside the sent one; one value when both cases agree; no dollars without the wage", () => {
  const baseline = recompute(model, {});
  const lines = (m: WhatIfModel, changed: Record<string, number>) => whatIfLines(m, recompute(m, {}), recompute(m, changed));
  expect(whatIfLines(model, baseline, baseline)).toEqual([]);
  expect(lines(model, { inbound_calls_per_month: 750, office_hours_saved_per_month: 10 })).toEqual([
    "Calls nobody answers (mid-job, nights, summer): Your what-if $2,244 to $10,773, sent $1,496 to $7,182",
    "Monthly total: Your what-if $2,244 to $10,773, sent $1,496 to $7,182",
    "Hours given back: Your what-if 10 h, sent 20 h to 40 h",
    "Time value: Your what-if $200 to $250, sent $400 to $1,000",
  ]);
  const planned = whatIfModel(buildProposal(input({ modules: live("crm"), draft: { ...draft, show_wage: false } })).content!)!;
  expect(lines(planned, { inbound_calls_per_month: 750, office_hours_saved_per_month: 10 })).toEqual([
    "Calls nobody answers (mid-job, nights, summer) (not counted): Your what-if $2,244 to $10,773, sent $1,496 to $7,182",
    "Hours given back (not counted): Your what-if 10 h, sent 20 h to 40 h",
  ]);
  const broken = { ...model, estimates: model.estimates.map((e) => (e.key === "missed_calls_recovered" ? { ...e, expression: `${e.expression} / 0` } : e)) };
  expect(whatIfLines(broken, baseline, recompute(broken, {}))).toEqual([
    "Calls nobody answers (mid-job, nights, summer): Your what-if could not be computed, sent $1,496 to $7,182",
    "Monthly total: Your what-if could not be computed, sent $1,496 to $7,182",
  ]);
});

test("the slider code saves nothing and never reads the link", () =>
  expect(readFileSync("src/components/what-if.tsx", "utf8")).not.toMatch(/useParams|fetch\(|localStorage|sessionStorage|document\.cookie|@\/lib\/actions|"use server"|dark:/));
