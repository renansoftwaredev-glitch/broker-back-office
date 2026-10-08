import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { loadAllPacks } from "@/lib/packs/load";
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

  test("has pipelines, tags, flags and the four extension blocks", () => {
    expect(p.pipelines.length).toBeGreaterThan(0);
    expect(p.tags.length).toBeGreaterThan(0);
    expect(p.compliance_flags.length).toBeGreaterThan(0);
    for (const name of [...p.tags, ...p.compliance_flags]) expect(name).toMatch(/^[a-z0-9_]+$/);
    expect(Object.keys(p.extensions)).toEqual(expect.arrayContaining(["ai_scripts", "kpis", "roi_inputs", "modules"]));
  });
});

describe.each(packs.map((p) => [p.key, p] as const))("pack %s roi_inputs", (_key, p) => {
  const roi = p.extensions.roi_inputs as { inputs: Record<string, unknown>[]; formulas: string[] };

  test("every input has the same shape and a source", () => {
    expect(roi.inputs.length).toBeGreaterThan(0);
    for (const input of roi.inputs) {
      expect(Object.keys(input).sort(), String(input.name)).toEqual(["base", "conservative", "name", "source"]);
      expect(input.name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(typeof input.source === "string" && input.source.length > 0, `${input.name} source`).toBe(true);
      for (const v of [input.conservative, input.base]) expect(v === null || typeof v === "number", `${input.name} value`).toBe(true);
    }
    const names = roi.inputs.map((i) => i.name);
    expect(new Set(names).size).toBe(names.length);
  });

  test("every variable used in a formula has an input row", () => {
    const names = new Set(roi.inputs.map((i) => i.name));
    expect(roi.formulas.length).toBeGreaterThan(0);
    for (const formula of roi.formulas) {
      const [driver, expression, ...rest] = formula.split(" = ");
      expect(rest, formula).toEqual([]);
      expect(driver, formula).toMatch(/^[a-z][a-z0-9_]*$/);
      const variables = expression?.match(/[a-z][a-z0-9_]*/g) ?? [];
      expect(variables.length, formula).toBeGreaterThan(0);
      for (const v of variables) expect(names.has(v), `${formula}: no input "${v}"`).toBe(true);
    }
  });
});

// docs/offers/starter/FACT-CHECK.md: figures that the research copied wrongly and that must not return to the pack JSON.
describe("fact-check corrections", () => {
  const files = ["base", "overlays"].flatMap((dir) =>
    readdirSync(join("packs", dir)).filter((f) => f.endsWith(".json")).map((f) => [`${dir}/${f}`, readFileSync(join("packs", dir, f), "utf8")] as const),
  );

  test.each(["51%", "86%", "52,000", "$25–$300", "$25-$300"])("no pack JSON contains %s", (banned) => {
    for (const [name, text] of files) expect(text, name).not.toContain(banned);
  });

  const input = (key: string, name: string) =>
    (pack(key).extensions.roi_inputs as { inputs: { name: string; conservative: number | null; base: number | null; source: string }[] }).inputs.find((i) => i.name === name)!;

  test("missed-caller loss is the 0.50 assumption and the plumbing ticket is the sourced $341", () => {
    for (const key of ["job-estimate", "hvac", "plumbing"]) {
      const loss = input(key, "unanswered_callers_who_go_elsewhere");
      expect([loss.conservative, loss.base], key).toEqual([0.5, 0.5]);
      expect(loss.source, key).toMatch(/^assumption/);
    }
    expect(input("plumbing", "value_of_a_recovered_job").base).toBe(341);
  });

  // docs/research/pain-points/dental.md: the "85% never call back" figure has no traceable origin.
  test("appointment: missed callers who do not call back are the 0.50 assumption, not the vendor figure", () => {
    const loss = input("appointment", "share_of_missed_callers_who_do_not_call_back");
    expect([loss.conservative, loss.base]).toEqual([0.5, 0.5]);
    expect(loss.source).toMatch(/^assumption/);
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
