// Task R6a-2 (EN428 C13; spec "Jobs"): the outreach worker's job registry. POST /api/outreach-worker runs every minute (pg_cron) and calls
// runJobs, which asks each job in turn whether it is due and runs the due ones within the run's time budget. One job's failure is its own:
// it is logged with its code and the run goes on with the next job. Append-only: each later task adds its one entry here, its job in its
// own file (the plan's job table), so no two lanes edit the worker route.
import type { SupabaseClient } from "@supabase/supabase-js";
import { ProviderError } from "@/lib/automation/errors";
import type { Database } from "@/lib/database.types";
import { failureCode } from "@/lib/sync/worker";
import { answersJob } from "./answers";
import { callbackJob } from "./callback";
import { dncJob } from "./dnc";
import { expireJob } from "./expire";
import { findJob } from "./find";
import { gatesJob } from "./gates";
import { gradingJob } from "./grading";
import { healthJob } from "./health";
import { importJob } from "./import";
import { laterJob } from "./later";
import { pollJob } from "./poll";
import { releaseJob } from "./release";

export type Admin = SupabaseClient<Database>;
export const JOB_NAMES = ["import", "find", "expire", "callback", "dnc", "release", "health", "gates", "poll", "grading", "answers", "later"] as const;
export type JobName = (typeof JOB_NAMES)[number];
export type JobReport = Record<string, unknown>;
export type Job = {
  due(now: Date, admin: Admin): Promise<boolean>;
  run(admin: Admin, now: Date, deadline: number): Promise<JobReport>;
};

// Every owner task has added its job (R6a-5 find and expire, R6a-6 callback and dnc, R6c-3 release, R6c-4 health and gates, R6d-1 poll,
// R6e-1 grading, R6f-1 answers, R6f-2 later); Partial stays, so a test can run a few. Jobs run in the registry's order, except the import, which runs last whatever its place (fix round 1, M1): it
// can use the whole budget, so it takes only what the others left.
export const JOBS: Partial<Record<JobName, Job>> = {
  import: importJob,
  callback: callbackJob, // Task R6a-6: the 48-hour call-back watch
  dnc: dncJob, // Task R6a-6: the do-not-call lists' age
  expire: expireJob, // Task R6a-5: leads never contacted, after 90 days (before find: fix round 1, m7)
  find: findJob, // Task R6a-5: the daily finding pipeline
  release: releaseJob, // Task R6c-3: approved leads into their sequence, up to the day's room
  health: healthJob, // Task R6c-4: every 6 hours, each outreach mailbox's cap_today and pause; steps held too long end
  gates: gatesJob, // Task R6c-4: daily, the pilot gates per outreach domain
  poll: pollJob, // Task R6d-1: every 5 minutes per mailbox, replies, bounces, stops and Google's warnings
  grading: gradingJob, // Task R6e-1: weekly, a side-by-side change for a step with at least 100 sends
  answers: answersJob, // Task R6f-1 (C244): every minute, the answers the gate held whose later send is due
  later: laterJob, // Task R6f-2 (C251): every minute, the not-now replies whose day came: a light audit, then the answer from its findings
};

/** A failure as a code: a provider's own, DB_<sqlstate> for a database call, else UNEXPECTED. Never a message (it can quote a row). */
export const codeOf = (error: unknown): string => (error instanceof ProviderError ? error.code : failureCode(error));

export type RunReport = { ran: Partial<Record<JobName, JobReport>>; failed: Partial<Record<JobName, string>>; late: JobName[] };

export async function runJobs(admin: Admin, now: Date, deadline: number, jobs: Partial<Record<JobName, Job>> = JOBS): Promise<RunReport> {
  const report: RunReport = { ran: {}, failed: {}, late: [] };
  const order = (Object.entries(jobs) as [JobName, Job][]).sort(([a], [b]) => Number(a === "import") - Number(b === "import"));
  for (const [name, job] of order) {
    if (Date.now() >= deadline) {
      report.late.push(name);
      continue;
    }
    try {
      if (await job.due(now, admin)) report.ran[name] = await job.run(admin, now, deadline);
    } catch (error) {
      report.failed[name] = codeOf(error);
      console.error("outreach job failed", { job: name, code: report.failed[name] });
    }
  }
  return report;
}
