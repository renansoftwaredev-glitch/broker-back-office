import "server-only";
// Phase 3 Task 24 (spec §6.1 S6a and S6b, §6.6, §6.7, §8; ruling P3-12; task-24-carries.md; fix rounds 1 and 2, rulings T24-a to T24-d):
// the infer_profile job writes one version of a grant's research profile (grant_profile_save) from what is stored. Payload { opportunity_id,
// final, requested_by, refresh? }; the job's client_id is the account that pays.
//  * While a listing of the grant has no detail_done_at and its award sync is still queued or running, the job ends with awards_pending and
//    its copy is queued AWARD_WAIT_MS later (grant_job_requeue: one transaction, the job's tries kept): no pattern is computed over half a
//    set, no version written.
//  * One assembly of a grant at a time (grant_infer_begin): while another has begun, the job ends with assembly_running and its copy waits
//    BEGIN_WAIT_MS. Ruling G3B-d: a final also waits (documents_reading, READING_WAIT_MS) while an extract or support job of the grant is
//    still queued or running, so with several documents read at once only the last final writes. A final or refresh that begins gives up its dedupe key, so one asked for while it runs is a job of its own, after it.
//  * The published items are every section's stored answers, read through Task 23's helpers (carry 1) and sectionResult, of the grant's own
//    documents and its funder chain's reviewed ones (T24-c). A funder document counts once its current version is wholly read for the grant;
//    until then the version the grant read of it stands, and the new one is NOT_READ_YET (T24-d). A grant with no section read writes nothing.
//  * Task 28a (G3B-a I-2): once the grant has a ready version, a batch's assembly (not final, not a refresh) writes nothing, so a re-read
//    keeps or replaces the approved version in one step, at its final assembly. The first build still writes after each batch ("6 of 8").
//  * Task 28a (G3B-a I-3): a statement read again whose part, quote and value are those of one of the current version keeps that one's
//    sentence (keepWording), so the model rewording it voids no approval.
//  * Patterns are computed at the first build and again only on a refresh (spec §8.3.5, T24-b): any other assembly keeps the current
//    version's patterns, with or without its analysis (N-3); the save records the award records a computation read (patterns_computed,
//    Task 28a). The analysis is computed until the current version's analysis step has run (prompt_versions.infer), and on refresh: true;
//    otherwise it is carried forward unchanged. So an award sync or a new prompt version alone never voids an approval or makes a call nobody
//    asked for.
//  * When computed, the analysis is one grant_infer call over the published items and patterns, cached under their hashes (spec §6.6). A
//    cached answer is used at no cost and whatever the limit (carry 7). Only a final or refresh job calls the model, in extract_section's
//    order: the month's limit with the call's most, the no_time guard, the call, ai_usage_add, the run, then the answer cached. At the limit:
//    one cap_reached run (its writer tells owners and admins), no call, and the profile written without analysis; the job ends done with
//    cap_reached. A refusal or a bad answer is recorded and never called again without a person (spec §6.7); a call with no answer is
//    billed at its most and retried at most twice (T7-j).
// Logs hold codes and ids only.
import { neverOpened } from "@/lib/ai/statement";
import { aiRun } from "@/lib/ai/run";
import { AI_MODELS, AiError, type AiUsage, GRANT_RESEARCH_MAX_TOKENS, GRANT_RESEARCH_TIMEOUT_MS, runAiStructured } from "@/lib/ai/step";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { type ComputedPattern, computePatterns, type PatternValue } from "../awards/patterns";
import { cacheKey, canonicalJson } from "../research/cache-key";
import { GATING_PARTS, type InferItem, inferAnswerSchema, type ProfilePart } from "../research/claims";
import { analysisRefs, assembleProfile, checkAnalysis, keepWording, mergeDuplicates } from "../research/profile";
import * as EXTRACT from "../research/prompts/extract";
import * as INFER from "../research/prompts/infer";
import * as SUPPORT from "../research/prompts/support";
import { type CallSize, capAllows, capCentsOf, worstCaseMicrocents } from "../research/reserve";
import { JOB_MAX_ATTEMPTS } from "./backoff";
import { CALL_ROOM_MS, outcomeOf } from "./extract-document";
import { addRun, cached, type ExtractedItem, put, readOutputs, sectionReads, sectionResult, type UnclearItem, versionContext } from "./extract-section";
import { type Admin, type GrantJobHandler, JobError } from "./queue";

export const AWARD_WAIT_MS = 5 * 60_000; // [A] how long an assembly waits before it looks at the award sync again
export const BEGIN_WAIT_MS = 60_000; // [A] how long an assembly waits for another assembly of the grant
export const READING_WAIT_MS = 60_000; // [A] how long a final assembly waits for the grant's sections still being read (G3B-d)
const BLIND_MAX = 3; // T7-j, as extract_section: a call with no answer is retried at most twice
type InferOutput = { items: InferItem[] };

const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);
const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

type Payload = { opportunity_id: number; final: boolean; requested_by: string | null; refresh: boolean };
function payloadOf(raw: Record<string, unknown>): Payload | null {
  const { opportunity_id, final } = raw;
  const requested = raw.requested_by ?? null;
  const refresh = raw.refresh ?? false;
  if (!isId(opportunity_id) || typeof final !== "boolean" || typeof refresh !== "boolean" || (requested !== null && typeof requested !== "string")) return null;
  return { opportunity_id, final, requested_by: requested, refresh };
}

/** Whether a listing of the grant has not finished its award details while its sync is still queued or running. */
async function awardsSyncing(admin: Admin, listings: readonly string[]): Promise<boolean> {
  if (listings.length === 0) return false;
  const { data: done, error } = await admin.from("grant_award_listings").select("listing").in("listing", listings).not("detail_done_at", "is", null);
  if (error) throw dbError("read a grant's award listings", error);
  const pending = listings.filter((l) => !(done ?? []).some((d) => d.listing === l));
  if (pending.length === 0) return false;
  const { data: syncing, error: syncError } = await admin.from("grant_jobs").select("id").eq("kind", "sync_awards").in("status", ["queued", "running"])
    .in("payload->>listing", pending).limit(1);
  if (syncError) throw dbError("read a grant's award sync", syncError);
  return (syncing ?? []).length > 0;
}

/**
 * Ruling G3B-d: whether a section of a document read for this grant (its own, or its funder's read for it) still waits to be read or checked:
 * an extract or support job queued or running for the grant. A job that failed has ended, so no chain holds a final for ever.
 */
async function stillReading(admin: Admin, opportunityId: number): Promise<boolean> {
  const { data, error } = await admin.from("grant_jobs").select("id").eq("kind", "extract_section").in("status", ["queued", "running"])
    .eq("payload->>opportunity_id", String(opportunityId)).limit(1);
  if (error) throw dbError("read the grant's sections being read", error);
  return (data ?? []).length > 0;
}

/**
 * The current versions a grant's research reads (spec §8.1, ruling T24-c): its own documents, and the reviewed global- and funder-scope
 * documents of its funder and every funder above it (the sources grant_profile_save counts as the grant's, T22 M-4); shared, or the grant's
 * agency's, never another agency's note. In item order; funderLevel marks the funder's, supersededBy the item that replaced one (Task 28b).
 */
export async function researchVersions(admin: Admin, grant: { id: number; owner_agency_id: number | null }): Promise<{ itemId: number; versionId: number; funderLevel: boolean; supersededBy: number | null }[]> {
  const columns = "id, current_version_id, owner_agency_id, superseded_by";
  const { data: own, error } = await admin.from("grant_knowledge_items").select(columns).eq("opportunity_id", grant.id).not("current_version_id", "is", null);
  if (error) throw dbError("read a grant's documents", error);
  const { data: funderId, error: funderError } = await admin.rpc("grant_funder_of", { p_opportunity_id: grant.id });
  if (funderError) throw dbError("read a grant's funder", funderError);
  let funders: typeof own = [];
  if (funderId) {
    const { data: chain, error: chainError } = await admin.rpc("grant_funder_chain", { p_funder_id: funderId });
    if (chainError) throw dbError("read a funder's parents", chainError);
    const { data, error: itemsError } = await admin.from("grant_knowledge_items").select(columns).is("opportunity_id", null).in("scope", ["global", "funder"])
      .in("funder_id", chain ?? []).not("reviewed_by", "is", null).neq("evidence_label", "reported").not("current_version_id", "is", null);
    if (itemsError) throw dbError("read a funder's documents", itemsError);
    funders = data ?? [];
  }
  return [...(own ?? []).map((i) => ({ ...i, funderLevel: false })), ...funders.map((i) => ({ ...i, funderLevel: true }))]
    .filter((i) => i.owner_agency_id === null || i.owner_agency_id === grant.owner_agency_id)
    .sort((a, b) => a.id - b.id)
    .map((i) => ({ itemId: i.id, versionId: i.current_version_id!, funderLevel: i.funderLevel, supersededBy: i.superseded_by }));
}

/** The words a grant's research page shows beside a funder document whose current version is not among the profile's source versions (T24-d). */
export const NOT_READ_YET = "Not read for this grant yet";

const ROW_COLUMNS = "id, origin, part, claim_type, text, quote, value, section_id, char_start, char_end, page, occurrences, support, award_ids, builds_on, confidence";
type Current = {
  id: number;
  prompt_versions: unknown;
  as_of: string | null;
  source_version_ids: number[];
  unclear_items: unknown;
  rows: { id: number; origin: string; part: string; claim_type: string; text: string; quote: string | null; value: unknown; section_id: number | null;
    char_start: number | null; char_end: number | null; page: number | null; occurrences: number | null; support: string | null; award_ids: number[];
    builds_on: number[]; confidence: string | null }[];
};
/** The grant's current ready version and its worker statements, or null before the first build. */
async function currentVersion(admin: Admin, opportunityId: number): Promise<Current | null> {
  const { data: current, error } = await admin.from("grant_funder_profiles").select("id, prompt_versions, as_of, source_version_ids, unclear_items")
    .eq("opportunity_id", opportunityId).eq("status", "ready").order("version", { ascending: false }).limit(1).maybeSingle();
  if (error) throw dbError("read the current research", error);
  if (!current) return null;
  const { data: rows, error: rowsError } = await admin.from("grant_profile_items").select(ROW_COLUMNS).eq("profile_id", current.id).is("owner_agency_id", null).order("position");
  if (rowsError) throw dbError("read the current research's statements", rowsError);
  return { ...current, rows: rows ?? [] };
}

type Read = {
  extracted: ExtractedItem[];
  unclear: UnclearItem[];
  dropped_unsupported: number;
  dropped_parts: Partial<Record<ProfilePart, number>>; // Task 28b: the sections' dropped and withheld items by part
  read: number;
  total: number;
  versions: { id: number; text_hash: string; title: string; live: boolean }[]; // the versions with a section read
  sectionDocs: Map<number, number>; // FR-7: each section read, to its document version (criteria nest across a document's windows)
};
const isGating = (part: string) => (GATING_PARTS as readonly string[]).includes(part);
/**
 * The grant's research versions that have a section the model may read, each with its sections' stored answers. `whole`: every section has
 * its extract answer, and its support answer where it has gating items. `skipped` (rulings T28b-a I-3 and T28b-d): a document a newer one
 * replaced that research reads no more, because its successor's current version is whole, or a version of its successor is among `read`,
 * the versions the grant's current profile read (read here when not given). So once a successor was read for the grant, the document it
 * replaced is never read, queued or counted again, whatever new version the successor gets.
 */
export async function researchDocuments(admin: Admin, grant: { id: number; owner_agency_id: number | null }, read?: readonly number[]) {
  const docs = [];
  for (const v of await researchVersions(admin, grant)) {
    const ctx = await versionContext(admin, v.versionId);
    if (!ctx?.sections.length) continue;
    const reads = await sectionReads(admin, ctx); // Task 28c (T26 M-4): at once, and once: the page's figure reuses them
    const outputs = ctx.sections.map((s, i) => readOutputs(ctx, s, reads[i]!));
    const whole = outputs.every((o) => o.extract !== null && (o.support !== null || !o.extract.items.some((i) => isGating(i.part))));
    docs.push({ ...v, ctx, reads, outputs, whole });
  }
  const successors = [...new Set(docs.flatMap((d) => (d.supersededBy === null ? [] : [d.supersededBy])))];
  const done = new Set(docs.filter((d) => d.whole).map((d) => d.itemId));
  if (successors.length > 0) {
    if (!read) {
      const { data: current, error } = await admin.from("grant_funder_profiles").select("source_version_ids").eq("opportunity_id", grant.id).eq("status", "ready")
        .order("version", { ascending: false }).limit(1).maybeSingle();
      if (error) throw dbError("read the current research's sources", error);
      read = current?.source_version_ids ?? [];
    }
    if (read.length > 0) {
      const { data: versions, error } = await admin.from("grant_knowledge_versions").select("item_id").in("item_id", successors).in("id", [...read]);
      if (error) throw dbError("read the successors' versions", error);
      for (const v of versions ?? []) done.add(v.item_id);
    }
  }
  return docs.map((d) => ({ ...d, skipped: d.supersededBy !== null && done.has(d.supersededBy) }));
}

/**
 * The stored answers of every section the model may read of the grant's research versions. A funder-chain document counts only once every
 * section of its current version has its extract answer, and its support answer where it has gating items (ruling T24-d). Until then its
 * new version is not read for this grant: it adds nothing to the read and total counts and no "not found" sentence, and the version this
 * grant's current profile read of it stands, with its statements, so a funder's scheduled refresh or late review never voids an approval.
 * Task 28b (rulings T28b-a I-3, T28b-d): a document a newer one replaced is read no more once its successor was read (researchDocuments);
 * until then it is read as before (its statements say what replaced it), so no part it covered is ever called unpublished in between.
 */
async function readDocuments(admin: Admin, grant: { id: number; owner_agency_id: number | null }, current: Current | null): Promise<Read> {
  const out: Read = { extracted: [], unclear: [], dropped_unsupported: 0, dropped_parts: {}, read: 0, total: 0, versions: [], sectionDocs: new Map() };
  for (const { itemId, funderLevel, ctx, outputs, whole, skipped } of await researchDocuments(admin, grant, current?.source_version_ids ?? [])) {
    if (skipped) continue;
    if (funderLevel && !whole) {
      if (current) await keepRead(admin, current, itemId, { title: ctx.doc.title, live: ctx.origin === "live" }, out);
      continue;
    }
    out.total += ctx.sections.length;
    for (const s of ctx.sections) out.sectionDocs.set(s.id, ctx.version.id);
    let read = 0;
    for (const { extract, support } of outputs) {
      if (!extract) continue;
      read++;
      const result = sectionResult(extract, support);
      out.extracted.push(...result.kept);
      out.unclear.push(...result.unclear);
      out.dropped_unsupported += result.dropped_unsupported;
      for (const [part, n] of Object.entries(result.dropped_parts) as [ProfilePart, number][]) out.dropped_parts[part] = (out.dropped_parts[part] ?? 0) + n;
    }
    out.read += read;
    if (read > 0) out.versions.push({ id: ctx.version.id, text_hash: ctx.version.text_hash, title: ctx.doc.title, live: ctx.origin === "live" });
  }
  out.extracted = keepWording(out.extracted, current?.rows ?? []); // G3B-a I-3: an unchanged statement keeps its approved sentence
  return out;
}

/** A stored published statement as the assembly reads one. */
const asExtracted = (r: Current["rows"][number]): ExtractedItem => ({
  section_id: r.section_id!, part: r.part as ExtractedItem["part"], text: r.text, quote: r.quote!, value: r.value ?? null, char_start: r.char_start!,
  char_end: r.char_end!, page: r.page ?? 1, occurrences: r.occurrences ?? 1, support: r.support === "code_model" ? "code_model" : "code",
});
const asPattern = (r: Current["rows"][number]): ComputedPattern => ({ value: r.value as PatternValue, award_ids: r.award_ids, text: r.text });
const inferKey = (refs: ReturnType<typeof analysisRefs>, promptVersion: string, origin: "live" | "simulated") =>
  cacheKey({
    step: "infer", prompt_version: promptVersion, schema_version: INFER.SCHEMA_VERSION, model: AI_MODELS.grant_infer, effort: INFER.EFFORT,
    item_hashes: refs.items.map((r) => r.hash), pattern_hashes: refs.patterns.map((r) => r.hash), origin,
  });

/** The versions of one funder document the current profile read, with the statements and unclear items quoted from them, kept as they were. */
async function keepRead(admin: Admin, current: Current, itemId: number, doc: { title: string; live: boolean }, out: Read): Promise<void> {
  if (current.source_version_ids.length === 0) return;
  const { data: read, error } = await admin.from("grant_knowledge_versions").select("id, text_hash").eq("item_id", itemId).in("id", current.source_version_ids).order("id");
  if (error) throw dbError("read a document's earlier versions", error);
  if (!read?.length) return; // never read for this grant
  const { data: sections, error: sectionsError } = await admin.from("grant_knowledge_sections").select("id, version_id").in("version_id", read.map((v) => v.id));
  if (sectionsError) throw dbError("read a document's earlier sections", sectionsError);
  const quoted = new Set((sections ?? []).map((s) => s.id));
  for (const s of sections ?? []) out.sectionDocs.set(s.id, s.version_id);
  for (const r of current.rows) if (r.origin === "extract" && r.section_id !== null && quoted.has(r.section_id)) out.extracted.push(asExtracted(r));
  out.unclear.push(...((current.unclear_items ?? []) as UnclearItem[]).filter((u) => quoted.has(u.section_id)));
  for (const v of read) out.versions.push({ id: v.id, text_hash: v.text_hash, title: doc.title, live: doc.live });
}

/**
 * The current version's analysis, carried forward unchanged (T24-b): the same text, part and confidence, pointed at the same statements in
 * this build's numbering (analysisRefs over this build's items and patterns). An analysis that built on a statement this build no longer
 * has is not carried: what it rests on is gone.
 */
function carriedAnalysis(rows: Current["rows"], extracted: readonly ExtractedItem[], patterns: readonly ComputedPattern[], sectionDocs: ReadonlyMap<number, number>): InferItem[] {
  const saysOf = (r: { claim_type: string; part: string; text: string; quote: string | null }) =>
    canonicalJson(r.claim_type === "historical_pattern" ? ["pattern", r.text] : [r.part, r.text, r.quote]);
  const refs = analysisRefs(extracted, patterns, sectionDocs);
  const merged = mergeDuplicates(extracted, sectionDocs);
  const idOf = new Map<string, number>(); // what a statement says, to its id in this build
  for (const r of refs.items) {
    const i = merged[r.index]!;
    const says = canonicalJson([i.part, i.text, i.quote]);
    if (!idOf.has(says)) idOf.set(says, r.id);
  }
  for (const r of refs.patterns) idOf.set(canonicalJson(["pattern", r.text]), r.id);
  const saysById = new Map(rows.map((r) => [r.id, saysOf(r)]));
  return rows.filter((r) => r.origin === "infer").flatMap((r): InferItem[] => {
    const on = r.builds_on.map((id) => idOf.get(saysById.get(id) ?? ""));
    if (on.length === 0 || on.some((id) => id === undefined)) return [];
    return [{ claim_type: r.claim_type as InferItem["claim_type"], part: r.part as InferItem["part"], text: r.text, builds_on: on as number[], confidence: r.confidence as InferItem["confidence"] }];
  });
}

/**
 * How many statements of a carried analysis the checker removed at the build that asked for it (Task 26 carry 5), so "N statements were
 * removed" stays whole on a version that carries it, however many times it was carried. Read from that build: the grant's newest version
 * under the carried prompt whose own statements and patterns key a cached analysis answer (the call its build made or reused), checked again
 * as that build checked it.
 */
async function analysisDropped(admin: Admin, opportunityId: number, promptVersion: string): Promise<number> {
  // shortcut: a schema, model or effort changed since keys no answer, so it counts 0; store the count on the profile if those change while analysis is carried
  const { data: versions, error } = await admin.from("grant_funder_profiles").select("id, data_origin, prompt_versions").eq("opportunity_id", opportunityId)
    .order("version", { ascending: false }).limit(20);
  if (error) throw dbError("read the earlier research", error);
  for (const v of versions ?? []) {
    const origin = v.data_origin;
    if ((v.prompt_versions as { infer?: unknown } | null)?.infer !== promptVersion || (origin !== "live" && origin !== "simulated")) continue;
    const { data: rows, error: rowsError } = await admin.from("grant_profile_items").select(ROW_COLUMNS).eq("profile_id", v.id).is("owner_agency_id", null).order("position");
    if (rowsError) throw dbError("read the earlier research's statements", rowsError);
    const refs = analysisRefs((rows ?? []).filter((r) => r.origin === "extract").map(asExtracted), (rows ?? []).filter((r) => r.claim_type === "historical_pattern").map(asPattern));
    const answer = await cached<InferOutput>(admin, inferKey(refs, promptVersion, origin));
    if (answer) return checkAnalysis(answer.items, refs.context).dropped;
  }
  return 0;
}

/**
 * Task 26 fix round 1 (I-3): the final analysis call's worst case before its statements are known: every section can give EXTRACT_ITEMS_MAX
 * statements of ITEM_LINE_MAX characters with their tags, and the patterns a handful more lines.
 */
// shortcut: a statement full of "<" is written longer by escapeSource; count the escaped text if such sources are added
export function analysisCall(sections: number): CallSize {
  const ITEM_LINE_MAX = 640; // "[item N] <part>: " and a statement's 600 characters
  const EXTRACT_ITEMS_MAX = 60; // extractAnswerSchema's items
  const PATTERN_LINES = 15; // computePatterns' most: 7 recipient classes, the amount range, 5 states, fiscal years, repeat recipients
  // FR-4 fix round 1 (M-4): the model's context (claude-opus-5-5: 1,000,000 tokens, input and answer together) bounds what a call can bill
  const CONTEXT_TOKENS = 1_000_000;
  const maxTokens = GRANT_RESEARCH_MAX_TOKENS.grant_infer;
  const systemChars = INFER.SYSTEM.length;
  const inputChars = INFER.inferInput([], []).length + (sections * EXTRACT_ITEMS_MAX + PATTERN_LINES) * ITEM_LINE_MAX;
  return { systemChars, inputChars: Math.min(inputChars, CONTEXT_TOKENS - maxTokens - systemChars), maxTokens };
}

export const inferProfile: GrantJobHandler = async (job, { admin, deadline }) => {
  const p = payloadOf(job.payload);
  if (!p || job.client_id === null) throw new JobError("bad_payload", false);
  const clientId = job.client_id;
  const db = scopedDb(admin, clientId); // the paying account's own rows and meter
  const { data: grant, error: grantError } = await admin.from("grant_opportunities").select("id, owner_agency_id, assistance_listings").eq("id", p.opportunity_id).maybeSingle();
  if (grantError) throw dbError("read a grant", grantError);
  if (!grant) return; // gone
  // the job ends and its copy waits, in one transaction; a job that only waits never spends the tries a real failure needs
  const requeue = async (code: string, waitMs: number) => {
    const { error } = await admin.rpc("grant_job_requeue", { p_id: job.id, p_code: code, p_run_after: new Date(Date.now() + waitMs).toISOString() });
    if (error) throw dbError("queue an assembly again", error);
  };
  if (await awardsSyncing(admin, grant.assistance_listings)) return await requeue("awards_pending", AWARD_WAIT_MS);
  // G3B-d: a final waits while another document of the grant is still being read, keeping its dedupe key, so that document's own final joins
  // it and only the last one writes: two documents re-read at once give one version
  if (p.final && (await stillReading(admin, grant.id))) return await requeue("documents_reading", READING_WAIT_MS);
  const { data: begun, error: beginError } = await admin.rpc("grant_infer_begin", { p_id: job.id });
  if (beginError) throw dbError("begin an assembly", beginError);
  if (!begun) return await requeue("assembly_running", BEGIN_WAIT_MS);

  const current = await currentVersion(admin, grant.id);
  if (current && !p.final && !p.refresh) return; // G3B-a I-2: a re-read writes one version, at its final assembly
  const docs = await readDocuments(admin, grant, current);
  if (docs.read === 0) return; // nothing read yet: no statement can be written
  // T24-b, N-3: patterns are computed at the first build and on a refresh; any other assembly keeps the current version's, apart from its
  // analysis. The analysis is computed until the current version's analysis step has run (prompt_versions.infer), and on a refresh.
  const analysedBy = (current?.prompt_versions as { infer?: unknown } | undefined)?.infer;
  const pastPatterns = (current?.rows ?? []).filter((r) => r.claim_type === "historical_pattern");
  // Task 25 carry 3: a version with no pattern keeps none, so a sync that reaches PATTERN_MIN_AWARDS waits for a refresh
  const keepPatterns = !p.refresh && current !== null;
  const patterns: ComputedPattern[] = keepPatterns
    ? pastPatterns.map(asPattern)
    : await computePatterns(admin, grant.id);
  const carried = !p.refresh && current && typeof analysedBy === "string" ? { analysis: carriedAnalysis(current.rows, docs.extracted, patterns, docs.sectionDocs) } : null;
  let live = docs.versions.every((v) => v.live);
  if (live && patterns.length > 0) {
    const { data: test, error } = await admin.from("grant_awards").select("id").in("id", patterns[0]!.award_ids).neq("data_origin", "live").limit(1);
    if (error) throw dbError("read the award records' origin", error);
    live = (test ?? []).length === 0;
  }
  const origin = live ? "live" : "simulated";
  let asOf = keepPatterns ? current!.as_of : null; // the oldest listing read: every award number is at least this fresh
  if (!keepPatterns && grant.assistance_listings.length > 0) {
    const { data: listed, error } = await admin.from("grant_award_listings").select("listed_at").in("listing", grant.assistance_listings).not("listed_at", "is", null);
    if (error) throw dbError("read the award listings' dates", error);
    asOf = (listed ?? []).map((l) => l.listed_at!.slice(0, 10)).sort()[0] ?? null;
  }

  // ---------------------------------------------------------------- the analysis: carried, cached, or one call by a final or refresh job
  let ended: string | null = null; // the code the job ends done with
  let failed: JobError | null = null; // thrown once the profile is saved
  let analysis: { kept: InferItem[]; dropped: number } = { kept: carried?.analysis ?? [], dropped: carried ? await analysisDropped(admin, grant.id, analysedBy as string) : 0 };
  let inferVersion: string | null = carried ? (analysedBy as string) : null;
  const refs = analysisRefs(docs.extracted, patterns, docs.sectionDocs); // the numbering assembleProfile gives (FR-7 F10)
  if (!carried && refs.items.length + refs.patterns.length > 0) {
    const key = inferKey(refs, INFER.PROMPT_VERSION, origin);
    const run = (usage: AiUsage | null, outcome: string, code: string | null, extra: Record<string, number> = {}) =>
      addRun(admin, {
        client_id: clientId, workflow: "profile_infer", step: "infer", prompt_version: INFER.PROMPT_VERSION, source_hash: key, opportunity_id: grant.id,
        model: usage?.model ?? null, input_tokens: usage?.tokens.input ?? 0, output_tokens: usage?.tokens.output ?? 0, cost_microcents: usage?.costMicrocents ?? 0,
        outcome, error_code: code, ...extra,
      });
    const spend = async (usage: AiUsage | null) => {
      if (!usage || usage.costMicrocents <= 0) return;
      const { error } = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
      if (error) console.error("grant research cost not counted", { jobId: job.id, code: error.code });
    };
    const queuedAt = async () => {
      const { data: row, error } = await admin.from("grant_jobs").select("created_at").eq("id", job.id).single();
      if (error) throw dbError("read an assembly job", error);
      return row.created_at;
    };
    // spec §6.7 (T23 I-2): the last call for these inputs under this prompt gave no answer, before this job was queued
    const lastFailed = async () => {
      const { data, error } = await admin.from("grant_research_runs").select("outcome").eq("step", "infer").eq("source_hash", key).eq("prompt_version", INFER.PROMPT_VERSION)
        .neq("outcome", "cap_reached").lt("created_at", await queuedAt()).order("id", { ascending: false }).limit(1);
      if (error) throw dbError("read the last analysis run", error);
      return (data?.[0]?.outcome ?? "ok") !== "ok";
    };
    const blindRuns = async () => {
      const { data, error } = await db.select("grant_research_runs", "id").eq("step", "infer").eq("source_hash", key).eq("error_code", "AI_NO_ANSWER").gt("cost_microcents", 0).gte("created_at", await queuedAt());
      if (error) throw dbError("count the analysis runs", error);
      return (data ?? []).length;
    };

    let answer = await cached<InferOutput>(admin, key);
    if (!answer && (p.final || p.refresh)) {
      const system = INFER.SYSTEM;
      const input = INFER.inferInput(refs.items.map(({ id, part, text }) => ({ id, part, text })), refs.patterns.map(({ id, text }) => ({ id, text })));
      const timeoutMs = GRANT_RESEARCH_TIMEOUT_MS.grant_infer;
      const size = { systemChars: system.length, inputChars: input.length, maxTokens: GRANT_RESEARCH_MAX_TOKENS.grant_infer };
      const most = worstCaseMicrocents(size, AI_MODELS.grant_infer);
      const limit = async () => {
        const { data: facts, error } = await db.rpc("ai_step_facts", {});
        if (error) throw dbError("read the AI limit", error);
        return facts as { used_microcents?: number; cap_cents?: number | null } | null;
      };
      if (p.requested_by === null && (await lastFailed())) ended = "not_retried"; // waits for a person
      else if (!(await limit().then((l) => capAllows(l?.used_microcents ?? 0, capCentsOf(l), most)))) {
        await run(null, "cap_reached", "cap_reached", { reserve_microcents: most });
        ended = "cap_reached";
      } else {
        if (Date.now() + timeoutMs > deadline + CALL_ROOM_MS) throw new JobError("no_time", true);
        try {
          const answered = await runAiStructured({ kind: "grant_infer", system, input, schema: inferAnswerSchema, effort: INFER.EFFORT, timeoutMs, funding: false, run: aiRun(db, "grant_research") });
          const usage: AiUsage = { model: answered.model, tokens: answered.tokens, costMicrocents: answered.costMicrocents };
          await spend(usage);
          const output = answered.output;
          answer = output;
          // the run, then the answer in the cache; an answer whose run cannot be recorded is cached all the same (as extract_section)
          let runId: number;
          try {
            runId = await run(usage, "ok", null, { dropped_unsupported: checkAnalysis(output.items, refs.context).dropped });
          } catch (error) {
            await put(admin, key, "infer", output, null);
            throw error;
          }
          await put(admin, key, "infer", output, runId).catch(() => put(admin, key, "infer", output, runId));
        } catch (caught) {
          if (!(caught instanceof AiError)) throw caught;
          // T7-j: a call with no answer (a timeout) is billed but reports no usage, so it counts its most; one whose connection never opened counts nothing
          const blind = caught.code === "AI_NO_ANSWER" && !neverOpened(caught.cause);
          const usage: AiUsage | null = blind
            ? { model: AI_MODELS.grant_infer, tokens: { input: size.systemChars + size.inputChars, output: size.maxTokens }, costMicrocents: most }
            : caught.usage;
          await spend(usage);
          await run(usage, outcomeOf(caught.code), caught.code);
          if (caught.retryable && job.attempts <= JOB_MAX_ATTEMPTS && (!blind || (await blindRuns()) < BLIND_MAX)) throw new JobError(caught.code, true, caught.retryAfterMs);
          failed = new JobError(caught.code, false); // the profile is still written, without analysis
        }
      }
    }
    if (answer) {
      analysis = checkAnalysis(answer.items, refs.context);
      inferVersion = INFER.PROMPT_VERSION;
    }
  }

  // ---------------------------------------------------------------- the version
  const built = assembleProfile({
    extracted: docs.extracted, unclear: docs.unclear, patterns, analysis: analysis.kept, documents: docs.versions.map((v) => v.title),
    sections: { read: docs.read, total: docs.total }, dropped: docs.dropped_parts, sectionDocs: docs.sectionDocs,
  });
  const { error: saveError } = await admin.rpc("grant_profile_save", {
    p: {
      opportunity_id: grant.id, data_origin: origin, items: built.items, source_version_ids: docs.versions.map((v) => v.id),
      source_text_hashes: docs.versions.map((v) => v.text_hash),
      prompt_versions: { extract: EXTRACT.PROMPT_VERSION, support: SUPPORT.PROMPT_VERSION, ...(inferVersion ? { infer: inferVersion } : {}) },
      sections_read: docs.read, sections_total: docs.total, as_of: asOf, published_count: built.published_count, inferred_count: built.inferred_count,
      dropped_unsupported: docs.dropped_unsupported + analysis.dropped, dropped_unclear: docs.unclear.length, unclear_items: docs.unclear,
      patterns_computed: !keepPatterns, client_id: clientId, requested_by: p.requested_by,
    } as unknown as Json,
  });
  if (saveError) throw dbError("save a grant's research", saveError);
  if (failed) throw failed;
  if (ended) {
    const { error } = await admin.rpc("grant_job_finish", { p_id: job.id, p_status: "done", p_error_code: ended, p_run_after: null as unknown as string });
    if (error) throw dbError("end an assembly job", error);
  }
};
