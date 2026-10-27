// Task R6a-5 (spec "What runs, every weekday"; the plan's job table: 05:00 in each run's zone, and a kick after Start): the find job. It is
// due every minute: findDay sets each run's pull once a weekday from 05:00 in the run's own zone, and every call goes on with what is left
// (checking businesses, qualifying leads whose light audit is done). It works each running prospecting run of Trifecta's own account
// (outbound_find_runs: never a client in Deleted or a demo agency) through scopedDb for its client; one run's failure is its own.
// ponytail: the runs share the job's time one after the other; split it per run if Trifecta ever runs many at once.
// Task R6a-7 (EN428 C3): each run's call is findRun (../find-run.ts), which hands findDay step 10's first-email hook.
import { DbError } from "@/lib/automation/errors";
import { scopedDb } from "@/lib/sync/scoped-db";
import { findRun } from "../find-run";
import { codeOf, type Job } from "./index";

export const FIND_BUDGET_MS = 150_000; // [A] of the worker's 240 s, so the jobs after it (the import last) keep their share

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
