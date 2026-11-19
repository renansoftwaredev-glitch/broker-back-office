"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { Json } from "@/lib/database.types";
import { loadExportRows } from "@/lib/grants/writer/data";
import type { IntegrityFailure } from "@/lib/grants/writer/export/integrity";
import { type Manifest, RENDERER_VERSION } from "@/lib/grants/writer/export/manifest";
import { buildExport } from "@/lib/grants/writer/export/package";
import { requireModule } from "@/lib/plans/entitlements";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, recordId } from "./common";
import type { ActionResult } from "./result";

// Grant writer Phase 4 Task 22 (spec §15.1, §15.6; rulings T21-a, T19-b): an internal draft file of the proposal's current text, for staff.
// Anyone who reaches the workspace may make one (row-level security here, grant_export_create again), from drafting to client review. The
// manifest names each section's current version and the current budget; the file is built once here to get its hash, then recorded, and the
// download rebuilds it from the manifest and checks that hash (GR115 when it no longer matches). Nothing is stored: a draft is always
// rebuilt. What the draft lists to fix (flags, gaps, limits, text on earlier research; ruling T21-a) comes back with it, for the files
// section. A draft that cannot be made says why in its own words (Task 21 M7): GR116 with each character and its code point, else "This
// export cannot be made yet:" and the reason. The client package is the release's (Task 23: storeClientPackage, export/store.ts).

const NOT_FOUND = "This proposal was not found. Open the Writing page again.";
const NOT_NOW = "A draft file can be made while the application is at drafting, internal review or client review, on the platform.";
const CHANGED = "The text changed while the file was made. Make the draft file again.";
const CANNOT = "This export cannot be made yet:";
const UNREADABLE = `${CANNOT} the research or a section's stored text cannot be read.`;

const schema = z.object({ client_id: recordId(), proposal_id: recordId(), format: z.enum(["docx", "pdf"], { error: "Choose DOCX or PDF" }) });

// a failure in words, led by the section it is in when its words do not name it already
const worded = (titles: Map<number, string>, f: IntegrityFailure) => {
  const title = f.sectionId === undefined ? undefined : titles.get(f.sectionId);
  return title && !f.detail.includes(`"${title}"`) ? `"${title}": ${f.detail}` : f.detail;
};

export async function createExport(clientId: number, proposalId: number, format: "docx" | "pdf"): Promise<ActionResult<{ export_id: number; listed: string[] }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(schema, { client_id: clientId, proposal_id: proposalId, format });
    const { data: proposal, error } = await supabase.from("grant_proposals").select("id, input_id, data_origin").eq("id", data.proposal_id).eq("client_id", data.client_id).maybeSingle();
    if (error) throw dbFailure(error, "read the proposal");
    if (!proposal) throw fail(NOT_FOUND);
    await requireModule(data.client_id, "grant_desk");
    const [client, sections, budget] = await Promise.all([
      supabase.from("clients").select("timezone").eq("id", data.client_id).single(),
      supabase.from("grant_proposal_sections").select("current_version_id").eq("proposal_id", proposal.id),
      supabase.from("grant_budgets").select("id").eq("proposal_id", proposal.id).eq("current", true).maybeSingle(),
    ]);
    if (client.error) throw dbFailure(client.error, "read the client");
    if (sections.error) throw dbFailure(sections.error, "read the sections");
    if (budget.error) throw dbFailure(budget.error, "read the budget");

    const m: Manifest = {
      purpose: "internal_draft", format: data.format, proposalId: proposal.id, inputId: proposal.input_id,
      versionIds: sections.data.flatMap((s) => s.current_version_id ?? []).sort((a, b) => a - b), budgetId: budget.data?.id ?? null, signoffIds: [],
      dataOrigin: proposal.data_origin as Manifest["dataOrigin"], createdAt: new Date().toISOString(), rendererVersion: RENDERER_VERSION,
    };
    const rows = await loadExportRows(supabase, m, client.data.timezone);
    if (!rows) throw fail(UNREADABLE);
    const built = await buildExport(m, rows);
    const titles = new Map(rows.sections.map((s) => [s.id, s.title]));
    if (!built.ok) {
      const parts = [...new Set(built.failures.map((f) => worded(titles, f)))];
      throw fail(built.code === "GR116" ? `${CODE_MESSAGES.GR116} ${parts.join("; ")}.` : `${CANNOT} ${parts.join(" ")}`);
    }

    const { data: id, error: createError } = await supabase.rpc("grant_export_create", { p_proposal_id: proposal.id, p_manifest: m as unknown as Json, p_content_hash: built.contentHash });
    if (createError?.code === "42501") throw fail(NOT_FOUND);
    if (createError?.code === "22023" && createError.hint === "stage") throw fail(NOT_NOW);
    if (createError?.code === "22023" && createError.hint === null) throw fail(NOT_NOW); // prepared outside the platform
    if (createError?.code === "22023") throw fail(CHANGED); // a version or the budget changed between the read and the save
    if (createError) throw dbFailure(createError, "make the draft file");
    refresh();
    return { ok: true, data: { export_id: id, listed: [...new Set(built.listed.map((f) => worded(titles, f)))] } };
  });
}
