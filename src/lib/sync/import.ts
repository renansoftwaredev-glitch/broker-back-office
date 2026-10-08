import { GhlAuthError, GhlRateLimitError, GhlRequestError } from "@/lib/ghl/types";
import { emptyCounts, parseCounts, type SyncCursor, type SyncMode } from "./cursor";
import { cutOffByDeadline, mustStop, NO_ANSWER_IN_TIME, RecordError, stalledAt } from "./export-common";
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

// Where a phase stands: the id of the last finished record of the current page (null: none yet) and that page (what `read` was given:
// GHL's cursor, a local id, or nothing for a list that is read whole), as JSON in the cursor's afterId. A batch that continues in a page
// reads it again and goes on after that record. By id, not by position: records that GHL adds or deletes meanwhile cannot shift it.
const encode = (last: string | null, page: string | null) => JSON.stringify([last, page]);

function decode(afterId: SyncCursor["afterId"]): { last: string | null; page: string | null } {
  if (afterId === null) return { last: null, page: null };
  let parsed: unknown;
  try {
    parsed = typeof afterId === "string" ? JSON.parse(afterId) : undefined;
  } catch {
    parsed = undefined; // not JSON: refused below
  }
  if (!Array.isArray(parsed) || parsed.length !== 2 || !parsed.every((v) => v === null || typeof v === "string")) throw new Error("The import cursor is not valid");
  return { last: parsed[0], page: parsed[1] };
}

/**
 * Runs the import from `job.cursor` until it is finished or `Date.now() >= deadline`, which is checked before every record.
 * `keepGoing` (optional) is asked every CHECK_EVERY records whether the job is still the worker's; a no stops the batch there.
 * `cursor` points after the last record that was finished, so the next call continues right there.
 *
 * A record that cannot be imported (RecordError, or GHL refusing a read for it: GhlRequestError) is written to sync_errors and counted as
 * failed; the import goes on. A record whose GHL call the deadline cut off (cutOffByDeadline: never sent, or safe to repeat) is neither: the
 * batch ends before it, with the cut-off counted in the cursor, so the next batch does that record again; the third time in a row it is
 * failed ("GHL did not answer in time") and the import goes on (stalledAt). GhlAuthError (token revoked) and GhlRateLimitError leave this function for the worker with
 * `interruptedProgress(error)` giving the cursor and counts up to the last finished record, as in runExportBatch. A failure to read a
 * page, or of our own database, is not a record's fault: it also leaves this function, and the job stops.
 */
export async function runImportBatch(
  ctx: { ghl: ImportGhl; store: SyncStore; keepGoing?: () => Promise<boolean> },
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
  const full: ImportCtx = { ghl: ctx.ghl, store: ctx.store, mode: job.mode };
  let handled = 0; // records finished in this batch
  let cursor: SyncCursor = start; // after the last finished record

  try {
    for (const name of names.slice(from)) {
      const make = PHASES.get(name);
      if (!make) break; // "done"
      const phase = make(full);
      const tally = (counts[name] ??= emptyCounts());
      let { last, page } = name === start.phase ? resume : { last: null, page: null };
      if (name !== start.phase) cursor = { phase: name, afterId: null };

      for (;;) {
        const { items, next } = await phase.read(page);
        // After the last finished record. If it is not on the page any more (GHL deleted it), the page starts again: what was imported is in sync_map.
        const from = last === null ? 0 : items.findIndex((it) => phase.id(it) === last) + 1;
        last = null;
        for (let i = from; i < items.length; i++) {
          if (await mustStop(deadline, handled, ctx.keepGoing)) return { cursor, done: false, counts };
          const item = items[i];
          try {
            for (const outcome of [await phase.handle(item)].flat()) tally[outcome]++;
          } catch (error) {
            if (cutOffByDeadline(error, deadline)) {
              const stalled = stalledAt(cursor, start);
              if (stalled) return { cursor: stalled, done: false, counts }; // not tried to the end: the next batch repeats it
              await ctx.store.logError(phase.type, phase.id(item), NO_ANSWER_IN_TIME); // the third batch in a row: this record fails and the import goes on
              tally.failed++;
            } else {
              if (!(error instanceof RecordError || error instanceof GhlRequestError)) throw error;
              await ctx.store.logError(phase.type, phase.id(item), describe(error));
              tally.failed++;
            }
          }
          cursor = { phase: name, afterId: encode(phase.id(item), page) };
          handled++;
        }
        if (next === null) break;
        page = next;
        cursor = { phase: name, afterId: encode(null, page) };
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
