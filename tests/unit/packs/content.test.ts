import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { actionSpec } from "@/lib/automation/catalog";
import { A2P_STATUS_LABELS } from "@/lib/connectors/twilio/a2p-checks";
import { clientCopyProblem, isStatusOnly } from "@/lib/automation/content";
import { parseDefinition, walkNodes } from "@/lib/automation/definition";
import { connectionProviders, neededConnectors } from "@/lib/automation/needs";
import { type PlaceholderContext, renderText } from "@/lib/automation/placeholders";
import { publishErrors } from "@/lib/automation/publish-check";
import { textValue } from "@/lib/automation/registry";
import { claimProblems, outsideSourceNamesTool } from "@/lib/funding/claims";
import { loadAllPacks } from "@/lib/packs/load";
import { estimateRestsOnAssumption, HELD_PACKS, isInternalPack, roiSchema } from "@/lib/packs/schema";
import { computeEstimate, resolveInputs } from "@/lib/proposals/figures";
import { parseFormula } from "@/lib/proposals/formula";
import { TEXT_BACK } from "@/lib/proposals/modules";
import { segmentFilterSchema } from "@/lib/segments/schema";

const packs = loadAllPacks();
const pack = (key: string) => {
  const found = packs.find((p) => p.key === key);
  if (!found) throw new Error(`pack ${key} not found`);
  return found;
};

test("all wave 1 packs load and validate", () => {
  const keys = packs.map((p) => p.key).sort();
  expect(keys).toEqual(["ai-agency", "appointment", "b2b", "consult", "credit-repair", "funding", "hvac", "job-estimate", "law-firm", "med-spa", "membership", "plumbing", "roofing", "visit"]);
});

test("each overlay keeps its base archetype", () => {
  const archetypes = Object.fromEntries(packs.map((p) => [p.key, p.archetype]));
  expect(archetypes).toMatchObject({ hvac: "job-estimate", plumbing: "job-estimate", roofing: "job-estimate", "law-firm": "consult", "med-spa": "appointment", funding: "b2b", "credit-repair": "consult" });
});

test("law-firm pack has conflict check before engagement", () => {
  const stages = pack("law-firm").pipelines[0]!.stages.map((s) => s.key);
  expect(stages).toContain("conflict_check");
  expect(stages.indexOf("conflict_check")).toBeLessThan(stages.indexOf("engagement_signed"));
});

test("roofing pack carries the deductible rebate flag", () => {
  expect(pack("roofing").compliance_flags).toContain("roofing_deductible_rebate_ban");
});

describe.each(packs.map((p) => [p.key, p] as const))("pack %s", (_key, p) => {
  test("every segment filter is valid and its custom fields exist", () => {
    expect(p.segments.length).toBeGreaterThan(0);
    const contactFields = new Map(p.fields.filter((f) => f.object === "contact").map((f) => [f.key, f]));
    for (const segment of p.segments) {
      expect(segmentFilterSchema.safeParse(segment.filter).success, segment.key).toBe(true);
      for (const c of segment.filter.all) {
        if (!c.field.startsWith("custom.")) continue;
        const field = contactFields.get(c.field.slice("custom.".length));
        expect(field, `${segment.key} uses ${c.field}`).toBeDefined();
        // A dropdown comparison must use one of the field's own options.
        if (field?.type === "dropdown" && (c.op === "eq" || c.op === "neq")) expect(field.options, `${segment.key}`).toContain(c.value);
      }
    }
  });

  test("relative-day segment filters target a date field or created_at", () => {
    const types = new Map(p.fields.filter((f) => f.object === "contact").map((f) => [f.key, f.type]));
    for (const segment of p.segments) {
      for (const c of segment.filter.all) {
        if (c.op !== "older_than_days" && c.op !== "newer_than_days") continue;
        const ok = c.field === "created_at" || types.get(c.field.replace(/^custom\./, "")) === "date";
        expect(ok, `${segment.key}: ${c.op} on ${c.field}`).toBe(true);
      }
    }
  });

  test("no segment tests a boolean field for false (nothing sets false, so it would never match)", () => {
    const booleans = new Set(p.fields.filter((f) => f.type === "boolean").map((f) => f.key));
    for (const segment of p.segments) {
      for (const c of segment.filter.all) {
        const key = c.field.replace(/^custom\./, "");
        expect(c.field.startsWith("custom.") && booleans.has(key) && c.value === false, `${segment.key} tests ${c.field} for false`).toBe(false);
      }
    }
  });

  // Controller ruling 16: a sales pipeline is one opportunity lifecycle and ends at the sale (its won stage).
  // Follow-on work (production, delivery, payment) is a new opportunity in a delivery pipeline.
  test("sales pipelines end at the sale", () => {
    const saleStages: Record<string, string[]> = {
      new_client: ["active"],
      high_value_follow_up: ["scheduled"],
      acquisition: ["joined"],
      sales: ["won", "sold", "signed", "repair_approved"],
      unsold_estimates: ["sold"],
      large_ticket: ["sold"],
      insurance_claim: ["contract_signed"],
      intake: ["signed", "engagement_signed"],
      special_orders: ["confirmed"],
      business_funding: ["funded"],
      personal_funding: ["funded"],
      credit_repair: ["graduated"],
    };
    for (const pipeline of p.pipelines) {
      const allowed = saleStages[pipeline.key];
      if (!allowed) continue;
      const notLost = pipeline.stages.filter((s) => s.kind !== "lost");
      expect(allowed, `${pipeline.key} won stage`).toContain(notLost.find((s) => s.kind === "won")?.key);
      expect(notLost.at(-1)?.kind, `${pipeline.key} has stages after the sale`).toBe("won");
    }
  });

  // The 8 to 20 range is the field-count guideline from the Task 5 dispatch: practical packs, not every research field.
  // It is checked on the loaded (merged) pack, so an overlay's fields count together with its base's.
  // Spec §5 (owner-approved) adds 12 fields to b2b's 14 for ai-agency. Spec §4.1 and §4.3 (owner-approved) add 38 fields to b2b's 14 for funding; Task F1-2a 3 more (spec §18.2); Task F2-C1 21 more (F-2 spec §6.2).
  test("has 8 to 20 fields; dropdowns have options and other types have none", () => {
    expect(p.fields.length).toBeGreaterThanOrEqual(8);
    expect(p.fields.length).toBeLessThanOrEqual({ "ai-agency": 26, funding: 76 }[p.key] ?? 20);
    for (const f of p.fields) {
      const choice = f.type === "dropdown" || f.type === "multi-select";
      expect(Boolean(f.options?.length), `${f.key} options`).toBe(choice);
      expect(f.required, `${f.key} required`).toBe(false);
    }
  });

  test("has pipelines, tags, flags, the three extension blocks and an ROI block", () => {
    expect(p.pipelines.length).toBeGreaterThan(0);
    expect(p.tags.length).toBeGreaterThan(0);
    expect(p.compliance_flags.length).toBeGreaterThan(0);
    for (const name of [...p.tags, ...p.compliance_flags]) expect(name).toMatch(/^[a-z0-9_]+$/);
    expect(Object.keys(p.extensions)).toEqual(expect.arrayContaining(["ai_scripts", "kpis", "modules"]));
    expect(p.extensions).not.toHaveProperty("roi_inputs");
    expect(p.roi).toBeDefined();
  });
});

describe.each(packs.map((p) => [p.key, p] as const))("pack %s roi", (_key, p) => {
  test("the block is valid on its own", () => expect(roiSchema.safeParse(p.roi).success).toBe(true));

  test("no ROI text mentions missed-call text-back", () => {
    const texts = [...p.roi!.inputs.flatMap((i) => [i.label, i.source, i.note ?? ""]), ...p.roi!.estimates.flatMap((e) => [e.need, e.why, e.why_source])];
    for (const t of texts) expect(TEXT_BACK.test(t), t).toBe(false);
  });

  // Ledger PG4: every pack formula fits the evaluator's bounds (500 characters, 100 tokens, depth 10), which parseFormula enforces.
  test("every formula parses with the Task 1 evaluator and names only inputs of the pack", () => {
    const keys = new Set(p.roi!.inputs.map((i) => i.key));
    expect(p.roi!.estimates.length).toBeGreaterThan(0);
    for (const e of p.roi!.estimates) {
      expect(e.formula.length, e.key).toBeLessThanOrEqual(500);
      const parsed = parseFormula(e.formula);
      expect(parsed.names.length, e.key).toBeGreaterThan(0);
      for (const name of parsed.names) expect(keys.has(name), `${e.key} names ${name}`).toBe(true);
    }
  });

  // Ledger PG5(b): an input is the prospect's own figure, a source (research basis V, with a link) or an assumption.
  test("every input is own, a V source with a link, or an assumption whose weaker source stays in a note", () => {
    for (const i of p.roi!.inputs) {
      if (i.basis === "sourced") expect([i.research_basis, typeof i.url], i.key).toEqual(["V", "string"]);
      if (i.basis === "business") expect([i.research_basis, i.note, i.conservative, i.base], i.key).toEqual([undefined, undefined, null, null]);
      if (i.research_basis && i.research_basis !== "V") expect([i.basis, Boolean(i.note)], i.key).toEqual(["assumption", true]);
      expect(i.source.length, `${i.key} source`).toBeGreaterThan(0);
    }
  });

  // cost_per_hour is applied by the builder to a time estimate's hours, so no formula names it.
  test("input keys are unique and every input is used by a formula", () => {
    const used = new Set(p.roi!.estimates.flatMap((e) => parseFormula(e.formula).names));
    const keys = p.roi!.inputs.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) if (k !== "cost_per_hour") expect(used.has(k), `${p.key}.${k} is never used`).toBe(true);
  });

  test("a deal field maps to at most one input", () => {
    const fields = p.roi!.inputs.flatMap((i) => (i.deal_field ? [i.deal_field] : []));
    expect(new Set(fields).size).toBe(fields.length);
  });
});

// docs/offers/starter/FACT-CHECK.md: figures that the research copied wrongly and that must not return to the pack JSON.
describe("fact-check corrections", () => {
  const files = ["base", "overlays"].flatMap((dir) =>
    readdirSync(join("packs", dir)).filter((f) => f.endsWith(".json")).map((f) => [`${dir}/${f}`, readFileSync(join("packs", dir, f), "utf8")] as const),
  );

  // A banned figure is only a match when it is not the tail of a longer number (the law-firm survey's 59.86% is not the 86%).
  const standalone = (text: string, banned: string) => {
    for (let at = text.indexOf(banned); at !== -1; at = text.indexOf(banned, at + 1)) if (!/[\d.,]/.test(text[at - 1] ?? "")) return true;
    return false;
  };
  test.each(["51%", "86%", "52,000", "$25–$300", "$25-$300"])("no pack JSON contains %s", (banned) => {
    for (const [name, text] of files) expect(standalone(text, banned), name).toBe(false);
  });

  const input = (key: string, name: string) => pack(key).roi!.inputs.find((i) => i.key === name)!;

  test("missed-caller loss is the 0.50 assumption and the plumbing ticket is the sourced $341", () => {
    for (const key of ["job-estimate", "hvac", "plumbing"]) {
      const loss = input(key, "unanswered_callers_who_go_elsewhere");
      expect([loss.conservative, loss.base], key).toEqual([0.5, 0.5]);
      expect(loss.source, key).toMatch(/^assumption/);
      expect(loss.basis, key).toBe("assumption");
    }
    expect(input("plumbing", "value_of_a_recovered_job").base).toBe(341);
  });

  // docs/research/pain-points/dental.md: the "85% never call back" figure has no traceable origin.
  test("appointment: missed callers who do not call back are the 0.50 assumption, not the vendor figure", () => {
    const loss = input("appointment", "share_of_missed_callers_who_do_not_call_back");
    expect([loss.conservative, loss.base]).toEqual([0.5, 0.5]);
    expect(loss.source).toMatch(/^assumption/);
    expect(loss.basis).toBe("assumption");
    expect(loss.source).not.toMatch(/85/);
  });

  test("the 38% leads share says that applying it to all calls is an assumption", () => {
    for (const key of ["job-estimate", "hvac", "plumbing"]) expect(input(key, "share_of_calls_that_are_leads").source, key).toMatch(/all calls is an assumption/);
  });
});

// Task 5b: the gas and carbon-monoxide rule is split into a pure prohibition and the steps to take; the wording is pinned, and the
// exact script still needs owner, counsel and insurer sign-off (the flag shows on the pack page).
test("hvac gas and CO rule: the prohibition in never, the steps in jobs, and the sign-off flag", () => {
  const scripts = pack("hvac").extensions.ai_scripts as { jobs: string[]; never: string[] };
  const gas = (lines: string[]) => lines.filter((line) => /gas smell|carbon-monoxide/i.test(line));
  expect(gas(scripts.never)).toEqual(["Treat a gas smell or carbon-monoxide alarm as routine, keep that caller on the line, or transfer them live"]);
  expect(gas(scripts.jobs)).toEqual([
    "On a gas smell or carbon-monoxide alarm, tell the caller to hang up, leave the building and call 911 from outside, then text the on-call technician",
  ]);
  expect(pack("hvac").compliance_flags).toContain("gas_co_emergency_script_needs_owner_counsel_insurer_signoff");
});

// Task 18b (P2): the plumbing gas rule mirrors the HVAC one; the wording is pinned, and the exact script still needs owner, counsel and
// insurer sign-off (the same flag). Plumbers service gas lines and gas water heaters, so a gas smell is not a rare call.
test("plumbing gas and CO rule: the prohibition in never, the steps in jobs, and the sign-off flag", () => {
  const scripts = pack("plumbing").extensions.ai_scripts as { jobs: string[]; never: string[] };
  const gas = (lines: string[]) => lines.filter((line) => /gas smell|carbon-monoxide/i.test(line));
  expect(gas(scripts.never)).toEqual(["Treat a gas smell or carbon-monoxide alarm as routine, keep that caller on the line, or transfer them live"]);
  expect(gas(scripts.jobs)).toEqual([
    "On a gas smell or carbon-monoxide alarm, tell the caller to hang up, leave the building and call 911 from outside, then text the on-call plumber",
  ]);
  expect(pack("plumbing").compliance_flags).toContain("gas_co_emergency_script_needs_owner_counsel_insurer_signoff");
});

test("plumbing and hvac pin the same gas prohibition", () => {
  const never = (key: string) => (pack(key).extensions.ai_scripts as { never: string[] }).never.filter((line) => /gas smell/i.test(line));
  expect(never("plumbing")).toEqual(never("hvac"));
});

// Task 18b (P2) and ruling 16: the permit comes after the sale, so it belongs to a delivery pipeline and not to the large-ticket sales
// pipeline, which ends at "Sold". A job that needs no permit is moved on from the permit stage by the office (stages can be skipped).
test("plumbing: a permit stage sits at the start of the delivery pipeline, not in any sales pipeline", () => {
  const stages = (key: string) => pack("plumbing").pipelines.find((p) => p.key === key)?.stages.map((s) => s.key);
  expect(stages("delivery")).toEqual(["permit", "scheduled", "in_progress", "completed", "invoiced", "paid", "cancelled"]);
  const permit = pack("plumbing").pipelines.find((p) => p.key === "delivery")!.stages[0]!;
  expect(permit).toMatchObject({ key: "permit", kind: "open" });
  for (const key of ["sales", "large_ticket", "unsold_estimates"]) expect(stages(key), key).not.toContain("permit");
  expect(stages("large_ticket")!.at(-2)).toBe("sold"); // still ends at the sale (before Lost)
  // The delivery pipeline still ends in its own won and lost stages, like the base's.
  const delivery = pack("plumbing").pipelines.find((p) => p.key === "delivery")!.stages;
  expect(delivery.filter((s) => s.kind === "won").map((s) => s.key)).toEqual(["paid"]);
  expect(delivery.filter((s) => s.kind === "lost").map((s) => s.key)).toEqual(["cancelled"]);
});

test("the other job-estimate packs keep the base delivery pipeline without a permit stage", () => {
  for (const key of ["job-estimate", "hvac"]) {
    expect(pack(key).pipelines.find((p) => p.key === "delivery")?.stages.map((s) => s.key), key).toEqual(["scheduled", "in_progress", "completed", "invoiced", "paid", "cancelled"]);
  }
});

test("ai-agency: four pipelines, checklists on every open Onboarding stage and Live, and on three Sales stages", () => {
  const p = pack("ai-agency");
  expect(p.fields).toHaveLength(26); // b2b's 14 plus the pack's 12
  expect(p.pipelines.map((x) => x.key)).toEqual(["sales", "delivery", "renewals", "support"]);
  expect(p.pipelines.map((x) => x.name)).toEqual(["Sales", "Onboarding", "Renewals and growth", "Support"]);
  expect(p.tags.slice(-6)).toEqual(["cold_email", "cold_call", "referral", "inbound", "partner", "event"]); // after b2b's own tags
  expect(p.checklists).toBeDefined();
  expect(Object.keys(p.checklists!).sort()).toEqual(["delivery", "sales"]);
  expect(Object.keys(p.checklists!.sales!).sort()).toEqual(["contract_out", "discovery_held", "proposal_sent"]);
  const onboarding = p.pipelines.find((x) => x.key === "delivery")!.stages;
  expect(Object.keys(p.checklists!.delivery!).sort()).toEqual(onboarding.filter((s) => s.kind === "open" || s.key === "live").map((s) => s.key).sort());
  expect(p.checklists!.delivery!.live!.map((i) => i.due_in_days)).toEqual([1, 3, 7, 14, 30]);
  for (const stages of Object.values(p.checklists!)) for (const items of Object.values(stages)) expect(new Set(items.map((i) => i.title)).size).toBe(items.length);
});

// Ruling AF31: the A2P gate. Consent wording is approved before the campaign is submitted, the greeting's recording notice is added after
// the greeting is set (so Build cannot overwrite it), the contract is checked before it is sent, and texts wait for an approved campaign.
test("ai-agency: checklist order keeps the A2P gate and the contract check before the contract goes out", () => {
  const p = pack("ai-agency");
  expect(p.checklists).toBeDefined();
  const at = (pipeline: string, stage: string) => p.checklists![pipeline]![stage]!;
  const index = (items: { title: string }[], start: string) => items.findIndex((i) => i.title.startsWith(start));

  const intake = at("delivery", "intake_complete");
  const wording = index(intake, "Approve the text consent and opt-out wording");
  const submit = index(intake, "Submit the A2P 10DLC brand and campaign");
  expect(wording).toBeGreaterThanOrEqual(0);
  expect(wording).toBeLessThan(submit);
  expect(intake[wording]!.due_in_days).toBeLessThanOrEqual(intake[submit]!.due_in_days);

  const build = at("delivery", "build");
  expect(index(build, "Add the recording notice and AI disclosure to the greeting")).toBeGreaterThan(index(build, "Set the greeting"));
  expect(index(build, "Set the greeting")).toBeGreaterThanOrEqual(0);

  expect(index(at("sales", "proposal_sent"), "Check the contract covers")).toBeGreaterThanOrEqual(0);
  expect(index(at("sales", "contract_out"), "Check the contract covers")).toBe(-1);
  expect(at("delivery", "soft_launch")).toContainEqual({ title: "Confirm A2P is approved, or keep text follow-ups off until it is", due_in_days: 0 });
  expect(JSON.stringify(p.checklists)).not.toContain("A2P rejects mismatches");
});

test("the five industries an AI-agency deal can name all have an ROI block", () => {
  for (const name of ["HVAC", "Plumbing", "Roofing", "Law firm", "Med spa"]) expect(loadAllPacks().find((p) => p.name === name)?.roi, name).toBeDefined();
});

// Audit Task 1 (spec §6): the med-spa pack serves audits and proposals. MS §3 rounds its results to $10; the formulas give whole dollars.
// Ruling EN405: the ticket is AmSpa's $527 average spend per visit, not MS §3's vendor median of $216, so the two estimates on it are MS §3's
// $1,134–$2,916 and $864–$1,728 at $527 instead of $216.
test("med-spa estimates: MS §3's growth estimate ($1,166–$4,663), and the ticket estimates on AmSpa's $527: $2,767–$7,115, $2,108–$4,216", () => {
  const roi = pack("med-spa").roi!;
  const { inputs, errors } = resolveInputs(roi, {}, () => 1);
  expect(errors).toEqual({});
  const dollars = (key: string) => {
    const result = computeEstimate(roi.estimates.find((e) => e.key === key)!, roi, inputs);
    if (!result.ok) throw new Error(result.why);
    return [result.estimate.conservative.value / 100, result.estimate.base.value / 100];
  };
  expect(dollars("faster_lead_response")).toEqual([1166, 4663]);
  expect(dollars("no_show_savings")).toEqual([2767, 7115]); // 300 × 5% × 35% × $527, 300 × 10% × 45% × $527
  expect(dollars("reactivation_revenue")).toEqual([2108, 4216]); // 400 × 1% × $527, 400 × 2% × $527
  expect(roi.estimates.find((e) => e.key === "faster_lead_response")!.formula).toBe("annual_revenue * extra_growth_share / 12");
});

test("med-spa: the healthcare flags, a held pack (BA006 in the database), and every text passes the claims check", () => {
  const spa = pack("med-spa");
  expect(spa.compliance_flags).toEqual(expect.arrayContaining(["hipaa", "before_after_media"]));
  expect(HELD_PACKS).toContain("med-spa"); // the New client form does not offer it
  const texts = [spa.name, ...spa.roi!.inputs.flatMap((i) => [i.label, i.source, i.note ?? ""]), ...spa.roi!.estimates.flatMap((e) => [e.need, e.why, e.why_source])];
  for (const t of texts) expect(claimProblems(t), t).toEqual([]);
  // Only the two figures read on their own pages are sources, both AmSpa's; each says when it was read.
  for (const i of spa.roi!.inputs.filter((x) => x.basis === "sourced")) expect(i.note, i.key).toMatch(/read 2026-10-2[25]/);
});

test("HVAC keeps the kit's figures, labels and deal fields", () => {
  const i = (k: string) => pack("hvac").roi!.inputs.find((x) => x.key === k)!;
  expect(i("value_of_a_recovered_job")).toMatchObject({ conservative: 250, base: 350, basis: "sourced", unit: "money", deal_field: "average_job_value", url: "https://www.homeadvisor.com/cost/heating-and-cooling/repair-an-hvac-system/" });
  expect(i("share_of_calls_not_reaching_a_person")).toMatchObject({ conservative: 0.14, base: 0.48, basis: "assumption", unit: "share" }); // two sources, no single link (review I2)
  expect(i("inbound_calls_per_month")).toMatchObject({ conservative: 400, base: 400, basis: "assumption", deal_field: "monthly_inbound_calls" });
  expect(i("cost_per_hour")).toMatchObject({ label: "Hourly wage", conservative: 20, base: 25 });
  expect(pack("hvac").roi!.estimates.find((e) => e.key === "staff_hours_saved")).toMatchObject({ section: "time", formula: "office_hours_saved_per_month" });
});

test("the wage input is cost_per_hour in every pack", () => {
  for (const p of packs) expect(p.roi!.inputs.some((i) => /hourly_value|staff_cost_per_hour/.test(i.key)), p.key).toBe(false);
});

test("membership counts first-year dues through a labelled input, not a bare 12 (F8)", () => {
  const roi = pack("membership").roi!;
  expect(roi.estimates.find((e) => e.key === "faster_lead_response")).toMatchObject({ formula: "new_leads_per_month * extra_lead_conversion * monthly_price * months_of_dues_counted", need: "Inquiries never answered (first-year dues of each month's extra members)" });
  expect(roi.inputs.find((i) => i.key === "months_of_dues_counted")).toMatchObject({ label: "Months of dues counted per new member", unit: "count", conservative: 12, base: 12, basis: "assumption" });
  expect(roi.unit).toEqual({ input: "monthly_price", label: "membership month" });
  for (const p of packs) for (const e of p.roi!.estimates) expect(e.formula, `${p.key}.${e.key}`).not.toMatch(/\*\s*12\b|(?<!\/\s*)\b12\s*\*/);
});

test("consult and visit name their periods (F9)", () => {
  const consult = pack("consult").roi!;
  expect(consult.estimates.find((e) => e.key === "extra_closings")!.formula).toBe("extra_deals_per_year * value_per_deal / 12");
  expect(consult.estimates.find((e) => e.key === "recurring_recapture")!.formula).toBe("book_size * extra_annual_retention_rate / 12 * value_per_deal");
  expect(pack("visit").roi!.inputs.find((i) => i.key === "win_back_rate")!.label).toBe("Share of lapsed guests won back a month");
  for (const key of ["b2b", "ai-agency"]) {
    expect(pack(key).roi!.estimates.find((e) => e.key === "retention")!.formula, key).toBe("active_clients * extra_annual_retention_rate * monthly_retainer"); // a kept client pays the monthly retainer: no / 12 (marketing-agency.md §3)
    expect(pack(key).roi!.inputs.some((i) => i.key === "extra_retention"), key).toBe(false);
  }
});

test("links stop before ; , or ) (F20)", () => {
  for (const p of packs) for (const i of p.roi!.inputs) if (i.url) expect(i.url, `${p.key}.${i.key}`).toMatch(/^https:\/\/[^\s;,)]+$/);
});

test("each pack marks the prospect's own figures as what-if inputs", () => {
  const marked = Object.fromEntries(packs.map((p) => [p.key, p.roi!.inputs.filter((i) => i.what_if).map((i) => i.key)]));
  const jobs = ["inbound_calls_per_month", "value_of_a_recovered_job", "office_hours_saved_per_month"];
  const b2b = ["calls_booked_per_month", "deal_value", "office_hours_saved_per_month"];
  const consult = ["inquiries_per_month", "value_per_client", "office_hours_saved_per_month"];
  expect(marked).toEqual({
    appointment: ["inbound_calls_per_month", "value_per_new_client", "appointments_per_month", "no_show_rate", "office_hours_saved_per_month"],
    b2b, "ai-agency": b2b, funding: ["funded_deals_per_month"], consult, "credit-repair": consult,
    "job-estimate": jobs, hvac: jobs, plumbing: jobs,
    membership: ["new_leads_per_month", "monthly_price", "office_hours_saved_per_month"],
    visit: ["calls_or_carts_per_month", "average_check"],
    roofing: ["average_roof_job_value", "office_hours_saved_per_month"],
    "law-firm": ["new_matter_calls_per_month", "fee_per_retained_client", "intake_hours_saved_per_month"],
    "med-spa": ["appointments_per_month", "no_show_rate", "average_ticket", "office_hours_saved_per_month"],
  });
});

// Ledger PG5(b): a benchmark is a source only at research basis V. These two lists are pinned so that moving a figure between "source"
// and "assumption", or an estimate between shown and hidden by default, is a deliberate edit.
test("the inputs recorded as sources are the benchmarks read on the source's own page", () => {
  // EN405: the call-conversion figure (a call-tracking vendor's) is an assumption in job-estimate, hvac and plumbing
  const sourced = Object.fromEntries(packs.map((p) => [p.key, p.roi!.inputs.filter((i) => i.basis === "sourced").map((i) => i.key)]));
  expect(sourced).toEqual({
    appointment: [], b2b: [], "ai-agency": [], funding: ["hours_matching_one_deal", "minutes_logging_one_reply"], consult: [], "credit-repair": [], "job-estimate": [], membership: [], visit: [],
    hvac: ["value_of_a_recovered_job", "replacement_system_value"],
    plumbing: [],
    roofing: [], "law-firm": [],
    "med-spa": ["annual_revenue", "average_ticket"], // both AmSpa's, read on its page (audit Task 1; the ticket 2026-10-25, EN405)
  });
  // Every benchmark that is not a source says why in its note.
  for (const p of packs) for (const i of p.roi!.inputs) if (i.research_basis && i.basis !== "sourced") expect(i.note, `${p.key}.${i.key}`).toBeTruthy();
});

test("the estimates that rest on an assumption (hidden by default) are pinned per pack", () => {
  const rests = Object.fromEntries(packs.map((p) => [p.key, p.roi!.estimates.filter((e) => estimateRestsOnAssumption(e, p.roi!.inputs)).map((e) => e.key)]));
  expect(rests).toEqual({
    appointment: ["missed_calls_recovered"],
    b2b: ["show_rate_lift"], "ai-agency": ["show_rate_lift"], funding: ["lender_matching_hours", "reply_logging_hours"], consult: [], "credit-repair": [],
    "job-estimate": ["missed_calls_recovered", "membership_retention", "staff_hours_saved"],
    membership: ["faster_lead_response", "failed_payment_recovery", "churn_saves"],
    visit: ["catering_follow_up"],
    hvac: ["missed_calls_recovered", "unsold_estimate_follow_up", "membership_renewals", "staff_hours_saved"],
    plumbing: ["missed_calls_recovered", "large_ticket_follow_up", "membership_renewals", "staff_hours_saved"],
    roofing: ["speed_to_lead", "unsold_proposal_follow_up", "staff_hours_saved"],
    "law-firm": ["missed_calls_recovered", "faster_form_and_chat_response", "intake_hours_saved"],
    "med-spa": ["faster_lead_response", "no_show_savings", "reactivation_revenue", "staff_hours_saved"],
  });
});

test("each pack's estimates are the ones in the plan, in order, with their section and module", () => {
  const list = (key: string) => pack(key).roi!.estimates.map((e) => `${e.key}:${e.section}:${e.module}`);
  const b2b = ["show_rate_lift:money:campaigns", "new_engagements:money:campaigns", "retention:money:campaigns", "hours_saved:time:ai_agents"];
  expect(list("appointment")).toEqual(["missed_calls_recovered:money:ai_agents", "no_show_savings:money:campaigns", "reactivation_revenue:money:campaigns", "staff_hours_saved:time:ai_agents"]);
  expect(list("b2b")).toEqual(b2b);
  expect(list("ai-agency")).toEqual(b2b);
  expect(list("funding")).toEqual(["partner_share_kept:money:lender_hub", "lender_matching_hours:time:lender_hub", "reply_logging_hours:time:lender_hub"]);
  expect(list("consult")).toEqual(["missed_calls_recovered:money:ai_agents", "extra_closings:money:campaigns", "recurring_recapture:money:campaigns", "hours_saved:time:ai_agents"]);
  expect(list("job-estimate")).toEqual(["missed_calls_recovered:money:ai_agents", "estimate_follow_up:money:campaigns", "membership_retention:money:campaigns", "staff_hours_saved:time:ai_agents"]);
  expect(list("membership")).toEqual(["faster_lead_response:money:ai_agents", "failed_payment_recovery:money:billing", "churn_saves:money:campaigns", "win_back:money:campaigns", "staff_hours_saved:time:ai_agents"]);
  expect(list("visit")).toEqual(["recovered_calls_or_carts:money:ai_agents", "catering_follow_up:money:campaigns", "second_purchase:money:campaigns", "win_back:money:campaigns"]);
  expect(list("hvac")).toEqual(["missed_calls_recovered:money:ai_agents", "unsold_estimate_follow_up:money:campaigns", "membership_renewals:money:campaigns", "staff_hours_saved:time:ai_agents"]);
  expect(list("plumbing")).toEqual(["missed_calls_recovered:money:ai_agents", "large_ticket_follow_up:money:campaigns", "membership_renewals:money:campaigns", "staff_hours_saved:time:ai_agents"]);
  expect(list("roofing")).toEqual(["speed_to_lead:money:ai_agents", "unsold_proposal_follow_up:money:campaigns", "staff_hours_saved:time:ai_agents"]);
  expect(list("law-firm")).toEqual(["missed_calls_recovered:money:ai_agents", "faster_form_and_chat_response:money:inbox", "intake_hours_saved:time:ai_agents"]);
  expect(list("med-spa")).toEqual(["faster_lead_response:money:ai_agents", "no_show_savings:money:campaigns", "reactivation_revenue:money:campaigns", "staff_hours_saved:time:ai_agents"]);
  // The dropped value metric (visit's customer lifetime value) is not an estimate or an input.
  expect(pack("visit").roi!.estimates.some((e) => e.key === "customer_lifetime_value")).toBe(false);
  expect(pack("visit").roi!.inputs.some((i) => ["visits_per_year", "expected_active_years", "gross_margin"].includes(i.key))).toBe(false);
});

test("the unit of each pack is a money input with the plan's label", () => {
  expect(Object.fromEntries(packs.map((p) => [p.key, `${p.roi!.unit.input} / ${p.roi!.unit.label}`]))).toEqual({
    appointment: "value_per_new_client / new client", b2b: "deal_value / deal", "ai-agency": "deal_value / deal", funding: "average_fee_per_deal / funded deal",
    consult: "value_per_client / client", "credit-repair": "value_per_client / client",
    "job-estimate": "value_of_a_recovered_job / job", membership: "monthly_price / membership month", visit: "average_check / visit",
    hvac: "value_of_a_recovered_job / job", plumbing: "value_of_a_recovered_job / job", roofing: "average_roof_job_value / roof job",
    "law-firm": "fee_per_retained_client / retained client", "med-spa": "average_ticket / treatment",
  });
});

// Ledger PG5(a), review I4: an estimate's evidence ("why_source", "why_url") is shown as a citation only when why_basis is V, which needs the
// page recorded as fetched and read (FACT-CHECK or the research file). Everything else is an assumption, with the research code of the source.
test("the evidence behind each estimate is pinned: V (shown as a citation) or an assumption with its research code", () => {
  const why = (key: string) => pack(key).roi!.estimates.map((e) => `${e.key}:${e.why_basis}${e.why_research_basis ? `:${e.why_research_basis}` : ""}`);
  const b2b = ["show_rate_lift:assumption:unverified", "new_engagements:assumption", "retention:assumption", "hours_saved:assumption"];
  expect(why("appointment")).toEqual(["missed_calls_recovered:assumption:unverified", "no_show_savings:assumption:unverified", "reactivation_revenue:assumption", "staff_hours_saved:assumption"]);
  expect(why("b2b")).toEqual(b2b);
  expect(why("ai-agency")).toEqual(b2b);
  expect(why("funding")).toEqual(["partner_share_kept:business", "lender_matching_hours:V:V", "reply_logging_hours:V:V"]);
  expect(why("consult")).toEqual(["missed_calls_recovered:assumption", "extra_closings:assumption", "recurring_recapture:assumption", "hours_saved:assumption"]);
  // EN405: the call-tracking, fitness-software and booking-software vendors' evidence is ours now (job-estimate, hvac, membership,
  // med-spa). It was read on the vendor's page, so its research basis is "vendor" (re-review R-3: the editor says "a vendor's own figure").
  expect(why("job-estimate")).toEqual(["missed_calls_recovered:assumption:vendor", "estimate_follow_up:assumption", "membership_retention:V:V", "staff_hours_saved:assumption"]);
  expect(why("membership")).toEqual(["faster_lead_response:assumption:vendor", "failed_payment_recovery:assumption:unverified", "churn_saves:assumption:3P", "win_back:assumption", "staff_hours_saved:assumption"]);
  expect(why("visit")).toEqual(["recovered_calls_or_carts:assumption", "catering_follow_up:assumption:3P", "second_purchase:assumption:S", "win_back:assumption"]);
  expect(why("hvac")).toEqual(["missed_calls_recovered:assumption:vendor", "unsold_estimate_follow_up:V:V", "membership_renewals:V:V", "staff_hours_saved:assumption"]);
  expect(why("plumbing")).toEqual(["missed_calls_recovered:assumption:3P", "large_ticket_follow_up:assumption", "membership_renewals:assumption", "staff_hours_saved:assumption"]);
  expect(why("roofing")).toEqual(["speed_to_lead:assumption:unverified", "unsold_proposal_follow_up:assumption:3P", "staff_hours_saved:assumption"]);
  expect(why("law-firm")).toEqual(["missed_calls_recovered:assumption:3P", "faster_form_and_chat_response:V:V", "intake_hours_saved:V:V"]);
  expect(why("med-spa")).toEqual(["faster_lead_response:assumption:vendor", "no_show_savings:assumption", "reactivation_revenue:assumption", "staff_hours_saved:assumption"]);
  // The four the review named (Kemtai, GrowthSpree, ABC Fitness, Toast) are not V.
  for (const [key, estimate] of [["appointment", "no_show_savings"], ["b2b", "show_rate_lift"], ["membership", "failed_payment_recovery"], ["visit", "second_purchase"]] as const) {
    expect(pack(key).roi!.estimates.find((e) => e.key === estimate)!.why_basis, `${key}.${estimate}`).toBe("assumption");
  }
});

test("only V evidence carries a link", () => {
  for (const p of packs) for (const e of p.roi!.estimates) expect(e.why_url !== undefined, `${p.key}.${e.key}`).toBe(e.why_basis === "V");
});

test("hvac does not cite the secondary 34% answer rate", () => {
  expect(pack("hvac").roi!.estimates.find((e) => e.key === "missed_calls_recovered")).toMatchObject({
    why: expect.stringMatching(/52% of home-services callers reach a person/),
    why_basis: "assumption",
  });
});

// Ruling EN405 (Audit D review I-1, closes C182): no source a prospect can read names a software vendor or an AI tool. A prospect reads every
// sourced input and every V estimate's evidence of each pack the proposal editor offers (not internal, not ai-agency), by name and by address.
test("no prospect-visible pack source names a tool or a vendor (EN405)", () => {
  const offered = packs.filter((p) => p.roi && p.key !== "ai-agency" && !isInternalPack(p)); // loadRoiPacks' rule
  expect(offered.map((p) => p.key).sort()).toEqual(["appointment", "b2b", "consult", "hvac", "job-estimate", "law-firm", "med-spa", "membership", "plumbing", "roofing", "visit"]);
  const sources = offered.flatMap((p) => [
    ...p.roi!.inputs.filter((i) => i.basis === "sourced").map((i) => [p.key, i.key, i.source, i.url ?? null] as const),
    ...p.roi!.estimates.filter((e) => e.why_basis === "V").map((e) => [p.key, e.key, e.why_source, e.why_url ?? null] as const),
  ]);
  expect(sources.length).toBeGreaterThan(5);
  for (const [key, at, name, url] of sources) expect(outsideSourceNamesTool({ name, url }), `${key}.${at}: ${name} ${url}`).toBe(false);
  // HomeAdvisor is a lead marketplace, not software: it stays a source (EN405)
  expect(pack("hvac").roi!.inputs.find((i) => i.key === "value_of_a_recovered_job")).toMatchObject({ basis: "sourced", source: expect.stringMatching(/^HomeAdvisor/) });
});

test("each figure that lost its vendor source is an assumption, and the med spa ticket is the association's (EN405)", () => {
  const input = (key: string, name: string) => pack(key).roi!.inputs.find((i) => i.key === name)!;
  const estimate = (key: string, name: string) => pack(key).roi!.estimates.find((e) => e.key === name)!;
  for (const key of ["job-estimate", "hvac", "plumbing"]) {
    expect(input(key, "leads_that_convert_when_answered"), key).toMatchObject({ basis: "assumption", conservative: 0.45, base: 0.45 });
    expect(input(key, "leads_that_convert_when_answered").url, key).toBeUndefined();
  }
  for (const [key, name] of [["job-estimate", "missed_calls_recovered"], ["hvac", "missed_calls_recovered"], ["membership", "faster_lead_response"], ["med-spa", "faster_lead_response"]] as const) {
    expect(estimate(key, name), `${key}.${name}`).toMatchObject({ why_basis: "assumption", why_source: "Assumption" });
    expect(estimate(key, name).why_url, `${key}.${name}`).toBeUndefined();
  }
  expect(input("med-spa", "average_ticket")).toMatchObject({
    basis: "sourced", conservative: 527, base: 527, url: "https://www.americanmedspa.org/blog/2024-medical-spa-state-of-the-industry-executive-report-recap",
    source: "AmSpa 2024 Medical Spa State of the Industry report (association): average spend per visit $527",
  });
});

test("law-firm names the survey's population and does not call its summary a bar-association site", () => {
  expect(pack("law-firm").roi!.estimates.find((e) => e.key === "intake_hours_saved")!.why).toBe("59.86% of the Colorado solo lawyers surveyed name admin among their biggest challenges");
  expect(JSON.stringify(pack("law-firm").roi)).not.toMatch(/bar-association/i);
});

// Review I1 and I2: a link must never show a figure its page does not contain, and a benchmark with no fetch record is not a source.
describe("links and sources the review corrected", () => {
  const inputOf = (key: string, name: string) => pack(key).roi!.inputs.find((i) => i.key === name)!;

  test("b2b extra_show_rate is the research model's 8% and 12%, an assumption without a link, with the reason in its note", () => {
    for (const key of ["b2b", "ai-agency"]) {
      const i = inputOf(key, "extra_show_rate");
      expect(i, key).toMatchObject({ basis: "assumption", conservative: 0.08, base: 0.12, research_basis: "unverified" });
      expect(i.url, key).toBeUndefined();
      expect(i.note, key).toMatch(/B2B software demo/);
      expect(i.note, key).toMatch(/coach-course-creator\.md/);
    }
  });

  test("the call share with two sources (CallRail 14%, Invoca 48%) is an assumption with no link, since no single page shows both", () => {
    for (const key of ["job-estimate", "hvac", "plumbing"]) {
      const i = inputOf(key, "share_of_calls_not_reaching_a_person");
      expect([i.basis, i.url], key).toEqual(["assumption", undefined]);
      expect(i.note, key).toBeTruthy();
    }
    for (const key of ["job-estimate", "hvac"]) expect(inputOf(key, "share_of_calls_not_reaching_a_person").note, key).toMatch(/CallRail[\s\S]*Invoca/);
  });

  test("no link on the prospect's own figure, or on a renewal-rate assumption that is not derived from a benchmark", () => {
    expect(inputOf("appointment", "average_ticket")).toMatchObject({ basis: "business" });
    expect(inputOf("appointment", "average_ticket").url).toBeUndefined();
    for (const key of ["job-estimate", "hvac"]) {
      const i = inputOf(key, "extra_annual_renewal_rate");
      expect(i.url, key).toBeUndefined();
      expect(i.note, key).toMatch(/not derived from a benchmark/i);
      expect(i.source, key).not.toMatch(/https?:/);
    }
  });

  test("every link is on a source or on a benchmark recorded with a research basis and a note", () => {
    for (const p of packs) for (const i of p.roi!.inputs) if (i.url) expect(i.basis === "sourced" || Boolean(i.research_basis && i.note), `${p.key}.${i.key}`).toBe(true);
  });

  test("appointment's headline value input carries the average_job_value deal field", () => {
    const fields = pack("appointment").roi!.inputs.filter((i) => i.deal_field).map((i) => [i.key, i.deal_field]);
    expect(fields).toEqual([["inbound_calls_per_month", "monthly_inbound_calls"], ["value_per_new_client", "average_job_value"]]);
  });

  test("membership uncollected_share is the research model's Gymdesk 4% and 8%, an unverified assumption", () => {
    expect(inputOf("membership", "uncollected_share")).toMatchObject({ basis: "assumption", conservative: 0.04, base: 0.08, research_basis: "unverified" });
    expect(inputOf("membership", "uncollected_share").note).toMatch(/Gymdesk/);
  });
});

test("the links the review removed stay removed, and no non-source text carries a raw link", () => {
  const removed: [string, string][] = [
    ["plumbing", "value_of_a_recovered_job"],
    ["plumbing", "annual_plan_value"],
    ["hvac", "annual_plan_value"],
    ["roofing", "average_roof_job_value"],
    ["appointment", "average_ticket"],
  ];
  for (const [key, name] of removed) {
    const input = pack(key).roi!.inputs.find((i) => i.key === name)!;
    expect(input.url, `${key} ${name}`).toBeUndefined();
    expect(input.source, `${key} ${name}`).not.toMatch(/https?:\/\//);
  }
});

// Task 4: the funding and credit-repair packs. Credit-repair keeps consult's roi block; funding has its own (Task 5).
describe("funding and credit-repair packs", () => {
  const STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ");
  // A stage's key, with ":won" or ":lost" for a closing stage; open stages carry no suffix.
  const stages = (p: ReturnType<typeof pack>, pipeline: string) =>
    p.pipelines.find((x) => x.key === pipeline)!.stages.map((s) => (s.kind === "open" ? s.key : `${s.key}:${s.kind}`));
  const dueDays = (p: ReturnType<typeof pack>, pipeline: string) =>
    Object.fromEntries(Object.entries(p.checklists![pipeline]!).map(([stage, items]) => [stage, items.map((i) => i.due_in_days)]));

  // FR36, FR37: merchant cash advances and revenue-based financing are product options; only the claims check applies to them.
  test("funding: pipelines in order, renewals replaces b2b's, and every product option, MCA and revenue-based included, passes the claims check", () => {
    const p = pack("funding");
    expect(p.pipelines.map((x) => x.key)).toEqual(["sales", "delivery", "renewals", "business_funding", "personal_funding", "business_credit", "nurture", "lender_programs"]);
    expect(p.pipelines.find((x) => x.key === "renewals")!.stages.map((s) => s.key)).toEqual(["check_due", "contacted", "re_applied", "renewed", "not_now"]);
    const products = p.fields.find((f) => f.key === "product")!.options!;
    expect(products).toEqual(expect.arrayContaining(["Merchant cash advance", "Revenue-based financing"]));
    for (const product of products) expect(claimProblems(product), product).toEqual([]);
    expect(p.fields.some((f) => f.key === "lender_side")).toBe(false);
  });

  test("funding: stage keys, names and which stages close a pipeline", () => {
    const p = pack("funding");
    expect(p.pipelines.map((x) => x.name)).toEqual(["Sales", "Onboarding and delivery", "Renewals", "Business funding", "Personal funding", "Business credit building", "Nurture", "Lender programs"]);
    expect(stages(p, "business_funding")).toEqual([
      "new_application", "pre_qualified", "docs_needed", "docs_complete", "in_review", "matching", "submitted", "decisions_in", "offer_accepted", "closing",
      "funded:won", "declined_by_all:lost", "changed_mind:lost", "not_qualified:lost", "did_not_finish:lost", // Task F1-2a (G5): the sweep's
    ]);
    expect(stages(p, "personal_funding")).toEqual([
      "new_application", "pre_qualified", "docs_needed", "readiness_review", "soft_pull_shopping", "client_confirmed", "applied", "decisions_in",
      "funded:won", "declined:lost", "changed_mind:lost", "not_qualified:lost",
    ]);
    expect(stages(p, "business_credit")).toEqual([
      "intake", "entity_ein", "bank_address_listings", "duns_requested", "starter_tradelines", "reporting_verified", "tier_2", "fundable:won", "paused:lost", "cancelled:lost",
    ]);
    expect(stages(p, "renewals")).toEqual(["check_due", "contacted", "re_applied", "renewed:won", "not_now:lost"]);
    expect(stages(p, "nurture")).toEqual(["reapply_date_set", "re_engaged:won", "dropped:lost"]);
    expect(stages(p, "lender_programs")).toEqual([
      "target", "eligibility_check", "applying", "submitted", "onboarding_call", "agreement_review", "signed", "portal_access", "active:won", "not_a_fit:lost", "declined:lost",
    ]);
    const names = (pipeline: string) => p.pipelines.find((x) => x.key === pipeline)!.stages.map((s) => s.name);
    expect(names("business_funding")).toEqual([
      "New Application", "Pre-qualified", "Docs Needed", "Docs Complete", "In Review", "Matching", "Submitted", "Decisions In", "Offer Accepted", "Closing",
      "Funded", "Declined by All Lenders", "Changed Mind", "Not Qualified", "Did not finish",
    ]);
    expect(names("personal_funding").slice(3, 7)).toEqual(["Readiness Review", "Soft-pull Shopping", "Client Confirmed Applications", "Applied"]);
    expect(names("business_credit").slice(1, 6)).toEqual(["Entity and EIN", "Bank, Address and Listings", "D-U-N-S Requested", "Starter Tradelines", "Reporting Verified"]);
    expect(names("lender_programs").slice(7)).toEqual(["Portal Access and Test File", "Active", "Not a Fit", "Declined"]);
  });

  test("funding: the 62 added fields (Task F1-2a's three and Task F2-C1's 21 among them), their types and objects, and the option lists", () => {
    const p = pack("funding");
    const added = p.fields.slice(pack("b2b").fields.length);
    expect(added.map((f) => `${f.object}.${f.key}:${f.type}`)).toEqual(
      `contact.lead_source_detail:text contact.purpose_of_funds:dropdown contact.ownership_percent:number opportunity.product:dropdown opportunity.amount_requested:money
       opportunity.use_of_funds:text opportunity.needed_by:date opportunity.business_started_on:date
       opportunity.entity_type:dropdown opportunity.state:dropdown opportunity.industry:text opportunity.months_in_business:number opportunity.monthly_revenue_stated:money
       opportunity.credit_range_stated:dropdown opportunity.annual_income_stated:money opportunity.monthly_debt_stated:money opportunity.existing_advances:number
       opportunity.open_bankruptcy:boolean opportunity.avg_monthly_deposits:money opportunity.lowest_monthly_deposits:money opportunity.avg_daily_balance:money
       opportunity.nsfs_90d:number opportunity.negative_days_90d:number opportunity.positions:number opportunity.expected_funding_on:date opportunity.funded_on:date
       opportunity.funded_amount:money opportunity.net_disbursed:money opportunity.sba_deal:boolean opportunity.card_product:boolean opportunity.sba_form_159_done_on:date
       opportunity.renewal_check_on:date opportunity.dnb_found:boolean opportunity.experian_found:boolean opportunity.equifax_found:boolean opportunity.paydex:number
       opportunity.intelliscore:number opportunity.equifax_business_score:number opportunity.dnb_report_on:date opportunity.experian_report_on:date opportunity.equifax_report_on:date
       company.business_street:text company.business_city:text company.business_state:dropdown company.business_zip:text company.location_phone:phone
       company.incorporation_state:dropdown opportunity.annual_revenue_stated:money opportunity.monthly_card_sales_stated:money opportunity.property_type:dropdown
       opportunity.property_current:boolean opportunity.property_payment:money opportunity.landlord_name:text opportunity.landlord_contact:text
       opportunity.landlord_phone:phone opportunity.seasonal_business:boolean opportunity.renewal_of_deal:number contact.home_street:text contact.home_city:text
       contact.home_state:dropdown contact.home_zip:text contact.home_phone:phone`
        .split(/\s+/),
    );
    expect(added).toHaveLength(62);
    const field = (k: string) => p.fields.find((f) => f.key === k)!;
    expect(field("purpose_of_funds").options).toEqual(["Business", "Personal"]);
    // The business products first, then the personal ones; FR36 and FR37 add their two after Equipment, the last business product.
    expect(field("product").options).toEqual([
      "Line of credit", "Term loan", "Business credit card", "SBA", "Equipment", "Merchant cash advance", "Revenue-based financing", "Personal loan", "0% card", "Consolidation loan",
    ]);
    expect(field("entity_type").options).toEqual(["LLC", "Corporation", "S corporation", "Partnership", "Sole proprietorship", "Nonprofit"]);
    expect(field("credit_range_stated").options).toEqual(["Under 550", "550-599", "600-649", "650-699", "700-749", "750 and up"]);
    expect([...field("state").options!].sort()).toEqual([...STATES].sort()); // the 50 states and DC
    expect(field("existing_advances").label).toBe("Existing advances (client-stated, number)"); // FR17
    expect(field("positions").label).toBe("Positions (from statements)");
    expect(field("state").label).toBe("State (business: principal place of business; personal: where the person lives)");
    // FR37: no product is refused by name any more; every choice in every list passes the claims check.
    for (const f of p.fields) for (const option of f.options ?? []) expect(claimProblems(option), `${f.key}: ${option}`).toEqual([]);
  });

  test("funding: tags, compliance flags, kpis, and the base's modules and scripts", () => {
    const p = pack("funding");
    const b2b = pack("b2b");
    expect(p.tags).toEqual([...b2b.tags, "lender_contact", "credit_repair_graduate", "renewal"]);
    expect(p.compliance_flags).toEqual([
      ...b2b.compliance_flags, "glba_safeguards", "fcra_permissible_purpose", "commercial_financing_disclosures", "broker_registration", "no_card_stacking_bulk_apply", "sba_form_159",
    ]);
    expect(p.extensions.kpis).toEqual(["funded_volume", "fees_collected", "commissions_received", "complete_docs_7d", "days_to_fund", "approval_rate"]);
    expect(p.extensions.modules).toEqual({ core: ["crm", "inbox", "campaigns", "calendar", "billing", "lender_hub", "grant_desk"], optional: ["ai_agents", "attribution", "website_forms", "integrations"] });
    expect(p.extensions.ai_scripts).toEqual(b2b.extensions.ai_scripts);
  });

  test("credit-repair: one credit_repair pipeline after consult's, and the five contact fields", () => {
    const p = pack("credit-repair");
    const consult = pack("consult");
    expect(p.pipelines.map((x) => x.key)).toEqual([...consult.pipelines.map((x) => x.key), "credit_repair"]);
    expect(p.pipelines.at(-1)!.name).toBe("Credit repair");
    expect(stages(p, "credit_repair")).toEqual([
      "new_lead", "consult_booked", "consult_held", "credit_review", "agreement_sent", "cancellation_window", "onboarding", "active_disputes", "funding_ready_review",
      "graduated:won", "cancelled:lost", "not_a_fit:lost",
    ]);
    expect(p.pipelines.at(-1)!.stages.map((s) => s.name)).toEqual([
      "New Lead", "Consult Booked", "Consult Held", "Credit Review", "Agreement Sent", "Signed: Cancellation Window", "Onboarding", "Active Disputes", "Funding-ready Review",
      "Graduated", "Cancelled", "Not a Fit",
    ]);
    const added = p.fields.slice(consult.fields.length);
    expect(added.map((f) => `${f.object}.${f.key}:${f.type}:${f.label}`)).toEqual([
      "contact.state_of_residence:dropdown:State of residence",
      "contact.first_contact_by_phone:boolean:First contact by phone",
      "contact.monitoring_service:dropdown:Monitoring service",
      "contact.enrolled_on:date:Enrolled on",
      "contact.last_import_on:date:Last report import",
    ]);
    expect([...added[0]!.options!].sort()).toEqual([...STATES].sort());
    expect(added[2]!.options).toEqual(["SmartCredit", "Other"]);
    expect(p.tags).toEqual([...consult.tags, "funding_interest"]);
    expect(p.compliance_flags).toEqual([...consult.compliance_flags, "croa", "tsr_advance_fee", "state_credit_services_registration", "fcra_disputes", "no_sms_credit_repair_promotion"]);
    expect(p.extensions.kpis).toEqual(["deletions", "rounds_completed", "graduations"]);
    expect(p.extensions.modules).toEqual(consult.extensions.modules);
    expect(p.extensions.ai_scripts).toEqual(consult.extensions.ai_scripts);
  });

  test("credit-repair keeps consult's roi block; funding has its own", () => {
    expect(pack("credit-repair").roi).toEqual(pack("consult").roi);
    expect(JSON.parse(readFileSync(join("packs", "overlays", "credit-repair.json"), "utf8"))).not.toHaveProperty("roi");
    expect(JSON.parse(readFileSync(join("packs", "overlays", "funding.json"), "utf8"))).toHaveProperty("roi");
    expect(pack("funding").roi).not.toEqual(pack("b2b").roi);
  });

  // Task 5: the funding ROI block, every input and estimate as the plan gives it.
  test("funding roi: the unit, the inputs and the estimates are the plan's", () => {
    const roi = pack("funding").roi!;
    expect(roi.unit).toEqual({ input: "average_fee_per_deal", label: "funded deal" });
    expect(roi.inputs.map((i) => `${i.key}|${i.label}|${i.unit}|${i.conservative}/${i.base}|${i.basis}|${i.source}${i.what_if ? "|what_if" : ""}`)).toEqual([
      "funded_deals_per_month|Funded deals per month|count|null/null|business|set per client|what_if",
      "average_fee_per_deal|Average client fee per funded deal|money|null/null|business|set per client",
      "partner_share_of_fee|Share of the fee paid to a lender-side partner|share|null/null|business|set per client",
      // FR18: how much of that share the broker keeps is theirs to say, never assumed to be all of it.
      "share_of_partner_fee_kept|Share of that fee you expect to keep by submitting to lenders yourself|share|null/null|business|set per client",
      "deals_matched_per_month|Deals matched to lenders per month|count|null/null|business|set per client",
      "hours_matching_one_deal|Hours to check ten lenders for one deal by hand|hours|0.5/0.5|sourced|Heron Data, lender matching (vendor claim: 30+ minutes per deal)",
      "lender_replies_per_month|Lender replies per month|count|null/null|business|set per client",
      "minutes_logging_one_reply|Minutes to log one lender reply by hand|count|2/5|sourced|Heron Data, decision intake (vendor claim: 2-5 minutes per reply)",
      "share_of_matching_time_saved|Share of matching time saved|share|0.5/0.8|assumption|assumption",
      "share_of_reply_time_saved|Share of reply-logging time saved|share|0.5/0.8|assumption|assumption",
      "cost_per_hour|Hourly wage|money|null/null|business|set per client",
    ]);
    expect(roi.estimates).toEqual([
      { key: "partner_share_kept", section: "money", period: "month", module: "lender_hub", need: "Fees paid to a lender-side partner", why: "Set from your own split", why_source: "Your figure", why_basis: "business",
        formula: "funded_deals_per_month * average_fee_per_deal * partner_share_of_fee * share_of_partner_fee_kept" },
      { key: "lender_matching_hours", section: "time", period: "month", module: "lender_hub", need: "Checking lenders by hand for every deal", why: "Vendor claim: 30+ minutes per deal", why_source: "Heron Data (vendor)",
        why_url: "https://www.herondata.io/brokers/lender-matching", why_basis: "V", why_research_basis: "V", formula: "deals_matched_per_month * hours_matching_one_deal * share_of_matching_time_saved" },
      { key: "reply_logging_hours", section: "time", period: "month", module: "lender_hub", need: "Logging lender replies by hand", why: "Vendor claim: 2-5 minutes per reply", why_source: "Heron Data (vendor)",
        why_url: "https://www.herondata.io/brokers/decision-intake", why_basis: "V", why_research_basis: "V", formula: "lender_replies_per_month * minutes_logging_one_reply / 60 * share_of_reply_time_saved" },
    ]);
  });

  test("funding roi: partner_share_kept rests only on business figures, so it is shown; the time estimates rest on assumptions, so they are hidden", () => {
    const roi = pack("funding").roi!;
    const e = (k: string) => roi.estimates.find((x) => x.key === k)!;
    expect(estimateRestsOnAssumption(e("partner_share_kept"), roi.inputs)).toBe(false);
    expect(estimateRestsOnAssumption(e("lender_matching_hours"), roi.inputs)).toBe(true);
    expect(estimateRestsOnAssumption(e("reply_logging_hours"), roi.inputs)).toBe(true);
  });

  test("the two sourced inputs keep their vendor figures and links", () => {
    const i = (k: string) => pack("funding").roi!.inputs.find((x) => x.key === k)!;
    expect(i("hours_matching_one_deal")).toMatchObject({ conservative: 0.5, base: 0.5, basis: "sourced", url: "https://www.herondata.io/brokers/lender-matching", research_basis: "V" });
    expect(i("minutes_logging_one_reply")).toMatchObject({ conservative: 2, base: 5, basis: "sourced", url: "https://www.herondata.io/brokers/decision-intake", research_basis: "V" });
    for (const k of ["hours_matching_one_deal", "minutes_logging_one_reply"]) expect(i(k).note, k).toBeUndefined();
  });

  test("checklists sit on the planned stages with the planned due days", () => {
    const p = pack("funding");
    expect(Object.keys(p.checklists!).sort()).toEqual(["business_credit", "business_funding", "lender_programs", "personal_funding", "renewals"]);
    expect(dueDays(p, "business_funding")).toEqual({ docs_needed: [0, 0, 0, 0, 0, 0, 2, 2, 0], in_review: [1, 1, 1], closing: [1, 1, 2] });
    expect(dueDays(p, "personal_funding")).toEqual({ docs_needed: [0, 0, 2, 2, 0], readiness_review: [0, 0], client_confirmed: [0] });
    expect(dueDays(p, "business_credit")).toEqual({
      entity_ein: [0, 1], bank_address_listings: [2, 1, 3], duns_requested: [0, 1], starter_tradelines: [7], reporting_verified: [0, 1], tier_2: [7],
    });
    expect(dueDays(p, "renewals")).toEqual({ check_due: [0] });
    expect(dueDays(p, "lender_programs")).toEqual({ eligibility_check: [0], applying: [0], onboarding_call: [0], agreement_review: [1], portal_access: [0, 2] });
    const cr = pack("credit-repair");
    expect(Object.keys(cr.checklists!)).toEqual(["credit_repair"]);
    expect(dueDays(cr, "credit_repair")).toEqual({ agreement_sent: [0], cancellation_window: [0], onboarding: [0, 0], funding_ready_review: [0, 0] });
  });

  // FR17 and review: also checked as a card product ("loan" and "line of credit" refused), since a stage or task may be about a card. The message is the string.
  test("funding and credit-repair checklists name only their own stages and promise nothing", () => {
    for (const key of ["funding", "credit-repair"]) for (const stages of Object.values(pack(key).checklists!)) for (const items of Object.values(stages))
      for (const i of items) for (const ctx of [{}, { cardProduct: true }]) expect(claimProblems(i.title, ctx), i.title).toEqual([]);
  });

  // Rule 12 and the claims check: every name, label and choice a client or prospect could see, and the overlay files as written.
  test("pack names, stage names, field labels and options pass the claims check (no promise, no AI or tool name)", () => {
    for (const key of ["funding", "credit-repair"]) {
      const p = pack(key);
      const copy = [p.name, ...p.pipelines.flatMap((x) => [x.name, ...x.stages.map((s) => s.name)]), ...p.fields.flatMap((f) => [f.label, ...(f.options ?? [])])];
      for (const text of copy) expect(claimProblems(text), text).toEqual([]);
      // Pipeline and stage names are also checked as a card product. Product options are not: "Line of credit" and "Term loan" are real products.
      for (const text of p.pipelines.flatMap((x) => [x.name, ...x.stages.map((s) => s.name)])) expect(claimProblems(text, { cardProduct: true }), text).toEqual([]);
      // The module keys ("crm", "ai_agents") are identifiers no client reads; every other string in the file is checked.
      const file = JSON.parse(readFileSync(join("packs", "overlays", `${key}.json`), "utf8")) as { extensions?: { modules?: unknown } };
      delete file.extensions?.modules;
      expect(claimProblems(JSON.stringify(file, null, 1)), `${key}.json`).toEqual([]);
    }
  });

  // FR36, FR37: rule 8 is gone, so copy may name either product; the claims check still refuses a promise made about one.
  test("copy may name a merchant cash advance or revenue-based financing, but never promise one", () => {
    for (const text of ["Merchant cash advance", "MCA", "Revenue-based financing", "Merchant cash advance providers", "Revenue-based financing providers"])
      expect(claimProblems(text), text).toEqual([]);
    expect(claimProblems("Guaranteed merchant cash advance")).toEqual(['"guaranteed" promises a result. Remove it.']);
    expect(claimProblems("Pre-approved revenue-based financing")).toEqual([`"pre-approved" can be used only when a lender's document says so.`]);
  });

  test("funding and credit-repair are internal packs, for Trifecta's own businesses only (FR33); no other pack is", () => {
    expect(packs.filter((p) => p.internal).map((p) => p.key).sort()).toEqual(["credit-repair", "funding"]);
    expect(pack("hvac").internal).toBeUndefined();
  });

  test("business credit copy calls D-U-N-S free", () => expect(pack("funding").checklists!.business_credit!.duns_requested![0]!.title).toMatch(/free/));
});

// ---- Workflow templates (engine Task 17): installed as published version 1, switched off, so each must publish clean.

const templates = (p: ReturnType<typeof pack>) => Object.entries(p.workflows ?? {});
const sendSteps = (definition: unknown) => {
  const parsed = parseDefinition(definition, "strict");
  if (!parsed.ok) throw new Error("template does not parse");
  return walkNodes(parsed.def).flatMap(({ node }) => (node.type === "action" && actionSpec(node.kind)?.sends ? [node] : []));
};
const neverLines = (p: ReturnType<typeof pack>) => (p.extensions.ai_scripts as { never?: string[] } | undefined)?.never ?? [];

test("every pack's templates pass the strict schema and publish checks", () => {
  for (const p of packs) {
    for (const [key, t] of templates(p)) {
      const parsed = parseDefinition(t.definition, "strict");
      expect(parsed.ok, `${p.key}/${key}`).toBe(true);
      if (parsed.ok) expect(publishErrors(parsed.def), `${p.key}/${key}`).toEqual([]);
    }
  }
});

// Task 23 adds the E2 templates to the shared file.
// Task 83 adds the missed-call template; Task 26 the invoice chaser and the payment receipt (ghl-gaps #8); Task 33 the review reply.
// Task 35 adds the invoice reminders, before the chaser; Task 36 the estimate follow-up.
// Task 100b adds the yearly plan's renewal notice; Task 100c the reply alert.
const SHARED_KEYS = ["speed_to_lead", "appointment_reminders", "no_show_rebook", "review_request", "daily_digest", "missed_call_text_back", "invoice_reminders", "invoice_chaser", "payment_receipt", "review_reply", "estimate_follow_up", "subscription_reminder", "failed_payment", "payment_recovered", "plan_change", "renewal_notice_annual", "reply_alert", "estimate_viewed_nudge", "low_star_review_alert", "winback_2"]; // Task 101: low_star_review_alert and the one before; Task R6b-2: winback_2
// Task 26: the job-estimate base (and the overlays on it) add the payment link when a job is done
const JOB_ESTIMATE = (key: string) => pack(key).archetype === "job-estimate";

test("every base pack inherits the shared templates; ai-agency adds its two checklist workflows, the A2P status step and the contract step", () => {
  const shared = JSON.parse(readFileSync(join("packs", "shared", "workflows.json"), "utf8")) as Record<string, unknown>;
  expect(Object.keys(shared)).toEqual(SHARED_KEYS);
  for (const p of packs) expect(Object.keys(p.workflows ?? {}), p.key).toEqual(expect.arrayContaining(Object.keys(shared)));
  expect(Object.keys(pack("ai-agency").workflows!).sort()).toEqual([...SHARED_KEYS, "lead_nurture", "agency_a2p_status", "agency_contract_signed", "agency_dunning", "agency_onboarding_checklists", "agency_sales_checklists", "prospecting_3"].sort()); // Task R6b-2: prospecting_3
  // Task 100c: the templates each pack was missing (template research, section 5), after the shared ones, base's first
  const JOB = [...SHARED_KEYS, "payment_link_on_complete", "deposit_on_won", "referral_ask", "win_back_lost", "on_the_way"]; // Task R5d-4: on_the_way
  const own: Record<string, string[]> = {
    appointment: [...SHARED_KEYS, "second_visit_rebook", "late_cancel_refill"],
    b2b: [...SHARED_KEYS, "lead_nurture"],
    consult: [...SHARED_KEYS, "referral_ask"],
    "job-estimate": JOB,
    membership: [...SHARED_KEYS, "member_welcome", "win_back_lapsed"],
    visit: SHARED_KEYS,
    "credit-repair": [...SHARED_KEYS, "referral_ask"], // the consult base's; credit repair adds none of its own (on hold)
    funding: [...SHARED_KEYS, "lead_nurture", "partner_referral_received"], // Task 94b
    hvac: [...JOB, "seasonal_tune_up"],
    "law-firm": [...SHARED_KEYS, "referral_ask", "conflict_check_notice"],
    plumbing: JOB,
    roofing: [...JOB, "storm_check_in"],
    "med-spa": [...SHARED_KEYS, "second_visit_rebook", "late_cancel_refill"], // the appointment base's (audit Task 1)
  };
  for (const p of packs.filter((x) => x.key !== "ai-agency")) expect(Object.keys(p.workflows!), p.key).toEqual(own[p.key]);
  expect(packs.filter((p) => p.workflows?.payment_link_on_complete).map((p) => p.key).sort()).toEqual(["hvac", "job-estimate", "plumbing", "roofing"]);
});

// Task 23 (EF43, FR14, EN11, EN15): the appointment templates' send steps carry the appointment class, so gate 2a lets a status-only
// client's appointment text through; the review request carries none (marketing: gate 2a keeps a status-only client's texts off).
test("every send step of the appointment templates has the appointment class, and the review request's have none", () => {
  for (const p of packs) {
    for (const key of ["appointment_reminders", "no_show_rebook"]) {
      const steps = sendSteps(p.workflows![key]!.definition);
      expect(steps.length, `${p.key}/${key}`).toBeGreaterThan(0);
      for (const node of steps) expect(node.type === "action" && node.content_class, `${p.key}/${key}/${node.id}`).toBe("appointment");
    }
    const review = sendSteps(p.workflows!.review_request!.definition);
    expect(review, p.key).toHaveLength(2);
    for (const node of review) expect(node, `${p.key}/review_request/${node.id}`).toMatchObject({ purpose: "marketing" });
    for (const node of review) expect(node, `${p.key}/review_request/${node.id}`).not.toHaveProperty("content_class");
  }
});

const strict = (key: string) => {
  const parsed = parseDefinition(pack("hvac").workflows![key]!.definition, "strict");
  if (!parsed.ok) throw new Error(`${key} does not parse`);
  return parsed.def;
};
const shape = (key: string) => walkNodes(strict(key)).map(({ node, depth }) => `${depth}:${node.type === "action" ? node.kind : node.type}`);

// Task 100c (research 4.2): a reminder 3 days before as well as the day before (4.4% missed with both against 5.3% and 5.8%, S5), saying the
// time is held so a late change lets someone else have it (S27); a contact who missed a visit before gets a call task at the day-before
// reminder, everyone else a call when there is no reply within 5 hours.
test("appointment reminders: a confirmation, reminders 3 days and a day before, a call task, a reminder 2 hours before", () => {
  expect(pack("hvac").workflows!.appointment_reminders!.name).toBe("Appointment reminders");
  const def = strict("appointment_reminders");
  // Task 30 fix round 1 (EN147): a request for a new time ends the reminders, and a visit moved later starts a fresh run with the new time
  expect(def.triggers.map((t) => [t.kind, t.params])).toEqual([["appointment.booked", {}], ["appointment.changed", {}]]);
  expect(def.settings).toMatchObject({ subject: "appointment", reentry: "after_end" });
  expect(def.goals).toEqual([{ on: "appointment.cancelled", then: { exit: true } }, { on: "appointment.reschedule_requested", then: { exit: true } }]);
  // fix round 2 (N2): the first step ends a run for a visit that is not booked or confirmed, or not ahead
  expect(shape("appointment_reminders")).toEqual([
    "0:if_else", "1:exit", "0:if_else", "1:send_email", "1:send_sms", "1:send_sms", "0:wait", "0:send_sms", "0:wait", "0:send_sms", "0:if_else", "1:create_task", "1:wait", "2:create_task", "0:wait", "0:send_sms",
  ]);
  const [open, confirm, days3, held, day, remind, risk, hours, soon] = def.nodes;
  const ahead = (status: string) => ({ all: [{ field: "appointment.status", op: "eq", value: status }, { field: "appointment.starts_at", op: "gte", value: "now" }] });
  expect(open).toMatchObject({ type: "if_else", branches: [{ when: { any: [ahead("booked"), ahead("confirmed")] }, nodes: [] }], else: [{ type: "exit" }] });
  // Task C200 (EN408, R5b-3 review m3): someone with an email gets the confirmation by email at once (email has no quiet hours) and the
  // text as well, which keeps to their quiet hours and goes only with their consent to texts (nothing else in its place); someone with no
  // email gets the text, with its email in its place as before. The emails carry the change links (a line each, left out when not open).
  const LINKS = "\n\nTo pick a new time online: {{appointment.reschedule_link}}\nTo cancel online: {{appointment.cancel_link}}";
  // Task R5c-3 (D22, C245): and each message names the booking's video link (its sentence or line left out for a booking with none)
  const VIDEO = "\n\n{{appointment.video}}";
  const text = "Hi {{contact.first_name}}, your appointment with {{business.name}} is booked for {{appointment.when}}. {{appointment.video}}. To change it, call {{business.phone}}. Reply STOP to opt out.";
  const mail = { subject: "Your appointment with {{business.name}}", body: `Hi {{contact.first_name}}, your appointment with {{business.name}} is booked for {{appointment.when}}. If you need to change it, call us at {{business.phone}}.${VIDEO}${LINKS}` };
  expect(confirm).toMatchObject({
    type: "if_else",
    branches: [
      {
        when: { any: [{ all: [{ field: "contact.email", op: "not_empty" }] }] },
        nodes: [
          { kind: "send_email", purpose: "transactional", params: mail, on_fail: { mode: "task" } },
          { kind: "send_sms", purpose: "transactional", params: { body: text }, on_fail: { mode: "continue" } },
        ],
      },
    ],
    else: [{ kind: "send_sms", purpose: "transactional", params: { body: text, email_fallback: mail }, on_fail: { mode: "task" } }],
  });
  expect(confirm!.type === "if_else" && confirm!.branches[0]!.nodes[1]).not.toHaveProperty("params.email_fallback"); // the email went just before it
  expect(days3).toMatchObject({ wait: { kind: "record", field: "appointment.starts_at", offset_minutes: -3 * 1440 }, if_passed: "skip" });
  expect(held).toMatchObject({ params: { body: expect.not.stringContaining("_link}}") } }); // texts carry no link (EN408: "Reply R" stays)
  expect(held).toMatchObject({ params: { body: expect.stringContaining("so someone else can have it"), email_fallback: { body: expect.stringMatching(new RegExp(`so someone else can have it\\.${(VIDEO + LINKS).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`)) } } });
  expect(day).toMatchObject({ wait: { kind: "record", field: "appointment.starts_at", offset_minutes: -1440 }, if_passed: "skip" });
  expect(remind).toMatchObject({
    params: {
      body: "Hi {{contact.first_name}}, a reminder of your appointment with {{business.name}} on {{appointment.when}}. {{appointment.video}}. Reply C to confirm or R to reschedule.",
      email_fallback: { subject: "Reminder: your appointment with {{business.name}}", body: expect.stringContaining("Reply to this email to confirm") },
    },
  });
  expect(risk).toMatchObject({
    type: "if_else",
    branches: [{ when: { any: [{ all: [{ field: "contact.tags", op: "contains", value: "no_show_risk" }] }] }, nodes: [{ kind: "create_task", params: { due_in_hours: 0 } }] }],
    // fix round 1 (EN116): the wait for a reply ends no later than 2 hours before the visit, so the 2-hour reminder always has its turn
    else: [{ type: "wait", wait: { kind: "event", event: "message.replied", timeout_minutes: 300, ends_by: { field: "appointment.starts_at", offset_minutes: -120 }, on_timeout: [{ kind: "create_task", params: { title: "Call {{contact.first_name}} to confirm" } }] } }],
  });
  expect(hours).toMatchObject({ wait: { kind: "record", field: "appointment.starts_at", offset_minutes: -120 } });
  expect(soon).toMatchObject({ params: { body: expect.stringContaining("see you soon"), email_fallback: { body: expect.stringContaining("see you soon") } } });
});

// Task 100c (research 4.3): the no-show is remembered (no_show_risk, for the next reminders); a text an hour later, a call on day 1, an
// email on day 2, a second call on day 3 (13% rebooked on the first call, 44% on the second, S30) and a last text on day 7, then the end.
test("no-show rebook: the risk tag, a text after an hour, calls on days 1 and 3, an email between and a last text on day 7", () => {
  expect(pack("hvac").workflows!.no_show_rebook!.name).toBe("No-show rebook");
  const def = strict("no_show_rebook");
  expect(def.triggers.map((t) => [t.kind, t.params])).toEqual([["appointment.no_show", {}]]);
  expect(def.goals).toEqual([{ on: "appointment.booked", then: { exit: true } }]); // fix round 1 (EN117): booked again, it ends
  expect(def.settings).toMatchObject({ subject: "appointment", stop_on_reply: true });
  expect(shape("no_show_rebook")).toEqual(["0:add_tag", "0:wait", "0:send_sms", "0:wait", "0:create_task", "0:wait", "0:send_email", "0:wait", "0:create_task", "0:wait", "0:send_sms", "0:exit"]);
  const [tag, hour, text] = def.nodes;
  expect(tag).toMatchObject({ params: { tag: "no_show_risk" } });
  expect(hour).toMatchObject({ wait: { kind: "duration", minutes: 60 } });
  expect(text).toMatchObject({ params: { body: expect.stringContaining("{{business.booking_link}}"), email_fallback: { body: expect.stringContaining("{{business.booking_link}}") } } });
  expect(text).toMatchObject({ params: { body: expect.stringContaining("we missed you at your appointment") } }); // review M12: not "today"
  expect(def.nodes.find((n) => n.type === "action" && n.kind === "send_email")).toMatchObject({ on_fail: { mode: "continue" } }); // review M6
  let at = 0;
  const when = def.nodes.flatMap((n) => (n.type === "wait" && n.wait.kind === "duration" ? ((at += n.wait.minutes), []) : n.type === "action" && n.kind !== "add_tag" ? [`${at / 60}h:${n.kind}`] : []));
  expect(when).toEqual(["1h:send_sms", "24h:create_task", "48h:send_email", "72h:create_task", "168h:send_sms"]);
});

// Task 83, Task 93 (EN179, EN197): a missed call tells the team and makes a call-back task at once, then sends one transactional text that
// carries its own STOP line (text only: a block goes on, never to email), then waits 20 minutes, so a caller who rings again meanwhile
// starts nothing (one answer per 20 minutes, GHL's advice). Task 100b (research 4.6): the alert goes by email and in the app, the task is
// due now (call back within minutes, S1), the text goes on a closed day too, and after the 20 minutes a contact with an email address gets
// one transactional email, unless they replied to the text.
test("answer a missed call: one text back, an alert by email and in the app, a call-back task due now, then one email", () => {
  const t = pack("hvac").workflows!.missed_call_text_back!;
  expect(t.name).toBe("Answer a missed call");
  const def = strict("missed_call_text_back");
  expect(def.triggers.map((x) => [x.kind, x.params])).toEqual([["call.missed", {}]]);
  expect(def.settings).toMatchObject({ subject: "contact", reentry: "after_end", stop_on_reply: true });
  expect(def.goals).toEqual([{ on: "team.replied", then: { exit: true } }]); // review M5: a team message ends it before the email
  expect(shape("missed_call_text_back")).toEqual(["0:internal_notice", "0:create_task", "0:send_sms", "0:wait", "0:if_else", "1:send_email"]);
  const [alert, task, text, wait, hasEmail] = def.nodes;
  expect(text).toMatchObject({ purpose: "transactional", send_anyway: true, on_fail: { mode: "continue" } });
  expect((text as { params: unknown }).params).toEqual({ body: "Sorry we missed your call at {{business.name}}. How can we help? Reply STOP to opt out." });
  expect(alert).toMatchObject({ params: { to: "assigned", channels: ["email", "in_app"], message: "Missed call from {{event.caller}}. Call back within 5 minutes." } });
  expect(task).toMatchObject({ params: { title: "Call back {{event.caller}}", due_in_hours: 0 } });
  expect(wait).toMatchObject({ wait: { kind: "duration", minutes: 20 } });
  expect(hasEmail).toMatchObject({ type: "if_else", branches: [{ when: { any: [{ all: [{ field: "contact.email", op: "not_empty" }] }] }, nodes: [{ kind: "send_email", purpose: "transactional", on_fail: { mode: "continue" }, params: { body: expect.stringContaining("If we have not reached you yet, we will call you back shortly.") } }] }] });
  expect(sendSteps(t.definition).map((n) => n.id)).toEqual(["n_sorry001", "n_sorrym01"]);
  expect(publishErrors(def)).toEqual([]); // an email after the wait is allowed; only texts are limited after a call
});

// Task 100b (research 4.4): a review is asked once the work is done or paid, never when a deal is won (that was every pipeline's won stage,
// so a job could be asked before it began, and twice), once per contact (the review_requested tag), at a time the split tests (the next day
// or 3 days later, BrightLocal), by text first, then once more by email 3 days later (text plus email asked best, GatherUp). One message for
// everyone: no sorting by rating before the link (Google). Fix rounds 1 to 3 (review I1, R1-I1, R2-I1): the asked check, then "end their
// other runs" (two jobs paid together ask once), the wait, the check again, and the asked tag only just before the text, so a reply or a
// goal during the wait leaves nothing set. The shared one (an invoice paid) skips a part payment of a split invoice, a deposit.
test("review request: once the work is done or paid, once per contact, a text then one email, the timing split in two", () => {
  expect(pack("hvac").workflows!.review_request!.name).toBe("Review request");
  const def = strict("review_request");
  expect(def.triggers.map((t) => [t.kind, t.params])).toEqual([["opportunity.stage_entered", { pipeline_key: "delivery", stage_key: "paid" }]]);
  expect(def.settings).toMatchObject({ subject: "opportunity", stop_on_reply: true });
  expect(def.goals).toEqual([{ on: "link.clicked", then: { exit: true } }, { on: "review.received", then: { exit: true } }]);
  // fix round 3 (R2-I1): the asked check, end their other runs, the wait, the check again, then the text, which sets the asked tag as it
  // goes (Task 92-8, R3-m1: a reply while it waits for quiet hours leaves no tag)
  expect(shape("review_request")).toEqual(["0:if_else", "1:exit", "0:workflow.remove", "0:split", "1:wait", "1:wait", "0:if_else", "1:exit", "0:send_sms", "0:wait", "0:send_email"]);
  const [asked, oneRun, when, askedAgain, ask, days, again] = def.nodes;
  const readsAsked = { branches: [{ when: { any: [{ all: [{ field: "contact.tags", op: "contains", value: "review_requested" }] }] }, nodes: [{ type: "exit" }] }], else: [] };
  expect(asked).toMatchObject(readsAsked);
  expect(oneRun).toMatchObject({ kind: "workflow.remove", params: { from: "other_runs" } }); // two jobs paid together: the first run ends the other
  expect(when).toMatchObject({ type: "split", paths: [{ percent: 50, nodes: [{ wait: { minutes: 1440 } }] }, { percent: 50, nodes: [{ wait: { minutes: 4320 } }] }] });
  expect(askedAgain).toMatchObject(readsAsked); // a run that started meanwhile may have asked
  expect(ask).toMatchObject({ kind: "send_sms", params: { tag_when_sent: "review_requested" } });
  expect(days).toMatchObject({ wait: { kind: "duration", minutes: 4320 } });
  expect(ask).toMatchObject({ purpose: "marketing", params: { body: expect.stringContaining("{{review.link}}"), email_fallback: { body: expect.stringContaining("{{business.address}}") } } });
  expect(again).toMatchObject({ kind: "send_email", purpose: "marketing", on_fail: { mode: "continue" }, params: { body: expect.stringContaining("{{review.link}}") } });
  expect(JSON.stringify(def)).not.toMatch(/yelp|discount|gift|reward/i);
  // the visit pack's (the shared one, on an invoice paid): a deposit or another part payment of a split invoice is not the work paid for;
  // that is read before the asked tag is set (fix round 2, R1-I1), so a run that does not ask leaves the customer to be asked later
  const visit = parseDefinition(pack("visit").workflows!.review_request!.definition, "strict");
  if (!visit.ok) throw new Error("visit review_request does not parse");
  expect(visit.def.nodes.slice(1, 3)).toMatchObject([
    { type: "if_else", branches: [{ when: { any: [{ all: [{ field: "invoice.deposit", op: "eq", value: "true" }] }] }, nodes: [{ type: "exit" }] }], else: [] },
    { kind: "workflow.remove", params: { from: "other_runs" } },
  ]);
  // the trigger each pack's own work ends on
  const trigger = (key: string) => (pack(key).workflows!.review_request!.definition as { triggers: { kind: string; params: unknown }[] }).triggers.map((t) => [t.kind, t.params]);
  expect(Object.fromEntries(packs.map((p) => [p.key, trigger(p.key)]))).toEqual({
    appointment: [["appointment.completed", {}]],
    b2b: [["opportunity.stage_entered", { pipeline_key: "delivery", stage_key: "completed" }]],
    consult: [["opportunity.stage_entered", { pipeline_key: "past_client", stage_key: "review_requested" }]],
    "job-estimate": [["opportunity.stage_entered", { pipeline_key: "delivery", stage_key: "paid" }]],
    membership: [["opportunity.stage_entered", { pipeline_key: "onboarding_90", stage_key: "eight_visits_30_days" }]],
    visit: [["invoice.paid", {}]],
    "ai-agency": [["opportunity.stage_entered", { pipeline_key: "delivery", stage_key: "live" }]],
    "credit-repair": [["opportunity.stage_entered", { pipeline_key: "past_client", stage_key: "review_requested" }]],
    funding: [["opportunity.stage_entered", { pipeline_key: "business_funding", stage_key: "funded" }]],
    hvac: [["opportunity.stage_entered", { pipeline_key: "delivery", stage_key: "paid" }]],
    "law-firm": [["opportunity.stage_entered", { pipeline_key: "past_client", stage_key: "review_requested" }]],
    plumbing: [["opportunity.stage_entered", { pipeline_key: "delivery", stage_key: "paid" }]],
    roofing: [["opportunity.stage_entered", { pipeline_key: "delivery", stage_key: "paid" }]],
    "med-spa": [["appointment.completed", {}]],
  });
  for (const p of packs) expect(p.tags, p.key).toContain("review_requested");
});

// Task 100 fix round 1: the 100c templates' exits and once-only marks, as the review asked (I1, I3, I5, M6, M12).
test("the 100c templates ask once, skip people who already booked or cancelled, and call only with consent", () => {
  const def = (key: string, name: string) => {
    const parsed = parseDefinition(pack(key).workflows![name]!.definition, "strict");
    if (!parsed.ok) throw new Error(`${key}/${name} does not parse`);
    return parsed.def;
  };
  const kinds = (d: ReturnType<typeof def>) => walkNodes(d).map(({ node, depth }) => `${depth}:${node.type === "action" ? node.kind : node.type}`);
  const tagOf = (n: unknown) => {
    const params = (n as { params?: { tag?: string; tag_when_sent?: string } }).params;
    return params?.tag ?? params?.tag_when_sent;
  };
  const hasVisit = { any: [{ all: [{ field: "contact.future_appointment", op: "eq", value: "true" }] }] }; // Task 101: in plain words
  // second visit (I1, I3): per person, the asked tag before the wait, nobody with a visit booked, a sent mark before the text
  const rebook = def("appointment", "second_visit_rebook");
  expect(rebook.settings.subject).toBe("contact");
  // fix round 3 (R2-I1), Task 92-8 (R3-m1): the asked tag only as the text goes (set by the text itself), so a reply, a booking or a visit
  // already booked leaves nothing set
  expect(kinds(rebook)).toEqual(["0:if_else", "1:exit", "0:wait", "0:if_else", "1:exit", "0:send_sms", "0:wait", "0:if_else", "1:exit", "0:create_task"]);
  expect(rebook.nodes[2]).toMatchObject({ branches: [{ when: hasVisit, nodes: [{ type: "exit" }] }] });
  expect([tagOf(rebook.nodes[3]), rebook.nodes[3]!.type === "action" && rebook.nodes[3]!.kind]).toEqual(["rebook_asked", "send_sms"]);
  expect(rebook.nodes[5]).toMatchObject({ branches: [{ when: hasVisit, nodes: [{ type: "exit" }] }] });
  expect(pack("appointment").tags).toContain("rebook_asked");
  // referral (I1, M6, R2-I1): ends their other runs, reads the asked tag again after the 14-day wait (job packs), and sets it with the
  // text as it goes (Task 92-8); the email may fail quietly
  for (const [key, shape] of [
    ["hvac", ["if_else", "workflow.remove", "wait", "if_else", "send_sms", "wait", "send_email"]],
    ["law-firm", ["if_else", "workflow.remove", "send_sms", "wait", "send_email"]],
  ] as const) {
    const ref = def(key, "referral_ask");
    expect(ref.nodes.map((n) => (n.type === "action" ? n.kind : n.type)), key).toEqual(shape);
    expect(ref.nodes[1], key).toMatchObject({ kind: "workflow.remove", params: { from: "other_runs" } });
    expect(walkNodes(ref).map(({ node }) => tagOf(node)).filter(Boolean), key).toEqual(["referral_asked"]);
    expect(ref.nodes.at(-1), key).toMatchObject({ kind: "send_email", on_fail: { mode: "continue" } });
  }
  // storm check-in (I5): a call task only for a contact whose newest call consent is granted
  const storm = def("roofing", "storm_check_in");
  expect(storm.nodes.at(-1)).toMatchObject({
    type: "if_else",
    branches: [{ when: { any: [{ all: [{ field: "contact.marketing_calls", op: "eq", value: "true" }] }] }, nodes: [{ kind: "create_task" }] }], // a marketing call (R1-m3)
    else: [{ type: "exit" }],
  });
  // seasonal tune-up (M12): no call when the plan moved on or a visit is booked
  const tune = def("hvac", "seasonal_tune_up");
  expect(tune.nodes.at(-2)).toMatchObject({ branches: [{ when: { any: [{ all: [{ field: "deal.stage_key", op: "neq", value: "tune_up_1_done" }] }] } }, { when: hasVisit }] });
  // member welcome (M12): a cancellation or a freeze ends it before each later step
  const welcome = def("membership", "member_welcome");
  expect(kinds(welcome).filter((k) => k === "0:if_else")).toHaveLength(3);
  expect(JSON.stringify(welcome)).toContain("cancel_requested");
  // lost-estimate win-back (M12): a new deal or a stage move ends it
  expect(def("hvac", "win_back_lost").goals.map((g) => g.on)).toEqual(["appointment.booked", "opportunity.stage_entered"]);
  // nurture (M3, M12): every 30 days for 5 months, and no reply instruction that the reply itself would end
  const nurture = def("b2b", "lead_nurture");
  expect(nurture.nodes.filter((n) => n.type === "wait").map((n) => (n.type === "wait" && n.wait.kind === "duration" ? n.wait.minutes / 1440 : 0))).toEqual([30, 30, 30, 30, 30]);
  expect(JSON.stringify(nurture)).not.toMatch(/keep in touch\\"|something useful/);
  for (const n of nurture.nodes) if (n.type === "action" && n.kind === "send_email") expect(n.on_fail).toEqual({ mode: "continue" });
});

// Fix round 2 (R1-m2): a metered or tiered plan's amount (private.subscription_vars: "an amount that varies with your use", pgTAP
// template_quality) reads in the renewal text and after "Amount:" in its emails.
test("a renewal for a plan whose amount varies reads naturally", () => {
  const ctx: PlaceholderContext = {
    client: { name: "Northside", timezone: "America/Chicago", booking_url: null, review_url: null },
    location: { phone: "(312) 555-0100", address: null },
    contact: { first_name: "Ana" },
    appointment: null,
    invoice: null,
    owner: null,
    drafts: {},
    vars: {},
    event: { renews_on: "Friday, November 14", amount: "an amount that varies with your use", frequency: "every month" },
  };
  const said = (key: string) =>
    sendSteps(pack("hvac").workflows![key]!.definition).flatMap((node) =>
      (actionSpec(node.kind)!.textFields ?? []).flatMap((field) => {
        const value = textValue(node.params as Record<string, unknown>, field);
        const out = value === undefined ? null : renderText(value, ctx);
        return out?.ok ? [out.text] : [];
      }),
    );
  const all = [...said("subscription_reminder"), ...said("renewal_notice_annual")].join(" | ");
  expect(all).toContain("your plan renews Friday, November 14 for an amount that varies with your use (every month).");
  expect(all).toContain("Amount: an amount that varies with your use");
  expect(all).not.toMatch(/for varies|\$0\.00/);
});

test("daily summary: every day at 7:00, one summary to the owners and admins that skips a day with nothing", () => {
  expect(pack("hvac").workflows!.daily_digest!.name).toBe("Daily summary");
  const def = strict("daily_digest");
  expect(def.triggers.map((t) => [t.kind, t.params])).toEqual([["schedule", { daily_at: "07:00" }]]);
  expect(def.settings.subject).toBe("client");
  expect(def.nodes).toMatchObject([{ type: "action", kind: "digest.send", params: { to: "owners_and_admins", skip_if_empty: true } }]);
});

// Task 100b (research 4.1): the team hears at once (email and the app) and gets a call task due now (contact odds fall about 5 times between
// minute 5 and 10, S1); the email goes at once (email has no quiet hours, so a lead at night hears back), then a text with no email in
// its place (the email just went); with no reply, call tasks at 30 minutes and 2 hours, a text the next day, an email on day 3, up to 6
// calls by day 7 (S11). A reply, a booking or a team reply ends it. Fix round 1 (review I2, research 4.1 item 4): each later touch goes
// only while the deal is still in its pipeline's first stage; a call that reached them moves the deal, and that ends the follow-up.
test("speed to lead: an alert and a call task now, an email and a text at once, then calls and follow-ups for 7 days", () => {
  const t = pack("hvac").workflows!.speed_to_lead!;
  expect(t.name).toBe("Speed to lead");
  const def = strict("speed_to_lead");
  expect(def.triggers).toEqual([{ id: "t_lead01", kind: "lead.received", params: {} }]);
  expect(def.settings).toEqual({ subject: "contact", reentry: "after_end", stop_on_reply: true, pause_on_closed_days: false, timezone: "contact" });
  expect(def.goals.map((g) => g.on)).toEqual(["appointment.booked", "team.replied"]);
  const still = ["1:if_else", "2:exit"];
  expect(shape("speed_to_lead")).toEqual([
    "0:create_deal", "0:add_tag", "0:internal_notice", "0:create_task", "0:send_email", "0:send_sms",
    "0:wait", ...still, "1:create_task", "0:wait", ...still, "1:create_task", "0:wait", ...still, "1:send_sms", "1:create_task",
    "0:wait", ...still, "1:send_email", "1:create_task", "0:wait", ...still, "1:create_task",
  ]);
  // each later touch first checks the deal is still in its pipeline's first stage, in every pack (law firm's own copy too)
  for (const p of packs) {
    const nodes = (p.workflows!.speed_to_lead!.definition as { nodes: { type: string; wait?: { on_timeout: unknown[] } }[] }).nodes;
    const heads = nodes.filter((n) => n.type === "wait").map((n) => n.wait!.on_timeout[0]);
    expect(heads, p.key).toHaveLength(5);
    for (const head of heads)
      expect(head, p.key).toMatchObject({ type: "if_else", branches: [{ when: { any: [{ all: [{ field: "deal.first_stage", op: "eq", value: "false" }] }] }, nodes: [{ type: "exit" }] }], else: [] });
  }
  const [deal, tag, alert, call, email, text] = def.nodes;
  expect(deal).toMatchObject({ params: { name: "{{contact.first_name}} web lead" } });
  expect(deal).not.toHaveProperty("params.pipeline_key"); // the client's first pipeline and its first stage
  expect(tag).toMatchObject({ params: { tag: "web_lead" } });
  expect(alert).toMatchObject({ kind: "internal_notice", params: { to: "assigned", channels: ["email", "in_app"] } });
  expect(call).toMatchObject({ params: { title: "Call {{contact.first_name}} about their request. Once you reach them, move the deal on and the follow-ups stop", due_in_hours: 0 } });
  expect(email).toMatchObject({ purpose: "transactional", params: { subject: "{{business.name}} got your request" } });
  expect(text).toMatchObject({ purpose: "transactional", on_fail: { mode: "continue" }, params: { body: expect.stringContaining("Reply STOP to opt out.") } });
  expect(text).not.toHaveProperty("params.email_fallback"); // the email went just before it
  const waits = def.nodes.filter((n) => n.type === "wait").map((n) => (n.type === "wait" && n.wait.kind === "event" ? [n.wait.event, n.wait.timeout_minutes] : null));
  expect(waits).toEqual([["message.replied", 30], ["message.replied", 90], ["message.replied", 1320], ["message.replied", 2880], ["message.replied", 5760]]); // 30 minutes, 2 hours, days 1, 3 and 7
  const tasks = walkNodes(def).flatMap(({ node }) => (node.type === "action" && node.kind === "create_task" ? [(node.params as { due_in_hours?: number }).due_in_hours] : []));
  expect(tasks).toEqual([0, 0, 0, 0, 0, 0]); // six call tasks, each due when it is made
});

test("the agency's checklist workflows add a stage's checklist when a deal enters a Sales or Onboarding stage", () => {
  const w = pack("ai-agency").workflows!;
  for (const [key, pipeline] of [["agency_sales_checklists", "sales"], ["agency_onboarding_checklists", "delivery"]] as const) {
    const parsed = parseDefinition(w[key]!.definition, "strict");
    if (!parsed.ok) throw new Error(`${key} does not parse`);
    expect(parsed.def.triggers.map((t) => [t.kind, t.params]), key).toEqual([["opportunity.stage_entered", { pipeline_key: pipeline }]]);
    expect(parsed.def.settings.subject, key).toBe("opportunity");
    expect(parsed.def.nodes.map((n) => n.type === "action" && n.kind), key).toEqual(["add_stage_checklist"]);
    expect(pack("ai-agency").pipelines.map((p) => p.key), key).toContain(pipeline);
  }
});

// Task 29: when a client's A2P status changes, the agency's own client sets the client's onboarding deal's A2P field to the status's label
// and adds a task; every label a2p_status_set sends is an option of that field. Task 100c (research 4.21): the task is due now and the
// client is told by email.
test("the agency's A2P step writes the onboarding deal's A2P field, adds a task due now and emails the client", () => {
  const parsed = parseDefinition(pack("ai-agency").workflows!.agency_a2p_status!.definition, "strict");
  if (!parsed.ok) throw new Error("agency_a2p_status does not parse");
  expect(parsed.def.triggers.map((t) => t.kind)).toEqual(["a2p.status_changed"]);
  expect(parsed.def.settings.subject).toBe("opportunity");
  expect(parsed.def.nodes).toMatchObject([
    { type: "action", kind: "set_field", params: { object: "opportunity", key: "a2p_status", value: "{{event.status_label}}" } },
    { type: "action", kind: "create_task", params: { title: "A2P is {{event.status_label}}: check the next step", due_in_hours: 0 } },
    { type: "action", kind: "send_email", purpose: "transactional", params: { body: expect.stringContaining("{{event.status_label}}") } },
  ]);
  const field = pack("ai-agency").fields.find((f) => f.object === "opportunity" && f.key === "a2p_status")!;
  expect(field.options).toEqual(Object.values(A2P_STATUS_LABELS));
});

// Task 84b (I30): when the client signs the agency's contract, the deal moves from Contract out to Won in Sales. Installed switched off, as
// every template (Task 17): the agency turns it on.
test("agency_contract_signed moves to sales/won and installs Off", () => {
  const t = pack("ai-agency").workflows!.agency_contract_signed!;
  expect(t.name).toBe("Contract signed: deal won");
  expect(t).not.toHaveProperty("enabled");
  const parsed = parseDefinition(t.definition, "strict");
  if (!parsed.ok) throw new Error("agency_contract_signed does not parse");
  expect(publishErrors(parsed.def)).toEqual([]);
  expect(parsed.def.triggers.map((x) => [x.kind, x.params])).toEqual([["document.signed", {}]]);
  expect(parsed.def.settings.subject).toBe("opportunity");
  expect(parsed.def.nodes).toMatchObject([
    { type: "action", kind: "move_stage", params: { pipeline_key: "sales", stage_key: "won" } },
    { type: "action", kind: "send_email", purpose: "transactional", params: { body: expect.stringContaining("{{business.booking_link}}") } }, // Task 100c: the welcome
  ]);
  const sales = pack("ai-agency").pipelines.find((p) => p.key === "sales")!;
  expect(sales.stages.map((s) => s.key)).toEqual(expect.arrayContaining(["contract_out", "won"]));
});

// Task 25 (AW 7.3, EN164): when a client's subscription payment fails, the agency's own client gets the failed invoice's pay link, emails
// it to the billing contact, waits 10 days for a second failure and then asks for a call; with none, the run ends.
test("agency_dunning emails the failed invoice's pay link, then makes a call task on a second failure", () => {
  const t = pack("ai-agency").workflows!.agency_dunning!;
  expect(t).not.toHaveProperty("enabled");
  const parsed = parseDefinition(t.definition, "strict");
  if (!parsed.ok) throw new Error("agency_dunning does not parse");
  expect(publishErrors(parsed.def)).toEqual([]);
  expect(parsed.def.triggers.map((x) => [x.kind, x.params])).toEqual([["agency.payment_failed", {}]]);
  expect(parsed.def.settings).toMatchObject({ subject: "contact", reentry: "after_end" });
  expect(parsed.def.nodes).toMatchObject([
    { type: "action", kind: "stripe.invoice_pay_link" },
    { type: "action", kind: "send_email", purpose: "transactional", params: { subject: "Your payment did not go through", body: expect.stringContaining("You can pay the invoice here: {{invoice.pay_link}}") } },
    // Task 100c: no second failure in 10 days ends the run with a check for the team (no event says the agency was paid)
    { type: "wait", wait: { kind: "event", event: "agency.payment_failed", timeout_minutes: 10 * 1_440, on_timeout: [{ kind: "internal_notice", params: { channels: ["task", "email"] } }, { type: "exit" }] } },
    { type: "action", kind: "create_task", params: { title: "Second failed payment: call them" } },
  ]);  // review M1: facts only; the invoice page lets them pay it, and nothing here says their card is saved
  expect(JSON.stringify(t.definition)).not.toMatch(/card/i);
});

// Carry 3 (FR80, F rules 11–12, EN42): a template's customer copy names no AI or tool and promises nothing, a status-only client gets no
// marketing text from one, and every value comes from the offered list (publishErrors above refuses {{owner.name}}).
test("template copy passes the status-only copy check, and no template sends a status-only client a marketing text", () => {
  let checked = 0;
  for (const p of packs) {
    for (const [key, t] of templates(p)) {
      for (const node of sendSteps(t.definition)) {
        const params = node.params as Record<string, unknown>;
        for (const field of actionSpec(node.kind)!.textFields ?? []) {
          const value = textValue(params, field);
          if (value === undefined) continue;
          expect(clientCopyProblem(value), `${p.key}/${key}/${node.id}.${field}`).toBeNull();
          checked++;
        }
        // Task 30: gate 2a refuses a status-only client's marketing text (only status, document, stip and appointment texts go, through
        // GoHighLevel), so such a text in a shared template must carry the email the gate sends in its place
        if (isStatusOnly(p.key) && node.kind === "send_sms" && node.purpose === "marketing") expect(params, `${p.key}/${key}/${node.id}`).toHaveProperty("email_fallback");
      }
    }
  }
  expect(checked).toBeGreaterThan(0);
});

test("no pack's never list asks the AI to take card numbers", () => {
  for (const p of packs) for (const line of neverLines(p)) expect(line, p.key).not.toMatch(/^Take card numbers/i);
  // spec decision 10: the four base packs that had the line say it one way; visit has none (EF32)
  for (const key of ["appointment", "b2b", "job-estimate", "membership"])
    expect(neverLines(pack(key)).filter((line) => /card number/i.test(line)), key).toEqual(["Never take card numbers; send a payment link instead"]);
  expect(neverLines(pack("visit")).filter((line) => /^Never take card numbers/.test(line))).toEqual([]);
});

// EN64: a published pack version never changes (seed:packs refuses an edit, and staging holds version 1). Task 17's templates, never lines
// and web_lead tag are version 2 of every pack; version 1 is as it was before (git history at a7a3360, and any database that holds it).
// Task 23's templates are version 3 of every pack (version 2 as it was at 5b60c12). Task 29's agency A2P step and the "Suspended" A2P
// status make ai-agency version 4 (version 3 as it was at f98e486). Task 30's text-first templates are version 4 of every pack and 5 of
// ai-agency (the earlier ones as they were at fc293a4). Task 84b's contract step makes ai-agency version 6 (version 5 as it was at fd5d56a).
// Task 25's agency dunning makes ai-agency version 7 (version 6 as it was at 0071526). Task 94b's partner referral template makes funding
// version 6 (version 5 as it was at 27e7d3ff).
test("every pack carries Task 30's templates as version 4 or later, and every pack has the web_lead tag Speed to lead adds", () => {
  for (const p of packs) {
    expect(p.tags, p.key).toContain("web_lead");
    // Audit Task 1: med-spa is new at version 1, with the appointment base's templates; EN405 (Audit D fix round 1) makes it version 2;
    // Task C200 (the change links and the email confirmation in the shared appointment reminders) version 3; Task R5c-3 (the video link in
    // the shared appointment reminders) version 4.
    if (p.key === "med-spa") {
      expect(p.version).toBe(4);
      continue;
    }
    // Task 100 fix round 2: appointment, visit and roofing again (visit's review, appointment's rebook, roofing's storm check-in);
    // Task 100 fix round 3: every pack again (the asked tags moved to just before the message); Task 92-8 every pack again (the asked
    // tags set by the message as it goes, EN245 a)
    // Task R4a-2: every pack but the status-only ones (funding, credit repair) once more (the saved replies); Task 101 every pack (the
    // shared templates' engine gaps)
    const before = p.key === "ai-agency" ? 16 /* audit Task 1: Med spa in the industry list */ : p.key === "roofing" ? 14 : ["appointment", "visit", "funding"].includes(p.key) || JOB_ESTIMATE(p.key) ? 13 : 12;
    // Task R5a-1: every pack that lists services once more; Audit D fix round 1 (EN405): the four whose vendor sources were dropped
    const en405 = ["job-estimate", "hvac", "plumbing", "membership"].includes(p.key) ? 1 : 0;
    const c200 = 1; // Task C200: every pack (the shared appointment reminders: the change links, the email confirmation beside the text)
    const r5c3 = 1; // Task R5c-3: every pack (the shared appointment reminders: the booking's video link, D22 and C245)
    const r5d4 = JOB_ESTIMATE(p.key) ? 1 : 0; // Task R5d-4: the job-estimate packs (the On the way text, D23)
    const f12a = p.key === "funding" ? 1 : 0; // Task F1-2a: funding (Did not finish, needed_by, business_started_on, ownership_percent)
    const f2c1 = p.key === "funding" ? 1 : 0; // Task F2-C1: funding (the application's new fields, F-2 spec §6.2)
    expect(p.version, p.key).toBe(before + (["funding", "credit-repair"].includes(p.key) ? 0 : 1) + 1 + (p.services ? 1 : 0) + en405 + c200 + r5c3 + r5d4 + f12a + f2c1); // Task 93: the missed-call reply bumped every pack; Task 94b funding (EN64); Task 35 every pack (the reminders, the chaser's link), then the job-estimate packs again (the deposit's balance, fix round 1); Task 36 every pack (the estimate follow-up); Task 37 every pack (the subscription templates); Task 100 every pack (template quality), then again (its fix round 1)
  }
});

// EN63: a template carries the connections a publish of it needs, and apply_pack turns them into providers by connectionProviders' rule.
test("speed to lead needs a webhook, a text sender and an email sender; installed with no sending settings, its version needs Google and Twilio", () => {
  for (const p of packs) {
    const t = p.workflows!.speed_to_lead!;
    const parsed = parseDefinition(t.definition, "strict");
    if (!parsed.ok) throw new Error(`${p.key} does not parse`);
    expect(t.needs, p.key).toEqual(neededConnectors(parsed.def));
    expect(connectionProviders(neededConnectors(parsed.def), null), p.key).toEqual(["google", "twilio"]);
  }
  expect(pack("hvac").workflows!.speed_to_lead!.needs).toEqual(["webhooks", "email_provider", "sms_provider"]); // Task 100b: the email goes first
  for (const key of ["agency_sales_checklists", "agency_onboarding_checklists"]) expect(pack("ai-agency").workflows![key]!.needs, key).toEqual([]);
  // Task 100c: the A2P status and the signed contract email the client
  for (const key of ["agency_a2p_status", "agency_contract_signed"]) expect(pack("ai-agency").workflows![key]!.needs, key).toEqual(["email_provider"]);
});

// Task 30 (spec section 7): every text in a shared template fails closed into email. Each carries an email fallback with a subject and a
// message, so before A2P approval, without consent to texts or without a texting connection, the same words go by email. Task 100b: a text
// that follows its own email (the same message, sent at once) carries none, so nobody gets the email twice.
test("every text in the shared templates has an email fallback with a subject and a message, or follows its email", () => {
  let texts = 0;
  for (const p of packs) {
    for (const [key, t] of templates(p)) {
      // EN197: the missed-call reply is text only (its consent is the call; an opted-out caller is never emailed instead)
      if (key === "missed_call_text_back") continue;
      const parsed = parseDefinition(t.definition, "strict");
      if (!parsed.ok) throw new Error(`${key} does not parse`);
      const walked = walkNodes(parsed.def);
      for (const { node, listPath } of walked) {
        if (node.type !== "action" || node.kind !== "send_sms") continue;
        texts++;
        if (textValue(node.params, "email_fallback.subject") !== undefined) {
          expect(node, `${p.key}/${key}/${node.id}`).toMatchObject({ params: { email_fallback: { subject: expect.any(String), body: expect.any(String) } } });
          continue;
        }
        const list = walked.filter((x) => x.listPath === listPath).map((x) => x.node);
        const before = list[list.indexOf(node) - 1];
        expect(before, `${p.key}/${key}/${node.id} has no email fallback and no email just before it`).toMatchObject({ type: "action", kind: "send_email" });
      }
    }
  }
  expect(texts).toBeGreaterThan(packs.length * 11);
});

// Task 26 (CW-1.2, EN141): an invoice past its due date (the hourly sweep) gets a text on days 1, 7 and 14, each with its email in its
// place, then a call task on day 30; a payment, a dispute, a reply or the invoice voided at the provider ends it, and it never starts twice
// for one invoice.
test("invoice chaser: texts on days 1, 7 and 14 with email fallbacks, a day-30 call task, and four goals that end it", () => {
  const t = pack("hvac").workflows!.invoice_chaser!;
  const parsed = parseDefinition(t.definition, "strict");
  if (!parsed.ok) throw new Error("invoice_chaser does not parse");
  expect(publishErrors(parsed.def)).toEqual([]);
  expect(parsed.def.triggers.map((x) => [x.kind, x.params])).toEqual([["invoice.overdue", {}]]);
  expect(parsed.def.settings).toMatchObject({ subject: "invoice", reentry: "never" });
  expect(parsed.def.goals.map((g) => [g.on, g.then])).toEqual([["payment.received", { exit: true }], ["payment.disputed", { exit: true }], ["message.replied", { exit: true }], ["invoice.voided", { exit: true }]]);
  const nodes = parsed.def.nodes;
  expect(nodes.map((n) => (n.type === "wait" ? `wait ${(n.wait as { minutes: number }).minutes / 1_440}` : n.type === "action" ? n.kind : n.type))).toEqual([
    "if_else", "send_sms", "wait 6", "send_sms", "wait 7", "send_sms", "wait 16", "create_task", "internal_notice",
  ]); // days 1, 7, 14 and 30 (S42); Task 100c: an invoice of $500 or more alerts the team at once (S45), and day 30 alerts them too
  expect(nodes[0]).toMatchObject({ branches: [{ when: { any: [{ all: [{ field: "invoice.total_cents", op: "gte", value: 50000 }] }] }, nodes: [{ kind: "internal_notice" }] }] });
  expect(JSON.stringify(nodes.at(-4))).toContain("plan"); // the third offers a plan
  for (const node of nodes.filter((n) => n.type === "action" && n.kind === "send_sms")) {
    // Task 35 (the 34b carry): the invoice's own page, with its lines and its Pay button, instead of the provider's pay link
    expect(node).toMatchObject({ purpose: "transactional", params: { body: expect.stringContaining("{{invoice.link}}"), email_fallback: { subject: expect.stringContaining("{{invoice.number}}"), body: expect.stringContaining("{{invoice.link}}") } } });
    expect(JSON.stringify(node)).not.toContain("pay_link");
  }
  expect(nodes.at(-2)).toMatchObject({ kind: "create_task", params: { title: "Call about invoice {{invoice.number}}" } });
  // the page works under Manual too, so it needs no payment provider
  expect(t.needs).toEqual(expect.arrayContaining(["sms_provider", "email_provider"]));
  expect(t.needs).not.toContain("payment_provider");
  expect(JSON.stringify(t.definition)).not.toMatch(/card|late fee|interest|collections/i);
});

// Task 35: a reminder 3 days before each sent invoice's due date (each installment its own), by email with the invoice's page; it ends
// once the invoice is paid or voided, and a reminder whose time already passed is not sent (the chaser takes over after the due date).
test("invoice reminders: an email 3 days before the due date and on it, with the invoice's page, ended by a payment or a void", () => {
  const t = pack("hvac").workflows!.invoice_reminders!;
  const parsed = parseDefinition(t.definition, "strict");
  if (!parsed.ok) throw new Error("invoice_reminders does not parse");
  expect(publishErrors(parsed.def)).toEqual([]);
  expect(parsed.def.triggers.map((x) => [x.kind, x.params])).toEqual([["invoice.sent", { include_open: true }]]); // Task 101 (C101)
  expect(parsed.def.settings).toMatchObject({ subject: "invoice", reentry: "never" });
  expect(parsed.def.goals.map((g) => g.on)).toEqual(["payment.received", "invoice.voided"]);
  // Task 100c (research 4.7): a reminder on the due date too (S42), and a reminder whose time passed is skipped, so an invoice due in under
  // 3 days still gets the due-day one
  expect(parsed.def.nodes).toMatchObject([
    { type: "wait", wait: { kind: "record", field: "invoice.due_on", offset_minutes: -3 * 1_440 }, if_passed: "skip" },
    { type: "action", kind: "send_email", purpose: "transactional", params: { body: expect.stringContaining("{{invoice.link}}") } },
    { type: "wait", wait: { kind: "record", field: "invoice.due_on", offset_minutes: 0 }, if_passed: "skip" },
    { type: "action", kind: "send_email", purpose: "transactional", params: { subject: "Invoice {{invoice.number}} is due today", body: expect.stringContaining("{{invoice.link}}") } },
  ]);
  expect(t.needs).toEqual(["email_provider"]);
  expect(JSON.stringify(t.definition)).not.toMatch(/\$|amount|late fee/i); // EN10: no amount for any client's customer
});

// Task 35 (CW-1.4): a job won in Sales gets a deposit link by email; once paid, the job goes on the Delivery board as Scheduled; a task
// follows when nothing is paid in 7 days. Never in the consult packs (credit repair cannot take a fee first; a law firm's retainer is a trust
// question for counsel). Task 100b (research 4.18): the amount is the deposit set in Payments settings, held under the state's cap
// (deposit-caps.ts: California, Maryland, Pennsylvania), and an unpaid deposit gets a text after a day and an email after 3.
test("deposit when a job is won: the deposit setting by email, reminders on days 1 and 3, the job Scheduled in Delivery once paid, a task after 7 days", () => {
  const t = pack("job-estimate").workflows!.deposit_on_won!;
  const parsed = parseDefinition(t.definition, "strict");
  if (!parsed.ok) throw new Error("deposit_on_won does not parse");
  expect(publishErrors(parsed.def)).toEqual([]);
  expect(parsed.def.triggers.map((x) => [x.kind, x.params])).toEqual([["opportunity.stage_entered", { pipeline_key: "sales", stage_kind: "won" }]]);
  const pay = (minutes: number, steps: unknown[]) => ({ type: "wait", wait: { kind: "event", event: "payment.received", timeout_minutes: minutes, on_timeout: steps } });
  expect(parsed.def.nodes).toMatchObject([
    { type: "action", kind: "payment.create_link", params: { amount: "deposit" } },
    { type: "action", kind: "send_email", purpose: "transactional", params: { body: expect.stringContaining("{{invoice.pay_link}}") } },
    pay(1_440, [
      { kind: "send_sms", purpose: "transactional", params: { body: expect.stringContaining("{{invoice.pay_link}}"), email_fallback: { body: expect.stringContaining("{{invoice.pay_link}}") } } },
      pay(2 * 1_440, [{ kind: "send_email", params: { body: expect.stringContaining("{{invoice.pay_link}}") } }, pay(4 * 1_440, [{ kind: "create_task" }, { type: "exit" }])]),
    ]),
    { type: "action", kind: "create_deal", params: { pipeline_key: "delivery", stage_key: "scheduled", value: "deal_balance" } }, // review I-3: the balance
  ]);
  // review I-2: roofing's Production starts at Deposit / ACV Check Collected
  const roofing = parseDefinition(pack("roofing").workflows!.deposit_on_won!.definition, "strict");
  if (!roofing.ok) throw new Error("roofing's deposit_on_won does not parse");
  expect(roofing.def.nodes.at(-1)).toMatchObject({ kind: "create_deal", params: { pipeline_key: "delivery", stage_key: "deposit_collected", value: "deal_balance" } });
  expect(JSON.stringify(t.definition)).not.toContain("deal_percent_bp");
  for (const key of ["consult", "law-firm", "credit-repair", "funding", "b2b"]) expect(pack(key).workflows!.deposit_on_won, key).toBeUndefined();
});

test("payment receipt: a thank-you email for the invoice when a payment comes in, with no amount", () => {
  const t = pack("hvac").workflows!.payment_receipt!;
  const parsed = parseDefinition(t.definition, "strict");
  if (!parsed.ok) throw new Error("payment_receipt does not parse");
  expect(publishErrors(parsed.def)).toEqual([]);
  expect(parsed.def.triggers.map((x) => x.kind)).toEqual(["payment.received"]);
  expect(parsed.def.nodes).toMatchObject([{ type: "action", kind: "send_email", purpose: "transactional", params: { subject: "Payment received for invoice {{invoice.number}}" } }]);
  expect(JSON.stringify(t.definition)).not.toMatch(/\$|amount|value/); // EN10: no amount for any client's customer
});

// Task 26 (CW-1.1): a job moved to Completed in Delivery gets a payment link for the deal's value by email, the deal moves to Invoiced,
// and a task follows when nothing is paid in 7 days.
test("payment link when a job is done: link for the deal value, an email with it, Invoiced, reminders on days 1 and 3, a task after 7 days", () => {
  const t = pack("job-estimate").workflows!.payment_link_on_complete!;
  const parsed = parseDefinition(t.definition, "strict");
  if (!parsed.ok) throw new Error("payment_link_on_complete does not parse");
  expect(publishErrors(parsed.def)).toEqual([]);
  expect(parsed.def.triggers.map((x) => [x.kind, x.params])).toEqual([["opportunity.stage_entered", { pipeline_key: "delivery", stage_key: "completed" }]]);
  expect(parsed.def.nodes).toMatchObject([
    { type: "action", kind: "payment.create_link", params: { amount: "deal_value" } },
    { type: "action", kind: "send_email", purpose: "transactional", params: { body: expect.stringContaining("{{invoice.pay_link}}") } },
    { type: "action", kind: "move_stage", params: { pipeline_key: "delivery", stage_key: "invoiced" } },
    // Task 100c (research 4.17): a text after a day and an email after 3 while it is unpaid, then the task at day 7
    {
      type: "wait",
      wait: {
        kind: "event", event: "payment.received", timeout_minutes: 1_440,
        on_timeout: [
          { kind: "send_sms", params: { body: expect.stringContaining("{{invoice.pay_link}}") } },
          { type: "wait", wait: { timeout_minutes: 2 * 1_440, on_timeout: [{ kind: "send_email" }, { type: "wait", wait: { timeout_minutes: 4 * 1_440, on_timeout: [{ kind: "create_task" }] } }] } },
        ],
      },
    },
  ]);
  const stages = pack("job-estimate").pipelines.find((p) => p.key === "delivery")!.stages.map((s) => s.key);
  expect(stages).toEqual(expect.arrayContaining(["completed", "invoiced"]));
  expect(t.needs).toEqual(expect.arrayContaining(["payment_provider", "email_provider"]));
});

// Review M2: a template that starts when a deal enters a stage, or moves a deal to one, names a stage its pack has (after the overlay's
// pipelines are merged onto its base's), so no installed template waits for a stage that can never be entered. Task 35 review I-2: a
// trigger's pipeline, and the stage a template makes a deal in, too.
test("every template's trigger stage, move-to stage and new-deal stage exist in its pack's pipelines", () => {
  let checked = 0;
  for (const p of packs) {
    const has = (pipeline: string, stage: string) => p.pipelines.some((x) => x.key === pipeline && x.stages.some((s) => s.key === stage));
    for (const [key, t] of templates(p)) {
      const def = t.definition as { triggers: { kind: string; params: { pipeline_key?: string; stage_key?: string } }[] };
      for (const trigger of def.triggers) {
        if (trigger.kind === "opportunity.stage_entered" && trigger.params.pipeline_key && !trigger.params.stage_key) {
          expect(p.pipelines.some((x) => x.key === trigger.params.pipeline_key), `${p.key}/${key} starts in ${trigger.params.pipeline_key}`).toBe(true);
          checked++;
        }
        if (trigger.kind !== "opportunity.stage_entered" || !trigger.params.stage_key) continue;
        expect(has(trigger.params.pipeline_key!, trigger.params.stage_key), `${p.key}/${key} starts at ${trigger.params.pipeline_key}/${trigger.params.stage_key}`).toBe(true);
        checked++;
      }
      const parsed = parseDefinition(t.definition, "strict");
      if (!parsed.ok) continue;
      for (const { node } of walkNodes(parsed.def)) {
        if (node.type !== "action" || (node.kind !== "move_stage" && node.kind !== "create_deal")) continue;
        const { pipeline_key, stage_key } = node.params as { pipeline_key?: string; stage_key?: string };
        if (!pipeline_key || !stage_key) continue; // a new deal with no stage goes to the client's first pipeline
        expect(has(pipeline_key, stage_key), `${p.key}/${key} ${node.kind === "move_stage" ? "moves to" : "makes a deal in"} ${pipeline_key}/${stage_key}`).toBe(true);
        checked++;
      }
    }
  }
  expect(checked).toBeGreaterThan(0);
});

// Review M2: roofing's delivery pipeline ends a job at its final inspection (it has no Completed stage), so its copy starts there.
test("roofing's payment link starts at its final inspection, every other job-estimate pack's at Completed", () => {
  const stageOf = (key: string) => (pack(key).workflows!.payment_link_on_complete!.definition as { triggers: { params: { stage_key?: string } }[] }).triggers[0]!.params.stage_key;
  expect(stageOf("roofing")).toBe("final_inspection");
  for (const key of ["job-estimate", "hvac", "plumbing"]) expect(stageOf(key), key).toBe("completed");
});

// Task 94b (spec §9.6): a partner's referral tells the team in the app and leaves a call-back task due in an hour. Installed off, as every
// template. The words name the partner, never the business owner (no contact data in an alert), and nothing is sent to the owner.
test("the funding pack's partner referral template alerts the team and leaves a task due now, and sends the owner nothing", () => {
  const t = pack("funding").workflows!.partner_referral_received!;
  expect(t.name).toBe("Partner referral received");
  const parsed = parseDefinition(t.definition, "strict");
  if (!parsed.ok) throw new Error("does not parse");
  expect(parsed.def.triggers.map((x) => x.kind)).toEqual(["referral.received"]);
  expect(parsed.def.settings.subject).toBe("contact"); // a claim's subject is the contact, a new referral's the deal: both reach the contact
  const steps = walkNodes(parsed.def).map(({ node }) => node);
  expect(steps.map((n) => (n.type === "action" ? [n.kind, n.params] : n.type))).toEqual([
    // Task 100c (research 4.24): by email and in the app, and the call due now (S1)
    ["internal_notice", { to: "assigned", channels: ["email", "in_app"], message: "{{event.partner}} sent a new referral. Call the business owner now: the first minutes matter most." }],
    ["create_task", { title: "Call the business owner {{event.partner}} referred", due_in_hours: 0 }],
  ]);
  expect(sendSteps(t.definition)).toEqual([]);
  expect(t.needs).toEqual([]);
});

// Task 36 (CW-1.3): the estimate follow-up sends the estimate's page after it is sent; it ends on an answer, its expiry, its withdrawal, a
// reply or a team reply. Task 100b (research 4.11): email on day 1, a text on day 2, a call on day 3, email on day 5, a text on day 7, a
// call on day 14, email on days 30 and 90, then a task for a person (two to five touches in the first month, S11 S12; a change of channel,
// S13). Funding: email and calls only (the funding offer policy: never by text). Roofing starts a day later (Task 100c).
test("the estimate follow-up's cadence by channel, email only for funding, ends on an answer, expiry, withdrawal or reply", () => {
  const cadence = (key: string) => {
    let at = 0;
    const out: string[] = [];
    for (const node of (pack(key).workflows!.estimate_follow_up!.definition as { nodes: unknown[] }).nodes as { type: string; kind?: string; wait?: { minutes: number }; params?: { body?: string } }[]) {
      if (node.type === "wait") at += node.wait!.minutes / 1440;
      else {
        out.push(`${at}:${node.kind}`);
        if (node.kind === "send_email" || node.kind === "send_sms") expect(node.params?.body).toContain("{{estimate.link}}");
      }
    }
    return out;
  };
  expect(cadence("hvac")).toEqual(["1:send_email", "2:send_sms", "3:create_task", "5:send_email", "7:send_sms", "14:create_task", "30:send_email", "90:send_email", "90:internal_notice"]);
  expect(cadence("funding")).toEqual(["1:send_email", "3:create_task", "5:send_email", "14:create_task", "30:send_email", "90:send_email", "90:internal_notice"]);
  // Task 100c (research 4.12): roofing starts a day later (financing, an adjuster), then the same mix of channels
  expect(cadence("roofing")).toEqual(["2:send_email", "3:send_sms", "5:create_task", "7:send_email", "14:send_sms", "15:create_task", "30:send_email", "90:send_email", "90:internal_notice"]);
  const def = pack("hvac").workflows!.estimate_follow_up!.definition as { triggers: { kind: string }[]; goals: { on: string }[]; settings: { stop_on_reply: boolean } };
  expect(def.triggers.map((t) => t.kind)).toEqual(["estimate.sent"]);
  expect(def.goals.map((g) => g.on)).toEqual(["estimate.accepted", "estimate.declined", "estimate.expired", "invoice.voided", "team.replied"]);
  expect(def.settings.stop_on_reply).toBe(true); // a reply ends it (the goals' fifth place goes to a team reply)
  for (const node of sendSteps(pack("hvac").workflows!.estimate_follow_up!.definition)) expect(JSON.stringify(node.params), node.id).toContain("{{business.address}}");
});

// Task R5c-3 (D22, C245): every appointment message of the Appointment reminders template names the booking's video link, so the
// confirmation and every reminder (text and email) carry it; a booking with none leaves the line out (placeholders.test.ts)
test("Appointment reminders: every text and email names {{appointment.video}}", async () => {
  const { readFileSync } = await import("node:fs");
  const template = JSON.parse(readFileSync("packs/shared/workflows.json", "utf8")).appointment_reminders.definition;
  const bodies: string[] = [];
  const walk = (nodes: Record<string, unknown>[]) => {
    for (const n of nodes) {
      const params = n.params as { body?: string; email_fallback?: { body?: string } } | undefined;
      if (n.type === "action" && (n.kind === "send_sms" || n.kind === "send_email")) bodies.push(params!.body!, ...(params!.email_fallback?.body ? [params!.email_fallback.body] : []));
      for (const b of (n.branches as { nodes: Record<string, unknown>[] }[] | undefined) ?? []) walk(b.nodes);
      walk((n.else as Record<string, unknown>[] | undefined) ?? []);
      walk(((n.wait as { on_timeout?: Record<string, unknown>[] } | undefined)?.on_timeout) ?? []);
    }
  };
  walk(template.nodes);
  expect(bodies.length).toBe(10);
  for (const body of bodies) expect(body, body).toContain("{{appointment.video}}");
});
