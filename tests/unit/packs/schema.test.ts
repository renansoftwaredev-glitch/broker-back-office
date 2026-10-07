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

  test.each(["eq", "neq", "contains", "gte", "lte", "older_than_days", "newer_than_days", "is_empty", "not_empty"])("accepts op %s", (op) => {
    expect(segmentFilterSchema.safeParse({ all: [{ field: "email", op }] }).success).toBe(true);
  });

  test("rejects unknown op, missing all, and non-array all", () => {
    expect(segmentFilterSchema.safeParse({ all: [{ field: "email", op: "regex", value: "x" }] }).success).toBe(false);
    expect(segmentFilterSchema.safeParse({}).success).toBe(false);
    expect(segmentFilterSchema.safeParse({ all: "x" }).success).toBe(false);
  });

  test("accepts string, number and boolean values", () => {
    for (const value of ["x", 30, true]) {
      expect(segmentFilterSchema.safeParse({ all: [{ field: "created_at", op: "older_than_days", value }] }).success).toBe(true);
    }
  });
});
