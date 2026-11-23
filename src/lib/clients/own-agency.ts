// Ruling EN970 (F2-P): whether a client is one of Trifecta's own agency's (the database's private.is_own_agency_client: the agency
// private.platform_settings.own_agency_id names, never a demo agency, nobody while it is unset). Read on the server with the service role
// (public.own_agency_client), never taken from the browser. The lifts it opens are ownFunding's and aiOff's (src/lib/automation/content.ts).
import "server-only";
import { cache } from "react";
import { DbError } from "@/lib/automation/errors";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";

export async function isOwnAgencyClient(db: ScopedDb): Promise<boolean> {
  const { data, error } = await db.rpc("own_agency_client", {});
  if (error) throw new DbError("read whether the client is our own agency's", error.code);
  return data === true;
}

/** The same once a request, for a page or an action that has already checked the member reaches the client. */
export const getOwnAgencyClient = cache((clientId: number): Promise<boolean> => isOwnAgencyClient(scopedDb(createAdminSupabase(), clientId)));
