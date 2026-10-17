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

// Task 97 fix round 1 (I1): the delete question says what goes where: the folder's own workflows, then its subfolders with what is in them
test("deleteWords says where the folder's own workflows and its subfolders go, and that no workflow is deleted", async () => {
  const { deleteWords } = await import("@/lib/automation/folders");
  // Leads: 1 of its own; Facebook ads (3, with Spring promo) and Website form (2) inside it; at the top
  expect(deleteWords(tree, tree.byId.get(1)!)).toEqual([
    "Its 1 workflow goes to Not in a folder.",
    "facebook ads and Website form (with the 5 workflows in them) move to the top of the folder list.",
    "No workflow is deleted.",
  ]);
  // facebook ads: 2 of its own and Spring promo inside, in Leads
  expect(deleteWords(tree, tree.byId.get(3)!)).toEqual([
    "Its 2 workflows go into Leads.",
    "Spring promo (with the 1 workflow in it) moves into Leads.",
    "No workflow is deleted.",
  ]);
  // a subfolder with nothing in it says so; an empty folder is just empty
  const bare = buildFolderTree([...folders, { id: 7, parent_id: 4, name: "Old", position: 0 }], counts);
  expect(deleteWords(bare, bare.byId.get(4)!)).toEqual(["Old moves to the top of the folder list.", "No workflow is deleted."]);
  expect(deleteWords(tree, tree.byId.get(4)!)).toEqual(["It is empty."]);
  // three subfolders are listed with commas
  const three = buildFolderTree([
    { id: 1, parent_id: null, name: "Top", position: 0 },
    { id: 2, parent_id: 1, name: "A", position: 0 },
    { id: 3, parent_id: 1, name: "B", position: 0 },
    { id: 4, parent_id: 1, name: "C", position: 0 },
  ]);
  expect(deleteWords(three, three.byId.get(1)!)[0]).toBe("A, B and C move to the top of the folder list.");
});

// C69 (Task 97 re-review n1): the sentence after a delete says what actually moved (workflows, subfolders or both) and where
test("deletedWords says what the deleted folder held and where it went, and only that", async () => {
  const { deletedWords } = await import("@/lib/automation/folders");
  expect(deletedWords(tree, tree.byId.get(1)!)).toBe(
    "Deleted the folder Leads. Its 1 workflow went to Not in a folder. facebook ads and Website form moved to the top of the folder list.",
  );
  expect(deletedWords(tree, tree.byId.get(3)!)).toBe("Deleted the folder facebook ads. Its 2 workflows went into Leads. Spring promo moved into Leads.");
  // workflows only, in a subfolder two levels down
  expect(deletedWords(tree, tree.byId.get(5)!)).toBe("Deleted the folder Spring promo. Its 1 workflow went into Leads › facebook ads.");
  // subfolders only
  const bare = buildFolderTree([...folders, { id: 7, parent_id: 4, name: "Old", position: 0 }], counts);
  expect(deletedWords(bare, bare.byId.get(4)!)).toBe("Deleted the folder Billing. Old moved to the top of the folder list.");
  // nothing in it
  expect(deletedWords(tree, tree.byId.get(4)!)).toBe("Deleted the folder Billing.");
});
