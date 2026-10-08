import { describe, expect, it } from "vitest";
import { stageChangeText } from "@/lib/format";
import { type BoardCard, moveCard, statusLabel } from "@/lib/pipelines/board";

const card = (id: number, stage_id: number): BoardCard => ({ id, name: `Deal ${id}`, value: "$1.00", status: "open", stage_id, contact: null });

describe("moveCard", () => {
  it("moves one deal and sets its status from the stage kind", () => {
    const moved = moveCard([card(1, 10), card(2, 10)], 1, { id: 12, name: "Sold", kind: "won" });
    expect(moved[0]).toMatchObject({ id: 1, stage_id: 12, status: "won" });
    expect(moved[1]).toEqual(card(2, 10));
  });

  it("reopens a closed deal when it moves to an open stage", () => {
    const closed = { ...card(1, 12), status: "won" };
    expect(moveCard([closed], 1, { id: 10, name: "New", kind: "open" })[0]).toMatchObject({ stage_id: 10, status: "open" });
  });

  it("does not change the list it was given", () => {
    const before = [card(1, 10)];
    moveCard(before, 1, { id: 12, name: "Sold", kind: "won" });
    expect(before[0]).toEqual(card(1, 10));
  });
});

describe("statusLabel", () => {
  it("writes the status in words", () => {
    expect([statusLabel("open"), statusLabel("won"), statusLabel("lost")]).toEqual(["Open", "Won", "Lost"]);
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
