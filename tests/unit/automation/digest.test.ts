import { expect, test } from "vitest";
import { digestSentence } from "@/lib/automation/executors";

// Task 23: the daily summary is made from client_daily_digest's numbers only (mode A). Task 101: what the owner acts on, one line each:
// yesterday's new leads, won deals and money in, the replies waiting for an answer, and today's tasks.
test("the daily summary: money with cents and commas, one and many in plain words", () => {
  const row = { new_leads: 3, deals_won: 1, won_cents: 120_000, tasks_due: 4, tasks_overdue: 2, collected_cents: 45_050, replies_waiting: 5 };
  expect(digestSentence(row)).toBe(
    "Yesterday: 3 new leads, 1 deal won ($1,200.00), $450.50 came in.\nWaiting for an answer: 5 replies.\nToday: 4 tasks due, 2 overdue.",
  );
  expect(digestSentence({ ...row, new_leads: 1, deals_won: 2, won_cents: 123_456_789, collected_cents: 0, replies_waiting: 1, tasks_due: 1, tasks_overdue: 0 })).toBe(
    "Yesterday: 1 new lead, 2 deals won ($1,234,567.89), $0.00 came in.\nWaiting for an answer: 1 reply.\nToday: 1 task due, 0 overdue.",
  );
  expect(digestSentence({ ...row, new_leads: 0, deals_won: 0, won_cents: 0, collected_cents: 0, replies_waiting: 0, tasks_due: 0, tasks_overdue: 0 })).toBe(
    "Yesterday: 0 new leads, 0 deals won ($0.00), $0.00 came in.\nWaiting for an answer: 0 replies.\nToday: 0 tasks due, 0 overdue.",
  );
});

// EN10: a funding or credit-repair client's money is read only with the money grant, and the team email's stored copy is read by every
// member, so its summary leaves the amounts out
test("without money: no amounts at all", () => {
  const row = { new_leads: 3, deals_won: 1, won_cents: 120_000, tasks_due: 4, tasks_overdue: 2, collected_cents: 45_050, replies_waiting: 5 };
  const words = digestSentence(row, false);
  expect(words).toBe("Yesterday: 3 new leads, 1 deal won.\nWaiting for an answer: 5 replies.\nToday: 4 tasks due, 2 overdue.");
  expect(words).not.toMatch(/\$/);
});
