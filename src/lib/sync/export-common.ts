import type { GhlClient } from "@/lib/ghl/client";
import { GhlRequestError } from "@/lib/ghl/types";
import type { SyncCursor, SyncMode } from "./cursor";
import type { RecordType, SyncStore } from "./store";

// Shared by the export's phases (export-setup.ts, export-records.ts) and its driver (export.ts).

/**
 * The part of the GHL client the export may use. It is a list on purpose: there is no updatePipeline or any delete here,
 * so the export cannot call them (it never changes or removes a GHL pipeline or record).
 */
export type ExportGhl = Pick<
  GhlClient,
  | "listCustomFields"
  | "createCustomField"
  | "listPipelines"
  | "createPipeline"
  | "getContact"
  | "upsertContact"
  | "updateContact"
  | "addContactTags"
  | "getOpportunity"
  | "createOpportunity"
  | "updateOpportunity"
  | "searchOpportunities"
  | "getTask"
  | "createTask"
  | "updateTask"
  | "getNote"
  | "createNote"
  | "updateNote"
>;

/** Local rows are read this many at a time. */
export const PAGE_SIZE = 100;

/** A batch asks `keepGoing` (when it has one) after this many finished records, and again after every this many. */
export const CHECK_EVERY = 25;

/**
 * Whether a batch must stop before its next record: the deadline has passed, or (every CHECK_EVERY records) `keepGoing` says the job
 * is no longer the worker's to run (it was cancelled, or its lock was taken over). Shared by the export's and the import's drivers.
 */
export async function mustStop(deadline: number, handled: number, keepGoing?: () => Promise<boolean>): Promise<boolean> {
  if (Date.now() >= deadline) return true;
  return keepGoing !== undefined && handled > 0 && handled % CHECK_EVERY === 0 && !(await keepGoing());
}

/**
 * Whether `error` is a GHL call that the batch's deadline cut off (ruling 46), not a record GHL refused. The client gives a call no more
 * than deadline + 5 s: one that cannot start by then, or whose shortened timeout runs out, is a GhlRequestError with status 0 ("not sent: the
 * run's time is up", "could not reach GHL"). Once the deadline has passed that says nothing about the record, so the driver stops the
 * batch before it, without counting it failed, and the next batch tries it again (but see stalledAt). Only a `repeatable` call counts
 * (ruling 51): one that was never sent, or that gives the same result when repeated. A create that was sent and then lost may have made the
 * record in GHL (ruling 35), so it stays that record's failure. A status 0 before the deadline is a real failure too.
 */
export const cutOffByDeadline = (error: unknown, deadline: number) =>
  error instanceof GhlRequestError && error.status === 0 && error.repeatable && Date.now() >= deadline;

/** How many batches in a row may end at the same place, cut off by the deadline, before the record there is counted failed (ruling 51). */
export const MAX_CUT_OFFS = 3;
/** What goes on the error list for a record that was cut off MAX_CUT_OFFS times in a row. It names no contact data. */
export const NO_ANSWER_IN_TIME = "GoHighLevel did not answer in time";

/**
 * The cursor a batch ends with when the deadline cut off the record after `position` (where the batch had got to): `position` with
 * `stalls` counted up, or 1 if the batch moved on from where it started (`start`). Null when this is the MAX_CUT_OFFS-th time in a row at
 * the same place: the caller then fails the record and goes on, so a record that always hangs cannot hold the job for ever. The counter
 * lives in the cursor, so it starts again from nothing as soon as the cursor moves.
 */
export function stalledAt(position: SyncCursor, start: SyncCursor): SyncCursor | null {
  const same = position.phase === start.phase && position.afterId === start.afterId;
  const stalls = same ? (start.stalls ?? 0) + 1 : 1;
  return stalls < MAX_CUT_OFFS ? { phase: position.phase, afterId: position.afterId, stalls } : null;
}

export type ExportCtx = { ghl: ExportGhl; store: SyncStore; mode: SyncMode };

/** Reports a failed record the phase's handler found on the side (a stage of the pipeline it handles): logged and counted as failed. */
export type Report = (type: RecordType, recordId: string, message: string) => Promise<void>;

/** What happened to one record. */
export type Outcome = "created" | "updated" | "mapped" | "skipped";

/** A record the export cannot send. The message goes to sync_errors as it is, so it must hold no contact data. */
export class RecordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecordError";
  }
}

/** GHL names are compared without case or surrounding spaces. */
export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Maps a local record to a GHL record that already existed (found by name, or matched by GHL's own upsert).
 * False when that GHL record already belongs to another local record: sync_map allows one local record per GHL record.
 */
export async function claim(store: SyncStore, type: RecordType, localId: number, ghlId: string): Promise<boolean> {
  const owner = await store.getLocalId(type, ghlId);
  if (owner !== null && owner !== localId) return false;
  await store.setMap(type, localId, ghlId);
  return true;
}

const isNotFound = (error: unknown) => error instanceof GhlRequestError && error.status === 404;

/**
 * Runs the update of a record that is mapped to a GHL record. A 404 on an update can mean the record is gone, but also that
 * something else is wrong (a path, an integration that cannot see the record), and a wrong "gone" would remove the mapping and
 * make a second copy. So a 404 counts as "deleted in GHL" only when reading the same record (`read`) also answers 404: then the
 * mapping is removed, so the next run creates the record again, and the record is reported as failed. If the record can be
 * read, the mapping stays and the error says so. Any other failure of the read is the record's error (the mapping stays).
 * Nothing is deleted or recreated here.
 */
export async function updateMapped<T>(store: SyncStore, type: RecordType, localId: number, update: () => Promise<T>, read: () => Promise<unknown>): Promise<T> {
  try {
    return await update();
  } catch (error) {
    if (!isNotFound(error)) throw error;
    try {
      await read();
    } catch (readError) {
      if (!isNotFound(readError)) throw readError;
      await store.clearMap(type, localId);
      throw new RecordError("Deleted in GoHighLevel; it will be recreated on the next run");
    }
    throw new RecordError("GoHighLevel answered 404 to an update but the record still exists; check the integration");
  }
}
