import { expect, test } from "vitest";
import {
  buildFolderTree, canAddFolder, canMoveFolder, type FolderRecord, folderPath, folderSummary, flattenTree, levels, pathWords, subtreeIds,
} from "@/lib/automation/folders";

// Task 97: Leads (Facebook ads (Spring promo), Website form), Appointments, Billing; positions tie, so names order them
const folders: FolderRecord[] = [
  { id: 4, parent_id: null, name: "Billing", position: 0 },
  { id: 1, parent_id: null, name: "Leads", position: 0 },
  { id: 2, parent_id: 1, name: "Website form", position: 0 },
  { id: 3, parent_id: 1, name: "facebook ads", position: 0 },
  { id: 5, parent_id: 3, name: "Spring promo", position: 0 },
  { id: 6, parent_id: null, name: "Appointments", position: 0 },
];
const counts = new Map<number | null, number>([[1, 1], [3, 2], [5, 1], [2, 2], [6, 3], [null, 4]]);
const tree = buildFolderTree(folders, counts);

test("the tree orders siblings by name and counts each folder's workflows with its subfolders'", () => {
  expect(flattenTree(tree.roots).map((n) => `${"-".repeat(n.depth - 1)}${n.name}:${n.own}/${n.total}`)).toEqual([
    "Appointments:3/3", "Billing:0/0", "Leads:1/6", "-facebook ads:2/3", "--Spring promo:1/1", "-Website form:2/2",
  ]);
});

test("position comes before the name", () => {
  const moved = buildFolderTree(folders.map((f) => (f.id === 4 ? { ...f, position: -1 } : f)));
  expect(moved.roots.map((n) => n.name)).toEqual(["Billing", "Appointments", "Leads"]);
});

test("a folder whose parent is out of sight sits at the top", () => {
  expect(buildFolderTree([{ id: 9, parent_id: 99, name: "Lost", position: 0 }]).roots.map((n) => n.name)).toEqual(["Lost"]);
});

test("the path and its words are the breadcrumbs", () => {
  expect(pathWords(folderPath(tree, 5))).toBe("Leads › facebook ads › Spring promo");
  expect(folderPath(tree, null)).toEqual([]);
  expect(folderPath(tree, 404)).toEqual([]);
});

test("subtrees and levels", () => {
  expect(subtreeIds(tree.byId.get(1)!)).toEqual([1, 3, 5, 2]);
  expect(levels(tree.byId.get(1)!)).toBe(3);
  expect(levels(tree.byId.get(5)!)).toBe(1);
});

test("a folder moves only where it stays within 3 levels and outside itself", () => {
  const leads = tree.byId.get(1)!;
  const ads = tree.byId.get(3)!;
  expect(canMoveFolder(tree, leads, null)).toBe(true);
  expect(canMoveFolder(tree, leads, 6)).toBe(false); // 1 + 3 levels
  expect(canMoveFolder(tree, ads, 6)).toBe(true); // 1 + 2
  expect(canMoveFolder(tree, ads, 2)).toBe(false); // 2 + 2
  expect(canMoveFolder(tree, ads, 5)).toBe(false); // its own subfolder
  expect(canMoveFolder(tree, ads, 3)).toBe(false); // itself
  expect(canMoveFolder(tree, ads, 404)).toBe(false);
});

test("a new folder goes anywhere above the third level", () => {
  expect(canAddFolder(tree, null)).toBe(true);
  expect(canAddFolder(tree, 3)).toBe(true);
  expect(canAddFolder(tree, 5)).toBe(false);
  expect(canAddFolder(tree, 404)).toBe(false);
});

test("a folder's summary says what it holds", () => {
  expect(folderSummary(tree.byId.get(3)!)).toBe("3 workflows · 1 subfolder");
  expect(folderSummary(tree.byId.get(5)!)).toBe("1 workflow");
  expect(folderSummary(tree.byId.get(4)!)).toBe("Empty");
});
