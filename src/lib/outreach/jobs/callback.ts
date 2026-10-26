// Task R6a-6 (spec "Evidence tiers", Screen decision 9; EN428 C13): the call-back watch. Every 15 minutes [A] it reads each missed dialer
// test call still watched (outreach_callback_watch, service role, Trifecta's own audits only by construction: only a dialer test call has a
// call on its row), decides with classifyCallback, and records the answer once (outreach_callback_set): a call in from that line within 48
// clock hours is the call back; none by then is the end of the watch, which the audit reads as `no_callback`. The audit's findings are then
// rebuilt for that client through scopedDb.
import { DbError } from "@/lib/automation/errors";
import { rebuildAuditFindings } from "@/lib/business-audit/rebuild";
import { scopedDb } from "@/lib/sync/scoped-db";
import { type CallRow, callBack, callbackWatchEndsAt, classifyCallback } from "../callback-watch";
import type { Job } from "./index";

export const callbackJob: Job = {
  due: async (now) => now.getUTCMinutes() % 15 === 0,
  run: async (admin, now) => {
    const { data, error } = await admin.rpc("outreach_callback_watch");
    if (error) throw new DbError("read the watched test calls", error.code);
    const report = { watching: 0, calledBack: 0, noCallback: 0 };
    for (const w of data ?? []) {
      const lead = { phone10: w.phone10, testCallAt: new Date(w.placed_at) };
      const calls = w.calls as CallRow[];
      const state = classifyCallback(calls, lead, now);
      if (state === "watching") {
        report.watching++;
        continue;
      }
      const db = scopedDb(admin, w.client_id);
      const set = await db.rpc("outreach_callback_set", {
        p_test_id: w.test_id,
        // one of the two; the other null (the generated types read every argument as given)
        p_reply_at: (state === "called_back" ? callBack(calls, lead)!.at : null) as string,
        p_checked_until: (state === "no_callback" ? callbackWatchEndsAt(lead.testCallAt).toISOString() : null) as string,
      });
      if (set.error) throw new DbError("record the call back", set.error.code);
      if (set.data !== null) await rebuildAuditFindings(db, set.data, w.zone ?? "UTC");
      if (state === "called_back") report.calledBack++;
      else report.noCallback++;
    }
    return report;
  },
};
