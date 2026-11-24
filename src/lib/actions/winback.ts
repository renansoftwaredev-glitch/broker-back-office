"use server";

// Task R6b-2 (H17; lead engine spec rev 8 "Win-back audiences"; EN428 C17): Start win-back, for R6b-4's button on R6a-8's screen. Owners and
// admins: their own session refuses a typed demo client first (refuseDemo, DS-10), then checks the role (requireClientAdmin: row-level
// security, aal2); only then is the client reached through scopedDb, where the start copies the template and starts it for the emailable
// contacts (the campaigns module, PL001; nobody to email, WF008; more than 10,000, WF005), all shown in words (CODE_MESSAGES).
import { refresh } from "next/cache";
import { z } from "zod";
import { DbError } from "@/lib/automation/errors";
import { startWinback, type WinbackStarted } from "@/lib/automation/winback-start";
import { runningWords } from "@/lib/outreach/review-rules";
import { segmentFilterSchema } from "@/lib/segments/schema";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, dbFailure, recordId, refuseDemo, requireClientAdmin } from "./common";
import type { ActionResult } from "./result";

const schema = z.object({ client_id: recordId("Choose a client"), filter: segmentFilterSchema });

/** Starts the "Win-back, 2 emails" template for the filter's emailable contacts: the new workflow and how many it enrolled. */
export async function startWinbackAction(input: { client_id: number; filter: unknown }): Promise<ActionResult<WinbackStarted & { words: string | null }>> {
  return attempt<WinbackStarted & { words: string | null }>(async () => {
    const { data, supabase, userId } = await begin(schema, input);
    await refuseDemo(supabase, data.client_id); // DS-10 (C551): a typed demo client: before any workflow is made or any contact enrolled
    await requireClientAdmin(supabase, userId, data.client_id);
    try {
      const started = await startWinback(scopedDb(createAdminSupabase(), data.client_id), data.client_id, data.filter, "winback_2", userId);
      refresh();
      if (!started.running) return { ok: true, data: { ...started, words: null } };
      // merge gate (EN469, N1): a running start's words, its day in the client's zone
      const { data: client, error } = await supabase.from("clients").select("timezone").eq("id", data.client_id).single();
      if (error) throw dbFailure({ code: error.code }, "read the account's time zone");
      return { ok: true, data: { ...started, words: runningWords(started.startedAt, started.enrolled, client.timezone) } };
    } catch (error) {
      if (error instanceof DbError) throw dbFailure(error, "start the win-back");
      throw error;
    }
  });
}
