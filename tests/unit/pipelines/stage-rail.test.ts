import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { StageRail, stageLeftFrom } from "@/components/stage-rail";

// Task QF-2 (QA-1 F3): a closed deal fills only the stages it passed, up to the stage it left from; never every open stage.
const STAGES = [
  { id: 1, name: "New Application", kind: "open" },
  { id: 2, name: "Docs Needed", kind: "open" },
  { id: 3, name: "Submitted", kind: "open" },
  { id: 4, name: "Closing", kind: "open" },
  { id: 5, name: "Funded", kind: "won" },
  { id: 6, name: "Changed Mind", kind: "lost" },
];
const rail = (current: number, leftFrom: number | null) => renderToStaticMarkup(createElement(StageRail, { stages: STAGES, current, next: null, leftFrom }));
const done = (html: string) => [...html.matchAll(/>([^<>]+)<\/span><span class="sr-only"> \(done\)/g)].map((m) => m[1]);

// QF-2 review M1 (ruling: follow QA-1): a lost deal is done only before the stage it left from; a won one through it
test("a lost deal that left from New Application is done nowhere, and lost at its lost stage", () => {
  const html = rail(6, 1);
  expect(done(html)).toEqual([]);
  expect(html).toContain("Changed Mind</span><span class=\"sr-only\"> (this deal is here)");
});

test("a lost deal that left from Submitted is done before Submitted only", () => {
  expect(done(rail(6, 3))).toEqual(["New Application", "Docs Needed"]);
});

test("a won deal that came from Closing went through every open stage", () => {
  expect(done(rail(5, 4))).toEqual(["New Application", "Docs Needed", "Submitted", "Closing"]);
});

test("a closed deal whose history does not say where it left from fills no open stage", () => {
  expect(done(rail(6, null))).toEqual([]);
  expect(done(rail(5, 6))).toEqual([]); // reopened from a lost stage: no open stage is known
});

test("an open deal fills the stages before its own, as before", () => {
  expect(done(rail(3, null))).toEqual(["New Application", "Docs Needed"]);
});

test("where a closed deal left from: the newest move into its stage", () => {
  const history = [
    { type: "note", body: { text: "hi" } },
    { type: "stage_change", body: { from_stage_id: 2, to_stage_id: 6 } },
    { type: "stage_change", body: { from_stage_id: 1, to_stage_id: 6 } },
    { type: "stage_change", body: { from_stage_id: 1, to_stage_id: 2 } },
  ];
  expect(stageLeftFrom(history, 6)).toBe(2);
  expect(stageLeftFrom(history, 5)).toBeNull();
  expect(stageLeftFrom([{ type: "stage_change", body: { to_stage_id: 6 } }, { type: "stage_change", body: null }], 6)).toBeNull();
});
