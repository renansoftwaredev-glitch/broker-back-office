"use server";

import { z } from "zod";
import { CHECKLIST_CONFLICT, checklistOf, checklistTasks } from "@/lib/checklists";
import { one } from "@/lib/data/load";
import { BUSINESS_CREDIT, TIER2_STAGE, tier2Lock, verifiedCount } from "@/lib/funding/tradelines";
import { attempt, begin, dbFailure, fail, recordId } from "./common";
import type { ActionResult } from "./result";

const schema = z.object({ id: recordId(), stage_id: recordId() });

// Adds the checklist tasks of the deal's stage, due on the client's local days and assigned to the person who pressed. `stageId` is the stage
// the page showed: a deal moved since is refused, so a press never adds the tasks of a stage the person did not see.
// Each checklist item is one task per deal: tasks_checklist_once makes a repeated or simultaneous press add nothing, so `added`
// counts only the tasks that did not exist yet.
export async function addStageChecklist(opportunityId: number, stageId: number): Promise<ActionResult<{ added: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(schema, { id: opportunityId, stage_id: stageId });
    const { data: deal, error } = await supabase
      .from("opportunities")
      .select("id, client_id, contact_id, stage_id, clients(timezone, pack_key)")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw dbFailure(error, "read the opportunity");
    const client = one(deal?.clients);
    if (!deal || !client) throw fail("Opportunity not found.");
    if (deal.stage_id !== data.stage_id) throw fail("This deal was moved to another stage. Reload the page to see its checklist.");

    const { data: stage, error: stageError } = await supabase
      .from("pipeline_stages")
      .select("checklist, key, pipelines(key)")
      .eq("client_id", deal.client_id)
      .eq("id", deal.stage_id)
      .maybeSingle();
    if (stageError) throw dbFailure(stageError, "read the stage checklist");
    const items = checklistOf(stage?.checklist);
    if (items.length === 0) throw fail("This stage has no checklist.");
    // Funding Task 14: a business credit deal's Tier 2 checklist opens once TIER2_MIN_VERIFIED of its tradelines are verified on file. The
    // funding pack's rule (final review I1): another client's pipeline may carry the same keys.
    if (client.pack_key === "funding" && stage?.key === TIER2_STAGE && one(stage.pipelines)?.key === BUSINESS_CREDIT) {
      const { data: tradelines, error: tradelineError } = await supabase
        .from("tradelines")
        .select("id, tradeline_reports(id)")
        .eq("client_id", deal.client_id)
        .eq("opportunity_id", deal.id);
      if (tradelineError) throw dbFailure(tradelineError, "read the tradelines");
      const locked = tier2Lock(verifiedCount(tradelines ?? []));
      if (locked) throw fail(locked);
    }

    let tasks;
    try {
      tasks = checklistTasks(items, new Date(), client.timezone);
    } catch (error) {
      // Intl refuses a time zone name it does not know; clients.timezone is validated on write, not by the database.
      if (error instanceof RangeError) throw fail("This client's time zone is not valid. Fix it in client settings.");
      throw error;
    }
    const rows = tasks.map((task) => ({
      client_id: deal.client_id,
      contact_id: deal.contact_id, // null for a deal with no contact: the tasks then belong to the deal only
      opportunity_id: deal.id,
      title: task.title,
      due_at: task.due_at,
      assignee_user_id: userId,
      checklist_stage_id: deal.stage_id,
      checklist_item: task.checklist_item,
    }));
    const { data: added, error: writeError } = await supabase
      .from("tasks")
      .upsert(rows, { onConflict: CHECKLIST_CONFLICT, ignoreDuplicates: true })
      .select("id");
    if (writeError) throw dbFailure(writeError, "add the checklist tasks");
    return { ok: true, data: { added: added?.length ?? 0 } };
  });
}
