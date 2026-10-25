// One-off messages (Task 38) before the database is asked: Task C200 fix round 1 (M2, EN422).
import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { type OneOff, oneOffProblem, type Recipient } from "@/lib/automation/one-off";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const to: Recipient = {
  clientId: 3,
  contactId: 21,
  client: { name: "Northside", timezone: "America/Chicago", booking_url: null, review_url: null, pack_key: null, demo: true },
  contact: { first_name: "Ana", last_name: null, email: "ana@example.test" },
  location: null,
  settings: null,
};
const message = (body: string): OneOff => ({ channel: "email", subject: "Your visit", body, requestId: "r-1", userId: null });

// a one-off message has no appointment's change links and no pay link unless the caller gives one: a message made only of their sentences
// is refused, never sent empty
test("a one-off message left with nothing once the sentences of links it has not got drop is refused, never sent empty", () => {
  const db = {} as ScopedDb;
  for (const body of ["Pick a new time here: {{appointment.reschedule_link}}", "To cancel online: {{appointment.cancel_link}}\nPay here: {{invoice.pay_link}}"]) {
    expect(oneOffProblem(db, to, message(body)), body).toEqual({ ok: false, error: "Nothing is left to send once the sentences with links it cannot give are left out." });
  }
  expect(oneOffProblem(db, to, message("See you soon.\nNeed a new time? {{appointment.reschedule_link}}"))).toBeNull();
});
