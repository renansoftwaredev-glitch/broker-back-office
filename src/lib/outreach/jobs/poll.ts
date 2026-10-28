// Task R6d-1 (the plan's job table: poll, every 5 minutes; spec R6d "Reading"; EN428 C13): reads Trifecta's own outreach mailboxes. Each run
// (the worker's minute) lists the connected, readable mailboxes not read for 4.5 minutes (outreach_poll_due), so each is read about every 5
// minutes, and reads each through scopedDb for its client (pollMailbox: replies, bounces, stops, Google's warnings). One mailbox's failure is
// its own: logged with its code, its cursor kept, the next mailbox read; it is read again at the next run. The run stops at its deadline.
import { DbError } from "@/lib/automation/errors";
import { scopedDb } from "@/lib/sync/scoped-db";
import { pollMailbox } from "../replies/poll";
import { codeOf, type Job } from "./index";

export const pollJob: Job = {
  due: async () => true,
  run: async (admin, now, deadline) => {
    const { data, error } = await admin.rpc("outreach_poll_due", { p_at: now.toISOString() });
    if (error) throw new DbError("list the mailboxes to read", error.code);
    const report = { mailboxes: 0, read: 0, bounces: 0, stops: 0, failed: 0 };
    for (const row of data ?? []) {
      if (Date.now() >= deadline) break;
      try {
        const done = await pollMailbox(scopedDb(admin, row.client_id), row.mailbox_id, { now, deadline });
        report.mailboxes++;
        report.read += done.read;
        report.bounces += done.bounces;
        report.stops += done.stops;
      } catch (failure) {
        report.failed++;
        console.error("mailbox poll failed", { code: codeOf(failure), clientId: row.client_id, mailboxId: row.mailbox_id });
      }
    }
    return report;
  },
};
