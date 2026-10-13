import { expect, test } from "vitest";
import { digestSentence } from "@/lib/automation/executors";

// Task 23: the daily summary is one fixed sentence (mode A) made from client_daily_digest's numbers only.
test("the daily summary is one fixed sentence, money with cents and commas, one and many in plain words", () => {
  const row = { new_leads: 3, deals_won: 1, won_cents: 120_000, tasks_due: 4, tasks_overdue: 2, collected_cents: 0 };
  expect(digestSentence(row)).toBe("Yesterday: 3 new leads, 1 deal won ($1,200.00). Today: 4 tasks due, 2 overdue.");
  expect(digestSentence({ ...row, new_leads: 1, deals_won: 2, won_cents: 123_456_789, tasks_due: 1, tasks_overdue: 0 })).toBe(
    "Yesterday: 1 new lead, 2 deals won ($1,234,567.89). Today: 1 task due, 0 overdue.",
  );
  expect(digestSentence({ ...row, new_leads: 0, deals_won: 0, won_cents: 0, tasks_due: 0, tasks_overdue: 0 })).toBe(
    "Yesterday: 0 new leads, 0 deals won ($0.00). Today: 0 tasks due, 0 overdue.",
  );
});
