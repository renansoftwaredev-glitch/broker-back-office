import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { checkPath } from "./server";

// The daily disposal (spec §6, Funding Task 9). pg_cron calls POST /api/vault/dispose at 04:23 UTC (migration vault_dispose), and the
// route runs disposeDue with the service-role client it is given.
//
// The run holds the lease (vault_dispose_claim, 180 s) so two runs never work at once, then takes batches of due items
// (vault_dispose_due, every client's: the one unscoped call ruling 54 names). Each batch starts after the last (kind, id) the run saw, so
// a run walks the due set once and items that keep failing cannot block the ones after them. It stops at a short batch (the end of the
// set) or when the time is used. Per item, in this order:
//   1. vault_mark_disposed, through scopedDb: the secret is deleted and the row marked disposed (or a begun upload whose file never
//      arrived is removed), logged as 'dispose' by the system. The database checks the legal hold and the date again under the row
//      lock; an item it refuses is skipped, and its file stays.
//   2. the file, through the Storage API (SQL cannot remove a file). A file that is not there counts as removed.
// A failure between the two leaves a disposed record whose file is still there; vault_dispose_due lists it again and the next run
// finishes it. Logs carry the item's kind, id and a code, never Storage's or the database's text.

/** Items per batch (vault_dispose_due's p_limit). */
export const DISPOSE_BATCH = 200;
/** No batch or item is started after this long: inside the route's 60 s and the lease's 180 s. */
export const DISPOSE_BUDGET_MS = 40_000;
/** removeListed's own budget when it is given no deadline. */
export const REMOVE_BUDGET_MS = 10_000;
/** The daily run's whole budget from its start (fix round 1, M-2): the disposal, then the removal of listed files with whatever is left. */
export const RUN_BUDGET_MS = 50_000;

type Admin = SupabaseClient<Database>;
type DueItem = Database["public"]["Functions"]["vault_dispose_due"]["Returns"][number];

export async function disposeDue(admin: Admin, limit = DISPOSE_BATCH): Promise<{ disposed: number }> {
  const { data: lock, error: claimError } = await admin.rpc("vault_dispose_claim");
  if (claimError) throw new Error(`vault disposal: could not take the lease (database error ${claimError.code})`);
  if (!lock) return { disposed: 0 }; // another run is working

  const deadline = Date.now() + DISPOSE_BUDGET_MS;
  let disposed = 0;
  let after: DueItem | undefined; // the cursor: the last item this run saw
  try {
    for (;;) {
      const { data: due, error } = await admin.rpc("vault_dispose_due", { p_limit: limit, p_after_kind: after?.kind, p_after_id: after?.id });
      if (error) throw new Error(`vault disposal: could not list the due items (database error ${error.code})`);
      for (const item of due) {
        if (Date.now() > deadline) break;
        if (await disposeOne(admin, item)) disposed += 1;
        after = item;
      }
      if (due.length < limit || Date.now() > deadline) break;
    }
  } finally {
    await admin.rpc("vault_dispose_release", { p_lock: lock });
  }
  return { disposed };
}

async function disposeOne(admin: Admin, { client_id, kind, id, storage_path }: DueItem): Promise<boolean> {
  if (storage_path) {
    try {
      checkPath(client_id, storage_path);
    } catch {
      console.error("vault disposal skipped an item", { kind, id, code: "PATH" });
      return false;
    }
  }
  const { error } = await scopedDb(admin, client_id).rpc("vault_mark_disposed", { p_kind: kind, p_id: id });
  if (error) {
    console.error("vault disposal skipped an item", { kind, id, code: error.code });
    return false;
  }
  if (storage_path) {
    const { error: removeError } = await admin.storage.from("vault").remove([storage_path]);
    if (removeError) {
      console.error("vault disposal could not remove a file", { kind, id, status: "status" in removeError ? removeError.status : undefined });
      return false;
    }
  }
  return true;
}

/**
 * Removes the vault objects the database listed for removal (Task 92-11): a deleted client's folder (C115, listed when the purge deletes
 * the client), objects whose client folder has no client row (fix round 1, EN307: the nightly orphan pass) and the superseded
 * written-template files the nightly sweep deleted (C72). Per batch of vault_removals_due (every client's, never a path a vault document
 * still has): each path is checked against its own client, one Storage API call removes the batch (a file that is not there counts as
 * removed), then vault_removals_done drops, for each client only, its paths whose object is gone (and audits a deleted client's count once
 * its last file is gone). A failure leaves the paths listed for the next run. No batch starts after `deadline` (the route passes its start
 * plus RUN_BUDGET_MS, so the removal gets whatever the disposal left). It runs outside the disposal's lease: running twice at once removes
 * nothing twice and counts nothing twice. Logs carry a client id, a status or a code, never a path.
 */
export async function removeListed(admin: Admin, limit = DISPOSE_BATCH, deadline = Date.now() + REMOVE_BUDGET_MS): Promise<number> {
  let removed = 0;
  while (Date.now() <= deadline) {
    const { data: due, error } = await admin.rpc("vault_removals_due", { p_limit: limit });
    if (error) throw new Error(`vault removals: could not list the files (database error ${error.code})`);
    const byClient = new Map<number, string[]>();
    for (const { client_id, storage_path } of due) {
      if (!inClient(client_id, storage_path)) continue;
      const own = byClient.get(client_id);
      if (own) own.push(storage_path);
      else byClient.set(client_id, [storage_path]);
    }
    if (byClient.size === 0) break;
    const { error: removeError } = await admin.storage.from("vault").remove([...byClient.values()].flat());
    if (removeError) {
      console.error("vault removals could not remove files", { status: "status" in removeError ? removeError.status : undefined });
      break;
    }
    let dropped = 0;
    // ponytail: one vault_removals_done call per client of a batch (about 100 ms hosted), after one Storage call a batch: the 10 to 50 s the
    // run leaves clears some hundreds of clients a night (a sweep or a purge lists about one client per file). If more clients than that are
    // listed a day, the list grows (safely, it is idempotent): then give the removal its own cron call, or make done take every client of a
    // batch in one call (cross-client, pinned like vault_removals_due).
    for (const [clientId, paths] of byClient) {
      if (Date.now() > deadline) break; // the rest stay listed; the next run drops them (their objects are already gone)
      dropped += await dropRemoved(admin, clientId, paths);
    }
    removed += dropped;
    // a batch that drops nothing (objects Storage keeps) ends the run, so it never loops; the next run tries again
    if (due.length < limit || dropped === 0) break;
  }
  return removed;
}

function inClient(clientId: number, path: string): boolean {
  try {
    checkPath(clientId, path);
    return true;
  } catch {
    console.error("vault removals skipped a file", { clientId, code: "PATH" });
    return false;
  }
}

async function dropRemoved(admin: Admin, clientId: number, paths: string[]): Promise<number> {
  const { data, error } = await scopedDb(admin, clientId).rpc("vault_removals_done", { p_paths: paths });
  if (error) {
    console.error("vault removals could not drop removed files", { clientId, code: error.code });
    return 0;
  }
  return data ?? 0;
}
