"use server";

import { z } from "zod";
import { scoringRulesSchema, SUGGESTED_SCORING_RULES } from "@/lib/automation/scoring";
import { attempt, begin, dbFailure, recordId, requireClientAdmin } from "./common";
import type { ActionResult } from "./result";

// Lead scoring rules (Task 71): owners and admins only (the policies say the same). A save sends every rule at once, as one upsert, so it
// lands whole or not at all; the last save wins, as in GHL. A rule applies to events from then on: nothing is recounted.

export async function saveScoringRules(input: z.input<typeof scoringRulesSchema>): Promise<ActionResult<{ saved: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(scoringRulesSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    if (data.rules.length === 0) return { ok: true, data: { saved: 0 } };
    const { data: rows, error } = await supabase
      .from("scoring_rules")
      .upsert(data.rules.map((rule) => ({ client_id: data.client_id, ...rule })), { onConflict: "client_id,event_kind" })
      .select("id");
    if (error) throw dbFailure(error, "save the scoring rules");
    return { ok: true, data: { saved: rows?.length ?? 0 } };
  });
}

/** One click: the suggested rules, switched on. A kind that already has a rule keeps it. */
export async function startSuggestedRules(input: { client_id: number }): Promise<ActionResult<{ saved: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.strictObject({ client_id: recordId() }), input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: rows, error } = await supabase
      .from("scoring_rules")
      .upsert(SUGGESTED_SCORING_RULES.map((rule) => ({ client_id: data.client_id, ...rule, enabled: true })), { onConflict: "client_id,event_kind", ignoreDuplicates: true })
      .select("id");
    if (error) throw dbFailure(error, "start the suggested rules");
    return { ok: true, data: { saved: rows?.length ?? 0 } };
  });
}
