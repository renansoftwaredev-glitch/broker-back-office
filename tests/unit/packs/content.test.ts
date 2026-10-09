import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { loadAllPacks } from "@/lib/packs/load";
import { estimateRestsOnAssumption, roiSchema } from "@/lib/packs/schema";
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
  expect(keys).toEqual(["ai-agency", "appointment", "b2b", "consult", "hvac", "job-estimate", "law-firm", "membership", "plumbing", "roofing", "visit"]);
});

test("each overlay keeps its base archetype", () => {
  const archetypes = Object.fromEntries(packs.map((p) => [p.key, p.archetype]));
  expect(archetypes).toMatchObject({ hvac: "job-estimate", plumbing: "job-estimate", roofing: "job-estimate", "law-firm": "consult" });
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
  // Spec §5 (owner-approved) adds 12 fields to b2b's 14 for ai-agency.
  test("has 8 to 20 fields; dropdowns have options and other types have none", () => {
    expect(p.fields.length).toBeGreaterThanOrEqual(8);
    expect(p.fields.length).toBeLessThanOrEqual(p.key === "ai-agency" ? 26 : 20);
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

test("the four industries an AI-agency deal can name all have an ROI block", () => {
  for (const name of ["HVAC", "Plumbing", "Roofing", "Law firm"]) expect(loadAllPacks().find((p) => p.name === name)?.roi, name).toBeDefined();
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
  expect(marked).toEqual({
    appointment: ["inbound_calls_per_month", "value_per_new_client", "appointments_per_month", "no_show_rate", "office_hours_saved_per_month"],
    b2b, "ai-agency": b2b, consult: ["inquiries_per_month", "value_per_client", "office_hours_saved_per_month"],
    "job-estimate": jobs, hvac: jobs, plumbing: jobs,
    membership: ["new_leads_per_month", "monthly_price", "office_hours_saved_per_month"],
    visit: ["calls_or_carts_per_month", "average_check"],
    roofing: ["average_roof_job_value", "office_hours_saved_per_month"],
    "law-firm": ["new_matter_calls_per_month", "fee_per_retained_client", "intake_hours_saved_per_month"],
  });
});

// Ledger PG5(b): a benchmark is a source only at research basis V. These two lists are pinned so that moving a figure between "source"
// and "assumption", or an estimate between shown and hidden by default, is a deliberate edit.
test("the inputs recorded as sources are the benchmarks read on the source's own page", () => {
  const jobs = ["leads_that_convert_when_answered"];
  const sourced = Object.fromEntries(packs.map((p) => [p.key, p.roi!.inputs.filter((i) => i.basis === "sourced").map((i) => i.key)]));
  expect(sourced).toEqual({
    appointment: [], b2b: [], "ai-agency": [], consult: [], "job-estimate": jobs, membership: [], visit: [],
    hvac: [...jobs, "value_of_a_recovered_job", "replacement_system_value"],
    plumbing: jobs,
    roofing: [], "law-firm": [],
  });
  // Every benchmark that is not a source says why in its note.
  for (const p of packs) for (const i of p.roi!.inputs) if (i.research_basis && i.basis !== "sourced") expect(i.note, `${p.key}.${i.key}`).toBeTruthy();
});

test("the estimates that rest on an assumption (hidden by default) are pinned per pack", () => {
  const rests = Object.fromEntries(packs.map((p) => [p.key, p.roi!.estimates.filter((e) => estimateRestsOnAssumption(e, p.roi!.inputs)).map((e) => e.key)]));
  expect(rests).toEqual({
    appointment: ["missed_calls_recovered"],
    b2b: ["show_rate_lift"], "ai-agency": ["show_rate_lift"], consult: [],
    "job-estimate": ["missed_calls_recovered", "membership_retention", "staff_hours_saved"],
    membership: ["faster_lead_response", "failed_payment_recovery", "churn_saves"],
    visit: ["catering_follow_up"],
    hvac: ["missed_calls_recovered", "unsold_estimate_follow_up", "membership_renewals", "staff_hours_saved"],
    plumbing: ["missed_calls_recovered", "large_ticket_follow_up", "membership_renewals", "staff_hours_saved"],
    roofing: ["speed_to_lead", "unsold_proposal_follow_up", "staff_hours_saved"],
    "law-firm": ["missed_calls_recovered", "faster_form_and_chat_response", "intake_hours_saved"],
  });
});

test("each pack's estimates are the ones in the plan, in order, with their section and module", () => {
  const list = (key: string) => pack(key).roi!.estimates.map((e) => `${e.key}:${e.section}:${e.module}`);
  const b2b = ["show_rate_lift:money:campaigns", "new_engagements:money:campaigns", "retention:money:campaigns", "hours_saved:time:ai_agents"];
  expect(list("appointment")).toEqual(["missed_calls_recovered:money:ai_agents", "no_show_savings:money:campaigns", "reactivation_revenue:money:campaigns", "staff_hours_saved:time:ai_agents"]);
  expect(list("b2b")).toEqual(b2b);
  expect(list("ai-agency")).toEqual(b2b);
  expect(list("consult")).toEqual(["missed_calls_recovered:money:ai_agents", "extra_closings:money:campaigns", "recurring_recapture:money:campaigns", "hours_saved:time:ai_agents"]);
  expect(list("job-estimate")).toEqual(["missed_calls_recovered:money:ai_agents", "estimate_follow_up:money:campaigns", "membership_retention:money:campaigns", "staff_hours_saved:time:ai_agents"]);
  expect(list("membership")).toEqual(["faster_lead_response:money:ai_agents", "failed_payment_recovery:money:billing", "churn_saves:money:campaigns", "win_back:money:campaigns", "staff_hours_saved:time:ai_agents"]);
  expect(list("visit")).toEqual(["recovered_calls_or_carts:money:ai_agents", "catering_follow_up:money:campaigns", "second_purchase:money:campaigns", "win_back:money:campaigns"]);
  expect(list("hvac")).toEqual(["missed_calls_recovered:money:ai_agents", "unsold_estimate_follow_up:money:campaigns", "membership_renewals:money:campaigns", "staff_hours_saved:time:ai_agents"]);
  expect(list("plumbing")).toEqual(["missed_calls_recovered:money:ai_agents", "large_ticket_follow_up:money:campaigns", "membership_renewals:money:campaigns", "staff_hours_saved:time:ai_agents"]);
  expect(list("roofing")).toEqual(["speed_to_lead:money:ai_agents", "unsold_proposal_follow_up:money:campaigns", "staff_hours_saved:time:ai_agents"]);
  expect(list("law-firm")).toEqual(["missed_calls_recovered:money:ai_agents", "faster_form_and_chat_response:money:inbox", "intake_hours_saved:time:ai_agents"]);
  // The dropped value metric (visit's customer lifetime value) is not an estimate or an input.
  expect(pack("visit").roi!.estimates.some((e) => e.key === "customer_lifetime_value")).toBe(false);
  expect(pack("visit").roi!.inputs.some((i) => ["visits_per_year", "expected_active_years", "gross_margin"].includes(i.key))).toBe(false);
});

test("the unit of each pack is a money input with the plan's label", () => {
  expect(Object.fromEntries(packs.map((p) => [p.key, `${p.roi!.unit.input} / ${p.roi!.unit.label}`]))).toEqual({
    appointment: "value_per_new_client / new client", b2b: "deal_value / deal", "ai-agency": "deal_value / deal", consult: "value_per_client / client",
    "job-estimate": "value_of_a_recovered_job / job", membership: "monthly_price / membership month", visit: "average_check / visit",
    hvac: "value_of_a_recovered_job / job", plumbing: "value_of_a_recovered_job / job", roofing: "average_roof_job_value / roof job",
    "law-firm": "fee_per_retained_client / retained client",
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
  expect(why("consult")).toEqual(["missed_calls_recovered:assumption", "extra_closings:assumption", "recurring_recapture:assumption", "hours_saved:assumption"]);
  expect(why("job-estimate")).toEqual(["missed_calls_recovered:V:V", "estimate_follow_up:assumption", "membership_retention:V:V", "staff_hours_saved:assumption"]);
  expect(why("membership")).toEqual(["faster_lead_response:V:V", "failed_payment_recovery:assumption:unverified", "churn_saves:assumption:3P", "win_back:assumption", "staff_hours_saved:assumption"]);
  expect(why("visit")).toEqual(["recovered_calls_or_carts:assumption", "catering_follow_up:assumption:3P", "second_purchase:assumption:S", "win_back:assumption"]);
  expect(why("hvac")).toEqual(["missed_calls_recovered:V:V", "unsold_estimate_follow_up:V:V", "membership_renewals:V:V", "staff_hours_saved:assumption"]);
  expect(why("plumbing")).toEqual(["missed_calls_recovered:assumption:3P", "large_ticket_follow_up:assumption", "membership_renewals:assumption", "staff_hours_saved:assumption"]);
  expect(why("roofing")).toEqual(["speed_to_lead:assumption:unverified", "unsold_proposal_follow_up:assumption:3P", "staff_hours_saved:assumption"]);
  expect(why("law-firm")).toEqual(["missed_calls_recovered:assumption:3P", "faster_form_and_chat_response:V:V", "intake_hours_saved:V:V"]);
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
    why: "52% of home-services callers reach a person",
    why_source: "Invoca 2026 (vendor)",
    why_basis: "V",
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
