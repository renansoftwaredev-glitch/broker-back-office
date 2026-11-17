import "server-only";
import { cache } from "react";
import type { Supabase } from "@/lib/actions/common";
import { one, row, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";
import { parseWriterInput, type WriterInputV1 } from "./contract/packet-v1";

// Grant writer Phase 4 Task 7: the server reads of the Writing pages, all through row-level security: an application the caller does not
// reach (owners and admins every workspace of the client's, staff the ones assigned to them) reads as none, so its page is the house 404.

const SECTION_COLUMNS =
  "id, position, title, required, source_ref_keys, criterion_ref_keys, limit_kind, limit_value, limit_ref_key, word_budget, plan_notes, notes_requested_at, notes_error, current_version_id, updated_at";

// The application in the client the page names, its grant, its proposal (once writing started), the research it is written from (the
// proposal's input, else the application's current one) and the plan's sections in order.
export async function loadWriting(supabase: Supabase, clientId: number, applicationId: number) {
  const app = row(
    await supabase.from("grant_applications").select("id, workspace_id, stage, grant_opportunities(title, funder_name)").eq("id", applicationId).eq("client_id", clientId).maybeSingle(),
    "load the grant application",
  );
  if (!app) return null;
  const proposal = row(
    await supabase.from("grant_proposals").select("id, input_id, plan_confirmed_at, plan_confirmed_by, plan_unplaced, plan_hand_checks")
      .eq("application_id", app.id).eq("workspace_id", app.workspace_id).maybeSingle(),
    "load the proposal",
  );
  const inputs = supabase.from("grant_writer_inputs").select("id, taken_at, data_origin, ai_rule, ai_scope, superseded_at").eq("workspace_id", app.workspace_id);
  const input = row(await (proposal ? inputs.eq("id", proposal.input_id) : inputs.eq("application_id", app.id).is("superseded_at", null)).maybeSingle(), "load the research");
  const sections = proposal === null ? [] : rows(
    await supabase.from("grant_proposal_sections").select(SECTION_COLUMNS).eq("proposal_id", proposal.id).eq("workspace_id", app.workspace_id).order("position").order("id"),
    "load the plan",
  );
  return { app, opportunity: one(app.grant_opportunities), proposal, input, sections };
}

// The page and its metadata of one render share the read.
export const getWriting = cache(async (clientId: number, applicationId: number) => loadWriting(await createServerSupabase(), clientId, applicationId));

// The input's packet, parsed before any use; null when it does not parse (GR100).
export async function loadPacket(supabase: Supabase, inputId: number): Promise<WriterInputV1 | null> {
  const found = row(await supabase.from("grant_writer_inputs").select("packet").eq("id", inputId).single(), "load the research");
  const parsed = parseWriterInput(found?.packet);
  return parsed.ok ? parsed.input : null;
}
