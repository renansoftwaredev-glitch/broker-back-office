import type { GhlClient } from "@/lib/ghl/client";
import { GhlRequestError } from "@/lib/ghl/types";
import type { SyncMode } from "./cursor";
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
  | "upsertContact"
  | "updateContact"
  | "addContactTags"
  | "createOpportunity"
  | "updateOpportunity"
  | "searchOpportunities"
  | "createTask"
  | "updateTask"
  | "createNote"
  | "updateNote"
>;

/** Local rows are read this many at a time. */
export const PAGE_SIZE = 100;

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

/**
 * Runs the update of a record that is mapped to a GHL record. If GHL says the record is gone (404), the mapping is removed so the
 * next run creates it again, and the record is reported as failed. Nothing is deleted or recreated here.
 */
export async function updateMapped<T>(store: SyncStore, type: RecordType, localId: number, update: () => Promise<T>): Promise<T> {
  try {
    return await update();
  } catch (error) {
    if (!(error instanceof GhlRequestError) || error.status !== 404) throw error;
    await store.clearMap(type, localId);
    throw new RecordError("Deleted in GHL; it will be recreated on the next run");
  }
}
