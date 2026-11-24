import "server-only";
// Grant writer Phase 4 final merge fix round 1 (review I-4, ruling M-g): the client's AI switches (AIO-1), asked by each action that queues model
// work before it queues anything, as suggestReply asks them: a switch that is off is named, with who turns it back on, where the job would only
// end http_error and say "Try again". The call's own run asks them again (ai_run_begin, fail closed), for a switch turned off in between.
import { AI_OFF_WORDS, JOB_OFF_WORDS } from "@/lib/ai/activity-words";
import type { AiFacts } from "@/lib/ai/step";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { dbFailure, fail } from "./common";

/** Refuses while AI, or its Grants job, is off for the client. Call it only once the member's own session has reached the client's record:
 *  ai_step_facts is the service role's, read through scopedDb for that client only. */
export async function requireAiOn(clientId: number): Promise<void> {
  const { data, error } = await scopedDb(createAdminSupabase(), clientId).rpc("ai_step_facts", {});
  if (error) throw dbFailure(error, "read the AI switches");
  const facts = data as AiFacts | null;
  if (facts?.ai_off === true) throw fail(AI_OFF_WORDS);
  if (facts?.jobs_off?.includes("grants")) throw fail(JOB_OFF_WORDS.AI_JOB_OFF_GRANTS);
}
