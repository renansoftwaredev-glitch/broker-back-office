import "server-only";
// Phase 3 Task 23 (spec §6.1 S3 to S5, §6.6, §6.7; ruling P3-12): one section of an official document read by the model, in batches.
//  * queueExtractBatch: the batch's sections (BATCH_SIZE, in reading order), the most their calls not in the cache can cost checked once
//    against the client account's monthly AI limit (a batch with nothing to call is never refused, T20 M-9), then one extract_section job a
//    section. Over the limit: one cap_reached run, whose writer tells owners and admins, and nothing queued. With no section left: the
//    profile's final assembly (infer_profile, Task 24). A version the model may not read (licence, link only, no stored text, superseded)
//    queues nothing.
//  * extractSection, step "extract": the cached answer, or one call (the month's limit with the call's most, the no_time guard, the call,
//    ai_usage_add, the run, then the checked items cached). A section with decision-gating items ends by queuing its support check, always
//    its own job (plan fix round 2); step "support" makes that one call and caches its answers. A refusal or a bad answer ends the section
//    with its code and saves nothing; a call with no answer is billed at its most and retried at most twice (T7-j). A step whose last call
//    gave no answer is called again only when a person asks (fix round 1, I-2). When every section of the batch has ended, the batch's
//    assembly is queued and the next batch with it, once per batch run.
//  * The cache is shared across versions and items (§6.6), so an extract answer is stored with offsets in its section's own text and placed
//    on the section that reads it (placed). The key holds the origin: only a live source read by the real model is live.
// The job's client_id is the account that pays. Logs hold codes and ids only.
import type { z } from "zod";
import { neverOpened } from "@/lib/ai/statement";
import { aiRun } from "@/lib/ai/run";
import { AI_MODELS, AiError, type AiUsage, GRANT_RESEARCH_MAX_TOKENS, GRANT_RESEARCH_TIMEOUT_MS, runAiStructured } from "@/lib/ai/step";
import { isVendor, testBase } from "@/lib/connectors/test-override";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { holdsId } from "../extract/quote-check";
import { OFFICIAL_LIMITS } from "../extract/text";
import { licenceAllows, neverFetched } from "../knowledge/licence";
import { cacheKey } from "../research/cache-key";
import { extractAnswerSchema, GATING_PARTS, itemValue, numbersOf, type ProfilePart, supportAnswerSchema } from "../research/claims";
import * as EXTRACT from "../research/prompts/extract";
import * as SUPPORT from "../research/prompts/support";
import { batchReserve, type CallSize, capAllows, capCentsOf, worstCaseMicrocents } from "../research/reserve";
import { readingOrder, type SectionKind, WINDOW_CHARS, WINDOW_OVERLAP } from "../research/split";
import { verifyQuotes } from "../research/verify-quotes";
import { JOB_MAX_ATTEMPTS } from "./backoff";
import { CALL_ROOM_MS, outcomeOf } from "./extract-document";
import { type Admin, enqueueGrantJob, type GrantJobHandler, JobError } from "./queue";

export const BATCH_SIZE = 6; // [A] spec §6.7
const QUOTE_LIMITS = { minChars: 30, minWords: 4 }; // [A] spec §6.4
const BLIND_MAX = 3; // T7-j, spec §6.7: a call with no answer is retried at most twice a section, so the third ends it
// shortcut: before the extract answer is in, its support check's claims are counted as one whole extract answer at about 4 characters an
// output token; text mostly in a non-Latin script can hold more, so count it again once such sources are added
const EXTRACT_ANSWER_CHARS = GRANT_RESEARCH_MAX_TOKENS.grant_extract * 4;

export type ExtractedItem = {
  section_id: number;
  part: ProfilePart;
  text: string;
  quote: string;
  value: unknown | null;
  char_start: number;
  char_end: number;
  page: number;
  occurrences: number;
  support: "code" | "code_model";
};
export type UnclearItem = { part: ProfilePart; text: string; quote: string; section_id: number; answer: "no" | "unclear" };
// withheld: items dropped for an ID number (T19-b M-5); values_cleared: items kept with value null, a number of it not in the quote (T20);
// dropped_parts: the dropped and withheld items by part (Task 28b), absent from an answer stored before it
type Counts = { dropped_unsupported: number; withheld: number; values_cleared: number; dropped_parts?: Partial<Record<ProfilePart, number>> };
export type ExtractOutput = Counts & { items: Omit<ExtractedItem, "support">[] };
export type SupportOutput = { answers: { index: number; answer: "yes" | "no" | "unclear" }[] };
/** What the extract key holds: offsets in the section's own text, no section id and no page (they are the reading section's). */
export type CachedItem = { part: ProfilePart; text: string; quote: string; value: unknown | null; start: number; end: number; occurrences: number };
export type CachedExtract = Counts & { items: CachedItem[] };

const isGating = (part: ProfilePart) => (GATING_PARTS as readonly string[]).includes(part);
const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);

// ---------------------------------------------------------------- the code checks (pure)

// T20 carry: every number of a value is one its quote writes, and so is every run of digits in its strings (fix round 1, I-3: a NAICS
// prefix, a form number). An amount in cents is read as dollars; a "fewer than" limit the extract prompt writes one under ("fewer than
// 500" is 499) also matches the number the quote states. Applicant codes are left out: they are the prompt's code table, which the quote's
// words are mapped onto ("Counties may apply" is "01"), never written in a quote.
const CENTS = /(^|_)cents$/;
const BELOW = new Set(["max", "max_employees", "max_receipts_cents"]);
function valueInQuote(value: unknown, quote: string): boolean {
  const said = new Set(numbersOf(quote).map(Number));
  const fits = (key: string, n: number) => {
    const read = (x: number) => (CENTS.test(key) ? x / 100 : x);
    return said.has(read(n)) || (BELOW.has(key) && said.has(read(n + 1)));
  };
  const walk = (v: unknown, key: string): boolean =>
    typeof v === "number" ? fits(key, v)
      : typeof v === "string" ? key === "codes" || numbersOf(v).every((n) => fits(key, Number(n)))
      : Array.isArray(v) ? v.every((x) => walk(x, key))
        : v !== null && typeof v === "object" ? Object.entries(v).every(([k, x]) => walk(x, k)) : true;
  return walk(value, "");
}
const stringsOf = (v: unknown): string[] =>
  typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(stringsOf) : v !== null && typeof v === "object" ? Object.values(v).flatMap(stringsOf) : [];

/** The extract answer's items that stand (verifyQuotes, then each value read, its strings checked for ID numbers and its numbers against the quote). */
export function checkedItems(
  items: readonly { part: ProfilePart; text: string; quote: string; value_json: string | null }[],
  sectionText: string,
  maxQuoteWords: number | null,
): CachedExtract {
  const checked = verifyQuotes(items, { text: sectionText, char_start: 0, pageStarts: [0] }, { ...QUOTE_LIMITS, maxQuoteWords });
  let withheld = checked.withheld;
  let cleared = 0;
  const kept: CachedItem[] = [];
  for (const item of checked.kept) {
    let value = itemValue(item.part, item.value_json);
    if (stringsOf(value).some(holdsId)) {
      withheld++;
      continue;
    }
    if (value !== null && !valueInQuote(value, item.quote)) {
      value = null; // for a person to fill in
      cleared++;
    }
    kept.push({ part: item.part, text: item.text, quote: item.quote, value, start: item.char_start, end: item.char_end, occurrences: item.occurrences });
  }
  // every item not kept was dropped or withheld, so a part's count is its items less its kept ones
  const dropped_parts: Partial<Record<ProfilePart, number>> = {};
  for (const part of new Set(items.map((i) => i.part))) {
    const n = items.filter((i) => i.part === part).length - kept.filter((k) => k.part === part).length;
    if (n > 0) dropped_parts[part] = n;
  }
  return { items: kept, dropped_unsupported: checked.dropped_unsupported, withheld, values_cleared: cleared, dropped_parts };
}

/** A cached answer on the section that reads it: its id, offsets in the version's text, and the page each item starts on. */
export function placed(cached: CachedExtract, section: { id: number; char_start: number }, pageStarts: readonly number[]): ExtractOutput {
  const { items, ...counts } = cached;
  return {
    ...counts,
    items: items.map(({ start, end, ...item }) => {
      const at = section.char_start + start;
      return { section_id: section.id, ...item, char_start: at, char_end: section.char_start + end, page: pageStarts.filter((p) => p <= at).length || 1 };
    }),
  };
}

/** What a section keeps: every item that is not decision-gating, and a gating one only on the support check's "yes" (spec §6.1 S5). */
export function sectionResult(extract: ExtractOutput, support: SupportOutput | null): Counts & {
  kept: ExtractedItem[]; unclear: UnclearItem[]; dropped_unclear: number; dropped_parts: Partial<Record<ProfilePart, number>>;
} {
  const answers = new Map<number, string>();
  for (const a of support?.answers ?? []) if (!answers.has(a.index)) answers.set(a.index, a.answer);
  const kept: ExtractedItem[] = [];
  const unclear: UnclearItem[] = [];
  extract.items.forEach((item, index) => {
    if (!isGating(item.part)) return void kept.push({ ...item, support: "code" });
    const answer = answers.get(index);
    if (answer === "yes") return void kept.push({ ...item, support: "code_model" });
    unclear.push({ part: item.part, text: item.text, quote: item.quote, section_id: item.section_id, answer: answer === "no" ? "no" : "unclear" });
  });
  const { dropped_unsupported, withheld, values_cleared, dropped_parts = {} } = extract;
  return { kept, unclear, dropped_unsupported, dropped_unclear: unclear.length, withheld, values_cleared, dropped_parts };
}

// ---------------------------------------------------------------- a version as the model reads it

type SectionRow = {
  id: number;
  section_no: number;
  heading: string;
  section_kind: SectionKind;
  char_start: number;
  char_end: number;
  page_from: number;
  page_to: number;
  section_hash: string;
  text: string;
};
export type VersionContext = {
  version: { id: number; text_hash: string; page_starts: number[] };
  doc: { title: string; doc_type: string };
  maxQuoteWords: number | null;
  origin: "live" | "simulated";
  sections: SectionRow[]; // reading order; none when the model may not read this version
};

// the model is the real one unless a test override points elsewhere; an override production refuses makes the call refuse too
function modelLive(): boolean {
  try {
    const base = testBase("ANTHROPIC_BASE_URL");
    return base === null || isVendor("ANTHROPIC_BASE_URL", base);
  } catch {
    return false;
  }
}

/** The version, its document and its sections the model may read: licence model_processing, not link only (spec §7.2, carry 5), text stored, still current. */
export async function versionContext(admin: Admin, versionId: number): Promise<VersionContext | null> {
  const { data: version, error } = await admin
    .from("grant_knowledge_versions")
    .select("id, text_hash, text_status, text_stored, data_origin, page_starts, item:grant_knowledge_items!grant_knowledge_versions_item_id_fkey(title, doc_type, licence_status, licence_scope, licence_expires_on, revoked_at, max_quote_words, current_version_id)")
    .eq("id", versionId)
    .maybeSingle();
  if (error) throw dbError("read a document version", error);
  const item = version?.item;
  if (!version || !item) return null;
  const today = new Date().toISOString().slice(0, 10);
  const readable = version.text_status === "read" && version.text_stored && item.current_version_id === version.id &&
    licenceAllows(item, "model_processing", today) && !neverFetched(item.licence_status, item.doc_type, item.licence_scope);
  let sections: SectionRow[] = [];
  if (readable) {
    const { data: rows, error: rowsError } = await admin
      .from("grant_knowledge_sections")
      .select("id, section_no, heading, section_kind, char_start, char_end, page_from, page_to, section_hash, text")
      .eq("version_id", versionId);
    if (rowsError) throw dbError("read a version's sections", rowsError);
    const stored: SectionRow[] = (rows ?? []).flatMap((r) => (r.text === null ? [] : [{
      ...r, text: r.text, heading: r.heading ?? "", section_kind: r.section_kind as SectionKind, page_from: r.page_from ?? 1, page_to: r.page_to ?? 1,
    }]));
    sections = readingOrder(stored) as SectionRow[]; // the same rows, sorted
  }
  return {
    version: { id: version.id, text_hash: version.text_hash, page_starts: version.page_starts },
    doc: { title: item.title, doc_type: item.doc_type },
    maxQuoteWords: item.max_quote_words,
    origin: version.data_origin === "live" && modelLive() ? "live" : "simulated",
    sections,
  };
}

const extractKey = (ctx: VersionContext, s: SectionRow) =>
  cacheKey({ step: "extract", prompt_version: EXTRACT.PROMPT_VERSION, schema_version: EXTRACT.SCHEMA_VERSION, model: AI_MODELS.grant_extract, effort: EXTRACT.EFFORT, section_hash: s.section_hash, origin: ctx.origin });
// fix round 1 (I-4): the answers are numbered by each claim's place in the extract answer, so the key holds those places and the extract
// prompt that set them; a claim at another place is another key, never another claim's answer
export const supportKey = (ctx: Pick<VersionContext, "origin">, s: Pick<SectionRow, "section_hash">, claims: readonly { index: number; text: string; quote: string }[]) =>
  cacheKey({
    step: "support", prompt_version: SUPPORT.PROMPT_VERSION, schema_version: SUPPORT.SCHEMA_VERSION, model: AI_MODELS.grant_support, effort: SUPPORT.EFFORT,
    section_hash: s.section_hash, origin: ctx.origin, extract_prompt_version: EXTRACT.PROMPT_VERSION,
    items: claims.map((c) => ({ text: `${c.index}:${c.text}`, quote: c.quote })),
  });

export async function cached<T>(admin: Admin, key: string): Promise<T | null> {
  const { data, error } = await admin.rpc("grant_research_cache_get", { p_key: key });
  if (error) throw dbError("read the research cache", error);
  return (data as T | null) ?? null;
}
export async function put(admin: Admin, key: string, step: "extract" | "support" | "infer", output: unknown, runId: number | null) {
  const { error } = await admin.rpc("grant_research_cache_put", { p_key: key, p_step: step, p_output: output as Json, p_run_id: runId as number });
  if (error) throw dbError("store a research answer", error);
}

type Claim = CachedItem & { index: number }; // index: the item's place in the extract answer, as the support check numbers it
export type Read = { cached: CachedExtract | null; claims: Claim[]; support: SupportOutput | null };
async function readSection(admin: Admin, ctx: VersionContext, s: SectionRow, known?: CachedExtract): Promise<Read> {
  const hit = known ?? (await cached<CachedExtract>(admin, extractKey(ctx, s)));
  if (!hit) return { cached: null, claims: [], support: null };
  const claims = hit.items.flatMap((item, index) => (isGating(item.part) ? [{ ...item, index }] : []));
  return { cached: hit, claims, support: claims.length ? await cached<SupportOutput>(admin, supportKey(ctx, s, claims)) : null };
}

/** Task 28c (task-26-review.md M-4): every section's stored answers of a version, read at once, in the sections' order. */
export const sectionReads = (admin: Admin, ctx: VersionContext): Promise<Read[]> => Promise.all(ctx.sections.map((s) => readSection(admin, ctx, s)));

/** A section's stored answers, placed on it (Task 24 assembles the profile from these with sectionResult). */
export const readOutputs = (ctx: VersionContext, s: SectionRow, read: Read): { extract: ExtractOutput | null; support: SupportOutput | null } =>
  ({ extract: read.cached && placed(read.cached, s, ctx.version.page_starts), support: read.support });
export async function sectionOutputs(admin: Admin, ctx: VersionContext, s: SectionRow): Promise<{ extract: ExtractOutput | null; support: SupportOutput | null }> {
  return readOutputs(ctx, s, await readSection(admin, ctx, s));
}

const extractCall = (doc: VersionContext["doc"], s: SectionRow): CallSize => ({
  systemChars: EXTRACT.SYSTEM.length, inputChars: EXTRACT.extractInput(s, doc).length, maxTokens: GRANT_RESEARCH_MAX_TOKENS.grant_extract,
});
const supportCall = (s: SectionRow, claims: readonly Claim[] | null): CallSize => ({
  systemChars: SUPPORT.SYSTEM.length,
  inputChars: claims ? SUPPORT.supportInput(s.text, claims).length : s.text.length + EXTRACT_ANSWER_CHARS,
  maxTokens: GRANT_RESEARCH_MAX_TOKENS.grant_support,
});

export async function addRun(admin: Admin, run: Record<string, unknown>): Promise<number> {
  const { data, error } = await admin.rpc("grant_research_run_add", { p: run as Json });
  if (error || data === null) throw dbError("record a research run", error ?? {});
  return data;
}

// fix round 1 (I-2, spec §6.7 "no automatic re-billing"): a step whose last call under its prompt for this text gave no answer (refused, cut
// off, a schema miss, its timeouts used up) is called again only when a person asks (a batch with requested_by). A stop at the limit made
// no call, so it does not count. Any client's run counts: the same text and prompt fail the same way whoever pays. `before`: a job's own
// retries are its own (a timeout is retried twice), so only runs from before it was queued count.
// Task 28c (T23 N-2): the index grant_research_runs_last_run_idx serves this read.
export async function lastFailed(admin: Admin, step: "extract" | "support", s: Pick<SectionRow, "section_hash">, before?: string): Promise<boolean> {
  let runs = admin.from("grant_research_runs").select("outcome").eq("step", step).eq("source_hash", s.section_hash)
    .eq("prompt_version", step === "extract" ? EXTRACT.PROMPT_VERSION : SUPPORT.PROMPT_VERSION).neq("outcome", "cap_reached");
  if (before) runs = runs.lt("created_at", before);
  const { data, error } = await runs.order("id", { ascending: false }).limit(1);
  if (error) throw dbError("read a section's last run", error);
  return (data?.[0]?.outcome ?? "ok") !== "ok";
}

// ---------------------------------------------------------------- batches

type BatchInput = { versionId: number; opportunityId: number; batch: number; clientId: number; requestedBy: string | null };

// Every call of these sections not in the cache: an extract call each, and its support check, whose claims are not known yet; a step that will
// not be called again without a person (lastFailed) is left out. `reads`: the sections' stored answers already read, in their order.
async function sectionsCalls(admin: Admin, ctx: VersionContext, sections: readonly SectionRow[], person: boolean, reads?: readonly Read[]): Promise<{ extract: CallSize[]; support: CallSize[] }> {
  const extract: CallSize[] = [];
  const support: CallSize[] = [];
  for (const [i, s] of sections.entries()) {
    const read = reads?.[i] ?? (await readSection(admin, ctx, s));
    if (!read.cached) {
      if (!person && (await lastFailed(admin, "extract", s))) continue;
      extract.push(extractCall(ctx.doc, s));
      support.push(supportCall(s, null));
    } else if (read.claims.length && !read.support && (person || !(await lastFailed(admin, "support", s)))) support.push(supportCall(s, read.claims));
  }
  return { extract, support };
}

/**
 * Task 26 (carry 6; fix round 1, I-3): every call a person's Research this funder can make on one version: its batches run on one after the
 * other once the first is queued (afterSection), so every section not in the cache counts, as a person's request reads it. Task 28c (T26
 * M-4): from the sections' stored answers the page read already (sectionReads), so nothing is read twice.
 */
export const versionCalls = (admin: Admin, ctx: VersionContext, reads: readonly Read[]): Promise<{ extract: CallSize[]; support: CallSize[] }> =>
  sectionsCalls(admin, ctx, ctx.sections, true, reads);

/**
 * Every call a document not read yet can need: a document at the official limit (OFFICIAL_LIMITS.maxChars) read as one section in windows of
 * WINDOW_CHARS (FR-4: the overlaps make more calls than whole sections would), each with its support check, under the longest title the
 * knowledge table takes.
 */
// shortcut: a document of many short sections makes more calls than this (each costs its output tokens); count its sections once it is fetched
export function unreadDocumentCalls(): { extract: CallSize[]; support: CallSize[] } {
  const section = { id: 0, section_no: 0, heading: "", section_kind: "other" as SectionKind, char_start: 0, char_end: 0, page_from: 1, page_to: 1, section_hash: "", text: "x".repeat(WINDOW_CHARS) };
  const doc = { title: "x".repeat(1_000), doc_type: "other" };
  const n = 1 + Math.ceil((OFFICIAL_LIMITS.maxChars - WINDOW_CHARS - WINDOW_OVERLAP) / (WINDOW_CHARS - WINDOW_OVERLAP)); // split's own count
  return { extract: Array.from({ length: n }, () => extractCall(doc, section)), support: Array.from({ length: n }, () => supportCall(section, null)) };
}

export async function queueExtractBatch(admin: Admin, input: BatchInput): Promise<"queued" | "cap_reached" | "done"> {
  const ctx = await versionContext(admin, input.versionId);
  if (!ctx?.sections.length) return "done"; // nothing the model may read
  const sections = ctx.sections.slice(input.batch * BATCH_SIZE, (input.batch + 1) * BATCH_SIZE);
  if (sections.length === 0) {
    await enqueueGrantJob(admin, {
      kind: "infer_profile", payload: { opportunity_id: input.opportunityId, final: true, requested_by: input.requestedBy }, clientId: input.clientId,
      dedupeKey: `infer:${input.opportunityId}:final`,
    });
    return "done";
  }

  const calls = await sectionsCalls(admin, ctx, sections, input.requestedBy !== null);
  const reserve = batchReserve(calls.extract, AI_MODELS.grant_extract) + batchReserve(calls.support, AI_MODELS.grant_support);
  if (reserve > 0) {
    const { data: facts, error } = await scopedDb(admin, input.clientId).rpc("ai_step_facts", {});
    if (error) throw dbError("read the AI limit", error);
    const limit = facts as { used_microcents?: number; cap_cents?: number | null } | null;
    if (!capAllows(limit?.used_microcents ?? 0, capCentsOf(limit), reserve)) {
      const step = calls.extract.length > 0 ? "extract" : "support"; // M-7: the step the reserve was for
      await addRun(admin, {
        client_id: input.clientId, workflow: step === "extract" ? "source_extract" : "support_check", step,
        prompt_version: step === "extract" ? EXTRACT.PROMPT_VERSION : SUPPORT.PROMPT_VERSION, source_hash: ctx.version.text_hash,
        opportunity_id: input.opportunityId, model: null, cost_microcents: 0, outcome: "cap_reached", error_code: "cap_reached", reserve_microcents: reserve,
      });
      return "cap_reached";
    }
  }
  for (const s of sections) {
    await enqueueGrantJob(admin, {
      kind: "extract_section",
      payload: { version_id: input.versionId, section_id: s.id, opportunity_id: input.opportunityId, batch: input.batch, requested_by: input.requestedBy, step: "extract" },
      clientId: input.clientId,
      dedupeKey: `extract:${input.versionId}:${s.id}`,
    });
  }
  return "queued";
}

type Payload = { version_id: number; section_id: number; opportunity_id: number; batch: number; requested_by: string | null; step: "extract" | "support" };
const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
function payloadOf(raw: Record<string, unknown>): Payload | null {
  const { version_id, section_id, opportunity_id, batch, step } = raw;
  const requested = raw.requested_by ?? null;
  if (!isId(version_id) || !isId(section_id) || !isId(opportunity_id) || typeof batch !== "number" || !Number.isSafeInteger(batch) || batch < 0) return null;
  if ((step !== "extract" && step !== "support") || (requested !== null && typeof requested !== "string")) return null;
  return { version_id, section_id, opportunity_id, batch, requested_by: requested, step };
}

const ENDED = new Set(["done", "failed"]);
// The batch has ended when each section has its extract answer and, where it has gating items, its support answer, or its job for the
// missing one has ended. A section's end is stored before this is read (its answer, or its job finished), so of two sections that end at
// once the later one always sees both. Its follow-on is queued once per batch run: an assembly queued after the batch's newest extract job
// means a run whose lock ran out has queued it already. The next batch is queued first, so a run cut off between the two queues it again.
async function afterSection(admin: Admin, ctx: VersionContext, p: Payload, clientId: number): Promise<void> {
  const sections = ctx.sections.slice(p.batch * BATCH_SIZE, (p.batch + 1) * BATCH_SIZE);
  const keys = sections.flatMap((s) => [`extract:${p.version_id}:${s.id}`, `support:${p.version_id}:${s.id}`]);
  const { data: rows, error } = await admin.from("grant_jobs").select("id, dedupe_key, status").in("dedupe_key", keys).order("id");
  if (error) throw dbError("read a batch's jobs", error);
  const latest = new Map((rows ?? []).map((r) => [r.dedupe_key, r]));
  for (const s of sections) {
    const extract = latest.get(`extract:${p.version_id}:${s.id}`);
    const read = await readSection(admin, ctx, s);
    if (!read.cached) {
      if (!extract || !ENDED.has(extract.status)) return; // still to be read
    } else if (read.claims.length && !read.support) {
      const support = latest.get(`support:${p.version_id}:${s.id}`);
      if (extract && support && support.id > extract.id) {
        if (!ENDED.has(support.status)) return; // its support check is still to come
      } else if (p.requested_by !== null || !(await lastFailed(admin, "support", s))) return; // to be queued, unless it waits for a person (I-2)
    }
  }
  const marker = `infer:${p.opportunity_id}:${p.version_id}:${p.batch}`;
  const newest = Math.max(0, ...sections.map((s) => latest.get(`extract:${p.version_id}:${s.id}`)?.id ?? 0));
  const { data: fired, error: firedError } = await admin.from("grant_jobs").select("id").eq("dedupe_key", marker).gt("id", newest).limit(1);
  if (firedError) throw dbError("read a batch's follow-on", firedError);
  if (fired?.length) return;
  await queueExtractBatch(admin, { versionId: p.version_id, opportunityId: p.opportunity_id, batch: p.batch + 1, clientId, requestedBy: p.requested_by });
  await enqueueGrantJob(admin, {
    kind: "infer_profile", payload: { opportunity_id: p.opportunity_id, final: false, requested_by: p.requested_by }, clientId, dedupeKey: marker,
  });
}

// ---------------------------------------------------------------- the job

export const extractSection: GrantJobHandler = async (job, { admin, deadline }) => {
  const p = payloadOf(job.payload);
  if (!p || job.client_id === null) throw new JobError("bad_payload", false);
  const clientId = job.client_id;
  const db = scopedDb(admin, clientId); // the paying account's own rows and meter
  const ctx = await versionContext(admin, p.version_id);
  const s = ctx?.sections.find((x) => x.id === p.section_id);
  if (!ctx || !s) return; // gone, superseded, or no longer the model's to read: no call, and the batch goes no further

  const spend = async (usage: AiUsage | null) => {
    if (!usage || usage.costMicrocents <= 0) return;
    const { error } = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
    if (error) console.error("grant research cost not counted", { jobId: job.id, code: error.code });
  };
  // extra: the dropped counts of an answer, or the reserve figure of a stop at the limit (its notice's words; not stored)
  const run = (usage: AiUsage | null, outcome: string, code: string | null, extra: Record<string, number> = {}) =>
    addRun(admin, {
      client_id: clientId, workflow: p.step === "extract" ? "source_extract" : "support_check", step: p.step,
      prompt_version: p.step === "extract" ? EXTRACT.PROMPT_VERSION : SUPPORT.PROMPT_VERSION, source_hash: s.section_hash, opportunity_id: p.opportunity_id,
      model: usage?.model ?? null, input_tokens: usage?.tokens.input ?? 0, output_tokens: usage?.tokens.output ?? 0, cost_microcents: usage?.costMicrocents ?? 0,
      outcome, error_code: code, ...extra,
    });
  // the run, then the answer in the cache; an answer whose run cannot be recorded is cached all the same, and a failed cache write is tried
  // once more (M-3), so a retry never pays for an answer twice
  const save = async (key: string, output: unknown, usage: AiUsage, dropped: Record<string, number>) => {
    let runId: number;
    try {
      runId = await run(usage, "ok", null, dropped);
    } catch (error) {
      await put(admin, key, p.step, output, null);
      throw error;
    }
    await put(admin, key, p.step, output, runId).catch(() => put(admin, key, p.step, output, runId));
  };
  let ended = false;
  // a section that ends with no answer: its job is finished first (the mark the batch check reads), then the batch is checked. "done" with a
  // code for a section stopped at the limit or left for a person, so grant_job_failed sends no notice of its own; "failed" for a failure.
  const endSection = async (status: "done" | "failed", code: string) => {
    ended = true;
    const { error } = await admin.rpc("grant_job_finish", { p_id: job.id, p_status: status, p_error_code: code, p_run_after: null as unknown as string });
    if (error) throw dbError("end a section job", error);
    await afterSection(admin, ctx, p, clientId);
  };
  const queuedAt = async () => {
    const { data: row, error } = await admin.from("grant_jobs").select("created_at").eq("id", job.id).single();
    if (error) throw dbError("read a section job", error);
    return row.created_at;
  };
  const blindRuns = async () => {
    const { data: blind, error: blindError } = await db.select("grant_research_runs", "id")
      .eq("step", p.step).eq("source_hash", s.section_hash).eq("error_code", "AI_NO_ANSWER").gt("cost_microcents", 0).gte("created_at", await queuedAt());
    if (blindError) throw dbError("count a section's runs", blindError);
    return (blind ?? []).length;
  };

  // one call (P3-12) in extract-document's order: the month's limit with this call's most (fix round 1, I-1: the batch's reserve is checked
  // once when it is queued, and other work can spend before a job runs), the no_time guard, the call, its cost first, then the caller
  // records the run. At the limit: a cap_reached run (its writer tells owners and admins once a grant a day), no call, the section ended.
  async function call<T>(kind: "grant_extract" | "grant_support", system: string, input: string, schema: z.ZodType<T>, effort: "low" | "medium") {
    const timeoutMs = GRANT_RESEARCH_TIMEOUT_MS[kind];
    const size = { systemChars: system.length, inputChars: input.length, maxTokens: GRANT_RESEARCH_MAX_TOKENS[kind] };
    const most = worstCaseMicrocents(size, AI_MODELS[kind]);
    const { data: facts, error: factsError } = await db.rpc("ai_step_facts", {});
    if (factsError) throw dbError("read the AI limit", factsError);
    const limit = facts as { used_microcents?: number; cap_cents?: number | null } | null;
    if (!capAllows(limit?.used_microcents ?? 0, capCentsOf(limit), most)) {
      await run(null, "cap_reached", "cap_reached", { reserve_microcents: most });
      await endSection("done", "cap_reached");
      throw new JobError("cap_reached", false);
    }
    if (Date.now() + timeoutMs > deadline + CALL_ROOM_MS) throw new JobError("no_time", true);
    try {
      const answered = await runAiStructured({ kind, system, input, schema, effort, timeoutMs, funding: false, run: aiRun(db, "grant_research") });
      const usage: AiUsage = { model: answered.model, tokens: answered.tokens, costMicrocents: answered.costMicrocents };
      await spend(usage);
      return { output: answered.output, usage };
    } catch (caught) {
      if (!(caught instanceof AiError)) throw caught;
      // T7-j: a call with no answer (a timeout) is billed but reports no usage, so it counts its most; one whose connection never opened counts nothing
      const blind = caught.code === "AI_NO_ANSWER" && !neverOpened(caught.cause);
      const usage: AiUsage | null = blind
        ? { model: AI_MODELS[kind], tokens: { input: size.systemChars + size.inputChars, output: size.maxTokens }, costMicrocents: most }
        : caught.usage;
      await spend(usage);
      await run(usage, outcomeOf(caught.code), caught.code);
      if (caught.retryable && job.attempts <= JOB_MAX_ATTEMPTS && (!blind || (await blindRuns()) < BLIND_MAX)) throw new JobError(caught.code, true, caught.retryAfterMs);
      await endSection("failed", caught.code);
      throw new JobError(caught.code, false);
    }
  }

  try {
    if (p.step === "extract") {
      let read = await readSection(admin, ctx, s);
      if (!read.cached) {
        if (p.requested_by === null && (await lastFailed(admin, "extract", s, await queuedAt()))) return await endSection("done", "not_retried"); // I-2: waits for a person
        const { output, usage } = await call("grant_extract", EXTRACT.SYSTEM, EXTRACT.extractInput(s, ctx.doc), extractAnswerSchema, EXTRACT.EFFORT);
        const result = checkedItems(output.items, s.text, ctx.maxQuoteWords);
        await save(extractKey(ctx, s), result, usage, { dropped_unsupported: result.dropped_unsupported });
        read = await readSection(admin, ctx, s, result);
      }
      if (read.claims.length && !read.support) {
        if (p.requested_by === null && (await lastFailed(admin, "support", s))) return await afterSection(admin, ctx, p, clientId); // I-2
        // M-6: a run whose lock ran out finds the support job it queued already ended, and never queues (or pays for) it again
        const supportJobKey = `support:${p.version_id}:${p.section_id}`;
        const { data: queued, error } = await admin.from("grant_jobs").select("status").eq("dedupe_key", supportJobKey).gt("id", job.id).order("id", { ascending: false }).limit(1);
        if (error) throw dbError("read a section's support job", error);
        if (queued?.[0] && ENDED.has(queued[0].status)) return await afterSection(admin, ctx, p, clientId);
        await enqueueGrantJob(admin, { kind: "extract_section", payload: { ...p, step: "support" }, clientId, dedupeKey: supportJobKey });
        return; // the support job ends the section
      }
      return await afterSection(admin, ctx, p, clientId);
    }

    const read = await readSection(admin, ctx, s);
    if (read.cached && read.claims.length && !read.support) {
      const { output, usage } = await call("grant_support", SUPPORT.SYSTEM, SUPPORT.supportInput(s.text, read.claims), supportAnswerSchema, SUPPORT.EFFORT);
      // one answer a claim asked about, the first given
      const asked = new Set(read.claims.map((c) => c.index));
      const answers = output.answers.filter((a, i, all) => asked.has(a.index) && all.findIndex((b) => b.index === a.index) === i);
      const unclear = read.claims.filter((c) => answers.find((a) => a.index === c.index)?.answer !== "yes").length;
      await save(supportKey(ctx, s, read.claims), { answers } satisfies SupportOutput, usage, { dropped_unclear: unclear });
    }
    await afterSection(admin, ctx, p, clientId);
  } catch (error) {
    // T7-m: on the last try whatever failed ends the section (best effort), so its batch never waits for a job that will not run again
    if (job.attempts > JOB_MAX_ATTEMPTS && !ended) await endSection("failed", error instanceof JobError ? error.code : failureCode(error)).catch(() => undefined);
    throw error;
  }
};
