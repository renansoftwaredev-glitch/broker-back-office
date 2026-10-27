// Task R6a-5 (spec "What runs, every weekday"; the plan's job table: 05:00 in each run's zone, and a kick after Start): the find job. It is
// due every minute: findDay sets each run's pull once a weekday from 05:00 in the run's own zone, and every call goes on with what is left
// (checking businesses, qualifying leads whose light audit is done). It works each running prospecting run of Trifecta's own account
// (outbound_find_runs: never a client in Deleted or a demo agency) through scopedDb for its client; one run's failure is its own.
// ponytail: the runs share the job's time one after the other; split it per run if Trifecta ever runs many at once.
// Task R6a-7 (EN428 C3): step 10. Each lead that reaches Ready gets its CRM contact (outbound_lead_contact: the address, the main line, the
// finder's company; it starts no workflow), then its first email (R6b-2's draftOutreachForLead, step 1), which waits with the lead in Ready
// to approve. findDay calls the hook once per lead and logs a failure's code; the lead stays in Ready without an email. findRun is also the
// kick after Start (src/lib/actions/prospecting.ts), so a new run's first leads show without waiting for the minute.
import { draftOutreachForLead } from "@/lib/automation/outreach-draft";
import { DbError } from "@/lib/automation/errors";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { findDay, type FindDayResult } from "../pipeline";
import { codeOf, type Job } from "./index";

export const FIND_BUDGET_MS = 150_000; // [A] of the worker's 240 s, so the jobs after it (the import last) keep their share

/** Step 10: the lead's contact, then its first email. A failure is thrown to findDay, which logs its code. */
export async function draftFirstEmail(db: ScopedDb, leadId: number): Promise<void> {
  const { error } = await db.rpc("outbound_lead_contact", { p_lead_id: leadId });
  if (error) throw new DbError("make the lead's contact", error.code);
  await draftOutreachForLead(db, leadId, 1);
}

/** One run's call of the pipeline (`db`: scopedDb for the run's client), with the first-email hook: the job's, and the kick after Start. */
export const findRun = (db: ScopedDb, runId: number, now: Date, deadline: number): Promise<FindDayResult> => findDay(db, runId, now, { deadline, draftFirstEmail });

export const findJob: Job = {
  due: async () => true,
  run: async (admin, now, deadline) => {
    const runs = await admin.rpc("outbound_find_runs");
    if (runs.error) throw new DbError("read the running runs", runs.error.code);
    const report = { runs: 0, pulled: 0, finished: 0, failed: 0 };
    const until = Math.min(deadline, Date.now() + FIND_BUDGET_MS);
    for (const run of runs.data ?? []) {
      if (Date.now() >= until) break;
      try {
        const day = await findRun(scopedDb(admin, run.client_id), run.run_id, now, until);
        report.runs++;
        report.pulled += day.pulled;
        report.finished += day.finished;
      } catch (error) {
        report.failed++;
        console.error("find run failed", { runId: run.run_id, code: codeOf(error) });
      }
    }
    return report;
  },
};
