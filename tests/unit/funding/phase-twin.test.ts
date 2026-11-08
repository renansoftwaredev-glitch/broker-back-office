// The route's phase map and its SQL twin (Task F1-2c, funding spec §17.0): tests/fixtures/funding/phases.json holds every stage of both
// funding pipelines with its phase (lost stages none). phases.ts (lane 2's, imported read only: a later change to the map fails here until
// the twin follows), the pack's stages and the pgTAP file's literal, which checks private.funding_phase, all equal it (the twins pattern).
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { PHASE_STAGES, stagePhase } from "@/lib/funding/phases";
import fixture from "../../fixtures/funding/phases.json";

type PhaseMap = Record<string, Record<string, string | null>>;
const map = fixture as PhaseMap;
const pack = JSON.parse(readFileSync("packs/overlays/funding.json", "utf8")) as { pipelines: { key: string; stages: { key: string; kind: string }[] }[] };

test("the fixture holds every stage of both funding pipelines, in the pack's order, lost stages in no phase", () => {
  for (const key of ["business_funding", "personal_funding"]) {
    const stages = pack.pipelines.find((p) => p.key === key)!.stages;
    expect(Object.keys(map[key]!), key).toEqual(stages.map((s) => s.key));
    for (const s of stages) expect(map[key]![s.key] === null, `${key}/${s.key}`).toBe(s.kind === "lost");
  }
  expect(Object.keys(map)).toEqual(["business_funding", "personal_funding"]);
});

test("phases.ts gives each stage the fixture's phase", () => {
  for (const [pipeline, stages] of Object.entries(map)) {
    for (const [stage, phase] of Object.entries(stages)) expect(stagePhase(pipeline, stage), `${pipeline}/${stage}`).toBe(phase);
  }
  const all: Record<string, Record<string, readonly string[]>> = PHASE_STAGES;
  const named = Object.entries(all).flatMap(([pipeline, phases]) =>
    Object.entries(phases).flatMap(([phase, stages]) => stages.map((stage) => [pipeline, stage, phase])),
  );
  expect(named.length).toBe(Object.values(map).flatMap((s) => Object.values(s).filter((p) => p !== null)).length);
  for (const [pipeline, stage, phase] of named) expect(map[pipeline!]![stage!], `${pipeline}/${stage}`).toBe(phase);
});

test("the pgTAP file checks funding_phase against the fixture's every stage", () => {
  const sql = readFileSync("supabase/tests/funding_f1_hq.test.sql", "utf8");
  const block = sql.match(/-- the phase map\n([\s\S]*?)\) v \(pipeline, stage, phase\)/);
  expect(block).not.toBeNull();
  const rows = [...block![1]!.matchAll(/\('([a-z_]+)', '([a-z_]+)', (?:'([a-z_]+)'|null)\)/g)].map((m) => [m[1], m[2], m[3] ?? null]);
  expect(rows).toEqual(Object.entries(map).flatMap(([pipeline, stages]) => Object.entries(stages).map(([stage, phase]) => [pipeline, stage, phase])));
});
