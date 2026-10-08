import { GhlAuthError, GhlRateLimitError, GhlRequestError } from "@/lib/ghl/types";
import { EXPORT_PHASES, emptyCounts, parseCounts, type SyncCounts, type SyncCursor, type SyncMode } from "./cursor";
import { cutOffByDeadline, mustStop, NO_ANSWER_IN_TIME, PAGE_SIZE, RecordError, type ExportCtx, type ExportGhl, stalledAt, type Outcome, type Report } from "./export-common";
import { contactsPhase, notesPhase, opportunitiesPhase, tasksPhase } from "./export-records";
import { fieldsPhase, pipelinesPhase } from "./export-setup";
import type { PageRow, PageTable, RecordType, SyncStore } from "./store";

// Exports one client's data to the client's GHL sub-account, in phases (cursor.ts), a page of 100 local rows at a time.
//
// Every GHL record that is made or matched is saved in sync_map right away, so a run that stops anywhere (deadline, rate limit,
// revoked token, crash) can be run again from the saved cursor, or from the start, and finds its earlier work instead of repeating it.
// The export never deletes anything in GHL and never changes a GHL pipeline (ExportGhl has no call for it).

export type ExportResult = {
  /** Where to continue: the phase and the last finished row of it. `{ phase: "done" }` when everything is exported. */
  cursor: SyncCursor;
  done: boolean;
  /** Per phase, for the whole job: the counts passed in with `job.counts` plus this batch's. */
  counts: SyncCounts;
};

/** How far a batch got when GHL stopped it. */
export type ExportProgress = { cursor: SyncCursor; counts: SyncCounts };

/**
 * The progress a GhlAuthError or GhlRateLimitError carries out of runExportBatch (in its `interrupted` property): the cursor after
 * the last record that was finished and the counts up to there. The worker saves it, so the next run (after the Retry-After
 * wait, or with a new token) continues there instead of walking the whole batch again.
 */
export const interruptedProgress = (error: unknown): ExportProgress | undefined =>
  typeof error === "object" && error !== null ? (error as { interrupted?: ExportProgress }).interrupted : undefined;

type Phase = { table: PageTable; type: RecordType; make: (ctx: ExportCtx, report: Report) => (row: { id: number }) => Promise<Outcome> };
const phase = <T extends PageTable>(table: T, type: RecordType, make: (ctx: ExportCtx, report: Report) => (row: PageRow<T>) => Promise<Outcome>): Phase => ({
  table,
  type,
  make: make as Phase["make"],
});

const PHASES = new Map<string, Phase>([
  ["fields", phase("field_definitions", "field", fieldsPhase)],
  ["pipelines", phase("pipelines", "pipeline", pipelinesPhase)],
  ["contacts", phase("contacts", "contact", contactsPhase)],
  ["opportunities", phase("opportunities", "opportunity", opportunitiesPhase)],
  ["tasks", phase("tasks", "task", tasksPhase)],
  ["notes", phase("notes", "note", notesPhase)],
]);

// What goes on the job's error list: our own message or GHL's already redacted error text (no token, no request, no response body).
export const describe = (error: RecordError | GhlRequestError) =>
  error instanceof GhlRequestError && error.ghlCode ? `${error.message} (${error.ghlCode})` : error.message;

/**
 * Runs the export from `job.cursor` until it is finished or `Date.now() >= deadline`, which is checked before every record.
 * `keepGoing` (optional) is asked every CHECK_EVERY records whether the job is still the worker's; a no stops the batch there.
 * `cursor` points after the last record that was finished, so the next call continues right there.
 *
 * A record GHL refuses (GhlRequestError) or cannot take (RecordError) is written to sync_errors and counted as failed; the export
 * goes on. A record whose GHL call the deadline cut off (cutOffByDeadline: never sent, or safe to repeat) is neither: the batch ends before
 * it, with the cut-off counted in the cursor, so the next batch does that record again; the third time in a row it is failed ("GHL did
 * not answer in time") and the export goes on (stalledAt). A create is not retried, so the next job tries that record again. GhlAuthError (token revoked) and GhlRateLimitError
 * are not caught: they leave this function for the worker, with `interruptedProgress(error)` giving the cursor and counts up to the
 * last finished record. The worker saves those; a run from them (after the wait, or with a new token) repeats nothing, and even a
 * run from an older cursor makes nothing twice, because what was made is already in sync_map.
 */
export async function runExportBatch(
  ctx: { ghl: ExportGhl; store: SyncStore; keepGoing?: () => Promise<boolean> },
  job: { mode: SyncMode; cursor: SyncCursor | null; counts?: unknown },
  deadline: number,
): Promise<ExportResult> {
  const names = EXPORT_PHASES[job.mode];
  if (!names) throw new Error(`Unknown export mode "${job.mode}"`);
  const start = job.cursor ?? { phase: names[0]!, afterId: null };
  const from = names.indexOf(start.phase);
  if (from < 0) throw new Error(`Unknown export phase "${start.phase}" for mode ${job.mode}`);
  if (start.afterId !== null && typeof start.afterId !== "number") throw new Error("The export cursor is not valid");

  const counts = parseCounts(job.counts);
  const full: ExportCtx = { ghl: ctx.ghl, store: ctx.store, mode: job.mode };
  let handled = 0; // records finished in this batch
  let position: SyncCursor = start; // after the last finished record

  try {
    for (const name of names.slice(from)) {
      const current = PHASES.get(name);
      if (!current) break; // "done"
      const tally = (counts[name] ??= emptyCounts());
      const report: Report = async (type, recordId, message) => {
        await ctx.store.logError(type, recordId, message);
        tally.failed++;
      };
      const handle = current.make(full, report);
      let after = name === start.phase ? start.afterId : null;
      position = { phase: name, afterId: after };

      for (;;) {
        const rows = await ctx.store.page(current.table, after, PAGE_SIZE);
        for (const row of rows) {
          if (await mustStop(deadline, handled, ctx.keepGoing)) return { cursor: position, done: false, counts };
          try {
            tally[await handle(row)]++;
          } catch (error) {
            if (cutOffByDeadline(error, deadline)) {
              const stalled = stalledAt(position, start);
              if (stalled) return { cursor: stalled, done: false, counts }; // not tried to the end: the next batch repeats it
              await report(current.type, String(row.id), NO_ANSWER_IN_TIME); // the third batch in a row: this record fails and the export goes on
            } else {
              if (!(error instanceof RecordError || error instanceof GhlRequestError)) throw error; // auth, rate limit, database: not a record's fault
              await report(current.type, String(row.id), describe(error));
            }
          }
          after = row.id;
          position = { phase: name, afterId: after };
          handled++;
        }
        if (rows.length < PAGE_SIZE) break;
      }
    }
  } catch (error) {
    if (error instanceof GhlAuthError || error instanceof GhlRateLimitError) {
      (error as { interrupted?: ExportProgress }).interrupted = { cursor: position, counts: structuredClone(counts) };
    }
    throw error;
  }
  return { cursor: { phase: "done", afterId: null }, done: true, counts };
}
