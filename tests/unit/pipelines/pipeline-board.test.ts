import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
vi.mock("@/lib/actions/opportunities", () => ({ moveOpportunity: vi.fn(), moreDealCards: vi.fn() }));

import { PipelineBoard } from "@/components/pipeline-board";
import type { BoardCard } from "@/lib/pipelines/board";

// UI-1 (EN858): a funding board's columns sit under their phase (its name the group's heading, each stage keeping its own name), and an
// empty column is one muted line that still takes a dropped card.
const STAGES = [
  { id: 1, name: "New Application", kind: "open" },
  { id: 2, name: "Pre-qualified", kind: "open" },
  { id: 3, name: "Docs Needed", kind: "open" },
  { id: 4, name: "Changed Mind", kind: "lost" },
];
const CARD: BoardCard = { id: 9, name: "Bakery ovens", value: "$5,000.00", value_cents: 500_000, status: "open", stage_id: 1, contact: null, owner: null, days: 2 };
const board = (phases?: { name: string; stages: number[] }[]) =>
  renderToStaticMarkup(createElement(PipelineBoard, { clientId: 7, pipelineId: 3, stages: STAGES, cards: [CARD], totals: [{ stage_id: 1, deals: 1, value_cents: 500_000 }], phases }));

test("a funding board: one group per phase, named by its heading, each stage's column inside it under its own name", () => {
  const html = board([
    { name: "Apply", stages: [1, 2] },
    { name: "Documents", stages: [3] },
    { name: "Lost", stages: [4] },
  ]);
  // each group is named by its heading: the phase's name
  const named = [...html.matchAll(/role="group" aria-labelledby="([^"]+)"/g)].map((m) => m[1]!);
  const heading = (id: string) => html.match(new RegExp(`<h2 id="${id}"[^>]*>(.*?)</h2>`))?.[1]?.replace(/<[^>]+>/g, "");
  expect(named.map((id) => heading(id)?.split(" ")[0])).toEqual(["Apply", "Documents", "Lost"]);
  expect(html).toContain("1 deal"); // Apply's deals, counted beside its name (the card in New Application)
  // the stage columns keep their names, as h3 under the phase's h2, in the order given
  expect([...html.matchAll(/<h3 id="column-(\d+)"/g)].map((m) => Number(m[1]))).toEqual([1, 2, 3, 4]);
  expect(html).not.toMatch(/<h2 id="column-/);
  const apply = html.slice(html.indexOf(">Apply"), html.indexOf(">Documents"));
  expect(apply).toContain("New Application");
  expect(apply).toContain("Pre-qualified");
  expect(apply).not.toContain("Docs Needed");
});

test("any other board: the columns as today, no phase groups, the stage names as h2", () => {
  const html = board();
  expect(html).not.toContain('role="group"');
  expect([...html.matchAll(/<h2 id="column-(\d+)"/g)].map((m) => Number(m[1]))).toEqual([1, 2, 3, 4]);
});

test("an empty column is one muted line, No deals; a column with deals has none", () => {
  for (const html of [board(), board([{ name: "Apply", stages: [1, 2, 3, 4] }])]) {
    expect(html.match(/>No deals</g)).toHaveLength(3);
    expect(html).not.toContain("No deals at this stage");
    expect(html).not.toContain("Drag a deal here");
    expect(html).not.toContain("border-dashed");
    // each column, empty or not, is still the drop target (its section carries the drag handlers' region)
    expect(html.match(/<section id="col-\d+"/g)).toHaveLength(4);
  }
});
