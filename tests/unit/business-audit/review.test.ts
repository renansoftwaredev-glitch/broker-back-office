import { beforeEach, expect, test, vi } from "vitest";
import type { AuditDetail } from "@/lib/business-audit/load";
import { fake } from "../actions/fake-supabase";

// Task AR-4a (ai-readiness-spec.md revision 2.1, §3 "Review and freeze", §5 items 3 and 4): the review reads the owner interview with the
// member's own session (row-level security), as it reads the rest of the audit, its answers through AR-2's reader (never trusting the row),
// and the switch Show hours and money back (Assumption) is off unless the reviewer turned it on (PG5b).
vi.mock("@/lib/data/load", () => ({ getOwnAccount: async () => null }));
const { reportInput } = await import("@/lib/business-audit/review");

const audit = { id: 9, packKey: null } as AuditDetail;
const row = {
  status: "done", business_type: "job_estimate", how: "phone", owner_agreed_at: "2026-11-05T15:00:00Z", not_health_at: "2026-11-05T15:00:00Z",
  finished_at: "2026-11-05T15:30:00.123456+00:00", updated_at: "2026-11-05T15:30:00.123456+00:00",
  // hours_answering is outside its question's bound (0.5 to 80): the reader drops that value alone
  answers: { office_hours_week: 30, wage: 22, tasks: ["answering"], hours_answering: 900, goal: "money" },
};

beforeEach(() => {
  fake.reset();
  fake.ok("clients.select", { timezone: "America/Chicago", agencies: { name: "Trifecta" } });
});

test("the review loads the interview through the member's session, its answers through AR-2's reader", async () => {
  fake.ok("business_audit_interviews.select", row);
  const got = await reportInput(fake.client() as never, 7, audit, { show: {}, evidencePage: false });
  expect(got.interview).toEqual({
    status: "done", businessType: "job_estimate", how: "phone", ownerAgreed: true, notHealth: true,
    answers: { office_hours_week: 30, wage: 22, tasks: ["answering"], goal: "money" },
    savedAt: "2026-11-05T15:30:00.123456+00:00", finishedAt: "2026-11-05T15:30:00.123456+00:00",
  });
  expect(fake.one("business_audit_interviews.select").filters).toEqual([["eq", "client_id", 7], ["eq", "audit_id", 9], ["maybeSingle"]]);
});

test("no interview taken: none", async () => {
  expect((await reportInput(fake.client() as never, 7, audit, { show: {}, evidencePage: false })).interview).toBeNull();
});

test("the switch is off unless the reviewer turned it on (PG5b)", async () => {
  expect((await reportInput(fake.client() as never, 7, audit, { show: {}, evidencePage: false })).show_readiness_figures).toBe(false);
  expect((await reportInput(fake.client() as never, 7, audit, { show: {}, evidencePage: false, readinessFigures: true })).show_readiness_figures).toBe(true);
});

test("a failed interview read stops the review, naming only the database code", async () => {
  fake.fail("business_audit_interviews.select", { code: "42501", message: "row data here" });
  await expect(reportInput(fake.client() as never, 7, audit, { show: {}, evidencePage: false })).rejects.toThrow("could not load the owner interview (database error 42501)");
});
