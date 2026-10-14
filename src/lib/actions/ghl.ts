"use server";

import { z } from "zod";
import { createGhlClient } from "@/lib/ghl/client";
import { GhlAuthError, GhlRateLimitError, GhlRequestError } from "@/lib/ghl/types";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, dbFailure, fail, idOnly, recordId, requireClientAdmin, writtenId } from "./common";
import type { ActionResult } from "./result";

// Connecting a client to GHL and queueing, or cancelling, sync jobs (spec section 7).
//
// Row-level security lets members read ghl_connections and sync_jobs but write only a clean queued sync job. So:
//   * what a member may do on their own (queue a job) runs with their own client, and the database checks access;
//   * what only the server may do (store the token, write the connection, cancel a job) runs with the service role,
//     after a read through the member's own client has shown that they can reach the client or job.
// The token goes to GHL once to be checked and to Vault once to be kept (in the same database call that writes the
// connection row, so the two cannot get out of step). It is never returned, logged or stored in a table.

const connectSchema = z.object({
  clientId: recordId(),
  locationId: z.string().trim().regex(/^[A-Za-z0-9_-]{4,64}$/, "Enter the location ID from GoHighLevel"),
  // Printable characters without spaces: the token becomes an HTTP header.
  token: z.string().trim().regex(/^[\x21-\x7e]{8,2000}$/, "Enter the private integration token from GoHighLevel"),
});

const startSchema = z.object({
  clientId: recordId(),
  direction: z.enum(["export", "import"], { error: "Choose export or import" }),
  mode: z.enum(["contacts_only", "full"], { error: "Choose contacts only or full" }),
});

// What a failed GHL call means for the person connecting. Anything that is not a GHL error is a bug and stays one.
function ghlFailure(error: unknown) {
  if (error instanceof GhlAuthError) return fail("GoHighLevel rejected this token");
  if (error instanceof GhlRateLimitError) return fail("GoHighLevel is busy right now. Try again in a minute.");
  if (error instanceof GhlRequestError) {
    if (error.status === 400 || error.status === 404 || error.status === 422) return fail("GoHighLevel could not find this location. Check the location ID.");
    return fail("Could not reach GoHighLevel. Please try again.");
  }
  return error;
}

// Checks the token against the GHL location, keeps it in Vault, and marks the client's connection as connected.
// Saving again with a new token replaces the stored one and clears an 'invalid' status. A job that failed because the token was
// rejected does not resume: start a new sync, which continues from what was already exported or imported (sync_map).
// Saving a different location clears the client's sync_map in the same call (ruling 47): the next sync starts from scratch.
export async function saveGhlConnection(
  clientId: number,
  input: { locationId: string; token: string },
): Promise<ActionResult<{ locationName: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(connectSchema, { ...input, clientId });

    // The GHL connection is client settings: owners and admins only (spec §8.1). Checked through the member's own client, so
    // row-level security decides; another agency's client, or a session without MFA, is refused the same way.
    await requireClientAdmin(supabase, userId, data.clientId);

    let location;
    try {
      location = await createGhlClient({ token: data.token, locationId: data.locationId }).getLocation();
    } catch (cause) {
      throw ghlFailure(cause);
    }

    // From here on the service role writes, for the client that was just checked. One database call keeps the token in
    // Vault and upserts the connection (status connected), in one transaction: a failure leaves neither half behind.
    const { error: saveError } = await createAdminSupabase().rpc("ghl_connection_save", {
      p_client_id: data.clientId,
      p_location_id: data.locationId,
      p_token: data.token,
      p_actor: userId, // the audit row's actor (ghl.connection_saved, never the token)
    });
    if (saveError?.code === "CR003") throw fail("Client not found");
    // One GHL location belongs to one client (ruling 47): a unique index refuses a location another client is connected to.
    if (saveError?.code === "23505") throw fail("This GoHighLevel location is already connected to another client");
    // A new location clears the client's GHL mapping, which a queued or running job is still working from.
    if (saveError?.code === "CR004") throw fail("A sync job is queued or running. Cancel it or let it finish before changing the location.");
    if (saveError) {
      console.error("could not save the GoHighLevel connection", { code: saveError.code }); // the code only: never the message
      throw fail("Could not save the GoHighLevel connection. Please try again.");
    }
    return { ok: true, data: { locationName: location.name } };
  });
}

// Queues an export or import for a client. The database allows one queued or running job per client, and a member
// may only insert a clean queued job in their own name.
export async function startSyncJob(
  clientId: number,
  direction: "export" | "import",
  mode: "contacts_only" | "full",
): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(startSchema, { clientId, direction, mode });
    const { data: connection, error } = await supabase.from("ghl_connections").select("status").eq("client_id", data.clientId).maybeSingle();
    if (error) throw dbFailure(error, "check the GoHighLevel connection");
    if (connection?.status !== "connected") throw fail("Connect GoHighLevel first");

    const { data: rows, error: insertError } = await supabase
      .from("sync_jobs")
      .insert({ client_id: data.clientId, direction: data.direction, mode: data.mode, status: "queued", created_by: userId })
      .select("id");
    if (insertError?.code === "23505") throw fail("A sync job is already running for this client");
    return writtenId(rows, insertError, "start the sync", "Could not start the sync. Please try again.");
  });
}

// Stops a queued or running job. Members cannot update sync_jobs, so the cancel is written with the service role,
// once a read through the member's own client has shown the job is theirs.
// ponytail: a worker in the middle of a batch finds out the next time it claims; it must not write 'running' over 'cancelled'.
export async function cancelSyncJob(jobId: number): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, { id: jobId });
    const { data: job, error } = await supabase.from("sync_jobs").select("id, client_id, status").eq("id", data.id).maybeSingle();
    if (error) throw dbFailure(error, "load the sync job");
    if (!job) throw fail("Job not found");
    if (job.status !== "queued" && job.status !== "running") throw fail("This job has already finished");

    const { data: rows, error: cancelError } = await scopedDb(createAdminSupabase(), job.client_id)
      .update("sync_jobs", { status: "cancelled", locked_until: null, finished_at: new Date().toISOString() })
      .eq("id", job.id)
      .in("status", ["queued", "running"]) // not if it finished since the read
      .select("id");
    if (cancelError) throw dbFailure(cancelError, "cancel the sync job");
    if (!rows?.length) throw fail("This job has already finished");
    return { ok: true, data: { id: job.id } };
  });
}
