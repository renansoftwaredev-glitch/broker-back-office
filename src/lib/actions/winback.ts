"use server";

// Task R6b-2 (H17; lead engine spec rev 8 "Win-back audiences"; EN428 C17): Start win-back, for R6b-4's button on R6a-8's screen. Owners and
// admins: their own session checks the role first (requireClientAdmin: row-level security, aal2); only then is the client reached through
// scopedDb, where the start copies the template and starts it for the emailable contacts (the campaigns module, PL001; nobody to email,
// WF008; more than 10,000, WF005), all shown in words (CODE_MESSAGES).
import { refresh } from "next/cache";
import { z } from "zod";
import { DbError } from "@/lib/automation/errors";
import { startWinback } from "@/lib/automation/winback-start";
import { segmentFilterSchema } from "@/lib/segments/schema";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, dbFailure, recordId, requireClientAdmin } from "./common";
import type { ActionResult } from "./result";

const schema = z.object({ client_id: recordId("Choose a client"), filter: segmentFilterSchema });

/** Starts the "Win-back, 2 emails" template for the filter's emailable contacts: the new workflow and how many it enrolled. */
export async function startWinbackAction(input: { client_id: number; filter: unknown }): Promise<ActionResult<{ workflowId: number; enrolled: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(schema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    try {
      const started = await startWinback(scopedDb(createAdminSupabase(), data.client_id), data.client_id, data.filter, "winback_2", userId);
      refresh();
      return { ok: true, data: started };
    } catch (error) {
      if (error instanceof DbError) throw dbFailure(error, "start the win-back");
      throw error;
    }
  });
}
