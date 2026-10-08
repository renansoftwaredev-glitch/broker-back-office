"use server";

import { CHECKLIST_CONFLICT, checklistOf, checklistTasks } from "@/lib/checklists";
import { attempt, begin, dbFailure, fail, idOnly } from "./common";
import type { ActionResult } from "./result";

// Adds the tasks of the deal's current stage checklist, due on the client's local days and assigned to the person who pressed.
// Each checklist item is one task per deal: tasks_checklist_once makes a repeated or simultaneous press add nothing, so `added`
// counts only the tasks that did not exist yet.
export async function addStageChecklist(opportunityId: number): Promise<ActionResult<{ added: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(idOnly, { id: opportunityId });
    const { data: deal, error } = await supabase
      .from("opportunities")
      .select("id, client_id, contact_id, stage_id, clients(timezone)")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw dbFailure(error, "read the opportunity");
    const client = Array.isArray(deal?.clients) ? deal.clients[0] : deal?.clients;
    if (!deal || !client) throw fail("Opportunity not found.");

    const { data: stage, error: stageError } = await supabase
      .from("pipeline_stages")
      .select("checklist")
      .eq("client_id", deal.client_id)
      .eq("id", deal.stage_id)
      .maybeSingle();
    if (stageError) throw dbFailure(stageError, "read the stage checklist");
    const items = checklistOf(stage?.checklist);
    if (items.length === 0) throw fail("This stage has no checklist.");

    const rows = checklistTasks(items, new Date(), client.timezone).map((task) => ({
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
