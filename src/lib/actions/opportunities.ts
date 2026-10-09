"use server";

import { z } from "zod";
import {
  attempt, begin, changes, checkReferences, customInput, dbFailure, fail, invalid, recordId, requiredText, teamMember, writtenId,
} from "./common";
import { MAX_VALUE_CENTS } from "@/lib/money";
import type { ActionResult } from "./result";

const fields = {
  contact_id: recordId().nullish(),
  company_id: recordId().nullish(),
  location_id: recordId().nullish(),
  value_cents: z.int({ error: "Enter a whole number of cents" }).min(0, "Enter 0 or more").max(MAX_VALUE_CENTS, "Enter $1,000,000,000.00 or less").optional(),
  owner_user_id: teamMember,
  custom: customInput,
};
const createSchema = z.object({
  client_id: recordId(),
  pipeline_id: recordId(),
  stage_id: recordId(),
  name: requiredText("Enter a name"),
  ...fields,
});
// No stage_id, pipeline_id, status or closed_at: the stage only changes through moveOpportunity.
const updateSchema = z.object({ client_id: recordId(), id: recordId(), name: requiredText("Enter a name").optional(), ...fields });
const moveSchema = z.object({ id: recordId(), stage_id: recordId() });

// A new opportunity starts in an open stage, so its status (open) and closed_at (null) always match its stage.
export async function createOpportunity(input: z.input<typeof createSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(createSchema, input);
    const custom = await checkReferences(supabase, userId, {
      clientId: data.client_id,
      object: "opportunity",
      custom: data.custom ?? {},
      people: { owner_user_id: data.owner_user_id },
    });
    const { data: stage, error: stageError } = await supabase
      .from("pipeline_stages")
      .select("kind")
      .eq("id", data.stage_id)
      .eq("pipeline_id", data.pipeline_id)
      .eq("client_id", data.client_id)
      .maybeSingle();
    if (stageError) throw dbFailure(stageError, "save the opportunity");
    if (!stage) throw invalid({ stage_id: "Choose a stage from this pipeline" });
    if (stage.kind !== "open") throw invalid({ stage_id: "New opportunities start in an open stage" });
    const { data: rows, error } = await supabase.from("opportunities").insert({ ...data, custom }).select("id");
    return writtenId(rows, error, "save the opportunity", "Opportunity not found.");
  });
}

// Sends only the fields given. `custom`, when given, is merged over the stored values (a key set to null is
// removed) and the merged result is validated.
export async function updateOpportunity(input: z.input<typeof updateSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(updateSchema, input);
    const { client_id, id, custom: customValues, ...rest } = data;
    const custom = await checkReferences(supabase, userId, {
      clientId: client_id,
      object: "opportunity",
      custom: customValues,
      people: { owner_user_id: rest.owner_user_id },
      updating: id,
    });
    const { data: rows, error } = await supabase
      .from("opportunities")
      .update(changes({ ...rest, custom }))
      .eq("client_id", client_id)
      .eq("id", id)
      .select("id");
    return writtenId(rows, error, "save the opportunity", "Opportunity not found.");
  });
}

// One database call (public.move_opportunity): the stage, status, closed_at and the stage_change activity change
// together or not at all.
export async function moveOpportunity(id: number, stageId: number): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(moveSchema, { id, stage_id: stageId });
    const { error } = await supabase.rpc("move_opportunity", { p_opportunity_id: data.id, p_stage_id: data.stage_id });
    // SQLSTATEs raised by move_opportunity (migration 20261007225722)
    if (error?.code === "CR001") throw fail("Opportunity not found.");
    if (error?.code === "CR002") throw fail("That stage is not in this opportunity's pipeline.");
    if (error) throw dbFailure(error, "move the opportunity");
    return { ok: true, data: { id: data.id } };
  });
}
