import { describe, expect, it } from "vitest";
import { stageChangeText } from "@/lib/format";
import { type BoardCard, type Moves, moveCard, ownerInitials, stageTotals, stillPending, withMoves, without } from "@/lib/pipelines/board";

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

describe("ownerInitials (Task 86)", () => {
  it("takes up to two letters from the words of an email's name, by code points", () => {
    expect(ownerInitials("jane.doe@example.com")).toBe("JD");
    expect(ownerInitials("renan@example.com")).toBe("R");
    expect(ownerInitials("a_b-c+d@example.com")).toBe("AB");
    expect(ownerInitials("élodie.😀x@example.com")).toBe("É😀");
    expect(ownerInitials("")).toBe("?");
  });
});
