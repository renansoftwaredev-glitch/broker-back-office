import "server-only";
// Phase 3 Task 26 (spec §6.7, §15.1, §16.2; carries 6 and 7): the Funder research page's view of what the grant worker left, read with the
// service role, which alone reaches the research cache and every client's runs. Its one caller, the Funder research page, reads the client
// and the grant with the member's own session first (getClient, loadResearchPage: row-level security), and passes only what that read
// returned. Nothing here writes. Logs hold codes and ids only.
import { AI_MODELS } from "@/lib/ai/step";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { lastFailed, unreadDocumentCalls, versionCalls } from "./jobs/extract-section";
import { analysisCall, researchDocuments } from "./jobs/infer-profile";
import { officialUrl } from "./knowledge/fetch";
import { federalHost } from "./knowledge/licence";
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
 * (researchDocuments) is not listed and adds nothing to the figure. Task 28c (task-26-review.md M-4): the figure counts from the stored
 * answers the list read, so each is read once per page load.
 */
export async function loadResearchProgress(
  clientId: number,
  grant: { id: number; owner_agency_id: number | null; official_url: string; additional_info_url: string | null; attachments: unknown },
  { complete, figure, analysed }: { complete: boolean; figure: boolean; analysed: boolean },
): Promise<{ documents: DocumentProgress[]; paused: boolean; reserveMicrocents: number | null }> {
  const admin = createAdminSupabase();
  // shortcut: each section's stored answers are read on every page load (one or two reads a section, at once); past a few hundred sections, count them in SQL
  const versions = (await researchDocuments(admin, grant)).filter((d) => !d.skipped);
  const documents: DocumentProgress[] = [];
  for (const { itemId, ctx, outputs } of versions) {
    // Task 28c (task-26-review.md M-6): a section with no answer reads its own last run (lastFailed, by its index), so none is cut off.
    // shortcut: one small read per unread section, at once (none once all are read); for documents of hundreds of unread sections, one SQL read of each hash's newest run
    const failed = await Promise.all(ctx.sections.map((s, i) => !outputs[i]!.extract && lastFailed(admin, "extract", s)));
    documents.push({
      id: itemId, title: ctx.doc.title, read: outputs.filter((o) => o.extract).length, total: ctx.sections.length,
      failed: ctx.sections.flatMap((s, i) => (failed[i] ? [s.heading || `Page ${s.page_from}`] : [])),
    });
  }

  const { data: runs, error } = await admin.from("grant_research_runs").select("outcome").eq("client_id", clientId).eq("opportunity_id", grant.id)
    .in("outcome", ["ok", "cap_reached"]).order("id", { ascending: false }).limit(1);
  if (error) throw new Error(`Could not read the research runs (database error ${error.code ?? "unknown"})`);
  const paused = runs?.[0]?.outcome === "cap_reached" && !complete;

  if (!figure) return { documents, paused, reserveMicrocents: null };
  const calls: { extract: CallSize[]; support: CallSize[]; infer: CallSize[] } = { extract: [], support: [], infer: [] };
  for (const { ctx, reads } of versions) {
    const version = await versionCalls(admin, ctx, reads);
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
