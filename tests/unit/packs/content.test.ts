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
  expect(keys).toEqual(["appointment", "b2b", "consult", "hvac", "job-estimate", "law-firm", "membership", "plumbing", "roofing", "visit"]);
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

  test("has 8 to 20 fields; dropdowns have options and other types have none", () => {
    expect(p.fields.length).toBeGreaterThanOrEqual(8);
    expect(p.fields.length).toBeLessThanOrEqual(20);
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
