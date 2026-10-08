import { GhlAuthError, GhlRateLimitError, GhlRequestError } from "@/lib/ghl/types";
import { emptyCounts, parseCounts, type SyncCursor, type SyncMode } from "./cursor";
import { RecordError } from "./export-common";
import { describe, type ExportProgress, type ExportResult } from "./export";
import type { ImportCtx, ImportGhl, Phase } from "./import-common";
import { contactsPhase } from "./import-contacts";
import { opportunitiesPhase, tasksNotesPhase } from "./import-records";
import { fieldsPhase, pipelinesPhase } from "./import-setup";
import type { SyncStore } from "./store";

// Imports one client's data from the client's GHL sub-account, in phases, a page of 100 records at a time. The import only reads GHL
// (ImportGhl has no call that writes).
//
// Everything that is made here is saved in sync_map right away, so a run that stops anywhere (deadline, rate limit, revoked token,
// crash) can be run again from the saved cursor, or from the start, and finds its earlier work instead of repeating it.

export const IMPORT_PHASES: Record<SyncMode, readonly string[]> = {
  contacts_only: ["fields", "contacts", "done"],
  full: ["fields", "pipelines", "contacts", "opportunities", "tasks_notes", "done"],
};

/** The same as the export's: where to continue, whether it is finished, and the counts per phase for the whole job. */
export type ImportResult = ExportResult;

// The phases differ in the records they handle; the driver does not look inside them.
const erase = <T>(make: (ctx: ImportCtx) => Phase<T>) => make as unknown as (ctx: ImportCtx) => Phase<unknown>;
const PHASES = new Map([
  ["fields", erase(fieldsPhase)],
  ["pipelines", erase(pipelinesPhase)],
  ["contacts", erase(contactsPhase)],
  ["opportunities", erase(opportunitiesPhase)],
  ["tasks_notes", erase(tasksNotesPhase)],
]);

// Where a phase stands is "<records of the current page that are done>@<the page>" (the page is what `read` was given: GHL's cursor,
// or nothing for a list that is read whole). A page is read again when a batch continues in it, and its first records are passed.
const encode = (done: number, page: string | null) => `${done}@${page ?? ""}`;

function decode(afterId: SyncCursor["afterId"]): { done: number; page: string | null } {
  if (afterId === null) return { done: 0, page: null };
  const at = typeof afterId === "string" ? afterId.indexOf("@") : -1;
  const done = typeof afterId === "string" && at > 0 ? Number(afterId.slice(0, at)) : NaN;
  if (typeof afterId !== "string" || !Number.isInteger(done) || done < 0) throw new Error("The import cursor is not valid");
  return { done, page: afterId.slice(at + 1) || null };
}

/**
 * Runs the import from `job.cursor` until it is finished or `Date.now() >= deadline`, which is checked before every record.
 * `cursor` points after the last record that was finished, so the next call continues right there.
 *
 * A record that cannot be imported (RecordError, or GHL refusing a read for it: GhlRequestError) is written to sync_errors and counted as
 * failed; the import goes on. GhlAuthError (token revoked) and GhlRateLimitError leave this function for the worker with
 * `interruptedProgress(error)` giving the cursor and counts up to the last finished record, as in runExportBatch. A failure to read a
 * page, or of our own database, is not a record's fault: it also leaves this function, and the job stops.
 */
export async function runImportBatch(
  ctx: { ghl: ImportGhl; store: SyncStore },
  job: { mode: SyncMode; cursor: SyncCursor | null; counts?: unknown },
  deadline: number,
): Promise<ImportResult> {
  const names = IMPORT_PHASES[job.mode];
  if (!names) throw new Error(`Unknown import mode "${job.mode}"`);
  const start = job.cursor ?? { phase: names[0]!, afterId: null };
  const from = names.indexOf(start.phase);
  if (from < 0) throw new Error(`Unknown import phase "${start.phase}" for mode ${job.mode}`);
  const resume = decode(start.afterId); // refuses a cursor that is not ours

  const counts = parseCounts(job.counts);
  const full: ImportCtx = { ...ctx, mode: job.mode };
  let cursor: SyncCursor = start; // after the last finished record

  try {
    for (const name of names.slice(from)) {
      const make = PHASES.get(name);
      if (!make) break; // "done"
      const phase = make(full);
      const tally = (counts[name] ??= emptyCounts());
      let { done, page } = name === start.phase ? resume : { done: 0, page: null };
      if (name !== start.phase) cursor = { phase: name, afterId: null };

      for (;;) {
        const { items, next } = await phase.read(page);
        for (let i = done; i < items.length; i++) {
          if (Date.now() >= deadline) return { cursor, done: false, counts };
          const item = items[i];
          try {
            for (const outcome of [await phase.handle(item)].flat()) tally[outcome]++;
          } catch (error) {
            if (!(error instanceof RecordError || error instanceof GhlRequestError)) throw error;
            await ctx.store.logError(phase.type, phase.id(item), describe(error));
            tally.failed++;
          }
          cursor = { phase: name, afterId: encode(i + 1, page) };
        }
        if (next === null) break;
        page = next;
        done = 0;
        cursor = { phase: name, afterId: encode(0, page) };
      }
    }
  } catch (error) {
    if (error instanceof GhlAuthError || error instanceof GhlRateLimitError) {
      (error as { interrupted?: ExportProgress }).interrupted = { cursor, counts: structuredClone(counts) };
    }
    throw error;
  }
  return { cursor: { phase: "done", afterId: null }, done: true, counts };
}
