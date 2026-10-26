// Task R6a-6 (spec "Evidence tiers", Screen decision 9; EN428 C13, EN442): the call-back watch. Every 15 minutes [A] it reads each lead's
// test call that rang out or reached voicemail and has no answer yet (outreach_callback_watch, service role: the leads' test_call facts,
// light audit or full), decides with classifyCallback, and records the answer once (outreach_callback_set): a call in from that line within
// 48 clock hours is the call back; none by then is the end of the watch, which a full audit reads as `no_callback`. Then it rebuilds the
// findings of each full audit whose row changed (outreach_callback_rebuilds, through scopedDb for its client) and marks it rebuilt, so a
// rebuild that failed is offered again by the next run. One row's failure is its own (review M4): logged with its code, counted, and the
// job goes on.
import { DbError, ProviderError } from "@/lib/automation/errors";
import { rebuildAuditFindings } from "@/lib/business-audit/rebuild";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { type CallRow, callBack, callbackWatchEndsAt, classifyCallback } from "../callback-watch";
import type { Job } from "./index";

const code = (error: unknown) => (error instanceof ProviderError ? error.code : failureCode(error));

export const callbackJob: Job = {
  due: async (now) => now.getUTCMinutes() % 15 === 0,
  run: async (admin, now) => {
    const report = { watching: 0, calledBack: 0, noCallback: 0, rebuilt: 0, failed: 0 };
    const watched = await admin.rpc("outreach_callback_watch");
    if (watched.error) throw new DbError("read the watched test calls", watched.error.code);
    for (const w of watched.data ?? []) {
      try {
        const lead = { phone10: w.phone10, testCallAt: new Date(w.placed_at) };
        const calls = w.calls as CallRow[];
        const state = classifyCallback(calls, lead, now);
        if (state === "watching") {
          report.watching++;
          continue;
        }
        const set = await scopedDb(admin, w.client_id).rpc("outreach_callback_set", {
          p_lead_id: w.lead_id,
          p_call_id: w.call_id,
          // one of the two; the other null (the generated types read every argument as given)
          p_reply_at: (state === "called_back" ? callBack(calls, lead)!.at : null) as string,
          p_checked_until: (state === "no_callback" ? callbackWatchEndsAt(lead.testCallAt).toISOString() : null) as string,
        });
        if (set.error) throw new DbError("record the call back", set.error.code);
        if (state === "called_back") report.calledBack++;
        else report.noCallback++;
      } catch (error) {
        report.failed++;
        console.error("callback watch failed", { code: code(error), clientId: w.client_id, callId: w.call_id });
      }
    }
    const pending = await admin.rpc("outreach_callback_rebuilds");
    if (pending.error) throw new DbError("read the findings to rebuild", pending.error.code);
    for (const p of pending.data ?? []) {
      try {
        const db = scopedDb(admin, p.client_id);
        await rebuildAuditFindings(db, p.audit_id, p.zone ?? "UTC");
        const done = await db.rpc("outreach_callback_rebuilt", { p_call_id: p.call_id });
        if (done.error) throw new DbError("mark the findings rebuilt", done.error.code);
        report.rebuilt++;
      } catch (error) {
        report.failed++;
        console.error("callback findings rebuild failed", { code: code(error), clientId: p.client_id, auditId: p.audit_id });
      }
    }
    return report;
  },
};
