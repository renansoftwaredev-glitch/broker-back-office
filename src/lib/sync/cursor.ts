// Where a sync job stands: which phase it is in and the last record it finished there. Stored in sync_jobs.cursor (jsonb).
// The import (Task 16) uses the same shape; it brings its own phase list.

/**
 * `afterId` is the id of the last finished row of `phase` (null: none yet). Export uses local ids, import may use GHL cursors.
 * `stalls` (only when above 0): how many batches in a row ended at exactly this place because the run's deadline cut a GHL call off. It
 * belongs to the place, so it starts again from nothing whenever the cursor moves (see stalledAt in export-common.ts).
 */
export type SyncCursor = { phase: string; afterId: number | string | null; stalls?: number };

export type SyncMode = "contacts_only" | "full";

export const EXPORT_PHASES: Record<SyncMode, readonly string[]> = {
  contacts_only: ["fields", "contacts", "done"],
  full: ["fields", "pipelines", "contacts", "opportunities", "tasks", "notes", "done"],
};

/** What happened to the records of one phase. A record is counted once. */
export type PhaseCounts = { created: number; updated: number; mapped: number; skipped: number; failed: number };
/** sync_jobs.counts: one entry per phase that has started. */
export type SyncCounts = Record<string, PhaseCounts>;

export const emptyCounts = (): PhaseCounts => ({ created: 0, updated: 0, mapped: 0, skipped: 0, failed: 0 });

/** The cursor from the database, or null when there is none (or it is not a cursor). */
export function parseCursor(raw: unknown): SyncCursor | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { phase, afterId, stalls } = raw as Record<string, unknown>;
  if (typeof phase !== "string") return null;
  const place = { phase, afterId: typeof afterId === "number" || typeof afterId === "string" ? afterId : null };
  return typeof stalls === "number" && Number.isInteger(stalls) && stalls > 0 ? { ...place, stalls } : place;
}

/** The counts from the database, keeping only entries that are well formed (a bad entry would otherwise turn into NaN). */
export function parseCounts(raw: unknown): SyncCounts {
  if (typeof raw !== "object" || raw === null) return {};
  const entries: [string, PhaseCounts][] = [];
  for (const [phase, value] of Object.entries(raw)) {
    if (typeof value !== "object" || value === null) continue;
    const counts = emptyCounts();
    for (const key of Object.keys(counts) as (keyof PhaseCounts)[]) {
      const n = (value as Record<string, unknown>)[key];
      if (typeof n === "number" && Number.isFinite(n) && n >= 0) counts[key] = n;
    }
    entries.push([phase, counts]);
  }
  return Object.fromEntries(entries); // own properties only: a phase called "__proto__" cannot change the prototype
}
