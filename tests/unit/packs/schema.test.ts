import { describe, expect, test } from "vitest";
import { estimateRestsOnAssumption, isInternalPack, overlaySchema, packSchema, roiSchema } from "@/lib/packs/schema";
import { segmentFilterSchema } from "@/lib/segments/schema";

const stage = (key: string, kind: "open" | "won" | "lost") => ({ key, name: key, kind });
const pipeline = (key = "main", stages = [stage("new", "open"), stage("won", "won"), stage("lost", "lost")]) => ({
  key,
  name: key,
  stages,
});
const field = (key: string) => ({ object: "contact", key, label: key, type: "text", required: false });
const pack = (over: Record<string, unknown> = {}) => ({
  key: "job-estimate",
  version: 1,
  name: "Job estimate",
  archetype: "job-estimate",
  pipelines: [pipeline()],
  fields: [field("address")],
  tags: ["lead"],
  segments: [],
  compliance_flags: [],
  extensions: {},
  ...over,
});

describe("packSchema", () => {
  test("accepts a valid pack", () => {
    expect(packSchema.safeParse(pack()).success).toBe(true);
  });

  test("pipeline without a won stage fails validation", () => {
    const bad = pack({ pipelines: [pipeline("main", [stage("new", "open"), stage("lost", "lost")])] });
    expect(packSchema.safeParse(bad).success).toBe(false);
  });

  test.each([
    ["no open stage", [stage("won", "won"), stage("lost", "lost")]],
    ["no lost stage", [stage("new", "open"), stage("won", "won")]],
    ["two won stages", [stage("new", "open"), stage("w1", "won"), stage("w2", "won"), stage("lost", "lost")]],
    ["duplicate stage keys", [stage("new", "open"), stage("new", "open"), stage("won", "won"), stage("lost", "lost")]],
  ])("pipeline with %s fails", (_name, stages) => {
    expect(packSchema.safeParse(pack({ pipelines: [pipeline("main", stages)] })).success).toBe(false);
  });

  test("accepts several open and lost stages", () => {
    const stages = [stage("a", "open"), stage("b", "open"), stage("won", "won"), stage("l1", "lost"), stage("l2", "lost")];
    expect(packSchema.safeParse(pack({ pipelines: [pipeline("main", stages)] })).success).toBe(true);
  });

  test("duplicate keys are rejected in pipelines, fields and segments", () => {
    const seg = { key: "s", name: "S", filter: { all: [] } };
    expect(packSchema.safeParse(pack({ pipelines: [pipeline(), pipeline()] })).success).toBe(false);
    expect(packSchema.safeParse(pack({ fields: [field("a"), field("a")] })).success).toBe(false);
    expect(packSchema.safeParse(pack({ segments: [seg, seg] })).success).toBe(false);
  });

  test("keys: pack key allows '-', others do not; no uppercase or spaces", () => {
    expect(packSchema.safeParse(pack({ key: "hvac-pro_2" })).success).toBe(true);
    expect(packSchema.safeParse(pack({ key: "HVAC" })).success).toBe(false);
    expect(packSchema.safeParse(pack({ fields: [field("system-age")] })).success).toBe(false);
    expect(packSchema.safeParse(pack({ fields: [field("System")] })).success).toBe(false);
    expect(packSchema.safeParse(pack({ pipelines: [pipeline("my pipe")] })).success).toBe(false);
  });

  test("rejects bad version, archetype, field object and unknown properties", () => {
    expect(packSchema.safeParse(pack({ version: 0 })).success).toBe(false);
    expect(packSchema.safeParse(pack({ version: 1.5 })).success).toBe(false);
    expect(packSchema.safeParse(pack({ archetype: "retail" })).success).toBe(false);
    expect(packSchema.safeParse(pack({ fields: [{ ...field("a"), object: "deal" }] })).success).toBe(false);
    expect(packSchema.safeParse(pack({ compliance_flag: [] })).success).toBe(false);
  });

  test("accepts every archetype and field options", () => {
    for (const archetype of ["appointment", "membership", "job-estimate", "consult", "visit", "b2b"]) {
      expect(packSchema.safeParse(pack({ archetype })).success).toBe(true);
    }
    const dd = { ...field("tier"), type: "dropdown", options: ["a", "b"] };
    expect(packSchema.safeParse(pack({ fields: [dd] })).success).toBe(true);
  });

  test("requires every list", () => {
    const noTags: Record<string, unknown> = pack();
    delete noTags.tags;
    expect(packSchema.safeParse(noTags).success).toBe(false);
  });

  test("rejects an invalid segment filter inside a pack", () => {
    const seg = { key: "s", name: "S", filter: { all: [{ field: "password", op: "eq", value: "x" }] } };
    expect(packSchema.safeParse(pack({ segments: [seg] })).success).toBe(false);
  });

  describe("segments using custom fields", () => {
    const segOn = (field: string) => ({ key: "s", name: "S", filter: { all: [{ field, op: "not_empty" }] } });

    test("accepts custom.<key> when the pack defines that contact field", () => {
      expect(packSchema.safeParse(pack({ segments: [segOn("custom.address")] })).success).toBe(true);
    });

    test("rejects custom.<key> when the pack defines no field with that key", () => {
      const r = packSchema.safeParse(pack({ segments: [segOn("custom.missing")] }));
      expect(r.success).toBe(false);
      expect(JSON.stringify(r.error?.issues)).toContain("missing");
    });

    test("rejects custom.<key> when the field belongs to another object (segments filter contacts)", () => {
      const opp = { ...field("deal_size"), object: "opportunity" };
      expect(packSchema.safeParse(pack({ fields: [opp], segments: [segOn("custom.deal_size")] })).success).toBe(false);
    });
  });

  describe("checklists", () => {
    const item = (title = "Call", due_in_days = 0) => ({ title, due_in_days });
    test("a pack with a checklist on one of its stages is valid", () =>
      expect(packSchema.safeParse(pack({ checklists: { main: { new: [item(), item("Email", 2)] } } })).success).toBe(true));
    test("a checklist must name a pipeline and stage of the pack", () => {
      expect(packSchema.safeParse(pack({ checklists: { other: { new: [item()] } } })).success).toBe(false);
      expect(packSchema.safeParse(pack({ checklists: { main: { nope: [item()] } } })).success).toBe(false);
    });
    test("the issue names the stage and points at it", () => {
      const r = packSchema.safeParse(pack({ checklists: { main: { nope: [item()] } } }));
      expect(r.error?.issues.map((i) => [i.message, i.path])).toEqual([['checklist "main/nope" names no stage of this pack', ["checklists", "main", "nope"]]]);
    });
    test.each([
      ["empty title", [item("")]],
      ["blank title", [item("  ")]],
      ["a title over 200 characters", [item("x".repeat(201))]],
      ["negative days", [item("x", -1)]],
      ["fractional days", [item("x", 1.5)]],
      ["over a year", [item("x", 366)]],
      ["an extra key", [{ ...item(), owner: "me" }]],
      ["an empty list", []],
      ["31 items", Array.from({ length: 31 }, () => item())],
    ])("checklist with %s fails", (_n, list) => expect(packSchema.safeParse(pack({ checklists: { main: { new: list } } })).success).toBe(false));
    test("the limits themselves are valid", () => {
      const edge = Array.from({ length: 30 }, () => item("x".repeat(200), 365));
      expect(packSchema.safeParse(pack({ checklists: { main: { new: edge } } })).success).toBe(true);
    });
  });
});

describe("overlaySchema", () => {
  const overlay = (over: Record<string, unknown> = {}) => ({ key: "hvac", version: 1, name: "HVAC", base: "job-estimate", ...over });

  test("lists are optional but identity is required", () => {
    expect(overlaySchema.safeParse(overlay()).success).toBe(true);
    expect(overlaySchema.safeParse(overlay({ fields: [field("system_age")], tags: ["x"] })).success).toBe(true);
    const noBase: Record<string, unknown> = overlay();
    delete noBase.base;
    expect(overlaySchema.safeParse(noBase).success).toBe(false);
    expect(overlaySchema.safeParse(overlay({ version: 0 })).success).toBe(false);
  });

  test("rejects an archetype and duplicate keys within the overlay", () => {
    expect(overlaySchema.safeParse(overlay({ archetype: "visit" })).success).toBe(false);
    expect(overlaySchema.safeParse(overlay({ fields: [field("a"), field("a")] })).success).toBe(false);
  });

  test("validates overlay pipelines", () => {
    const bad = pipeline("main", [stage("new", "open"), stage("lost", "lost")]);
    expect(overlaySchema.safeParse(overlay({ pipelines: [bad] })).success).toBe(false);
  });

  test("accepts an overlay checklist", () => {
    expect(overlaySchema.safeParse(overlay({ checklists: { main: { new: [{ title: "Call", due_in_days: 0 }] } } })).success).toBe(true);
    expect(overlaySchema.safeParse(overlay({ checklists: { main: { new: [] } } })).success).toBe(false);
  });

  // FR33: a pack only for Trifecta's own businesses
  test("internal is an optional true or false, on an overlay and on a pack", () => {
    expect(overlaySchema.parse(overlay({ internal: true })).internal).toBe(true);
    expect(overlaySchema.parse(overlay({ internal: false })).internal).toBe(false);
    expect(overlaySchema.parse(overlay()).internal).toBeUndefined();
    expect(overlaySchema.safeParse(overlay({ internal: "yes" })).success).toBe(false);
    expect(packSchema.parse(pack({ internal: true })).internal).toBe(true);
    expect(packSchema.safeParse(pack({ internal: 1 })).success).toBe(false);
  });

  test("isInternalPack trusts only internal: true in a stored definition", () => {
    expect(isInternalPack({ internal: true })).toBe(true);
    for (const internal of [false, "true", 1, null, undefined]) expect(isInternalPack({ internal }), String(internal)).toBe(false);
    for (const definition of [{}, null, undefined, "internal"]) expect(isInternalPack(definition), String(definition)).toBe(false);
  });
});

// Engine Task 17: the pack schema checks a template's shape only; the strict parse and publish checks run in loadAllPacks (merge.test.ts),
// so a stored pack stays readable on the Packs pages whatever rule the engine adds later.
describe("workflow templates", () => {
  const definition = (over: Record<string, unknown> = {}) => ({
    schema: 1,
    triggers: [{ id: "t_lead01", kind: "lead.received", params: {} }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: true, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_tag001", type: "action", kind: "add_tag", params: { tag: "web_lead" } }],
    ...over,
  });
  const template = (over: Record<string, unknown> = {}) => ({ name: "Speed to lead", definition: definition(over) });
  const issues = (workflows: unknown) => {
    const result = packSchema.safeParse(pack({ workflows }));
    return result.success ? [] : result.error.issues.map((i) => ({ path: i.path, message: i.message }));
  };

  test("a pack and an overlay may carry templates by key", () => {
    expect(packSchema.parse(pack({ workflows: { speed_to_lead: template() } })).workflows?.speed_to_lead?.name).toBe("Speed to lead");
    expect(overlaySchema.safeParse({ key: "hvac", version: 1, name: "HVAC", base: "job-estimate", workflows: { speed_to_lead: template() } }).success).toBe(true);
    expect("workflows" in packSchema.parse(pack())).toBe(false);
  });

  test("a stored template whose definition no longer passes today's checks still reads, so its pack page stays readable", () => {
    const later = { id: "n_mail01", type: "action", kind: "send_email", params: { subject: "Hi", body: "Hi {{owner.name}}" } };
    expect(issues({ speed_to_lead: template({ triggers: [{ id: "t_lead01", kind: "lead.retired", params: {} }] }) })).toEqual([]);
    expect(issues({ speed_to_lead: template({ nodes: [later] }) })).toEqual([]);
    expect(issues({ speed_to_lead: { ...template(), needs: ["webhooks", "email_provider"] } })).toEqual([]);
    expect(issues({ speed_to_lead: { ...template(), needs: ["Email provider"] } }).length).toBeGreaterThan(0);
  });

  test("a template key is one the workflows table accepts, and a name fits it", () => {
    for (const key of ["Speed", "1st", "speed-to-lead", "a".repeat(41)]) expect(issues({ [key]: template() }).length, key).toBeGreaterThan(0);
    expect(issues({ ["a".repeat(40)]: template() })).toEqual([]);
    expect(issues({ speed_to_lead: { name: "x".repeat(121), definition: definition() } }).length).toBeGreaterThan(0);
    expect(issues({ speed_to_lead: { ...template(), extra: 1 } }).length).toBeGreaterThan(0);
  });
});

describe("segmentFilterSchema", () => {
  test("segment filter rejects unknown field", () => {
    expect(segmentFilterSchema.safeParse({ all: [{ field: "password", op: "eq", value: "x" }] }).success).toBe(false);
  });

  test.each(["email", "phone", "source", "tags", "created_at", "custom.system_age", "custom.a1"])("accepts field %s", (f) => {
    expect(segmentFilterSchema.safeParse({ all: [{ field: f, op: "eq", value: "x" }] }).success).toBe(true);
  });

  test.each(["email2", "x.custom.a", "custom.", "custom.Foo", "custom.a-b", "Email", "custom"])("rejects field %s", (f) => {
    expect(segmentFilterSchema.safeParse({ all: [{ field: f, op: "eq", value: "x" }] }).success).toBe(false);
  });

  const ok = (condition: Record<string, unknown>) => segmentFilterSchema.safeParse({ all: [condition] }).success;

  test.each(["eq", "neq", "gte", "lte"])("op %s needs a value", (op) => {
    expect(ok({ field: "email", op })).toBe(false);
    expect(ok({ field: "email", op, value: "x" })).toBe(true);
  });

  test.each(["is_empty", "not_empty"])("op %s needs no value", (op) => {
    expect(ok({ field: "email", op })).toBe(true);
  });

  test("contains needs a value and is only valid for tags", () => {
    expect(ok({ field: "tags", op: "contains", value: "vip" })).toBe(true);
    expect(ok({ field: "tags", op: "contains" })).toBe(false);
    for (const field of ["email", "phone", "source", "created_at", "custom.notes"]) {
      expect(ok({ field, op: "contains", value: "x" })).toBe(false);
    }
  });

  test.each(["older_than_days", "newer_than_days"])("%s needs a positive integer", (op) => {
    for (const value of [1, 30, 365]) expect(ok({ field: "created_at", op, value })).toBe(true);
    for (const value of [0, -5, 1.5, "30", true, undefined]) expect(ok({ field: "created_at", op, value })).toBe(false);
  });

  test("rejects unknown op, missing all, and non-array all", () => {
    expect(segmentFilterSchema.safeParse({ all: [{ field: "email", op: "regex", value: "x" }] }).success).toBe(false);
    expect(segmentFilterSchema.safeParse({}).success).toBe(false);
    expect(segmentFilterSchema.safeParse({ all: "x" }).success).toBe(false);
  });

  test("accepts string, number and boolean values", () => {
    for (const value of ["x", 30, true]) {
      expect(segmentFilterSchema.safeParse({ all: [{ field: "created_at", op: "eq", value }] }).success).toBe(true);
    }
  });
});

// The ROI block. The sourced input carries its link and a research basis of V (PG5(b)); anything weaker is an assumption with a note.
const inputs = [
  { key: "c", label: "Calls", unit: "count", conservative: 400, base: 400, basis: "assumption", source: "assumption" },
  { key: "m", label: "Missed", unit: "share", conservative: 0.14, base: 0.48, basis: "sourced", source: "CallRail / Invoca", url: "https://www.callrail.com/blog/callrail-releases-benchmark-report", research_basis: "V" },
  { key: "v", label: "Job value", unit: "money", conservative: null, base: null, basis: "business", source: "set per client" },
  { key: "h", label: "Hours", unit: "hours", conservative: 20, base: 40, basis: "assumption", source: "assumption" },
  { key: "cost_per_hour", label: "Hourly wage", unit: "money", conservative: 20, base: 25, basis: "assumption", source: "assumption" },
];
const calls = { key: "calls", section: "money", period: "month", module: "ai_agents", need: "Calls", why: "52% reach a person", why_source: "Invoca 2026 (vendor)", why_url: "https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026", why_basis: "V", why_research_basis: "V", formula: "c * m * v" };
const hours = { key: "hours", section: "time", period: "month", module: "ai_agents", need: "Hours", why: "Ours", why_source: "Assumption", why_basis: "assumption", formula: "h" };
const kemtai = { ...hours, key: "kemtai", section: "money", why_source: "Kemtai (vendor)", why_research_basis: "unverified" };
const without = <T extends object>(o: T, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
const roi = (over: object = {}) => ({ unit: { input: "v", label: "job" }, inputs, estimates: [calls, hours], ...over });
const swap = (key: string, over: object) => inputs.map((i) => (i.key === key ? { ...i, ...over } : i));

describe("roiSchema", () => {
  test("a pack with a valid ROI block is valid", () => expect(packSchema.safeParse(pack({ roi: roi() })).success).toBe(true));
  test("an overlay may carry an ROI block", () =>
    expect(overlaySchema.safeParse({ key: "hvac", version: 1, name: "HVAC", base: "job-estimate", roi: roi() }).success).toBe(true));

  test.each([
    ["a formula naming an undeclared input", { estimates: [{ ...calls, formula: "c * x" }, hours] }],
    ["a formula that does not parse", { estimates: [{ ...calls, formula: "c ** m" }, hours] }],
    ["an unknown module", { estimates: [{ ...calls, module: "telepathy" }, hours] }],
    ["a sourced input without a source", { inputs: swap("m", { source: "" }) }],
    ["a unit that is not a money input", { unit: { input: "c", label: "call" } }],
    ["a business figure with benchmark values", { inputs: swap("v", { conservative: 250, base: 350 }) }],
    ["a benchmark without values", { inputs: swap("m", { base: null }) }],
    ["a share above 1", { inputs: swap("m", { base: 48 }) }],
    ["a one-time time estimate", { estimates: [calls, { ...hours, period: "one_time" }] }],
    ["a time estimate without cost_per_hour", { inputs: inputs.filter((i) => i.key !== "cost_per_hour") }],
    ["a what-if flag that is not true", { inputs: swap("c", { what_if: false }) }],
    ["a duplicate input key", { inputs: [...inputs, inputs[0]] }],
    ["a link that is not https", { inputs: swap("m", { url: "http://www.callrail.com/blog" }) }],
    ["a link ending in a semicolon", { inputs: swap("m", { url: "https://www.callrail.com/blog;" }) }],
    // PG5(b): a source is research basis V with a link; anything weaker is an assumption with a note.
    ["a sourced input without a link", { inputs: swap("m", { url: undefined }) }],
    ["a sourced input without a research basis", { inputs: swap("m", { research_basis: undefined }) }],
    ["a sourced input whose research basis is not V", { inputs: swap("m", { research_basis: "3P", note: "a secondary reading" }) }],
    ["a weaker research basis without a note", { inputs: swap("m", { basis: "assumption", research_basis: "3P" }) }],
    // A link is shown as a source, so it sits only on a source or on a benchmark recorded with a research basis and a note.
    ["a link on an assumption with no research basis", { inputs: swap("c", { url: "https://example.com/benchmark" }) }],
    ["a link on the prospect's own figure", { inputs: swap("v", { url: "https://example.com/benchmark" }) }],
    ["a link on a benchmark with a research basis but no note", { inputs: swap("c", { url: "https://example.com/benchmark", research_basis: "3P" }) }],
    ["a conservative value above the base", { inputs: swap("c", { conservative: 500, base: 400 }) }],
    ["a negative money figure", { inputs: swap("cost_per_hour", { conservative: -1 }) }],
    ["a negative count", { inputs: swap("c", { conservative: -1 }) }],
    ["negative hours", { inputs: swap("h", { conservative: -1 }) }],
    ["a negative share", { inputs: swap("m", { conservative: -0.1 }) }],
    ["an extra key on an input", { inputs: swap("c", { colour: "red" }) }],
    ["an extra key on an estimate", { estimates: [{ ...calls, colour: "red" }, hours] }],
    ["an extra key on the unit", { unit: { input: "v", label: "job", colour: "red" } }],
    ["an extra key on the block", { colour: "red" }],
    ["a duplicate estimate key", { estimates: [calls, calls, hours] }],
    // A time formula names an input; the builder applies the wage itself (PG3).
    ["a time formula that is a constant", { estimates: [calls, { ...hours, formula: "10" }] }],
    ["a money formula that names the wage", { estimates: [{ ...calls, formula: "c * cost_per_hour" }, hours] }],
    ["a time formula that is the wage", { estimates: [calls, { ...hours, formula: "cost_per_hour" }] }],
    ["the wage as a what-if input", { inputs: swap("cost_per_hour", { what_if: true }) }],
    // The evidence behind an estimate's "why": only a V source is shown as a citation.
    ["an estimate without why_basis", { estimates: [without(calls, "why_basis"), hours] }],
    ["an unknown why_basis", { estimates: [{ ...calls, why_basis: "maybe" }, hours] }],
    ["V evidence without a link", { estimates: [without(calls, "why_url"), hours] }],
    ["V evidence whose research basis is not V", { estimates: [{ ...calls, why_research_basis: "3P" }, hours] }],
    ["V evidence from 'Assumption'", { estimates: [{ ...calls, why_source: "Assumption" }, hours] }],
    ["assumption evidence that names a source but records no research basis", { estimates: [calls, { ...kemtai, why_research_basis: undefined }] }],
    ["assumption evidence with a research basis of V", { estimates: [calls, { ...kemtai, why_research_basis: "V" }] }],
    ["assumption evidence that carries a link", { estimates: [calls, { ...kemtai, why_url: "https://example.com/vendor" }] }],
    ["a link on a benchmark whose note is only spaces", { inputs: swap("c", { url: "https://example.com/benchmark", research_basis: "3P", note: "   " }) }],
    ["a link, research basis and note on the prospect's own figure", { inputs: swap("v", { url: "https://example.com/benchmark", research_basis: "3P", note: "A reading" }) }],
  ])("an ROI block with %s fails", (_n, over) => expect(packSchema.safeParse(pack({ roi: roi(over) })).success).toBe(false));

  test("a link on a benchmark recorded with a research basis and a note is valid", () => {
    const linked = swap("c", { url: "https://example.com/benchmark", research_basis: "3P", note: "A secondary reading" });
    expect(roiSchema.safeParse(roi({ inputs: linked })).success).toBe(true);
  });

  // FC23: business evidence is the prospect's own figure, so the proposal shows it as "Your figure" and never cites it.
  test("why_basis business needs 'Your figure', no link and business inputs only", () => {
    const yours = { key: "yours", section: "money", period: "month", module: "campaigns", need: "Yours", why: "Set from your own split", why_source: "Your figure", why_basis: "business", formula: "v * 2" };
    const messages = (e: object) => roiSchema.safeParse(roi({ estimates: [calls, e] })).error?.issues.map((i) => i.message);
    expect(messages(yours)).toBeUndefined();
    expect(messages({ ...yours, formula: "c * v" })).toEqual(['estimate "yours": business evidence rests only on the prospect\'s figures']); // c is our assumption
    expect(messages({ ...yours, formula: "m * v" })).toEqual(['estimate "yours": business evidence rests only on the prospect\'s figures']); // m is a source, not theirs
    expect(messages({ ...yours, formula: "1000" })).toEqual(['estimate "yours": business evidence rests only on the prospect\'s figures']); // a constant is nobody's figure
    expect(messages({ ...yours, formula: "v *" })?.[0]).toMatch(/^estimate "yours" has a formula that does not parse: /); // one message, not two
    expect(messages({ ...yours, why_source: "Assumption" })).toEqual(['estimate "yours": business evidence reads "Your figure"']);
    expect(messages({ ...yours, why_url: "https://example.com/x" })).toEqual(['estimate "yours": only V evidence carries a link']);
    expect(messages({ ...yours, why_research_basis: "V" })).toEqual(['estimate "yours": business evidence has no research basis']);
    expect(messages({ ...yours, why_research_basis: "3P" })).toEqual(['estimate "yours": business evidence has no research basis']);
  });

  // FC24: the builder labels a one-name time formula by that input and leaves anything else computed, so h * 2 is valid.
  test("a time estimate may multiply inputs and a constant, but never names cost_per_hour", () => {
    const messages = (formula: string) => roiSchema.safeParse(roi({ estimates: [calls, { ...hours, formula }] })).error?.issues.map((i) => i.message);
    expect(messages("h * 2")).toBeUndefined();
    expect(messages("c * h / 60")).toBeUndefined();
    expect(messages("10")).toEqual(['estimate "hours": a time estimate\'s formula names at least one input']);
    expect(messages("h * cost_per_hour")).toEqual(['estimate "hours": no formula names cost_per_hour; the builder applies the wage to the hours']);
  });

  // The public what-if moves a time figure only when the formula is that one input, so a combined time formula has no what-if input.
  test("a time formula built from more than one name has no what-if input", () => {
    const messages = (formula: string, whatIf: string) => roiSchema.safeParse(roi({ inputs: swap(whatIf, { what_if: true }), estimates: [calls, { ...hours, formula }] })).error?.issues.map((i) => i.message);
    expect(messages("h", "h")).toBeUndefined(); // one input name: the slider moves it
    expect(messages("c * h", "v")).toBeUndefined(); // the what-if input is not in the formula
    expect(messages("h * 2", "h")).toEqual(['estimate "hours": a time formula built from more than one name has no what-if input']);
    expect(messages("c * h", "c")).toEqual(['estimate "hours": a time formula built from more than one name has no what-if input']);
  });

  test("assumption evidence that names a source is valid with its research basis", () => {
    expect(roiSchema.safeParse(roi({ estimates: [calls, kemtai] })).success).toBe(true);
  });

  test("a conservative value equal to the base, and a share of exactly 0 or 1, are valid", () => {
    expect(roiSchema.safeParse(roi({ inputs: swap("m", { conservative: 0, base: 1 }) })).success).toBe(true);
  });

  test("a benchmark that is not V is valid as an assumption with a note", () => {
    const weak = swap("m", { basis: "assumption", research_basis: "3P", note: "A secondary reading of the vendor's data; not verified" });
    expect(roiSchema.safeParse(roi({ inputs: weak })).success).toBe(true);
  });

  test("each problem has its own message", () => {
    const messages = (over: object) => roiSchema.safeParse(roi(over)).error?.issues.map((i) => i.message);
    expect(messages({ estimates: [{ ...calls, formula: "c * x" }, hours] })).toEqual(['estimate "calls" names "x", which is not an input of this pack']);
    expect(messages({ estimates: [{ ...calls, formula: "c ** m" }, hours] })?.[0]).toMatch(/^estimate "calls" has a formula that does not parse: /);
    expect(messages({ inputs: swap("m", { source: "" }) })).toEqual(['input "m" is sourced but has no source']);
    expect(messages({ unit: { input: "c", label: "call" } })).toEqual(['unit "c" must be a money input of this pack']);
    expect(messages({ inputs: swap("v", { conservative: 250, base: 350 }) })).toEqual(['input "v": a business figure has no benchmark values']);
    expect(messages({ inputs: swap("m", { base: null }) })).toEqual(['input "m" needs conservative and base values']);
    expect(messages({ inputs: swap("m", { base: 48 }) })).toEqual(['input "m": a share is between 0 and 1']);
    expect(messages({ estimates: [calls, { ...hours, period: "one_time" }] })).toEqual(['estimate "hours": a time estimate is monthly']);
    expect(messages({ inputs: inputs.filter((i) => i.key !== "cost_per_hour") })).toEqual(["a time estimate needs the money input cost_per_hour"]);
    expect(messages({ inputs: swap("m", { research_basis: "3P", note: "n" }) })).toEqual(['input "m" is sourced, so its research basis must be V']);
    expect(messages({ inputs: swap("m", { url: undefined }) })).toEqual(['input "m" is sourced but has no link']);
    expect(messages({ inputs: swap("m", { basis: "assumption", research_basis: "3P" }) })).toEqual(['input "m" has research basis 3P, so it needs a note saying why it is not a source']);
    expect(messages({ inputs: swap("c", { url: "https://example.com/x" }) })).toEqual(['input "c" has a link but is neither a source nor a benchmark recorded with a research basis and a note']);
    expect(messages({ inputs: swap("c", { conservative: 500, base: 400 }) })).toEqual(['input "c": the conservative value is above the base']);
    expect(messages({ inputs: swap("c", { conservative: -1 }) })).toEqual(['input "c": a count is not negative']);
    expect(messages({ estimates: [without(calls, "why_url"), hours] })).toEqual(['estimate "calls": V evidence needs a link']);
    expect(messages({ estimates: [{ ...calls, why_research_basis: "3P" }, hours] })).toEqual(['estimate "calls": V evidence must have research basis V']);
    expect(messages({ estimates: [calls, { ...kemtai, why_research_basis: undefined }] })).toEqual(['estimate "kemtai": evidence that is not V needs a research basis']);
    expect(messages({ estimates: [calls, { ...kemtai, why_research_basis: "V" }] })).toEqual(['estimate "kemtai": evidence with research basis V is marked V']);
    expect(messages({ estimates: [calls, { ...hours, formula: " h " }] })).toBeUndefined(); // spaces around the name are fine
    expect(messages({ estimates: [{ ...calls, formula: "c * cost_per_hour" }, hours] })).toEqual(['estimate "calls": no formula names cost_per_hour; the builder applies the wage to the hours']);
    expect(messages({ inputs: swap("cost_per_hour", { what_if: true }) })).toEqual(['input "cost_per_hour" is never a what-if input']);
  });
});

describe("estimateRestsOnAssumption (PG5(b))", () => {
  const rests = (formula: string, list: object[] = inputs) => estimateRestsOnAssumption({ formula }, list as Parameters<typeof estimateRestsOnAssumption>[1]);
  test("is true when any input the formula uses is an assumption", () => {
    expect(rests(calls.formula)).toBe(true);
    expect(rests("h")).toBe(true);
  });
  test("is false when every input is the prospect's own or sourced", () => {
    expect(rests("m * v")).toBe(false);
    expect(rests("v")).toBe(false);
  });
  test("looks only at the inputs the formula names", () => {
    expect(rests("m * v", swap("c", { basis: "business", conservative: null, base: null }))).toBe(false);
    expect(rests("m * v", swap("m", { basis: "assumption" }))).toBe(true);
  });
  // PG8: the editor replaces an assumption input with the prospect's own figure. The effective input then has basis "business".
  test("PG8: an assumption input overridden with the prospect's own figure no longer makes the estimate rest on an assumption", () => {
    const overridden = (keys: string[]) => inputs.map((i) => (keys.includes(i.key) ? { ...i, basis: "business", conservative: 300, base: 300 } : i));
    expect(rests(calls.formula)).toBe(true);
    expect(rests(calls.formula, overridden(["c"]))).toBe(false);
    expect(rests(calls.formula, overridden(["m"]))).toBe(true); // m was a source; overriding it changes nothing about c
    expect(rests("h", overridden(["h"]))).toBe(false);
    expect(rests("c * h", overridden(["c"]))).toBe(true); // h is still an assumption
  });
  test("an unreadable formula or an unknown input counts as resting on an assumption, so it stays hidden", () => {
    expect(rests("m ** v")).toBe(true);
    expect(rests("m * x")).toBe(true);
  });
});

test("saved replies: names once, a channel, words within the table's limits (Task R4a-2)", () => {
  const r = (over: Record<string, unknown> = {}) => ({ name: "Hi", body: "Hello", channel: "any", ...over });
  expect(packSchema.safeParse(pack({ snippets: [r(), r({ name: "Other", folder: "Replies" })] })).success).toBe(true);
  expect(packSchema.safeParse(pack({ snippets: [r(), r()] })).success).toBe(false);
  expect(packSchema.safeParse(pack({ snippets: [r({ channel: "voice" })] })).success).toBe(false);
  expect(packSchema.safeParse(pack({ snippets: [r({ name: "x".repeat(81) })] })).success).toBe(false);
  expect(packSchema.safeParse(pack({ snippets: [r({ body: " " })] })).success).toBe(false);
});

test("services: names once, a length of 5 to 720 minutes, no price, at most 10 (Task R5a-1)", () => {
  const v = (over: Record<string, unknown> = {}) => ({ name: "Diagnostic visit", duration_min: 60, ...over });
  expect(packSchema.safeParse(pack({ services: [v(), v({ name: "Install estimate", duration_min: 45 })] })).success).toBe(true);
  expect(packSchema.safeParse(pack({ services: [v(), v()] })).success).toBe(false);
  expect(packSchema.safeParse(pack({ services: [v({ duration_min: 4 })] })).success).toBe(false);
  expect(packSchema.safeParse(pack({ services: [v({ duration_min: 30.5 })] })).success).toBe(false);
  expect(packSchema.safeParse(pack({ services: [v({ price_cents: 8900 })] })).success).toBe(false);
  expect(packSchema.safeParse(pack({ services: [v({ name: " " })] })).success).toBe(false);
  expect(packSchema.safeParse(pack({ services: Array.from({ length: 11 }, (_, i) => v({ name: `Visit ${i}` })) })).success).toBe(false);
});
