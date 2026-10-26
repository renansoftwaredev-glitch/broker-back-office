// Task R6a-6 fix round 1 (review M4, EN442): the callback job reads the leads' test_call facts. One failing row is its own (logged with
// its code, counted, and the job goes on), and a findings rebuild that fails is offered again by the next run until it is done.
import { afterEach, expect, test, vi } from "vitest";

vi.mock("@/lib/business-audit/rebuild", () => ({ rebuildAuditFindings: vi.fn(async () => undefined) }));

import { rebuildAuditFindings } from "@/lib/business-audit/rebuild";
import type { Admin } from "@/lib/outreach/jobs";
import { callbackJob } from "@/lib/outreach/jobs/callback";

afterEach(() => vi.restoreAllMocks());

const NOW = new Date("2026-10-26T15:00:00Z");
const row = (call: number, client: number, placed: string) => ({ client_id: client, lead_id: call * 10, call_id: call, placed_at: placed, phone10: "8135550142", zone: "UTC", calls: [] });
const OVER = "2026-10-24T14:00:00Z"; // 49 hours before NOW: no call back
type Rpc = (name: string, args: Record<string, unknown>) => { data: unknown; error: { code: string } | null };
const admin = (rpc: Rpc) => {
  const seen: [string, Record<string, unknown>][] = [];
  const fake = { rpc: async (name: string, args: Record<string, unknown> = {}) => (seen.push([name, args]), rpc(name, args)) } as unknown as Admin;
  return { fake, seen };
};

test("one row that fails is its own: logged with its code, counted, and the next row is still answered", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { fake, seen } = admin((name, args) => {
    if (name === "outreach_callback_watch") return { data: [row(101, 1, OVER), row(202, 2, OVER)], error: null };
    if (name === "outreach_callback_set") return args.p_call_id === 101 ? { data: null, error: { code: "57014" } } : { data: null, error: null };
    return { data: [], error: null };
  });
  expect(await callbackJob.run(fake, NOW, Date.now() + 60_000)).toEqual({ watching: 0, calledBack: 0, noCallback: 1, rebuilt: 0, failed: 1 });
  expect(seen.filter(([n]) => n === "outreach_callback_set").map(([, a]) => a.p_call_id)).toEqual([101, 202]);
  expect(seen.find(([n, a]) => n === "outreach_callback_set" && a.p_call_id === 202)![1]).toMatchObject({
    p_client_id: 2, p_lead_id: 2020, p_reply_at: null, p_checked_until: "2026-10-26T14:00:00.000Z",
  });
  expect(log).toHaveBeenCalledWith("callback watch failed", { code: "DB_57014", clientId: 1, callId: 101 });
});

test("the findings are rebuilt from the job's own list, so one that failed is rebuilt by a later run", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(rebuildAuditFindings).mockImplementation(async (_db, auditId) => {
    if (auditId === 9) throw new Error("boom");
  });
  const { fake, seen } = admin((name) => {
    if (name === "outreach_callback_rebuilds") {
      return { data: [{ client_id: 2, call_id: 202, audit_id: 7, zone: "America/Chicago" }, { client_id: 3, call_id: 303, audit_id: 9, zone: "UTC" }], error: null };
    }
    return { data: [], error: null };
  });
  expect(await callbackJob.run(fake, NOW, Date.now() + 60_000)).toEqual({ watching: 0, calledBack: 0, noCallback: 0, rebuilt: 1, failed: 1 });
  expect(vi.mocked(rebuildAuditFindings).mock.calls.map(([, audit, zone]) => [audit, zone])).toEqual([[7, "America/Chicago"], [9, "UTC"]]);
  // only the one rebuilt is marked: the other stays on the list for the next run
  expect(seen.filter(([n]) => n === "outreach_callback_rebuilt").map(([, a]) => [a.p_client_id, a.p_call_id])).toEqual([[2, 202]]);
});
