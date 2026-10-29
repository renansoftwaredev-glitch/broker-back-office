// Task R6f-2 (carry C251; Ruling EN482 R1, option b): on a not-now reply's day, its answer is drafted from fresh findings. With no audit of
// the company started on its day, a light audit starts; the answer is drafted once that audit is no longer running, or LATER_WAIT_MS after
// it started [A], or at once when none can start (a site that asked not to be read, the month's light checks used); another audit of the
// company already running is waited for until LATER_WAIT_MS into the day, then the answer is drafted from what exists.
import { beforeEach, expect, test, vi } from "vitest";

const drafted = vi.hoisted(() => ({ ids: [] as number[] }));
vi.mock("@/lib/outreach/answers", () => ({ draftAnswer: async (_db: unknown, id: number) => (drafted.ids.push(id), { checkId: 1 }) }));

import type { ScopedDb } from "@/lib/sync/scoped-db";
import { answerLater, LATER_WAIT_MS, type LaterRow, laterStep } from "@/lib/outreach/jobs/later";

const NOW = new Date("2026-11-03T15:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const row = (over: Partial<LaterRow> = {}): LaterRow => ({
  client_id: 1, message_id: 7, company_id: 3, url: "https://harbor.example/", pack_key: "hvac", day_start: ago(6 * 3_600_000), audit_status: null, audit_started_at: null, ...over,
});
// a scoped database whose light audit start answers `error` (null: started) and records the call
function db(error: string | null) {
  const calls: { name: string; args: unknown }[] = [];
  const scoped = { rpc: async (name: string, args: unknown) => (calls.push({ name, args }), error ? { data: null, error: { code: error } } : { data: 41, error: null }) };
  return { calls, scoped: scoped as unknown as ScopedDb };
}
beforeEach(() => void (drafted.ids = []));

test("the step: start an audit, wait for it, or draft", () => {
  expect(laterStep(row(), NOW)).toBe("start");
  expect(laterStep(row({ company_id: null }), NOW)).toBe("draft"); // no company: nothing to read
  expect(laterStep(row({ url: null }), NOW)).toBe("draft"); // no site known
  expect(laterStep(row({ audit_status: "running", audit_started_at: ago(LATER_WAIT_MS - 1) }), NOW)).toBe("wait");
  expect(laterStep(row({ audit_status: "running", audit_started_at: ago(LATER_WAIT_MS) }), NOW)).toBe("draft"); // it did not land in time
  for (const status of ["auto_done", "auto_failed", "review", "done", "failed"]) {
    expect(laterStep(row({ audit_status: status, audit_started_at: ago(60_000) }), NOW), status).toBe("draft");
  }
});

test("a light audit starts with the company's site and pack, and nothing is drafted yet", async () => {
  const { calls, scoped } = db(null);
  expect(await answerLater(scoped, row(), NOW)).toBe("started");
  expect(calls).toEqual([{ name: "business_audit_light_start", args: { p_company_id: 3, p_url: "https://harbor.example/", p_pack_key: "hvac" } }]);
  expect(drafted.ids).toEqual([]);
});

test("when no audit can start, the answer is drafted at once from what exists", async () => {
  for (const code of ["BA002", "BA008"]) {
    drafted.ids = [];
    expect(await answerLater(db(code).scoped, row(), NOW), code).toBe("drafted");
    expect(drafted.ids, code).toEqual([7]);
  }
});

test("another audit of the company running is waited for until LATER_WAIT_MS into the day, then the answer is drafted", async () => {
  expect(await answerLater(db("BA004").scoped, row({ day_start: ago(LATER_WAIT_MS - 1) }), NOW)).toBe("waiting");
  expect(drafted.ids).toEqual([]);
  expect(await answerLater(db("BA004").scoped, row({ day_start: ago(LATER_WAIT_MS) }), NOW)).toBe("drafted");
  expect(drafted.ids).toEqual([7]);
});

test("any other failure to start is the reply's own (thrown, tried again next minute); waiting drafts nothing", async () => {
  await expect(answerLater(db("57014").scoped, row(), NOW)).rejects.toMatchObject({ code: "57014" });
  expect(await answerLater(db(null).scoped, row({ audit_status: "running", audit_started_at: ago(60_000) }), NOW)).toBe("waiting");
  expect(await answerLater(db(null).scoped, row({ company_id: null }), NOW)).toBe("drafted");
  expect(drafted.ids).toEqual([7]);
});
