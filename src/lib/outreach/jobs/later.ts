// Task R6f-2 (carry C251; Ruling EN482 R1, option b): a not-now reply's answer is drafted from fresh findings on the day it gave. Every
// minute the job lists Trifecta's own not-now replies whose day has come in the account's zone, with no answer drafted on that day and none
// that went (outreach_later_due), and works each through scopedDb for its client (answerLater): with no audit of the company started on its
// day, a light audit starts (automated checks only, the month's light cap, no person task; the audit worker reads the site); once that audit
// is no longer running, or LATER_WAIT_MS after it started, or when none can start, the answer is drafted from what the sheet then holds
// (draftAnswer; its footer names the newest site read whatever its age, EN482). A person's "Draft the answer" drafts at once, as before.
// One reply's failure is its own: logged with its code, tried again the next minute.
import { DbError } from "@/lib/automation/errors";
import { startLightAudit } from "@/lib/business-audit/server";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { scopedDb } from "@/lib/sync/scoped-db";
import { draftAnswer } from "../answers";
import { codeOf, type Job } from "./index";

/** [A] how long a not-now answer waits for its light audit: as long as Health waits before it calls a light check stuck (outreach_light_stuck). */
export const LATER_WAIT_MS = 2 * 3_600_000;
// no audit can start: the site asked not to be read (BA002), the month's light checks are used (BA008); another audit of the company is
// running (BA004), waited for until LATER_WAIT_MS into the day
const CANNOT_START = new Set(["BA002", "BA004", "BA008"]);

/** A due reply (outreach_later_due): its company, the site and pack its newest audit read, its day's start, the audit started on that day. */
export type LaterRow = {
  client_id: number; message_id: number; company_id: number | null; url: string | null; pack_key: string | null; day_start: string;
  audit_status: string | null; audit_started_at: string | null;
};

/** What a due reply needs now: its light audit started, its answer drafted, or to wait for the audit. Pure. */
export function laterStep(row: Pick<LaterRow, "company_id" | "url" | "audit_status" | "audit_started_at">, now: Date): "start" | "draft" | "wait" {
  if (row.audit_started_at === null) return row.company_id === null || row.url === null ? "draft" : "start";
  if (row.audit_status !== "running") return "draft";
  return now.getTime() - Date.parse(row.audit_started_at) >= LATER_WAIT_MS ? "draft" : "wait";
}

/** One due reply: what it did (its light audit started, its answer drafted, or still waiting). A failure to start, but CANNOT_START's, throws. */
export async function answerLater(db: ScopedDb, row: LaterRow, now: Date): Promise<"started" | "drafted" | "waiting"> {
  const step = laterStep(row, now);
  if (step === "wait") return "waiting";
  if (step === "start") {
    try {
      await startLightAudit(db, { companyId: row.company_id!, url: row.url!, packKey: row.pack_key ?? "" });
      return "started";
    } catch (failure) {
      const code = failure instanceof DbError ? failure.code : undefined;
      if (code === undefined || !CANNOT_START.has(code)) throw failure;
      if (code === "BA004" && now.getTime() - Date.parse(row.day_start) < LATER_WAIT_MS) return "waiting";
    }
  }
  await draftAnswer(db, row.message_id, { now });
  return "drafted";
}

export const laterJob: Job = {
  due: async () => true,
  run: async (admin, now, deadline) => {
    const { data, error } = await admin.rpc("outreach_later_due", { p_at: now.toISOString() });
    if (error) throw new DbError("list the not-now replies due", error.code);
    const report = { started: 0, drafted: 0, waiting: 0, failed: 0 };
    for (const row of (data ?? []) as LaterRow[]) {
      if (Date.now() >= deadline) break;
      try {
        report[await answerLater(scopedDb(admin, row.client_id), row, now)]++;
      } catch (failure) {
        report.failed++;
        console.error("not-now answer failed", { code: codeOf(failure), clientId: row.client_id, messageId: row.message_id });
      }
    }
    return report;
  },
};
