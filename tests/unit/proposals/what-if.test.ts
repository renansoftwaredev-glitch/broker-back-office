import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { WhatIf } from "@/components/what-if";
import { loadAllPacks } from "@/lib/packs/load";
import { buildProposal, type BuildInput, type ProposalContent } from "@/lib/proposals/build";
import { CATALOG } from "@/lib/proposals/catalog";
import type { RoiPack } from "@/lib/proposals/draft";
import { MODULE_KEYS, MODULES } from "@/lib/proposals/modules";
import { recompute, whatIfLines, whatIfModel, type WhatIfModel, type WhatIfResult } from "@/lib/proposals/what-if";
import { draft, live, offer, own, roiPack } from "../../fixtures/proposal";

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

test("a sent value off the step grid anchors its range, so the slider starts exactly on it", () => {
  const typed = whatIfModel(buildProposal(input({ draft: { ...draft, figures: own({ inbound_calls_per_month: "500", value_of_a_recovered_job: "349.99" }) } })).content!)!;
  expect(typed.inputs[1]).toEqual({ key: "value_of_a_recovered_job", label: "Value of a recovered job", unit: "money", sent: 349.99, min: 0.99, max: 1050, step: 1 });
});

// A share is a fraction stepped by 0.01 (one percent), so its range is worked out in hundredths of a percent: 33.3% sits on a stop.
test("a share sent between whole percents anchors its range too", () => {
  const typed = { inbound_calls_per_month: "500", share_of_calls_missed: "30", share_of_missed_calls_from_new_clients: "50", share_of_missed_calls_the_ai_books: "50", value_per_new_client: "200",
    appointments_per_month: "400", no_show_rate: "33.3", share_of_no_shows_prevented: "40", average_ticket: "150" };
  const c = buildProposal(input({ pack: roiPack("appointment"), modules: live("crm", "ai_agents", "campaigns"), draft: { ...draft, pack_key: "appointment", figures: own(typed), show_estimates: { missed_calls_recovered: true } } })).content!;
  const share = whatIfModel(c)!.inputs.find((i) => i.key === "no_show_rate")!;
  expect(share).toEqual({ key: "no_show_rate", label: expect.any(String), unit: "share", sent: 0.333, min: 0.003, max: 1, step: 0.01 });
  const stops = (share.sent - share.min) / share.step;
  expect(Math.abs(stops - Math.round(stops))).toBeLessThan(1e-9);
  expect(model.inputs.every((i) => i.min === 0)).toBe(true); // values on the grid keep min 0
});

test("with nothing changed, recompute reproduces the sent figures", () => {
  const r = recompute(model, {});
  expect(missed(r)).toMatchObject({ conservative: 149_600, base: 718_200 });
  expect(r.total).toEqual({ conservative: content.money.total!.conservative.value, base: content.money.total!.base.value });
  expect(r.time).toEqual({ hours: { conservative: 20, base: 40 }, cost: { conservative: 40_000, base: 100_000 } });
});

// PG15: the panel shows the frozen figures as "sent"; this proves the browser's math equals the send's, so an unmoved slider changes
// nothing. Every pack with an ROI block, every estimate switched on, every business figure typed; counted and planned modules; capped and uncapped hours;
// and each pack's first estimate once more as a one-time estimate (no pack has one yet).
const cases = (r: { conservative: { value: number }; base: { value: number } }) => ({ conservative: r.conservative.value, base: r.base.value });
const TYPED = { count: "100", money: "300", share: "40", hours: "100" } as const;
test("with nothing changed, the browser's math reproduces every sent figure of every pack", () => {
  const packs = loadAllPacks().filter((p) => p.roi).map((p) => roiPack(p.key)); // the ten industry packs and ai-agency
  expect(packs.length).toBeGreaterThanOrEqual(10);
  const seen = { counted: 0, planned: 0, one_time: 0, capped: 0, cost: 0 };
  for (const pack of packs) {
    const oneTime: RoiPack = { ...pack, roi: { ...pack.roi, estimates: pack.roi.estimates.map((e, i) => (i === 0 ? { ...e, period: "one_time" as const } : e)) } };
    const figures = own(Object.fromEntries(pack.roi.inputs.filter((i) => i.basis === "business").map((i) => [i.key, TYPED[i.unit]])));
    const show_estimates = Object.fromEntries(pack.roi.estimates.map((e) => [e.key, true]));
    for (const p of [pack, oneTime])
      for (const modules of [live(...MODULE_KEYS), live("crm", "ai_agents"), MODULES])
        for (const staff_hours of ["", "5"]) {
          const c: ProposalContent = buildProposal(input({ pack: p, modules, draft: { ...draft, pack_key: p.key, figures, show_estimates, staff_hours } })).content!;
          const r = recompute(whatIfModel(c)!, {});
          const sent = [...c.money.counted, ...c.money.planned, ...c.money.one_time];
          expect(r.estimates.map((e) => [e.key, e.conservative, e.base])).toEqual(sent.map((e) => [e.key, e.conservative.value, e.base.value]));
          expect(r.total).toEqual(c.money.total && cases(c.money.total));
          expect(r.time).toEqual(c.time && { hours: cases(c.time.hours), cost: c.time.cost && cases(c.time.cost) });
          seen.counted += c.money.counted.length;
          seen.planned += c.money.planned.length;
          seen.one_time += c.money.one_time.length;
          seen.capped += c.time?.capped ? 1 : 0;
          seen.cost += c.time?.cost ? 1 : 0;
        }
  }
  for (const n of Object.values(seen)) expect(n).toBeGreaterThan(0);
}, 30_000); // it builds over a hundred proposals: about 0.2 s since the fixture reads the packs once (Task 92-12; it was 3 s, and 30 s under load)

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

test("every line carries its label: Assumption beside a what-if or a sent figure that rests on one of our assumptions", () => {
  const lines = (m: WhatIfModel, changed: Record<string, number>) => whatIfLines(m, recompute(m, changed));
  // The prospect's own figures for every assumed share: nothing rests on an assumption, so no line says Assumption.
  const shares = { share_of_calls_not_reaching_a_person: "20", share_of_calls_that_are_leads: "40", unanswered_callers_who_go_elsewhere: "50", leads_that_convert_when_answered: "45" }; // the conversion share is ours since EN405
  const ownShares = whatIfModel(buildProposal(input({ draft: { ...draft, figures: own({ inbound_calls_per_month: "500", ...shares }), show_wage: false } })).content!)!;
  expect(ownShares.estimates[0]).toMatchObject({ key: "missed_calls_recovered", assumption: false, assumed: [] });
  for (const l of lines(ownShares, { inbound_calls_per_month: 750 })) expect(l).not.toContain("Assumption");
  expect(lines(ownShares, { inbound_calls_per_month: 750 })[0]).toMatch(/^Calls nobody answers \(mid-job, nights, summer\): Your what-if \$[\d,]+( to \$[\d,]+)?, sent \$[\d,]+( to \$[\d,]+)?$/);
  // Plumbing with every assumed share given: the job value is the last assumption. Moved, the what-if rests on none; the sent figure still does.
  const plumbing = whatIfModel(buildProposal(input({ pack: roiPack("plumbing"), draft: { ...draft, pack_key: "plumbing", figures: own({ inbound_calls_per_month: "300", ...shares }), show_estimates: { missed_calls_recovered: true }, show_wage: false } })).content!)!;
  expect(plumbing.estimates[0]).toMatchObject({ key: "missed_calls_recovered", assumption: true, assumed: ["value_of_a_recovered_job"] });
  const need = plumbing.estimates[0]!.need.replace(/[()]/g, "\\$&"); // the pack's own need, as a pattern
  const [moved] = lines(plumbing, { value_of_a_recovered_job: 400 });
  expect(moved).toMatch(new RegExp(String.raw`^${need}: Your what-if \$[\d,]+, sent \$[\d,]+ to \$[\d,]+ \(Assumption\)$`));
  const [calls] = lines(plumbing, { inbound_calls_per_month: 600 });
  expect(calls).toMatch(new RegExp(String.raw`^${need}: Your what-if \$[\d,]+ to \$[\d,]+ \(Assumption\), sent \$[\d,]+ to \$[\d,]+ \(Assumption\)$`));
  // Set back to the sent value, the input is ours again.
  const sentJob = plumbing.inputs.find((i) => i.key === "value_of_a_recovered_job")!.sent;
  expect(recompute(plumbing, { value_of_a_recovered_job: sentJob, inbound_calls_per_month: 600 }).own).toEqual(["inbound_calls_per_month"]);
});

test("a one-time estimate's what-if reads one-time, never not counted", () => {
  const pack = roiPack("hvac");
  const oneTime: RoiPack = { ...pack, roi: { ...pack.roi, estimates: pack.roi.estimates.map((e) => (e.key === "missed_calls_recovered" ? { ...e, period: "one_time" as const } : e)) } };
  const m = whatIfModel(buildProposal(input({ pack: oneTime, draft: { ...draft, show_wage: false } })).content!)!;
  expect(m.estimates.find((e) => e.key === "missed_calls_recovered")).toMatchObject({ counted: false, one_time: true });
  expect(whatIfLines(m, recompute(m, { inbound_calls_per_month: 750 }))).toEqual([
    "Calls nobody answers (mid-job, nights, summer) (one-time): Your what-if $2,244 to $10,773 (Assumption), sent $1,496 to $7,182 (Assumption)",
  ]);
});

// The panel's guard: nothing is listed until a slider moves, even when today's math would differ from the frozen figures.
test("an unmoved panel lists no line, even when the frozen figures differ from today's math", () => {
  const older = structuredClone(content);
  older.money.counted[0]!.base.value = 718_100;
  older.money.total!.base.value = 718_100;
  const m = whatIfModel(older)!;
  expect(whatIfLines(m, recompute(m, {}))).not.toEqual([]); // what the guard holds back
  const markup = renderToStaticMarkup(createElement(WhatIf, { model: m }));
  expect(markup).toContain("<li>No what-if yet.</li>");
  expect(markup).not.toContain("Your what-if $");
});

test("planned time is marked not counted, so its what-if says so", () => {
  const planned = whatIfModel(buildProposal(input({ modules: live("crm") })).content!)!;
  expect([model.time!.counted, planned.time!.counted]).toEqual([true, false]);
  expect(planned.estimates.map((e) => [e.key, e.counted])).toEqual([["missed_calls_recovered", false], ["unsold_estimate_follow_up", false], ["membership_renewals", false]]);
});

// PG15: "sent" is always the frozen snapshot, never recomputed.
test("Your what-if lines stand beside the frozen sent figures; one value when both cases agree; no dollars without the wage", () => {
  const lines = (m: WhatIfModel, changed: Record<string, number>) => whatIfLines(m, recompute(m, changed));
  const moved = { inbound_calls_per_month: 750, office_hours_saved_per_month: 10 };
  expect(lines(model, {})).toEqual([]);
  // The shares are still our assumptions; the hours moved are the prospect's, and the wage is still ours.
  expect(lines(model, moved)).toEqual([
    "Calls nobody answers (mid-job, nights, summer): Your what-if $2,244 to $10,773 (Assumption), sent $1,496 to $7,182 (Assumption)",
    "Monthly total: Your what-if $2,244 to $10,773 (Assumption), sent $1,496 to $7,182 (Assumption)",
    "Hours given back: Your what-if 10 h, sent 20 h to 40 h (Assumption)",
    "Time value: Your what-if $200 to $250 (Assumption), sent $400 to $1,000 (Assumption)",
  ]);
  // The capped hours and their cost, as sent.
  const capped = whatIfModel(buildProposal(input({ draft: { ...draft, staff_hours: "30" } })).content!)!;
  expect(lines(capped, { office_hours_saved_per_month: 10 })).toEqual(["Hours given back: Your what-if 10 h, sent 20 h to 30 h (Assumption)", "Time value: Your what-if $200 to $250 (Assumption), sent $400 to $750 (Assumption)"]);
  // The business's own hours and wage: no assumption on either side.
  const ownTime = whatIfModel(buildProposal(input({ draft: { ...draft, figures: own({ inbound_calls_per_month: "500", office_hours_saved_per_month: "30", cost_per_hour: "25" }) } })).content!)!;
  expect(lines(ownTime, { office_hours_saved_per_month: 10 })).toEqual(["Hours given back: Your what-if 10 h, sent 30 h", "Time value: Your what-if $250, sent $750"]);
  // A snapshot whose frozen figures differ from today's math (an older rounding) still shows what was sent.
  const older = structuredClone(content);
  older.money.counted[0]!.base.value = 718_100;
  older.money.total!.base.value = 718_100;
  older.time!.hours.base.value = 39.5;
  older.time!.cost!.base.value = 98_800;
  expect(lines(whatIfModel(older)!, moved)).toEqual([
    "Calls nobody answers (mid-job, nights, summer): Your what-if $2,244 to $10,773 (Assumption), sent $1,496 to $7,181 (Assumption)",
    "Monthly total: Your what-if $2,244 to $10,773 (Assumption), sent $1,496 to $7,181 (Assumption)",
    "Hours given back: Your what-if 10 h, sent 20 h to 39.5 h (Assumption)",
    "Time value: Your what-if $200 to $250 (Assumption), sent $400 to $988 (Assumption)",
  ]);
  const planned = whatIfModel(buildProposal(input({ modules: live("crm"), draft: { ...draft, show_wage: false } })).content!)!;
  expect(lines(planned, moved)).toEqual([
    "Calls nobody answers (mid-job, nights, summer) (not counted): Your what-if $2,244 to $10,773 (Assumption), sent $1,496 to $7,182 (Assumption)",
    "Hours given back (not counted): Your what-if 10 h, sent 20 h to 40 h (Assumption)",
  ]);
  const broken = { ...model, estimates: model.estimates.map((e) => (e.key === "missed_calls_recovered" ? { ...e, expression: `${e.expression} / 0` } : e)) };
  expect(whatIfLines(broken, recompute(broken, {}))).toEqual([
    "Calls nobody answers (mid-job, nights, summer): Your what-if could not be computed, sent $1,496 to $7,182 (Assumption)",
    "Monthly total: Your what-if could not be computed, sent $1,496 to $7,182 (Assumption)",
  ]);
});

// The public page's client code: nothing saved, the link never read, and nothing that pulls the price catalog, the offer or the draft
// schema into the /p/ bundle (from build, types only).
test("the what-if code saves nothing, never reads the link and keeps the catalog out of the public bundle", () => {
  for (const file of ["src/components/what-if.tsx", "src/lib/proposals/what-if.ts"]) {
    const source = readFileSync(file, "utf8");
    expect(source).not.toMatch(/useParams|fetch\(|localStorage|sessionStorage|document\.cookie|@\/lib\/actions|"use server"|dark:/);
    expect(source).not.toMatch(/from\s+["'][^"']*(?:\/figures|catalog|offer|draft)["']/);
    expect(source).not.toMatch(/^import (?!type )[^;]*from\s+["'][^"']*\/build["']/m);
  }
  // figure.ts, which both import, may take only types from the files that bundle the catalog, the offer and the draft schema.
  const figure = readFileSync("src/lib/proposals/figure.ts", "utf8");
  expect(figure).not.toMatch(/^(?:import|export) (?!type )[^;]*from\s+["'][^"']*(?:\/figures|catalog|offer|draft|\/build)["']/m);
  expect(figure).toMatch(/^import type \{[^}]*\} from "\.\/figures";/m); // the guard reads this file's real import
});
