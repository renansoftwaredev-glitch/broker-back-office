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
  folder: null,
  deleted: null,
  ...over,
});

test("parseListParams keeps q, status, folder and trigger and drops anything else", () => {
  expect(parseListParams({ q: "  review ", status: "off", folder: " Sales ", trigger: "contact.tag_added", contact: "Wendy", page: "2" })).toEqual({
    q: "review",
    status: "off",
    folder: "Sales",
    trigger: "contact.tag_added",
  });
  for (const status of ["on", "off", "draft", "attention", "deleted"] as const) expect(parseListParams({ status })).toEqual({ status });
  // a value that is not one of the list's own is dropped, never echoed: a made-up status or trigger, a blank or too long search or folder
  expect(parseListParams({ q: "   ", status: "Wendy", folder: "x".repeat(61), trigger: "wendy@example.com" })).toEqual({});
  expect(parseListParams({ q: "x".repeat(81) })).toEqual({});
  expect(parseListParams({ q: "x".repeat(80), folder: "😀".repeat(60) })).toEqual({ q: "x".repeat(80), folder: "😀".repeat(60) });
  // a key given twice reads its first value
  expect(parseListParams({ status: ["on", "off"], q: ["lead", "x"] })).toEqual({ status: "on", q: "lead" });
  expect(parseListParams({})).toEqual({});
});

test("Needs attention holds workflows with failed runs, or with needs while on", () => {
  expect(needsAttention(row({ failed: 2 }))).toBe(true); // failed runs, on or off
  expect(needsAttention(row({ enabled: true, failed: 1 }))).toBe(true);
  expect(needsAttention(row({ enabled: true, needs: ["Connect Twilio to send texts"] }))).toBe(true);
  expect(needsAttention(row({ enabled: false, needs: ["Connect Twilio to send texts"] }))).toBe(false); // nothing runs while it is off
  expect(needsAttention(row({ enabled: true, active: 4, waiting: 2 }))).toBe(false);
  expect(needsAttention(row({ failed: 3, deleted: "Deleted Oct 9 · removed for good Jan 7" }))).toBe(false); // the trash is not attention
});

test("filters combine: folder Sales and status off", () => {
  const rows = [
    row({ id: 1, name: "Speed to lead", folder: "Sales" }),
    row({ id: 2, name: "Review request", folder: "Sales", enabled: true }),
    row({ id: 3, name: "Lead follow-up", enabled: false }),
    row({ id: 4, name: "Old promo", folder: "Sales", deleted: "Deleted Oct 9 · removed for good Jan 7" }),
    row({ id: 5, name: "New draft", folder: "Sales", version: null, kinds: ["contact.tag_added"] }),
  ];
  const ids = (p: Parameters<typeof filterWorkflows>[1]) => filterWorkflows(rows, p).map((r) => r.id);
  // Task 95b: Off is published and switched off; a draft never published is under Drafts only, so the tabs add up to All
  expect(ids({ folder: "Sales", status: "off" })).toEqual([1]);
  expect(ids({ status: "off" })).toEqual([1, 3]);
  expect(ids({})).toEqual([1, 2, 3, 5]); // the trash only in its own view
  expect(ids({ status: "deleted" })).toEqual([4]);
  expect(ids({ status: "on" })).toEqual([2]);
  expect(ids({ status: "draft" })).toEqual([5]); // never published
  expect(ids({ q: "LEAD" })).toEqual([1, 3]); // part of the name, any case
  expect(ids({ trigger: "contact.tag_added" })).toEqual([5]);
  expect(ids({ folder: "Sales", q: "review", status: "on" })).toEqual([2]);
  expect(ids({ folder: "Nowhere" })).toEqual([]);
});
