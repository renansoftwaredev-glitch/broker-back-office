// Phase 3 Task 52 (spec §17.4): the stored baseline of the nine eval sets. A set changes only by a new version, so each gold file's content hash is
// frozen beside its code-bar result and, since Task 54, its model bar as live run L1 measured it (live.ts; E3, E4 and E10 on the FR-6 round 2 rerun). Rewrite the file after a deliberate
// new version with
//   npx tsx --require ./scripts/server-only-preload.cjs -e "import('./tests/grants/evals/baseline.ts').then((m) => m.writeBaseline())"
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { LIVE_DIR, type ModelBar, readLive, reruns, scoreLive } from "./live";
import { type EvalSetKey, scoreSet } from "./score";

export const V1 = "tests/grants/evals/v1";
export const BASELINE_PATH = `${V1}/baseline.json`;
export const SETS: { key: EvalSetKey; folder: string; recorded: string }[] = [
  { key: "e1", folder: "e1-citations", recorded: "e1-extract.json" },
  { key: "e2", folder: "e2-award-matching", recorded: "e2-patterns.json" },
  { key: "e3", folder: "e3-requirements", recorded: "e3-extract.json" },
  { key: "e4", folder: "e4-rubric", recorded: "e4-extract.json" },
  { key: "e5", folder: "e5-freshness", recorded: "e5-store.json" },
  { key: "e6", folder: "e6-unsupported-claims", recorded: "e6-briefs.json" },
  { key: "e7", folder: "e7-isolation", recorded: "e7-cache.json" },
  { key: "e9", folder: "e9-missing-evidence", recorded: "e9-answers.json" },
  { key: "e10", folder: "e10-fact-inference", recorded: "e10-answers.json" },
];

/** SHA-256 of a file's text with a BOM removed and CRLF read as LF, so a CRLF checkout (core.autocrlf) and git's LF copy hash alike. */
export const goldHash = (text: string): string => createHash("sha256").update(text.replace(/^﻿/, "").replace(/\r\n/g, "\n")).digest("hex");

export type BaselineEntry = { version: string; codeBar: { pass: boolean; detail: Record<string, unknown> }; modelBar: ModelBar; goldHash: string };
export type Baseline = Record<EvalSetKey, BaselineEntry>;

const read = (path: string) => readFileSync(`${V1}/${path}`, "utf8");
export const recordedSources = (): Record<string, string> =>
  Object.fromEntries(readdirSync(`${V1}/sources`).map((f) => [`sources/${f}`, readFileSync(`${V1}/sources/${f}`, "utf8")]));

/** Each set's code bar in replay mode and its model bar on L1's answers, as they stand now, with the hash of its gold file. scoreSet is async (E2 computes patterns). */
export async function currentBaseline(): Promise<Baseline> {
  const sources = recordedSources();
  const golds = Object.fromEntries(SETS.map(({ key, folder }) => [key, read(`${folder}/gold.json`)]));
  const model = scoreLive(readLive(LIVE_DIR), { gold: Object.fromEntries(Object.entries(golds).map(([k, t]) => [k, JSON.parse(t)])), sources }, reruns());
  const entries: [EvalSetKey, BaselineEntry][] = [];
  for (const { key, recorded } of SETS) {
    const gold = JSON.parse(golds[key]!) as { version: string };
    const { codeBar } = await scoreSet(key, gold, JSON.parse(read(`recorded/${recorded}`)), sources);
    entries.push([key, { version: gold.version, codeBar: JSON.parse(JSON.stringify({ pass: codeBar.pass, detail: codeBar.detail })), modelBar: model[key], goldHash: goldHash(golds[key]!) }]);
  }
  return Object.fromEntries(entries) as Baseline;
}

export async function writeBaseline(): Promise<void> {
  writeFileSync(BASELINE_PATH, `${JSON.stringify(await currentBaseline(), null, 2)}\n`);
}
