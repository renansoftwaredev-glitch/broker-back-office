import "server-only";
// Phase 3 Task 26 (spec §6.7, §15.1, §16.2; carries 6 and 7): the Funder research page's view of what the grant worker left, read with the
// service role, which alone reaches the research cache and every client's runs. Its one caller, the Funder research page, reads the client
// and the grant with the member's own session first (getClient, loadResearchPage: row-level security), and passes only what that read
// returned. Nothing here writes. Logs hold codes and ids only.
import { AI_MODELS } from "@/lib/ai/step";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { unreadDocumentCalls, versionCalls } from "./jobs/extract-section";
import { analysisCall, researchDocuments } from "./jobs/infer-profile";
import { officialUrl } from "./knowledge/fetch";
import { federalHost } from "./knowledge/licence";
import * as EXTRACT from "./research/prompts/extract";
import { type CallSize, runReserve } from "./research/reserve";
import { reviewSources } from "./sentences";

export type DocumentProgress = { id: number; title: string; read: number; total: number; failed: string[] };

/**
 * Each document the research reads, with its sections read and the headings of those whose last reading gave no answer ("Could not read this
 * section"); whether this client's research on the grant stopped at the monthly AI limit (its newest stop there is newer than its newest
 * answered call, and the research is not complete); and, with `figure` (owners and admins only), the most one Research this funder can spend
 * (fix round 1, I-3): one yes runs every later batch and then the final analysis, so it is every call of every document's batches not in the
 * cache, a whole document at the official limit for each federal document of the grant not read yet, and the analysis call unless the
 * current version's analysis is carried forward (`analysed`: no call is made). Task 28b fix round 4: a replaced document research skips
 * (researchDocuments) is not listed and adds nothing to the figure.
 */
export async function loadResearchProgress(
  clientId: number,
  grant: { id: number; owner_agency_id: number | null; official_url: string; additional_info_url: string | null; attachments: unknown },
  { complete, figure, analysed }: { complete: boolean; figure: boolean; analysed: boolean },
): Promise<{ documents: DocumentProgress[]; paused: boolean; reserveMicrocents: number | null }> {
  const admin = createAdminSupabase();
  // shortcut: each section's stored answers are read on every page load (one or two reads a section); past a few hundred sections, count them in SQL
  const versions = (await researchDocuments(admin, grant)).filter((d) => !d.skipped);
  const documents: DocumentProgress[] = [];
  for (const { itemId, ctx, outputs } of versions) {
    const { data: runs, error } = await admin.from("grant_research_runs").select("source_hash, outcome").eq("step", "extract").eq("prompt_version", EXTRACT.PROMPT_VERSION)
      .neq("outcome", "cap_reached").in("source_hash", ctx.sections.map((s) => s.section_hash)).order("id", { ascending: false }).limit(1_000);
    if (error) throw new Error(`Could not read the sections' runs (database error ${error.code ?? "unknown"})`);
    const last = new Map<string, string>();
    for (const r of runs ?? []) if (r.source_hash && !last.has(r.source_hash)) last.set(r.source_hash, r.outcome);
    const doc: DocumentProgress = { id: itemId, title: ctx.doc.title, read: 0, total: ctx.sections.length, failed: [] };
    for (const [i, s] of ctx.sections.entries()) {
      if (outputs[i]!.extract) doc.read++;
      else if ((last.get(s.section_hash) ?? "ok") !== "ok") doc.failed.push(s.heading || `Page ${s.page_from}`);
    }
    documents.push(doc);
  }

  const { data: runs, error } = await admin.from("grant_research_runs").select("outcome").eq("client_id", clientId).eq("opportunity_id", grant.id)
    .in("outcome", ["ok", "cap_reached"]).order("id", { ascending: false }).limit(1);
  if (error) throw new Error(`Could not read the research runs (database error ${error.code ?? "unknown"})`);
  const paused = runs?.[0]?.outcome === "cap_reached" && !complete;

  if (!figure) return { documents, paused, reserveMicrocents: null };
  const calls: { extract: CallSize[]; support: CallSize[]; infer: CallSize[] } = { extract: [], support: [], infer: [] };
  for (const { versionId } of versions) {
    const version = await versionCalls(admin, versionId);
    calls.extract.push(...version.extract);
    calls.support.push(...version.support);
  }
  const { data: read, error: readError } = await admin.from("grant_knowledge_items").select("source_url").eq("opportunity_id", grant.id).not("current_version_id", "is", null);
  if (readError) throw new Error(`Could not read the grant's documents (database error ${readError.code ?? "unknown"})`);
  const known = new Set((read ?? []).map((i) => i.source_url));
  const unread = reviewSources(grant).filter((s) => {
    const url = s.url === null ? null : officialUrl(s.url);
    return url !== null && federalHost(new URL(url).hostname) && !known.has(url);
  });
  const whole = unreadDocumentCalls();
  for (let i = 0; i < unread.length; i++) {
    calls.extract.push(...whole.extract);
    calls.support.push(...whole.support);
  }
  if (!analysed) calls.infer.push(analysisCall(documents.reduce((n, d) => n + d.total, 0) + unread.length * whole.extract.length));
  return { documents, paused, reserveMicrocents: runReserve(calls, { extract: AI_MODELS.grant_extract, support: AI_MODELS.grant_support, infer: AI_MODELS.grant_infer }) };
}
