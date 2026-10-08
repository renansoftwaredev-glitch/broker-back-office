import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { FLAG_LABELS } from "@/lib/hq/flags";
import { loadAllPacks } from "@/lib/packs/load";

const read = (path: string) => readFileSync(path, "utf8");
const research = read("docs/research/agency-ops/workflows.md");
const catalog = read("docs/product/AGENCY-WORKFLOWS.md");

// Every summary-table or catalog row (a line that starts with a workflow id), split into trimmed cells.
const rowsOf = (md: string) => [...md.matchAll(/^\| \d\.\d \|.*$/gm)].map((m) => m[0].split("|").slice(1, -1).map((c) => c.trim()));
// workflows.md columns: ID | Workflow | Trigger | Model as | Automatable? | Hours saved/mo | Basis
const researchRows = rowsOf(research);
// catalog columns: ID | Workflow | Covered after 1d | Engine later | Connector needed | Hours saved/mo
const rows = rowsOf(catalog);
const cell = (row: string[], i: number) => row[i] ?? "";

test("one row per workflow of the research file, in its order", () => {
  expect(researchRows).toHaveLength(52);
  expect(rows.map((r) => r[0])).toEqual(researchRows.map((r) => r[0]));
  expect(rows.map((r) => r[1])).toEqual(researchRows.map((r) => r[1]));
  expect(rows.filter((r) => r.length !== 6).map((r) => r[0])).toEqual([]);
});

test("every coverage cell uses the allowed forms, and every checklist it names exists in the AI agency pack", () => {
  const pack = loadAllPacks().find((p) => p.key === "ai-agency");
  if (!pack) throw new Error("ai-agency pack not found");
  const hqPanels = read("src/components/hq-panels.tsx");
  const flags = Object.values(FLAG_LABELS);
  const problems: string[] = [];

  for (const row of rows) {
    const covered = cell(row, 2);
    if (covered === "Nothing yet") continue;
    for (const part of covered.split("; ")) {
      const m = /^(Pipeline stage|Checklist|HQ flag|HQ tile): (.+)$/.exec(part);
      const kind = m?.[1];
      const name = m?.[2] ?? "";
      if (kind === "HQ flag") {
        if (!flags.includes(name)) problems.push(`${row[0]}: no such flag "${name}"`);
      } else if (kind === "HQ tile") {
        if (!hqPanels.includes(`label: "${name}"`)) problems.push(`${row[0]}: no such tile "${name}"`);
      } else if (kind) {
        // "<pipeline> / <stage>": split at the first " / " only, since "Lost / Nurture" contains one.
        const at = name.indexOf(" / ");
        const pipeline = pack.pipelines.find((p) => p.name === name.slice(0, at));
        const stage = pipeline?.stages.find((s) => s.name === name.slice(at + 3));
        if (!pipeline || !stage) problems.push(`${row[0]}: no such stage "${name}"`);
        else if (kind === "Checklist" && !pack.checklists?.[pipeline.key]?.[stage.key]) problems.push(`${row[0]}: "${name}" has no checklist`);
      } else {
        problems.push(`${row[0]}: bad coverage part "${part}"`);
      }
    }
  }
  expect(problems).toEqual([]);
});

test("every engine cell is trigger → steps, and every hours cell carries its basis", () => {
  const problems: string[] = [];
  rows.forEach((row, i) => {
    const source = researchRows[i] ?? [];
    const engine = cell(row, 3);
    // The trigger is the research file's own, and at least one step follows the arrow.
    if (!engine.startsWith(`${cell(source, 2)} → `) || engine.endsWith(" → ")) problems.push(`${row[0]}: engine "${engine}"`);
    // The figure and its basis are the research file's own, never rewritten or invented.
    const hours = cell(row, 5);
    if (!/^\d+(\.\d+)?(-\d+(\.\d+)?)? \(.+\)$/.test(hours) || hours !== `${cell(source, 5)} (${cell(source, 6)})`) problems.push(`${row[0]}: hours "${hours}"`);
    if (!cell(row, 4)) problems.push(`${row[0]}: no connector`);
  });
  expect(problems).toEqual([]);
});

test("the file ends with Approval clocks, which link to the plan's section of that name", () => {
  const headings = [...catalog.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  expect(headings.at(-1)).toBe("Approval clocks");
  expect(read("docs/superpowers/plans/2026-10-08-agency-os.md")).toMatch(/^## Approval clocks \(/m);
  expect(catalog).toContain("](../superpowers/plans/2026-10-08-agency-os.md#approval-clocks-");
});
