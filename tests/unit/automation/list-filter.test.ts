import { expect, test } from "vitest";
import { filterWorkflows, needsAttention, parseListParams } from "@/lib/automation/list-filter";
import type { WorkflowRow } from "@/lib/automation/load";

// Task 78: the Workflows list's filters live in the address (names, statuses, folder names and trigger kinds only, never contact data), and
// "Needs attention" is a rule the page states in words.
const row = (over: Partial<WorkflowRow>): WorkflowRow => ({
  id: 1,
  name: "Speed to lead",
  enabled: false,
  version: 1,
  starts: "When a new lead arrives",
  steps: 6,
  kinds: ["lead.received"],
  active: 0,
  waiting: 0,
  failed: 0,
  lastRun: null,
  needs: [],
  hints: [],
  unpublished: false,
  folderId: null,
  deleted: null,
  ...over,
});

test("parseListParams keeps q, status, folder, subfolders and trigger and drops anything else", () => {
  expect(parseListParams({ q: "  review ", status: "off", folder: "12", sub: "0", trigger: "contact.tag_added", contact: "Wendy", page: "2" })).toEqual({
    q: "review",
    status: "off",
    folder: "12",
    sub: false,
    trigger: "contact.tag_added",
  });
  for (const status of ["on", "off", "draft", "attention", "deleted"] as const) expect(parseListParams({ status })).toEqual({ status });
  // Task 97: a folder is its id, or "none" for the workflows in no folder; subfolders are in unless sub=0
  expect(parseListParams({ folder: "none" })).toEqual({ folder: "none" });
  expect(parseListParams({ folder: "12", sub: "1" })).toEqual({ folder: "12" });
  // a value that is not one of the list's own is dropped, never echoed: a made-up status, folder or trigger, a blank or too long search
  expect(parseListParams({ q: "   ", status: "Wendy", folder: "Sales", trigger: "wendy@example.com" })).toEqual({});
  expect(parseListParams({ folder: "0" })).toEqual({});
  expect(parseListParams({ folder: "1".repeat(19) })).toEqual({});
  expect(parseListParams({ q: "x".repeat(81) })).toEqual({});
  expect(parseListParams({ q: "x".repeat(80) })).toEqual({ q: "x".repeat(80) });
  // a key given twice reads its first value
  expect(parseListParams({ status: ["on", "off"], q: ["lead", "x"] })).toEqual({ status: "on", q: "lead" });
  expect(parseListParams({})).toEqual({});
});

test("Needs attention holds workflows with failed runs, or with needs while on", () => {
  expect(needsAttention(row({ failed: 2 }))).toBe(true); // failed runs, on or off
  expect(needsAttention(row({ enabled: true, failed: 1 }))).toBe(true);
  expect(needsAttention(row({ enabled: true, needs: ["Set up texting for this client"] }))).toBe(true);
  expect(needsAttention(row({ enabled: false, needs: ["Set up texting for this client"] }))).toBe(false); // nothing runs while it is off
  expect(needsAttention(row({ enabled: true, active: 4, waiting: 2 }))).toBe(false);
  expect(needsAttention(row({ failed: 3, deleted: "Deleted Oct 9 · removed for good Jan 7" }))).toBe(false); // the trash is not attention
});

test("filters combine: a folder's workflows and status off", () => {
  const rows = [
    row({ id: 1, name: "Speed to lead", folderId: 7 }),
    row({ id: 2, name: "Review request", folderId: 7, enabled: true }),
    row({ id: 3, name: "Lead follow-up", enabled: false }),
    row({ id: 4, name: "Old promo", folderId: 7, deleted: "Deleted Oct 9 · removed for good Jan 7" }),
    row({ id: 5, name: "New draft", folderId: 8, version: null, kinds: ["contact.tag_added"] }),
  ];
  const ids = (p: Parameters<typeof filterWorkflows>[1], scope?: Parameters<typeof filterWorkflows>[2]) => filterWorkflows(rows, p, scope).map((r) => r.id);
  // Task 95b: Off is published and switched off; a draft never published is under Drafts only, so the tabs add up to All
  expect(ids({ status: "off" }, new Set([7]))).toEqual([1]);
  expect(ids({ status: "off" })).toEqual([1, 3]);
  expect(ids({})).toEqual([1, 2, 3, 5]); // the trash only in its own view
  expect(ids({ status: "deleted" })).toEqual([4]);
  expect(ids({ status: "deleted" }, new Set([8]))).toEqual([]);
  expect(ids({ status: "on" })).toEqual([2]);
  expect(ids({ status: "draft" })).toEqual([5]); // never published
  expect(ids({ q: "LEAD" })).toEqual([1, 3]); // part of the name, any case
  expect(ids({ trigger: "contact.tag_added" })).toEqual([5]);
  expect(ids({ q: "review", status: "on" }, new Set([7]))).toEqual([2]);
  // Task 97: the scope is the folders shown (a folder and its subfolders), or null for the workflows in no folder
  expect(ids({}, new Set([7, 8]))).toEqual([1, 2, 5]);
  expect(ids({}, new Set([null]))).toEqual([3]);
  expect(ids({}, new Set())).toEqual([]);
});

test("listHref writes the filters in one order, and sub=0 only inside a folder", async () => {
  const { listHref } = await import("@/lib/automation/list-filter");
  expect(listHref("/w", {})).toBe("/w");
  expect(listHref("/w", { trigger: "lead.received", folder: "12", status: "off", q: "a b", sub: false })).toBe("/w?q=a+b&status=off&folder=12&trigger=lead.received&sub=0");
  expect(listHref("/w", { folder: "none", sub: false })).toBe("/w?folder=none");
  expect(listHref("/w", { sub: false })).toBe("/w");
});
