import { describe, expect, test } from "vitest";
import { overlaySchema, packSchema } from "@/lib/packs/schema";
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
