import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { parseDefinition } from "@/lib/automation/definition";
import { neededConnectors } from "@/lib/automation/needs";
import { loadAllPacks } from "@/lib/packs/load";
import { mergePack } from "@/lib/packs/merge";
import type { PackDefinition, PackOverlay, RoiBlock } from "@/lib/packs/schema";

const stage = (key: string, kind: "open" | "won" | "lost") => ({ key, name: key, kind });
const pipe = (key: string, name = key): PackDefinition["pipelines"][number] => ({
  key,
  name,
  stages: [stage("new", "open"), stage("won", "won"), stage("lost", "lost")],
});
const f = (key: string, object: "contact" | "company" | "opportunity" = "contact"): PackDefinition["fields"][number] => ({
  object,
  key,
  label: key,
  type: "text",
  required: false,
});
const seg = (key: string, name = key) => ({ key, name, filter: { all: [] } });

const base: PackDefinition = {
  key: "job-estimate",
  version: 1,
  name: "Job estimate",
  archetype: "job-estimate",
  pipelines: [pipe("jobs"), pipe("repeat")],
  fields: [f("address"), f("job_type")],
  tags: ["lead", "estimate_sent"],
  segments: [seg("cold"), seg("hot")],
  compliance_flags: ["tcpa"],
  extensions: { a: 1, nested: { x: 1 } },
};
const ov = (over: Partial<PackOverlay> = {}): PackOverlay => ({ key: "hvac", version: 1, name: "HVAC", base: "job-estimate", ...over });
// A workflow template that publishes clean (engine Task 17).
const template = (name: string) => ({
  name,
  definition: {
    schema: 1,
    triggers: [{ id: "t_tag0001", kind: "contact.tag_added", params: {} }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_tag0001", type: "action", kind: "add_tag", params: { tag: "seen" } }],
  },
});

describe("mergePack", () => {
  test("services: an overlay's list replaces its base's, and an overlay without one has none (Task R5a-1)", () => {
    const visit = (name: string, duration_min = 60) => ({ name, duration_min });
    const withBase = { ...base, services: [visit("Visit")] };
    expect(mergePack(withBase, ov({ services: [visit("Diagnostic visit"), visit("Install estimate", 45)] })).services).toEqual([visit("Diagnostic visit"), visit("Install estimate", 45)]);
    expect(mergePack(withBase, ov()).services).toBeUndefined();
  });

  test("saved replies: an overlay's reply replaces the base's by name, keeping its place; new ones follow (Task R4a-2)", () => {
    const r = (name: string, body = name) => ({ name, body, channel: "sms" as const });
    const m = mergePack({ ...base, snippets: [r("A"), r("B")] }, ov({ snippets: [r("B", "own"), r("C")] }));
    expect(m.snippets).toEqual([r("A"), r("B", "own"), r("C")]);
    expect(mergePack(base, ov()).snippets).toBeUndefined();
  });

  test("overlay adds fields and tags to base", () => {
    const m = mergePack(base, ov({ fields: [f("system_age")], tags: ["maintenance_plan"] }));
    expect(m.key).toBe("hvac");
    expect(m.archetype).toBe("job-estimate");
    expect(m.fields.map((x) => x.key)).toEqual([...base.fields.map((x) => x.key), "system_age"]);
    expect(m.tags).toContain("maintenance_plan");
  });

  test("takes key, version and name from the overlay and archetype from the base", () => {
    const m = mergePack(base, ov({ version: 3, name: "HVAC pro" }));
    expect([m.key, m.version, m.name, m.archetype]).toEqual(["hvac", 3, "HVAC pro", "job-estimate"]);
  });

  test("overlay pipeline with same key replaces base pipeline", () => {
    const m = mergePack(base, ov({ pipelines: [pipe("jobs", "HVAC jobs"), pipe("service")] }));
    expect(m.pipelines.map((p) => p.key)).toEqual(["jobs", "repeat", "service"]);
    expect(m.pipelines[0]?.name).toBe("HVAC jobs");
  });

  test("overlay segment with same key replaces base segment", () => {
    const m = mergePack(base, ov({ segments: [seg("hot", "Hot HVAC"), seg("new_one")] }));
    expect(m.segments.map((s) => s.key)).toEqual(["cold", "hot", "new_one"]);
    expect(m.segments[1]?.name).toBe("Hot HVAC");
  });

  test("overlay field with a key already in base is rejected", () => {
    expect(() => mergePack(base, ov({ fields: [f("address")] }))).toThrow(/duplicate field key/);
  });

  test("tags and compliance flags are unioned without duplicates", () => {
    const m = mergePack(base, ov({ tags: ["lead", "vip"], compliance_flags: ["tcpa", "hipaa"] }));
    expect(m.tags).toEqual(["lead", "estimate_sent", "vip"]);
    expect(m.compliance_flags).toEqual(["tcpa", "hipaa"]);
  });

  test("extensions are shallow-merged with the overlay winning", () => {
    const m = mergePack(base, ov({ extensions: { a: 2, b: 3 } }));
    expect(m.extensions).toEqual({ a: 2, nested: { x: 1 }, b: 3 });
  });

  test("an empty overlay yields the base content under the overlay identity", () => {
    expect(mergePack(base, ov())).toEqual({ ...base, key: "hvac", name: "HVAC" });
  });

  test("does not mutate its inputs", () => {
    const before = structuredClone(base);
    const overlay = ov({ fields: [f("x")], tags: ["t"], pipelines: [pipe("jobs", "Z")], extensions: { b: 1 } });
    const overlayBefore = structuredClone(overlay);
    mergePack(base, overlay);
    expect(base).toEqual(before);
    expect(overlay).toEqual(overlayBefore);
  });

  test("an overlay segment may use a custom field defined by the overlay or the base", () => {
    const custom = (key: string) => ({ key: `by_${key}`, name: key, filter: { all: [{ field: `custom.${key}`, op: "not_empty" as const }] } });
    const m = mergePack(base, ov({ fields: [f("system_age")], segments: [custom("system_age"), custom("address")] }));
    expect(m.segments.map((s) => s.key)).toEqual(["cold", "hot", "by_system_age", "by_address"]);
  });

  test("rejects an overlay segment that uses a custom field nobody defines", () => {
    const bad = { key: "bad", name: "Bad", filter: { all: [{ field: "custom.nope", op: "not_empty" as const }] } };
    expect(() => mergePack(base, ov({ segments: [bad] }))).toThrow(/Invalid merged pack hvac[\s\S]*nope/);
  });

  test("checklists: absent in both stays absent; an overlay's pipeline map replaces the base's", () => {
    expect("checklists" in mergePack(base, ov())).toBe(false);
    const m = mergePack(
      { ...base, checklists: { jobs: { new: [{ title: "A", due_in_days: 0 }] }, repeat: { new: [{ title: "R", due_in_days: 1 }] } } },
      ov({ checklists: { jobs: { won: [{ title: "B", due_in_days: 2 }] } } }),
    );
    expect(m.checklists).toEqual({ jobs: { won: [{ title: "B", due_in_days: 2 }] }, repeat: { new: [{ title: "R", due_in_days: 1 }] } });
  });

  test("an overlay that replaces a pipeline drops the base checklist for it unless it gives its own", () => {
    const withList = { ...base, checklists: { jobs: { new: [{ title: "A", due_in_days: 0 }] }, repeat: { new: [{ title: "R", due_in_days: 1 }] } } };
    const renamed = { ...pipe("jobs"), stages: [stage("fresh", "open"), stage("won", "won"), stage("lost", "lost")] };
    const dropped = mergePack(withList, ov({ pipelines: [renamed] }));
    expect(dropped.checklists).toEqual({ repeat: { new: [{ title: "R", due_in_days: 1 }] } });
    const own = mergePack(withList, ov({ pipelines: [renamed], checklists: { jobs: { fresh: [{ title: "B", due_in_days: 2 }] } } }));
    expect(own.checklists?.jobs).toEqual({ fresh: [{ title: "B", due_in_days: 2 }] });
  });

  test("an overlay checklist that names no stage of the merged pack is rejected", () => {
    expect(() => mergePack(base, ov({ checklists: { jobs: { nope: [{ title: "B", due_in_days: 2 }] } } }))).toThrow(/names no stage of this pack/);
  });

  test("roi: an overlay's block replaces the base's, a base block is inherited, and absent in both stays absent", () => {
    const block = (need: string): RoiBlock => ({
      unit: { input: "v", label: "job" },
      inputs: [{ key: "v", label: "Job value", unit: "money", conservative: null, base: null, basis: "business", source: "set per client" }],
      estimates: [{ key: "e", section: "money", period: "month", module: "ai_agents", need, why: "Ours", why_source: "Assumption", why_basis: "assumption", formula: "v" }],
    });
    expect("roi" in mergePack(base, ov())).toBe(false);
    expect(mergePack({ ...base, roi: block("base") }, ov()).roi).toEqual(block("base"));
    expect(mergePack(base, ov({ roi: block("overlay") })).roi).toEqual(block("overlay"));
    expect(mergePack({ ...base, roi: block("base") }, ov({ roi: block("overlay") })).roi).toEqual(block("overlay"));
  });

  test("workflows: absent in both stays absent; an overlay replaces by key", () => {
    expect("workflows" in mergePack(base, ov())).toBe(false);
    const withBase = mergePack({ ...base, workflows: { a: template("A"), b: template("B") } }, ov({ workflows: { b: template("B2"), c: template("C") } }));
    expect(Object.fromEntries(Object.entries(withBase.workflows!).map(([k, t]) => [k, t.name]))).toEqual({ a: "A", b: "B2", c: "C" });
    expect(mergePack({ ...base, workflows: { a: template("A") } }, ov()).workflows).toEqual({ a: template("A") });
    expect(mergePack(base, ov({ workflows: { c: template("C") } })).workflows).toEqual({ c: template("C") });
  });

  test("rejects an overlay that targets a different base", () => {
    expect(() => mergePack(base, ov({ base: "visit" }))).toThrow(/targets base "visit"/);
  });

  test("rejects a merged pack that is invalid", () => {
    const noWon = { ...pipe("jobs"), stages: [stage("new", "open"), stage("lost", "lost")] };
    expect(() => mergePack(base, ov({ pipelines: [noWon] }))).toThrow(/Invalid merged pack hvac/);
  });
});

describe("loadAllPacks", () => {
  const dirs: string[] = [];
  const makeRoot = (files: Record<string, unknown>) => {
    const root = mkdtempSync(join(tmpdir(), "packs-"));
    dirs.push(root);
    for (const [rel, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), typeof content === "string" ? content : JSON.stringify(content));
    }
    return root;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  const visit: PackDefinition = { ...base, key: "visit", name: "Visit", archetype: "visit" };

  test("returns bases and each overlay merged", () => {
    const root = makeRoot({
      "base/job-estimate.json": base,
      "base/visit.json": visit,
      "overlays/hvac.json": ov({ fields: [f("system_age")] }),
      "overlays/dental.json": ov({ key: "dental", name: "Dental", base: "visit" }),
      "base/readme.txt": "ignored",
    });
    const packs = loadAllPacks(root);
    expect(packs.map((p) => p.key)).toEqual(["job-estimate", "visit", "dental", "hvac"]);
    expect(packs.find((p) => p.key === "hvac")?.archetype).toBe("job-estimate");
    expect(packs.find((p) => p.key === "dental")?.archetype).toBe("visit");
    expect(packs.some((p) => "workflows" in p)).toBe(false); // no shared file, no templates anywhere
  });

  test("every base starts with the shared templates; its own and its overlays' replace them by key", () => {
    const root = makeRoot({
      "shared/workflows.json": { greet: template("Greet"), follow: template("Follow up") },
      "base/job-estimate.json": { ...base, workflows: { follow: template("Job follow up") } },
      "base/visit.json": visit,
      "overlays/hvac.json": ov({ workflows: { greet: template("HVAC greet"), extra: template("Extra") } }),
    });
    const names = (key: string) =>
      Object.fromEntries(Object.entries(loadAllPacks(root).find((p) => p.key === key)!.workflows!).map(([k, t]) => [k, t.name]));
    expect(names("job-estimate")).toEqual({ greet: "Greet", follow: "Job follow up" });
    expect(names("visit")).toEqual({ greet: "Greet", follow: "Follow up" });
    expect(names("hvac")).toEqual({ greet: "HVAC greet", follow: "Job follow up", extra: "Extra" });
  });

  test("an invalid shared template file is reported by name", () => {
    const root = makeRoot({ "shared/workflows.json": { Greet: template("Greet") }, "base/job-estimate.json": base });
    expect(() => loadAllPacks(root)).toThrow(/shared[\\/]workflows\.json/);
  });

  // apply_pack installs every template as a published version, so loading (and so seed:packs) refuses one a publish would refuse
  const withNodes = (name: string, over: Record<string, unknown>) => ({ ...template(name), definition: { ...template(name).definition, ...over } });
  test("a template that fails the strict parse is refused with its path, in a base or an overlay", () => {
    const root = makeRoot({
      "base/job-estimate.json": { ...base, workflows: { greet: withNodes("Greet", { triggers: [{ id: "t_lead0001", kind: "lead.nope", params: {} }] }) } },
      "base/visit.json": visit,
      "overlays/dental.json": ov({ key: "dental", name: "Dental", base: "visit", workflows: { bad: withNodes("Bad", { nodes: [{ id: "bad", type: "exit" }] }) } }),
    });
    expect.assertions(2);
    try {
      loadAllPacks(root);
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toMatch(/base[\\/]job-estimate\.json: workflows\.greet\.definition: UNKNOWN_KIND at t_lead0001: The trigger "lead\.nope" is not available\./);
      expect(msg).toMatch(/overlays[\\/]dental\.json: workflows\.bad\.definition: INVALID_STRUCTURE/);
    }
  });

  test("a template that fails a publish check is refused with its path", () => {
    const send = { id: "n_mail0001", type: "action", kind: "send_email", params: { subject: "Hi", body: "Hi {{owner.name}}" } };
    const root = makeRoot({ "base/job-estimate.json": { ...base, workflows: { greet: withNodes("Greet", { nodes: [send] }) } } });
    expect(() => loadAllPacks(root)).toThrow(
      /workflows\.greet\.definition: UNKNOWN_PLACEHOLDER at n_mail0001: This step uses \{\{owner\.name\}\}, which is not a known value\.\nworkflows\.greet\.definition: PURPOSE_MISSING at n_mail0001/,
    );
  });

  test("each template carries the connections a publish of it needs (neededConnectors), whatever the file says", () => {
    const lead = withNodes("Lead", {
      triggers: [{ id: "t_lead0001", kind: "lead.received", params: {} }],
      nodes: [{ id: "n_mail0001", type: "action", kind: "send_email", purpose: "transactional", params: { subject: "Hi", body: "Thanks" } }],
    });
    const root = makeRoot({ "base/job-estimate.json": { ...base, workflows: { lead: { ...lead, needs: ["sms_provider"] }, plain: template("Plain") } } });
    const loaded = loadAllPacks(root)[0]!.workflows!;
    expect(loaded.lead!.needs).toEqual(["webhooks", "email_provider"]);
    expect(loaded.plain!.needs).toEqual([]);
    const parsed = parseDefinition(lead.definition, "strict");
    expect(parsed.ok && neededConnectors(parsed.def)).toEqual(loaded.lead!.needs);
  });

  test("returns [] when the packs directories do not exist", () => {
    expect(loadAllPacks(join(tmpdir(), "no-such-packs-dir-xyz"))).toEqual([]);
  });

  test("throws listing every invalid file", () => {
    const root = makeRoot({
      "base/job-estimate.json": base,
      "base/broken.json": "{ not json",
      "base/bad-schema.json": { ...base, key: "BAD" },
      "overlays/orphan.json": ov({ key: "orphan", base: "nope" }),
      "overlays/dup-field.json": ov({ key: "dup", fields: [f("address")] }),
      "overlays/good.json": ov(),
    });
    expect.assertions(4);
    try {
      loadAllPacks(root);
    } catch (e) {
      const msg = (e as Error).message;
      for (const name of ["broken.json", "bad-schema.json", "orphan.json", "dup-field.json"]) expect(msg).toContain(name);
    }
  });

  test("throws on duplicate pack key and version across files", () => {
    const root = makeRoot({
      "base/job-estimate.json": base,
      "overlays/first.json": ov(),
      "overlays/second.json": ov({ name: "HVAC again" }),
    });
    expect(() => loadAllPacks(root)).toThrow(/second\.json: duplicate pack hvac v1/);
  });

  test("a base file must have key equal to its archetype", () => {
    const root = makeRoot({
      "base/job-estimate.json": base,
      "base/mismatch.json": { ...visit, key: "restaurant" },
    });
    expect(() => loadAllPacks(root)).toThrow(/mismatch\.json[\s\S]*key "restaurant"[\s\S]*archetype "visit"/);
  });

  test("an overlay key may not equal a base key", () => {
    const root = makeRoot({
      "base/job-estimate.json": base,
      "base/visit.json": visit,
      "overlays/clash.json": ov({ key: "visit" }),
      "overlays/self-clash.json": ov({ key: "job-estimate", version: 2 }),
      "overlays/fine.json": ov(),
    });
    expect.assertions(3);
    try {
      loadAllPacks(root);
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toMatch(/clash\.json: overlay key "visit" is already a base key/);
      expect(msg).toMatch(/self-clash\.json: overlay key "job-estimate" is already a base key/);
      expect(msg).not.toContain("fine.json");
    }
  });
});
