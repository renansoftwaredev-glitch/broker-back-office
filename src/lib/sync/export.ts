import { GhlRequestError } from "@/lib/ghl/types";
import { EXPORT_PHASES, emptyCounts, parseCounts, type SyncCounts, type SyncCursor, type SyncMode } from "./cursor";
import { PAGE_SIZE, RecordError, type ExportCtx, type ExportGhl, type Outcome } from "./export-common";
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

type Phase = { table: PageTable; type: RecordType; make: (ctx: ExportCtx) => (row: { id: number }) => Promise<Outcome> };
const phase = <T extends PageTable>(table: T, type: RecordType, make: (ctx: ExportCtx) => (row: PageRow<T>) => Promise<Outcome>): Phase => ({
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
const describe = (error: RecordError | GhlRequestError) =>
  error instanceof GhlRequestError && error.ghlCode ? `${error.message} (${error.ghlCode})` : error.message;

/**
 * Runs the export from `job.cursor` until it is finished or `Date.now() >= deadline`, which is checked before every record.
 * `cursor` points after the last record that was finished, so the next call continues right there.
 *
 * A record GHL refuses (GhlRequestError) or cannot take (RecordError) is written to sync_errors and counted as failed; the export
 * goes on. A create is not retried, so the next job tries that record again. GhlAuthError (token revoked) and GhlRateLimitError
 * are not caught: they leave this function for the worker. A caller that keeps the cursor of its last finished batch can run again
 * from it with a new token; what the failed batch already made is in sync_map, so nothing is made twice.
 */
export async function runExportBatch(
  ctx: { ghl: ExportGhl; store: SyncStore },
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
  const full: ExportCtx = { ...ctx, mode: job.mode };

  for (const name of names.slice(from)) {
    const current = PHASES.get(name);
    if (!current) break; // "done"
    const tally = (counts[name] ??= emptyCounts());
    const handle = current.make(full);
    let after = name === start.phase ? start.afterId : null;

    for (;;) {
      const rows = await ctx.store.page(current.table, after, PAGE_SIZE);
      for (const row of rows) {
        if (Date.now() >= deadline) return { cursor: { phase: name, afterId: after }, done: false, counts };
        try {
          tally[await handle(row)]++;
        } catch (error) {
          if (!(error instanceof RecordError || error instanceof GhlRequestError)) throw error; // auth, rate limit, database: not a record's fault
          await ctx.store.logError(current.type, String(row.id), describe(error));
          tally.failed++;
        }
        after = row.id;
      }
      if (rows.length < PAGE_SIZE) break;
    }
  }
  return { cursor: { phase: "done", afterId: null }, done: true, counts };
}
