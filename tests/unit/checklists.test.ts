import { expect, test } from "vitest";
import { CHECKLIST_CONFLICT, checklistOf, checklistTasks } from "@/lib/checklists";

test("due dates are 23:59 on the client's local day plus due_in_days", () => {
  const now = new Date("2026-10-09T03:30:00Z"); // 22:30 Oct 8 in Chicago, 12:30 Oct 9 in Tokyo
  expect(checklistTasks([{ title: "Call", due_in_days: 1 }], now, "America/Chicago")).toEqual([{ title: "Call", due_at: "2026-10-10T04:59:00.000Z", checklist_item: 0 }]);
  expect(checklistTasks([{ title: "Call", due_in_days: 1 }], now, "Asia/Tokyo")[0]!.due_at).toBe("2026-10-10T14:59:00.000Z");
});

test("a due date across the fall-back change uses the new offset", () =>
  expect(checklistTasks([{ title: "x", due_in_days: 1 }], new Date("2026-10-31T17:00:00Z"), "America/Chicago")[0]!.due_at).toBe("2026-11-02T05:59:00.000Z"));

test("items keep their position as checklist_item; 0 days is today", () => {
  const now = new Date("2026-10-09T03:30:00Z");
  const tasks = checklistTasks([{ title: "A", due_in_days: 0 }, { title: "B", due_in_days: 2 }], now, "America/Chicago");
  expect(tasks.map((t) => [t.title, t.checklist_item, t.due_at])).toEqual([
    ["A", 0, "2026-10-09T04:59:00.000Z"], // Oct 8, 23:59 CDT
    ["B", 1, "2026-10-11T04:59:00.000Z"],
  ]);
});

test("a due date across the spring-forward change uses the new offset", () => {
  const now = new Date("2026-03-07T18:00:00Z"); // noon on Mar 7 in Chicago; clocks go forward on Mar 8
  expect(checklistTasks([{ title: "a", due_in_days: 0 }, { title: "b", due_in_days: 1 }], now, "America/Chicago").map((t) => t.due_at)).toEqual([
    "2026-03-08T05:59:00.000Z", // Mar 7, 23:59 CST (UTC-6)
    "2026-03-09T04:59:00.000Z", // Mar 8, 23:59 CDT (UTC-5)
  ]);
});

test("due dates roll over the end of the year", () => {
  const now = new Date("2026-12-31T20:00:00Z"); // 14:00 on Dec 31 in Chicago, 05:00 on Jan 1 in Tokyo
  expect(checklistTasks([{ title: "a", due_in_days: 0 }, { title: "b", due_in_days: 1 }], now, "America/Chicago").map((t) => t.due_at)).toEqual([
    "2027-01-01T05:59:00.000Z", // Dec 31, 23:59 CST
    "2027-01-02T05:59:00.000Z", // Jan 1, 23:59 CST
  ]);
  expect(checklistTasks([{ title: "a", due_in_days: 0 }], now, "Asia/Tokyo")[0]!.due_at).toBe("2027-01-01T14:59:00.000Z"); // Jan 1, 23:59 JST
});

test("an empty list makes no tasks", () => expect(checklistTasks([], new Date(), "UTC")).toEqual([]));

test("the conflict target names the columns of tasks_checklist_once, in order", () =>
  expect(CHECKLIST_CONFLICT).toBe("opportunity_id,checklist_stage_id,checklist_item"));

test("checklistOf reads only a valid list", () => {
  expect(checklistOf([{ title: "A", due_in_days: 2 }])).toEqual([{ title: "A", due_in_days: 2 }]);
  for (const raw of [null, undefined, {}, "x", 7, [], [{ title: "", due_in_days: 1 }]]) expect(checklistOf(raw)).toEqual([]);
});

test("checklistOf refuses a list with one bad item, an unknown key, a bad due_in_days or more than 30 items", () => {
  const good = { title: "A", due_in_days: 1 };
  expect(checklistOf([good, { title: "B" }])).toEqual([]);
  expect(checklistOf([{ ...good, extra: true }])).toEqual([]);
  for (const due_in_days of [-1, 366, 1.5, "2"]) expect(checklistOf([{ title: "A", due_in_days }])).toEqual([]);
  expect(checklistOf(Array.from({ length: 30 }, () => good))).toHaveLength(30);
  expect(checklistOf(Array.from({ length: 31 }, () => good))).toEqual([]);
});
