"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireModule } from "@/lib/plans/entitlements";
import { attempt, begin, dbFailure, fail, recordId, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Grant writer Phase 4 Task 4 (spec §16.1; ruling P7): start the writing for an application, or send its text back to drafting. Anyone who
// reaches the workspace may (row-level security here, and grant_writing_start and grant_writing_stage_move again). Each refusal is read by
// its code (SQLSTATE or GR code), never by the message text.

const NOT_FOUND = "This grant application was not found. Open the workspace's applications again.";
const OUTSIDE = "This application is prepared outside the platform.";
const NOT_ALLOWED = "This move is not allowed: the application is prepared outside the platform, or it is not at a stage that can go back to drafting, or the note is too short.";

// The application through row-level security, in the client the page names, with the grant desk on that client's plan.
async function reachable(supabase: Supabase, clientId: number, applicationId: number): Promise<void> {
  const { data, error } = await supabase.from("grant_applications").select("client_id").eq("id", applicationId).eq("client_id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the grant application");
  if (!data) throw fail(NOT_FOUND);
  await requireModule(clientId, "grant_desk");
}

const startSchema = z.object({ client_id: recordId(), application_id: recordId() });

// Starts the writing (strategy_approval to drafting). The same call again returns the same proposal. GR100 (research not ready) reads in
// its own words.
export async function startWriting(clientId: number, applicationId: number): Promise<ActionResult<{ proposal_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(startSchema, { client_id: clientId, application_id: applicationId });
    await reachable(supabase, data.client_id, data.application_id);
    const { data: id, error } = await supabase.rpc("grant_writing_start", { p_application_id: data.application_id });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "22023") throw fail(OUTSIDE);
    if (error) throw dbFailure(error, "start the grant writing");
    refresh();
    return { ok: true, data: { proposal_id: id } };
  });
}

const moveSchema = z.object({
  client_id: recordId(),
  application_id: recordId(),
  to_stage: z.string().min(1, "Choose a stage"),
  note: requiredText("Say why the text goes back to drafting", 500),
});

// Sends the text back to drafting from internal review or client review, with the reason. Task 23 adds the forward moves.
export async function moveWritingStage(clientId: number, applicationId: number, toStage: string, note: string): Promise<ActionResult<{ application_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(moveSchema, { client_id: clientId, application_id: applicationId, to_stage: toStage, note });
    await reachable(supabase, data.client_id, data.application_id);
    const { error } = await supabase.rpc("grant_writing_stage_move", { p_application_id: data.application_id, p_to_stage: data.to_stage, p_note: data.note });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "22023") throw fail(NOT_ALLOWED);
    if (error) throw dbFailure(error, "move the grant writing stage");
    refresh();
    return { ok: true, data: { application_id: data.application_id } };
  });
}
