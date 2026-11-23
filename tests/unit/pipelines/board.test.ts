import { describe, expect, it } from "vitest";
import { stageChangeText } from "@/lib/format";
import { type BoardCard, boardTotals, defaultPipeline, type Moves, moveCard, olderAfterRefresh, ownerInitials, stageTotals, stillPending, withMoves, without } from "@/lib/pipelines/board";

const card = (id: number, stage_id: number): BoardCard => ({ id, name: `Deal ${id}`, value: "$1.00", value_cents: 100, status: "open", stage_id, contact: null, owner: null, days: 3 });
const sold = { id: 12, name: "Sold", kind: "won" };
const fresh = { id: 10, name: "New", kind: "open" };

describe("moveCard", () => {
  it("sets the stage, and the status from the stage kind", () => {
    expect(moveCard(card(1, 10), sold)).toMatchObject({ id: 1, stage_id: 12, status: "won" });
    expect(moveCard(card(1, 10), sold).days).toBe(0); // Task 98-2d: the card's "days here" starts again in its new stage
  });

  it("reopens a closed deal when it moves to an open stage", () => {
    expect(moveCard({ ...card(1, 12), status: "won" }, fresh)).toMatchObject({ stage_id: 10, status: "open" });
  });

  it("does not change the card it was given", () => {
    const before = card(1, 10);
    moveCard(before, sold);
    expect(before).toEqual(card(1, 10));
  });
});

describe("moves laid over the server's cards", () => {
  const server = [card(1, 10), card(2, 10), card(3, 10)];
  const moves: Moves = { 1: { stage: sold, pending: true }, 2: { stage: sold, pending: false } };

  it("shows each moved card in its new stage and leaves the others as the server has them", () => {
    const shown = withMoves(server, moves);
    expect(shown.map((c) => c.stage_id)).toEqual([12, 12, 10]);
    expect(shown[2]).toBe(server[2]);
  });

  it("keeps only the moves still on their way once new server data arrives", () => {
    expect(Object.keys(stillPending(moves))).toEqual(["1"]);
  });

  it("drops one failed move without touching the others (no copy of an older state is put back)", () => {
    const left = without(moves, 1);
    expect(Object.keys(left)).toEqual(["2"]);
    expect(withMoves(server, left).map((c) => c.stage_id)).toEqual([10, 12, 10]);
  });
});

describe("stageChangeText", () => {
  const names = new Map([[1, "New Lead"], [2, "Sold"]]);
  it("names both stages", () => {
    expect(stageChangeText({ from_stage_id: 1, to_stage_id: 2 }, names)).toBe("Moved from New Lead to Sold");
  });
  it("starts with the deal's name when it is known", () => {
    expect(stageChangeText({ from_stage_id: 1, to_stage_id: 2 }, names, "Furnace")).toBe("Furnace: Moved from New Lead to Sold");
  });
  it("copes with a deleted stage and with a body of another shape", () => {
    expect(stageChangeText({ from_stage_id: 99, to_stage_id: 2 }, names)).toBe("Moved to Sold");
    expect(stageChangeText({ from_stage_id: 1, to_stage_id: 99 }, names)).toBe("The opportunity moved to another stage.");
    expect(stageChangeText(null, names)).toBe("The opportunity moved to another stage.");
    expect(stageChangeText([1, 2], names)).toBe("The opportunity moved to another stage.");
  });
});

describe("stageTotals", () => {
  const stage = (id: number) => ({ id, name: `Stage ${id}`, kind: "open" });
  it("returns every stage in order, zeros included", () => {
    expect(stageTotals([stage(1), stage(2), stage(3)], [{ stage_id: 3, value_cents: 500 }, { stage_id: 1, value_cents: 100 }, { stage_id: 3, value_cents: 250 }])).toEqual([
      { stage_id: 1, deals: 1, value_cents: 100 },
      { stage_id: 2, deals: 0, value_cents: 0 },
      { stage_id: 3, deals: 2, value_cents: 750 },
    ]);
  });
  it("counts a moved card in its new stage", () => {
    const stages = [stage(10), { id: 12, name: "Sold", kind: "won" }];
    const cards = withMoves([card(1, 10), card(2, 10)], { 1: { stage: stages[1]!, pending: true } });
    expect(stageTotals(stages, cards)).toEqual([
      { stage_id: 10, deals: 1, value_cents: 100 },
      { stage_id: 12, deals: 1, value_cents: 100 },
    ]);
  });
  it("leaves out a deal whose stage is not listed", () => {
    expect(stageTotals([stage(1)], [{ stage_id: 9, value_cents: 500 }])).toEqual([{ stage_id: 1, deals: 0, value_cents: 0 }]);
  });
});

// Task QF-4 (QA-2 SC1): a column's count and value come from SQL over every deal of the pipeline (pipeline_stage_totals), not from the
// cards the board loaded; a move on the board shifts its card's count and value at once, until the server's new totals arrive.
describe("boardTotals", () => {
  const stage = (id: number) => ({ id, name: `Stage ${id}`, kind: "open" });
  const server = [{ stage_id: 1, deals: 186, value_cents: 192_763_200 }, { stage_id: 3, deals: 2, value_cents: 750 }];
  it("returns every stage in order, zeros included, with the server's totals whatever cards are loaded", () => {
    expect(boardTotals([stage(1), stage(2), stage(3)], server, [card(1, 1)], {})).toEqual([
      { stage_id: 1, deals: 186, value_cents: 192_763_200 },
      { stage_id: 2, deals: 0, value_cents: 0 },
      { stage_id: 3, deals: 2, value_cents: 750 },
    ]);
  });
  it("moves a moved card's count and value to its new stage, pending or answered", () => {
    const stages = [stage(1), { id: 12, name: "Sold", kind: "won" }];
    const moves: Moves = { 1: { stage: stages[1]!, pending: true }, 2: { stage: stages[1]!, pending: false } };
    expect(boardTotals(stages, server, [card(1, 1), card(2, 1), card(3, 1)], moves)).toEqual([
      { stage_id: 1, deals: 184, value_cents: 192_763_000 },
      { stage_id: 12, deals: 2, value_cents: 200 },
    ]);
  });
  it("counts nothing twice: a move to the stage the card is already in changes nothing, nor does a card of a stage not listed", () => {
    expect(boardTotals([stage(1)], server, [card(1, 1), card(9, 9)], { 1: { stage: stage(1), pending: false }, 9: { stage: stage(1), pending: true } })).toEqual([
      { stage_id: 1, deals: 187, value_cents: 192_763_300 },
    ]);
  });
});

// QF-4 fix round 1 (Minor 4): a column shows 100..81 and Show more brought 80..61; a card moves in and the refresh's newest 20 are the new card
// and 100..82. Card 81 left the newest 20 but is older than nothing loaded below it, so it stays loaded (with the moves answered) and Show
// more still starts below 61. With nothing brought by Show more the server's newest are complete, so nothing is kept.
describe("olderAfterRefresh", () => {
  const ids = (cards: BoardCard[]) => cards.map((c) => c.id);
  const range = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => card(from - i, 1));
  it("keeps the previous newest cards beside the older ones, so no card between them is lost", () => {
    const previous = range(100, 81);
    const next = [card(200, 1), ...range(100, 82)];
    const kept = olderAfterRefresh(previous, range(80, 61), next, {});
    expect(ids(kept)).toContain(81);
    expect(ids(kept).filter((id) => next.some((c) => c.id === id))).toEqual([]); // the server's own are drawn from the server's list
    expect(ids(kept)).toEqual([81, ...ids(range(80, 61))]);
  });
  it("lays an answered move on the cards it keeps, and keeps nothing when Show more brought nothing", () => {
    const sold = { id: 12, name: "Sold", kind: "won" };
    const kept = olderAfterRefresh([card(81, 1)], [card(80, 1)], [], { 80: { stage: sold, pending: false }, 81: { stage: sold, pending: true } });
    expect(kept.map((c) => [c.id, c.stage_id])).toEqual([[81, 1], [80, 12]]); // a pending move is still laid over by withMoves
    expect(olderAfterRefresh(range(100, 81), [], [card(200, 1), ...range(100, 82)], {})).toEqual([]);
  });
});

describe("ownerInitials (Task 86)", () => {
  it("takes up to two letters from the words of an email's name, by code points", () => {
    expect(ownerInitials("jane.doe@example.com")).toBe("JD");
    expect(ownerInitials("renan@example.com")).toBe("R");
    expect(ownerInitials("a_b-c+d@example.com")).toBe("AB");
    expect(ownerInitials("élodie.😀x@example.com")).toBe("É😀");
    expect(ownerInitials("")).toBe("?");
  });
});

// UI-1 (EN858): a funding client opens on funding; every other pack on its first pipeline, as before
describe("defaultPipeline", () => {
  const pipelines = [{ id: 1, key: "sales" }, { id: 2, key: "delivery" }, { id: 3, key: "business_funding" }, { id: 4, key: "personal_funding" }];
  it("a funding pack opens on Business funding, wherever it sits", () => {
    expect(defaultPipeline(pipelines, "funding")?.id).toBe(3);
  });
  it("a funding pack without Business funding, and every other pack, open on the first pipeline", () => {
    expect(defaultPipeline(pipelines.filter((p) => p.key !== "business_funding"), "credit-repair")?.id).toBe(1);
    expect(defaultPipeline(pipelines, "hvac")?.id).toBe(1);
    expect(defaultPipeline(pipelines, null)?.id).toBe(1);
    expect(defaultPipeline([], "funding")).toBeUndefined();
  });
});
