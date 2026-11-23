// Phase 3 Task 35 (spec §6.4, §6.6, §10, §13.2, §18; task-35-carries.md): a strategy brief's inputs, code's own claims, the check of one
// model call and the save of the whole brief.
//  * gatherBriefInputs: what one application's brief is built from, as stored now (spec §10.2 step 1): the latest check and its findings;
//    the rules approved for the grant as it is now; the grant's current research only when the application's agency approved it, as that
//    agency sees it (grant_profile_visible_items, so a removed statement is never read); the customer's usable facts (at most
//    BRIEF_FACTS_MAX, the ones the findings used first), unconfirmed ones apart, and those whose document was disposed of; the comparable
//    award records and the patterns over every linked one; and what the professional points, the risks and the cap read. Task 42c: the
//    facts follow knownFacts (briefFacts, ruling T42b-c), the document kinds in hand, and the numbers the patterns were computed from. Task
//    42d: each finding's cause, the need stored on each rule and statement, and a known key's newest fact only.
//  * briefInputsHash: the brief's own cache key within its application (spec §6.6). It holds every fact read with its state, so an edit, a
//    confirmation or a disposal is a new key. Final review I-1 (a), I-2: the check's decision and findings (not its id) and the effective AI
//    rule. briefChanges names the parts of two keys that differ, for the save's stale reason (I-1 (c)).
//  * codeClaims: sections 1, 3, 4, 7, 10 and 11 written from rows (spec §10.2 step 2). They never pass through checkBrief (ruling T34-a):
//    they go to the save as they are, so one that does not fit its label refuses the save loudly. Each has a key of its own that does not
//    depend on its place, so a model claim that cites one keeps pointing at it at every call.
//  * checkCall: one call's answer as claims, the model's claim numbers read as the input numbered them, held to the call's sections and to
//    BRIEF_MAX_CLAIMS_PER_SECTION, then checkBrief. toDraft and readDraft store a call on the building brief (grant_brief_draft_put).
//  * assembleBrief: code's claims and the four drafts joined into grant_brief_save's p.
// Pure, but for gatherBriefInputs.
import type { z } from "zod";
import { AI_MODELS } from "@/lib/ai/step";
import { allRows, one } from "@/lib/data/load";
import { localDate } from "@/lib/time";
import { CONFIDENCE_REASONS, type ConfidenceLevel, costShareRequired, recipientClassOf } from "../assess";
import type { NvReason } from "../eligibility";
import { type ComparableCandidate, selectComparables } from "../awards/comparables";
import type { RecipientClass } from "../awards/normalized";
import { type ComputedPattern, formatDollars, PATTERN_MIN_AWARDS, type PatternNumbers, patternNumbers, patternsOf } from "../awards/patterns";
import type { FactRecord } from "../data";
import { citableFacts, evidenceGone, knownFacts, usableFacts } from "../evidence";
import { cites2Cfr200, mayCoverServices, type ServicesRisk, servicesRiskClaim } from "../discovery/services";
import { GRANT_DOC_KINDS } from "../documents";
import { datesIn, holdsId } from "../extract/quote-check";
import { type EntityType, FACT_CATALOGUE, type FactKey, STAFF_LOOKED_UP } from "../facts";
import type { Citation, FindingView, ProfileItemView, RequirementView } from "../handoff/types";
import { type Admin, JobError } from "../jobs/queue";
import { isStale, licenceAllows, sentLicence } from "../knowledge/licence";
import { documentInHand } from "../strategy-state";
import { type AiUseRule, RULE_WORDS } from "./ai-rule";
import { type BriefKey, cacheKey, canonicalJson } from "./cache-key";
import { type BriefContext, checkBrief, type ProposedClaim, recommendationCap, type StoredNeed } from "./check-brief";
import { bannedWords, BRIEF_SECTIONS, type briefAnswerSchema, type BriefSectionKey, type ClaimType, type CodeRefKind, type ProfilePart } from "./claims";
import { type NeedsContext, needsFor, professionalPoints } from "./needs";
import { BRIEF_CALLS, BRIEF_MAX_CLAIMS_PER_SECTION, EFFORT, factText, PROMPT_VERSION, SCHEMA_VERSION } from "./prompts/brief";
import { sha256Hex } from "./split";

export const BRIEF_FACTS_MAX = 200; // [A] spec §6.7

/** A section of a version the approved research read, with its text and its item's licence as grant_claim_valid reads it (carry 1). */
export type BriefSection = { id: number; versionId: number; text: string; char_start: number; pageStarts: number[]; maxQuoteWords: number | null; quoteAllowed: boolean };
export type BriefInputs = {
  applicationId: number; workspaceId: number; agencyId: number; opportunityId: number;
  /** the grant's current research when the agency approved it; 0 and "" when it did not, so the key changes */
  profileId: number; profileInputsHash: string; opportunityHash: string; checkId: number;
  /** Task 43b (ruling T43a-e): the grant's funder as grant_funder_of gives it (null: none known), in the key and carried to the save */
  funderId: number | null;
  decision: "eligible" | "needs_verification";
  /** each with the words the engine wrote for what is missing (its fact key's label, for a fact not on file), and (Task 42d) the engine's
   * cause of an unknown one (null: decided, or saved before the cause was stored) */
  findings: (FindingView & { missing: string | null; cause?: NvReason | null })[];
  /** Task 42d (eval gap 6): each rule and statement with the need code stored on it (StoredNeed) */
  requirements: (RequirementView & StoredNeed)[];
  items: (ProfileItemView & StoredNeed)[];
  facts: FactRecord[]; unconfirmed: FactRecord[]; evidenceGone: FactRecord[];
  comparables: { award_id: number; rule: string }[];
  patterns: ComputedPattern[];
  /** Task 42c (Gate 3C M-1, M-2): the numbers SQL computed over every linked award record, which the patterns are written from; checkBrief
   * holds a pattern to them. null when not read. */
  awardNumbers: PatternNumbers | null;
  /** Task 42c (Gate 3C M-4): the document kinds the workspace holds in hand (documentInHand) */
  heldDocKinds: string[];
  servicesFederal: boolean; testData: boolean;
  /** Task 47 (spec §12.6): the program's buying rules when the grant may cover the services the agency sells; null or absent when it may not */
  services?: ServicesRisk | null;
  /** final review I-2: the row of the effective AI-use rule (needs.aiRule is its rule); null or absent when none is recorded */
  aiRuleId?: number | null;
  // beyond the plan's list (task-35-report.md, decisions): what the prompt, the check, the points and the risks read
  /** the comparables' records in words: who, where, how much, when (no title: a program name can hold a banned word) */
  awards: { id: number; text: string }[];
  sections: BriefSection[];
  needs: NeedsContext;
  risks: {
    /** the check found the grant closed */
    closed: boolean;
    fundsLimited: boolean;
    /** the research's documents past their freshness window */
    stale: { versionId: number; title: string }[];
    /** the client's date: a stated deadline before it is passed over */
    today: string;
    /** the newest assessment under the current check; null before one */
    confidence: ConfidenceLevel | null;
    confidenceReasons: { text: string; fix: string }[];
  };
};
export type BriefAnswer = z.infer<typeof briefAnswerSchema>;
export type CallResult = {
  kept: ProposedClaim[]; dropped: number; reasons: Record<string, number>;
  /** the call's sections the model wrote a claim in, kept or not */
  proposed: BriefSectionKey[];
  /** the model's proposal, on the last call only; its grounds are the recommendation section's claims (fix round 1, concern 5) */
  recommendation: "proceed" | "investigate" | "decline" | null;
};
/** A call as stored on the building brief: its kept claims and what the save needs beyond them. */
export type DraftRead = Omit<CallResult, "kept" | "reasons"> & { claims: ProposedClaim[]; held: number };
/** Gate 3C I-1: code marks its missing-evidence claims that are the agency's own work (needs agency), never one the client is asked for.
 *  Task 47: and a risk a grant professional must read (the services risk under federal buying rules). */
export type CodeClaim = ProposedClaim & { needs?: "agency" | "grant_professional" };
export type BriefSave = {
  claims: (ProposedClaim & { needs: "none" | "ask_client" | "grant_professional" | "agency" })[];
  section_notes: Partial<Record<BriefSectionKey, "no_supported_claims" | "all_claims_dropped">>;
  dropped: number;
  recommendation_proposed: "proceed" | "investigate" | "decline" | null;
  recommendation_cap: "proceed" | "investigate" | "decline";
  /** Task 42d (Minor 5): the numbers the patterns were computed from, which grant_brief_save holds them to; it marks the brief stale when the
   * grant's linked records changed since */
  award_numbers: PatternNumbers | null;
  /** Task 43b (ruling T43a-e): the funder the build read; grant_brief_save marks the brief stale when grant_funder_of now names another */
  funder_id: number | null;
  /** Task 48a (M-1): the services risk the build read, or null; grant_brief_save marks the brief stale when the grant's quote and vendor rules
   * under what the agency sells now differ */
  services: ServicesRisk | null;
  /** final review I-2: the AI-use rule the build read; grant_brief_save marks the brief stale when grant_ai_drafting_scope now gives another */
  ai_rule: { id: number | null; rule: string };
  /** FR-1 fix round 1 (FR-d, FR-m): the rules, statements and sections the build read; grant_claim_valid lets a code or model claim on one of
   * them that lost its approval or its quote during the build through, and grant_brief_save marks the brief stale instead */
  refs_read: { requirement: number[]; profile_item: number[]; section: number[] };
  facts_used: { id: number; state: string; confirmed_at: string | null; evidence_gone: boolean }[];
  awards_used: { award_id: number; rule: string }[];
  missing_keys: string[];
  professional_points: string[];
  prompt_version: string;
  schema_version: string;
};

const TEXT_MAX = 600; // grant_brief_claims.text
const NEEDED_OTHER_MAX = 300; // grant_brief_claims.needed_other
const GONE = "The document behind this fact was disposed of. Ask the client for it again."; // spec §18.3
const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
const isFactKey = (key: string | null): key is FactKey => key !== null && Object.hasOwn(FACT_CATALOGUE, key);
const labelOf = (key: FactKey) => FACT_CATALOGUE[key].label;
const keyOfLabel = (label: string | null) => (Object.keys(FACT_CATALOGUE) as FactKey[]).find((k) => labelOf(k) === label) ?? null;

// ---------------------------------------------------------------- the inputs

const FACT_COLUMNS = "id, field_key, value, state, created_at, valid_until, supersedes_id, claim, source, document_id, location, quote, extraction_confidence, confirmed_by, confirmed_at, confirm_note, rejected_by, rejected_at, reject_note, created_by";
const ITEM_LICENCE = "title, doc_type, scope, licence_status, licence_scope, licence_expires_on, revoked_at, max_quote_words, last_checked_at, last_check_code";
// the customer's own words the comparables are ranked by (spec §9.3)
const WORD_KEYS: readonly FactKey[] = ["activities", "intended_use", "project_summary"];

type Result<T> = { data: T | null; error: { code?: string } | null };
function got<T>(result: Result<T>, what: string): T {
  if (result.error || result.data === null) throw new Error(`Could not ${what} (database error ${result.error?.code ?? "none"})`);
  return result.data;
}

/** One application's brief inputs as stored now (see the top of this file). Errors hold codes and ids only. */
export async function gatherBriefInputs(admin: Admin, applicationId: number): Promise<BriefInputs> {
  const now = new Date();
  const found = await admin.from("grant_applications").select("id, client_id, workspace_id, opportunity_id, latest_check_id").eq("id", applicationId).maybeSingle();
  if (found.error) throw new Error(`Could not read the grant application (database error ${found.error.code ?? "unknown"})`);
  const app = found.data;
  if (!app) throw new JobError("application_not_found", false);
  if (app.latest_check_id === null) throw new JobError("not_checked", false);
  const [client, grant, check, currentId] = await Promise.all([
    admin.from("clients").select("agency_id, timezone").eq("id", app.client_id).single().then((r) => got(r, "read the client")),
    admin.from("grant_opportunities").select("id, content_hash, data_origin, source_key, cost_sharing").eq("id", app.opportunity_id).single().then((r) => got(r, "read the grant")),
    admin.from("grant_eligibility_checks").select("id, decision, opportunity_status").eq("id", app.latest_check_id).single().then((r) => got(r, "read the check")),
    admin.rpc("grant_profile_current", { p_opportunity_id: app.opportunity_id }).then(({ data, error }) => {
      if (error) throw new Error(`Could not read the grant's research (database error ${error.code ?? "unknown"})`);
      return data as number | null;
    }),
  ]);
  if (check.decision === "ineligible") throw new JobError("ineligible", false); // grant_brief_request refuses it; a new check is a new key
  const agency = client.agency_id;
  const today = localDate(now, client.timezone);
  const profile = currentId
    ? await admin.from("grant_funder_profiles").select("id, inputs_hash, data_origin, source_version_ids, unclear_items").eq("id", currentId).single().then((r) => got(r, "read the research"))
    : null;
  const approved = profile ? await admin.rpc("grant_profile_approved_for", { p_profile_id: profile.id, p_agency_id: agency }).then((r) => got(r, "read the research's approval")) : false;
  const research = approved ? profile : null;
  const versionIds = research?.source_version_ids ?? [];

  const [findingRows, factRows, ruleRows, itemRows, versions, sectionRows, links, numbers, scope, assessment, funderId, documents, program, settings] = await Promise.all([
    admin.from("grant_eligibility_findings").select("id, requirement_id, kind, outcome, fact_id, explanation, missing, cause").eq("check_id", check.id).order("id")
      .then((r) => got(r, "read the check's findings")),
    allRows((from, to) => admin.from("grant_facts").select(FACT_COLUMNS).eq("workspace_id", app.workspace_id).order("id").range(from, to), "load the grant facts"),
    admin.from("grant_requirements").select("id, kind, rule, requirement_text, severity, origin, approved_hash, profile_item_id, needs_fact_key, needs_doc_kind").eq("opportunity_id", grant.id)
      .eq("review_state", "approved").or(`owner_agency_id.is.null,owner_agency_id.eq.${agency}`).order("id").then((r) => got(r, "read the grant's rules")),
    research ? allRows((from, to) => admin.rpc("grant_profile_visible_items", { p_profile_id: research.id, p_agency_id: agency }).range(from, to), "load the research's statements") : [],
    versionIds.length === 0 ? [] : admin.from("grant_knowledge_versions")
      .select(`id, retrieved_at, page_starts, item:grant_knowledge_items!grant_knowledge_versions_item_id_fkey(${ITEM_LICENCE})`).in("id", versionIds)
      .then((r) => got(r, "read the documents the research read")),
    versionIds.length === 0 ? [] : admin.from("grant_knowledge_sections").select("id, version_id, char_start, text").in("version_id", versionIds).not("text", "is", null).order("id")
      .then((r) => got(r, "read the research's sections")),
    allRows((from, to) => admin.from("grant_award_links")
      .select("award_id, match_level, grant_awards!inner(recipient_name, recipient_classes, amount_obligated_cents, recipient_state, title, keywords, award_date)")
      .eq("opportunity_id", grant.id).or(`owner_agency_id.is.null,owner_agency_id.eq.${agency}`).order("award_id").range(from, to), "load the award records"),
    patternNumbers(admin, grant.id),
    admin.rpc("grant_ai_drafting_scope", { p_application_id: app.id }).then((r) => got(r, "read the AI rule")),
    admin.from("grant_assessments").select("research_confidence, components").eq("application_id", app.id).eq("eligibility_check_id", check.id)
      .order("id", { ascending: false }).limit(1).maybeSingle().then(({ data, error }) => {
        if (error) throw new Error(`Could not read the assessment (database error ${error.code ?? "unknown"})`);
        return data;
      }),
    admin.rpc("grant_funder_of", { p_opportunity_id: grant.id }).then(({ data, error }) => {
      if (error) throw new Error(`Could not read the grant's funder (database error ${error.code ?? "unknown"})`);
      return data as number | null;
    }),
    // the workspace's documents (kinds in hand), never a vault listing; as Readiness reads them (assess/run.ts)
    admin.from("grant_documents").select("kind, text_status, valid_until, vault_documents(status)").eq("workspace_id", app.workspace_id)
      .then((r) => got(r, "read the workspace's documents")),
    // Task 43a (ruling G3C-c): the program's details, when the grant has them (a staff or non-federal program); Task 47: what it pays for and
    // its quote and vendor rules
    admin.from("grant_program_details").select("funds_limited, eligible_expense_types, quotes_required, approved_provider_required").eq("opportunity_id", grant.id)
      .maybeSingle().then(({ data, error }) => {
        if (error) throw new Error(`Could not read the program's details (database error ${error.code ?? "unknown"})`);
        return data;
      }),
    // Task 47 (spec §12.6): what the application's agency sells
    admin.from("grant_settings").select("service_expense_types").eq("agency_id", agency).maybeSingle().then(({ data, error }) => {
      if (error) throw new Error(`Could not read the agency's services (database error ${error.code ?? "unknown"})`);
      return data;
    }),
  ]);
  const funders = funderId
    ? await admin.rpc("grant_funder_chain", { p_funder_id: funderId }).then((r) => got(r, "read the funder's parents"))
      .then((ids) => admin.from("grant_funders").select("funder_key, kind").in("id", ids)).then((r) => got(r, "read the funders"))
    : [];

  const { usable } = usableFacts(factRows as FactRecord[], today);
  const { facts, unconfirmed, evidenceGone: evidenceGoneFacts } = briefFacts(factRows as FactRecord[],
    new Set(findingRows.flatMap((f) => (f.fact_id === null ? [] : [f.fact_id]))), today);
  const docs = documents.map((d) => ({ ...d, stored: one(d.vault_documents)?.status === "stored" }));

  // the research's statements with their citations; a statement carried forward from an older version cites that version's section
  const cited = [...new Set(itemRows.flatMap((i) => (i.section_id === null ? [] : [i.section_id])))];
  const citations = cited.length === 0 ? [] : await admin.from("grant_knowledge_sections")
    .select("id, page_from, version:grant_knowledge_versions!grant_knowledge_sections_version_id_fkey(retrieved_at, final_url), item:grant_knowledge_items!grant_knowledge_sections_item_id_fkey(title, source_url, licence_status)")
    .in("id", cited).then((r) => got(r, "read the statements' sources"));
  const citationOf = (sectionId: number | null, quote: string | null, page: number | null): Citation | null => {
    const s = citations.find((c) => c.id === sectionId);
    const version = one(s?.version ?? null);
    const doc = one(s?.item ?? null);
    const licenceStatus = doc ? sentLicence(doc.licence_status) : null; // FR-1 fix round 1 (FR-k): an excluded document is never cited
    if (!s || !version || !doc || quote === null || licenceStatus === null) return null;
    return { sectionId: s.id, quote, page: page ?? s.page_from, title: doc.title, url: version.final_url ?? doc.source_url, retrievedAt: version.retrieved_at, licenceStatus };
  };
  const items: BriefInputs["items"] = itemRows.map((i) => ({
    id: i.id, part: i.part as ProfilePart, claim_type: i.claim_type as ClaimType, text: i.text, value: i.value ?? null, citation: citationOf(i.section_id, i.quote, i.page),
    awardIds: i.award_ids, buildsOn: i.builds_on, needsFactKey: i.needs_fact_key, needsDocKind: i.needs_doc_kind,
  }));
  // ruling T29-a (c): a rule counts only when approved for the grant as it is now
  const rules = ruleRows.filter((r) => r.origin === "source_field" || r.approved_hash === grant.content_hash);
  const requirements: BriefInputs["requirements"] = rules.map((r) => ({
    id: r.id, kind: r.kind, rule: r.rule, text: r.requirement_text, severity: r.severity as RequirementView["severity"],
    citation: items.find((i) => i.id === r.profile_item_id)?.citation ?? null, claim_type: "official_requirement", needsFactKey: r.needs_fact_key, needsDocKind: r.needs_doc_kind,
  }));
  const findings = findingRows.map((f) => ({
    id: f.id, requirementId: f.requirement_id, kind: f.kind, outcome: f.outcome as FindingView["outcome"], text: f.explanation, factId: f.fact_id,
    claim_type: "verified_fact" as const, missing: f.missing, cause: f.cause as NvReason | null,
  }));

  // the sections the claims may quote, each with its item's licence as grant_claim_valid reads it (fix round 1 of Task 34, I-3)
  const versionOf = new Map(versions.map((v) => [v.id, v]));
  const sections: BriefSection[] = sectionRows.flatMap((s) => {
    const v = versionOf.get(s.version_id);
    const doc = one(v?.item ?? null);
    if (!v || !doc || s.text === null) return [];
    return [{
      id: s.id, versionId: s.version_id, text: s.text, char_start: s.char_start, pageStarts: v.page_starts, quoteAllowed: licenceAllows(doc, "quote", today),
      maxQuoteWords: doc.licence_status === "link_only" ? (doc.max_quote_words ?? 0) : doc.max_quote_words,
    }];
  });
  const stale = versions.flatMap((v) => {
    const doc = one(v.item);
    const checked = doc?.last_checked_at && (doc.last_check_code === "ok" || doc.last_check_code === "not_modified") ? new Date(doc.last_checked_at) : null;
    return doc && isStale({ retrievedAt: new Date(v.retrieved_at), confirmedAt: checked, docType: doc.doc_type, pursued: true, scope: doc.scope }, now)
      ? [{ versionId: v.id, title: doc.title }] : [];
  });

  // the comparables (spec §9.3), ranked by the customer's class, request, state and words as the assessments read them (T31-a)
  const usableIds = new Set(usable.map((f) => f.id));
  const known = knownFacts(factRows as FactRecord[], today);
  const value = <T>(key: FactKey) => (known.get(key)?.value ?? null) as T | null;
  const entity = value<EntityType>("entity_type");
  const small = findingRows.some((f) => f.kind === "small_business_size" && f.outcome === "met" && (f.fact_id === null || usableIds.has(f.fact_id)));
  const records = links.map((l) => ({ award_id: l.award_id, match_level: l.match_level, ...one(l.grant_awards)! }));
  const candidates: ComparableCandidate[] = records.map((a) => ({
    award_id: a.award_id, match_level: a.match_level === "exact" ? "exact" : "program", recipient_classes: a.recipient_classes as RecipientClass[],
    amount_obligated_cents: a.amount_obligated_cents, recipient_state: a.recipient_state, title: a.title, keywords: a.keywords, award_date: a.award_date,
  }));
  const comparables = selectComparables(candidates, {
    recipientClass: entity === null ? null : recipientClassOf(entity, small), desiredAmountCents: value<number>("desired_amount"), state: value<string>("state"),
    text: WORD_KEYS.map((k) => value<string>(k) ?? "").join(" "),
  });
  const awards = comparables.map((c) => {
    const a = records.find((r) => r.award_id === c.award_id)!;
    const amount = a.amount_obligated_cents === null ? "no amount recorded" : `${formatDollars(a.amount_obligated_cents)} obligated`;
    return { id: a.award_id, text: `Award record: ${a.recipient_name ?? "recipient not recorded"}${a.recipient_state ? ` (${a.recipient_state})` : ""}, ${amount}${a.award_date ? `, awarded ${a.award_date}` : ""}.` };
  });

  // Task 47 (spec §12.6): mayCoverServices, private.grant_may_cover_services' twin; federal buying rules may apply to a federal award or a
  // program whose documents cite 2 CFR 200
  const federalAward = grant.source_key === "grants_gov" || funders.some((f) => f.kind === "federal_agency" || f.kind === "federal_subagency");
  const services: ServicesRisk | null = program && mayCoverServices(program.eligible_expense_types, settings?.service_expense_types ?? [])
    ? { federal: federalAward || sections.some((s) => cites2Cfr200(s.text)), quotesRequired: program.quotes_required,
        approvedProvider: program.approved_provider_required as ServicesRisk["approvedProvider"] }
    : null;
  const servicesFederal = services?.federal ?? false;
  const needs: NeedsContext = {
    unclearGating: Array.isArray(research?.unclear_items) && research.unclear_items.length > 0, // the support check reads gating items only
    costShareRequired: costShareRequired(rules, grant.cost_sharing) === true, // FR-3 (L14): the match's cost share part reads the same
    budgetRuleApplies: items.some((i) => i.part === "budget_rule" && i.claim_type === "official_requirement"),
    federalAward,
    funderKeys: funders.map((f) => f.funder_key),
    aiRule: (scope[0]?.rule ?? "not_stated") as AiUseRule | "not_stated", // carry 3: the database's effective rule
    hasOtherRule: rules.some((r) => r.kind === "other"),
    servicesFederal,
  };
  const reasons = (assessment?.components as { confidence_reasons?: { text: string; fix: string }[] } | null)?.confidence_reasons ?? [];

  return {
    applicationId: app.id, workspaceId: app.workspace_id, agencyId: agency, opportunityId: grant.id,
    profileId: research?.id ?? 0, profileInputsHash: research?.inputs_hash ?? "", opportunityHash: grant.content_hash, checkId: check.id, funderId,
    decision: check.decision === "eligible" ? "eligible" : "needs_verification",
    findings, requirements, items, facts, unconfirmed, evidenceGone: evidenceGoneFacts, comparables, patterns: patternsOf(numbers), awardNumbers: numbers,
    heldDocKinds: GRANT_DOC_KINDS.filter((kind) => documentInHand(docs, kind, today)), servicesFederal, services, aiRuleId: scope[0]?.rule_id ?? null,
    testData: grant.data_origin !== "live" || (profile !== null && profile.data_origin !== "live"),
    awards, sections, needs,
    risks: {
      closed: check.opportunity_status === "closed",
      fundsLimited: program?.funds_limited === true,
      stale,
      today,
      confidence: (assessment?.research_confidence ?? null) as ConfidenceLevel | null,
      confidenceReasons: reasons,
    },
  };
}

/**
 * The facts a brief reads: usable ones (the findings' first, then by the catalogue's order), unconfirmed ones apart, then those with no
 * evidence left, BRIEF_FACTS_MAX in all. `used` holds the facts the check's findings used. Task 42c (ruling T42b-c; T42b-b, T31-a): a usable
 * fact counts only while its key is known (knownFacts), so when a key's newest confirmed fact lost its document the older value it displaced
 * never comes back; codeClaims then asks for the key, and briefContext's usableKeys (fact_already_usable) no longer holds it. Task 42d
 * (task-42c-review.md Minor 8, ruling T42b-b): and only the key's newest fact (the one knownFacts keeps), so an older value of a known key is
 * never stated as a verified fact either; grant_claim_valid holds a cited fact to the same rule (private.grant_known_fact_ids). Pure.
 */
export function briefFacts(rows: readonly FactRecord[], used: ReadonlySet<number>, today: string): Pick<BriefInputs, "facts" | "unconfirmed" | "evidenceGone"> {
  const replaced = new Set(rows.map((f) => f.supersedes_id));
  const { evidenceGone: gone } = usableFacts(rows, today);
  const pending = rows.filter((f) => f.state === "unconfirmed" && !replaced.has(f.id));
  const order = Object.keys(FACT_CATALOGUE);
  const rank = (f: FactRecord) => (used.has(f.id) ? 0 : 1) * (order.length + 1) + (f.field_key === null ? order.length : order.indexOf(f.field_key));
  // T23-e: a staff judgement (no key) counts only when a finding used it
  const relevant = (list: FactRecord[]) => list.filter((f) => f.field_key !== null || used.has(f.id)).sort((a, b) => rank(a) - rank(b) || a.id - b.id);
  const facts = relevant(citableFacts(rows, today)).slice(0, BRIEF_FACTS_MAX);
  const unconfirmed = relevant(pending).slice(0, BRIEF_FACTS_MAX - facts.length);
  return { facts, unconfirmed, evidenceGone: relevant(gone).slice(0, BRIEF_FACTS_MAX - facts.length - unconfirmed.length) };
}

const factsRead = (i: BriefInputs) => [...i.facts, ...i.unconfirmed, ...i.evidenceGone];

/** Final review I-1 (a): what a check decided, without its ids (a re-check writes new rows): its decision and status (the grant closed or not),
 *  and each finding's key (its kind, rule and fact) with its status (outcome and cause), in no order. A finding's words are the engine's for
 *  those, and the facts they read are in the key on their own. */
const checkDigest = (i: BriefInputs): string => sha256Hex(canonicalJson({
  decision: i.decision, closed: i.risks.closed,
  findings: i.findings.map((f) => canonicalJson([f.kind, f.requirementId, f.factId, f.outcome, f.cause ?? null])).sort(),
}));
const aiRuleOf = (i: BriefInputs) => ({ id: i.aiRuleId ?? null, rule: i.needs.aiRule });

// the lists sorted, so a part compares by its contents (briefChanges); cacheKey sorts them too
export const briefKeyOf = (i: BriefInputs): BriefKey => ({
  step: "brief", prompt_version: PROMPT_VERSION, schema_version: SCHEMA_VERSION, model: AI_MODELS.grant_brief, effort: EFFORT,
  profile_id: i.profileId, profile_inputs_hash: i.profileInputsHash, opportunity_hash: i.opportunityHash, check: checkDigest(i),
  facts: factsRead(i).map((f) => ({ fact_id: f.id, state: f.state, confirmed_at: f.confirmed_at, evidence_gone: evidenceGone(f) })).sort((a, b) => a.fact_id - b.fact_id),
  awards: [...new Set([...i.comparables.map((c) => c.award_id), ...i.patterns.flatMap((p) => p.award_ids)])].sort((a, b) => a - b),
  documents: [...i.heldDocKinds].sort(), // Task 42c: what the check reads as in hand (gap 7)
  funder_id: i.funderId, // Task 43b (ruling T43a-e)
  ...(i.services ? { services: i.services } : {}), // Task 47: only when the grant may cover our services, so every other key stays as it was
  ai_rule: aiRuleOf(i), // final review I-2
});

export const briefInputsHash = (i: BriefInputs): string => cacheKey(briefKeyOf(i));

/** A part of the brief's inputs that changed while it was built; grant_brief_save names each in the stale reason (final review I-1 (c)). */
export type BriefChange = "check" | "research" | "grant" | "facts" | "documents" | "awards" | "funder" | "services" | "ai_rule";
const CHANGE_PARTS: Readonly<Record<BriefChange, readonly (keyof BriefKey)[]>> = {
  check: ["check"], research: ["profile_id", "profile_inputs_hash"], grant: ["opportunity_hash"], facts: ["facts"], documents: ["documents"],
  awards: ["awards"], funder: ["funder_id"], services: ["services"], ai_rule: ["ai_rule"],
};
/**
 * Final review I-1 (c), ruling T42c-d: the parts of the key that differ between the inputs call 0 read (the build's own, which every call
 * and the save use) and the inputs now. `now` null: the application cannot have a brief built now (its check refuses one), a change of the
 * check. Pure.
 */
export function briefChanges(read: BriefInputs, now: BriefInputs | null): BriefChange[] {
  if (now === null) return ["check"];
  const [a, b] = [briefKeyOf(read), briefKeyOf(now)];
  return (Object.keys(CHANGE_PARTS) as BriefChange[]).filter((c) => CHANGE_PARTS[c].some((k) => canonicalJson(a[k] ?? null) !== canonicalJson(b[k] ?? null)));
}

// ---------------------------------------------------------------- code's claims

export type Ref = [CodeRefKind, number | string];
const codeClaim = (key: string, section: BriefSectionKey, claim_type: ClaimType, text: string, refs: Ref[], more: Partial<CodeClaim> = {}): CodeClaim => ({
  key, section, claim_type, origin: "code", text: cut(text, TEXT_MAX), confidence: null, refs: refs.map(([kind, id]) => ({ kind, id, quote: null })), computed: null,
  needed_fact_key: null, needed_doc_kind: null, needed_other: null, ...more,
});
const OUTCOME_WORDS: Record<FindingView["outcome"], string> = { met: "Rule met:", not_met: "Rule not met:", unknown: "Not yet known:" };
const patternKey = (p: ComputedPattern) => `code.pattern.${p.value.pattern_kind}${Object.values(p.value.query.filters).map((v) => `.${v}`).join("")}`;
const needed = (key: string | null, otherwise: string) => (isFactKey(key) ? { needed_fact_key: key } : { needed_other: cut(otherwise, NEEDED_OTHER_MAX) });
const AGENCY = { needs: "agency" } as const;
const CHECK = "A person's check of this rule";
// findings only the agency acts on: the check's own notes on the grant (its rules not reviewed, its documents not read, its record not
// verified: decide.ts) and a rule of kind other, which staff judge by hand (comparators.ts other: "it stays agency work")
const AGENCY_KINDS = new Set(["review", "eligibility_text", "source", "other"]);
/**
 * Task 42d (rulings T42b-a, T42c-d): who acts on an unknown finding, by the engine's cause (NvReason, stored on grant_eligibility_findings):
 * the rule or the grant's record missing or unclear is the agency's research work, fixed on the application's page; the customer's fact
 * missing or not confirmed is the client's. Its kind (AGENCY_KINDS) and "nothing named" still mark it too, and a finding saved before the
 * cause was stored reads by those alone.
 */
export const CAUSE_OWNER: Readonly<Record<NvReason, "agency" | "client">> = {
  not_reviewed: "agency", // the requirement review is not approved for this version
  missing_documents: "agency", // official documents the review could not get
  text_unresolved: "agency", // the funder's words not turned into rules: "Who may apply is not recorded", "The program's size standard"
  source_stale: "agency", // the grant's record not verified
  rule_pending: "agency", // a rule awaiting approval
  missing_facts: "client", // a fact not on file, or not as the rule needs it
  facts_to_confirm: "client", // a fact on file but not confirmed
};
// Fix round 1 (ruling T35-a, I-1): grant_brief_save holds every claim's words to the ban and the sensitive-text guard, code's too, so words
// copied from a row (a rule, a statement, a recipient's name, a document's title) that trip either are replaced by fixed words pointing at
// the source the claim cites. The refs stay, the ban stays whole, and the official words still show when the source opens in place.
const passes = (text: string) => bannedWords(text) === null && !holdsId(text);
const say = (text: string, fixed: string, max = TEXT_MAX) => (passes(cut(text, max)) ? cut(text, max) : fixed);
const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });

/** Why a save would refuse code's claims (fix round 1, I-1), checked at call 0 before any spend; null when none would. */
export function codeClaimFault(claims: readonly ProposedClaim[]): "text_length" | "banned_words" | "holds_id" | null {
  for (const c of claims) {
    const words = [c.text, c.needed_other ?? ""];
    if (c.text.trim().length === 0 || c.text.length > TEXT_MAX) return "text_length";
    if (words.some((w) => bannedWords(w) !== null)) return "banned_words";
    if (words.some(holdsId)) return "holds_id";
  }
  return null;
}

/** Code's own claims of sections 1, 3, 4, 7, 10 and 11, every pattern included (spec §10.1, §10.2 step 2). */
export function codeClaims(i: BriefInputs): CodeClaim[] {
  const usable = new Set(i.facts.map((f) => f.id));
  const usableKeys = new Set(i.facts.map((f) => f.field_key));
  const approved = new Set(i.requirements.map((r) => r.id));
  // what a risk that rests on the research as a whole cites: the section named (its first when none is), else its first statement
  const anchorOf = (section = i.sections[0]): Ref | null => (section ? ["section", section.id] : i.items[0] ? ["profile_item", i.items[0].id] : null);
  const anchor = anchorOf();
  const out: CodeClaim[] = [];

  // a finding's words, or fixed words: always when it rests on a fact that is not usable, since the engine writes an unconfirmed value beside
  // "not confirmed yet" (fix round 1), and never a value code may not state as verified
  const findingWords = (f: BriefInputs["findings"][number], text: string) =>
    f.factId !== null && !usable.has(f.factId) ? `${OUTCOME_WORDS[f.outcome]} see the finding cited.` : say(text, `${OUTCOME_WORDS[f.outcome]} see the finding cited.`);

  // 1. eligibility: each decided finding, the usable fact it used, and its rule only when approved now (T29-a (c): a pending rule's finding
  // alone). Gate 3C M-5: an unknown one is no verified fact (the model's is dropped too, finding_unknown); section 7 names what it needs
  for (const f of i.findings) {
    if (f.outcome === "unknown") continue;
    const refs: Ref[] = [["finding", f.id]];
    if (f.factId !== null && usable.has(f.factId)) refs.push(["fact", f.factId]);
    if (f.requirementId !== null && approved.has(f.requirementId)) refs.push(["requirement", f.requirementId]);
    out.push(codeClaim(`code.eligibility.f${f.id}`, "eligibility", "verified_fact", findingWords(f, `${OUTCOME_WORDS[f.outcome]} ${f.text}`), refs));
  }
  // 3. criteria: every approved criterion
  for (const item of i.items) {
    if (item.part === "criterion" && item.claim_type === "official_requirement") {
      out.push(codeClaim(`code.criteria.i${item.id}`, "criteria", "official_requirement", say(item.text, "See the funder's statement cited."), [["profile_item", item.id]]));
    }
  }
  // 4. comparable awards: every pattern over at least PATTERN_MIN_AWARDS records, with its computation (C1), then the comparables listed
  const patterns = i.patterns.filter((p) => p.award_ids.length >= PATTERN_MIN_AWARDS);
  for (const p of patterns) {
    out.push(codeClaim(patternKey(p), "comparable_awards", "historical_pattern", p.text, p.award_ids.map((id): Ref => ["award", id]), { computed: p.value }));
  }
  for (const c of i.comparables) {
    const a = i.awards.find((x) => x.id === c.award_id);
    if (a) out.push(codeClaim(`code.award.a${c.award_id}`, "comparable_awards", "verified_fact", say(`${a.text} Listed as comparable: ${c.rule}.`, "See the award record cited."), [["award", c.award_id]]));
  }
  // 7. missing evidence: a fact whose document was disposed of (spec §18.3), and what each unknown finding needs
  for (const f of i.evidenceGone) out.push(codeClaim(`code.missing.gone.f${f.id}`, "missing_evidence", "missing_evidence", GONE, [["fact", f.id]], needed(f.field_key, "The document behind this fact")));
  for (const f of i.findings) {
    if (f.outcome !== "unknown") continue;
    const key = i.unconfirmed.find((u) => u.id === f.factId)?.field_key ?? keyOfLabel(f.missing);
    const keyed = key !== null && !usableKeys.has(key);
    const need = keyed ? needed(key, "") : { needed_other: f.missing ? say(f.missing, CHECK, NEEDED_OTHER_MAX) : CHECK };
    // the fact the gap is about: the one it names, or (another NAICS code, a date not yet in effect) the one on file it was read from
    const about = key ?? i.facts.find((x) => x.id === f.factId)?.field_key ?? null;
    // Gate 3C I-1: a rule with nothing named for the client to give (a person's check of it) is the agency's work, as AGENCY_KINDS are;
    // Task 42d: and so is one whose cause is the rule's or the record's (CAUSE_OWNER), or a fact staff look up (STAFF_LOOKED_UP, fix round 1 I-2)
    const agency = AGENCY_KINDS.has(f.kind) || (!keyed && !f.missing) || (f.cause != null && CAUSE_OWNER[f.cause] === "agency")
      || (about !== null && (STAFF_LOOKED_UP as readonly string[]).includes(about));
    out.push(codeClaim(`code.missing.finding.f${f.id}`, "missing_evidence", "missing_evidence", findingWords(f, `To decide this rule: ${f.text}`), [["finding", f.id]],
      { ...need, ...(agency ? AGENCY : {}) }));
  }
  // 10. budget: the request beside the amount range over every award record retrieved, never over the comparables (spec §10.1). Fix round 1
  // (M-1): two claims, so neither label borrows from the other: the request a verified fact on its fact, the range code's pattern on its records.
  const range = patterns.find((p) => p.value.pattern_kind === "amount_range");
  const request = i.facts.filter((f) => f.field_key === "desired_amount" && typeof f.value === "number").sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)[0];
  if (request) out.push(codeClaim("code.budget.request", "budget", "verified_fact", `The customer's request is ${formatDollars(request.value as number)}.`, [["fact", request.id]]));
  if (range) out.push(codeClaim("code.budget.range", "budget", "historical_pattern", range.text, range.award_ids.map((id): Ref => ["award", id]), { computed: range.value }));
  // 11. risks: the time left to a stated deadline, unconfirmed facts, stale sources, a funds-limited program, the AI rule, low confidence.
  // Gate 3C I-1: the last four are the agency's own work (AGENCY), kept here with their fix link and never asked of the client.
  // Fix rounds 1 and 3 (rulings T35-a, T35-c): the time left only from a deadline statement of the approved research, citing it: a submission
  // rule with no typed kind (a page limit, attachment, format or registration is no deadline, whatever date it writes) whose own words write
  // a date on or after today (never its quote, which can hold a posted date). The earliest such date; no day count is stored, since it would
  // go stale (the Strategy page works out the days left when it is viewed, Task 37).
  for (const item of i.items) {
    if (item.part !== "submission_rule" || item.claim_type !== "official_requirement") continue;
    if (typeof (item.value as { kind?: unknown } | null)?.kind === "string") continue;
    const due = [...datesIn(item.text)].filter((d) => d >= i.risks.today).sort()[0];
    if (!due) continue;
    out.push(codeClaim(`code.risks.deadline.i${item.id}`, "risks", "official_requirement", `The earliest deadline in the funder's statement is ${longDate(due)}.`,
      [["profile_item", item.id]]));
  }
  for (const f of i.unconfirmed) {
    if (!isFactKey(f.field_key)) continue;
    // ruling G3C-g: a fact staff look up (STAFF_LOOKED_UP) is theirs to confirm too, never the client's
    out.push(codeClaim(`code.risks.unconfirmed.f${f.id}`, "risks", "missing_evidence", `${labelOf(f.field_key)} is on file but not confirmed. Confirm it against a document before relying on it.`,
      [["fact", f.id]], { needed_fact_key: f.field_key, ...((STAFF_LOOKED_UP as readonly string[]).includes(f.field_key) ? AGENCY : {}) }));
  }
  for (const s of i.risks.stale) {
    const section = i.sections.find((x) => x.versionId === s.versionId);
    if (section) {
      const text = say(`${s.title} was read longer ago than its freshness window. Check the official page again.`, "A source document is past its check date; see the document cited.");
      out.push(codeClaim(`code.risks.stale.v${s.versionId}`, "risks", "missing_evidence", text, [["section", section.id]],
        { needed_other: say(`A fresh read of ${s.title}`, "A fresh read of the cited document", NEEDED_OTHER_MAX), ...AGENCY }));
    }
  }
  // Task 43a (ruling G3C-c, eval gap 8): its cause is the program's details, whose funds quote is the program's own words that funds are
  // limited (from the verification's evidence); grant_claim_valid holds it to the brief's grant and to a details row that says so
  if (i.risks.fundsLimited) {
    out.push(codeClaim("code.risks.funds", "risks", "missing_evidence", "This program pays only while its funds last, so when the application goes in matters.",
      [["program", i.opportunityId]], { needed_other: "Confirmation from the program office that funds remain", ...AGENCY }));
  }
  // Task 47 (spec §12.6): a grant that may cover the services we sell; fix round 1 (M-1): cited by the section that cites 2 CFR 200, when one does
  const services = servicesRiskClaim(i, anchorOf(i.sections.find((s) => cites2Cfr200(s.text))));
  if (services) out.push(services);
  if (i.needs.aiRule !== "allowed") {
    const words = RULE_WORDS[i.needs.aiRule];
    const text = `${words.label}. ${words.tip}`;
    const stated = i.items.find((x) => x.part === "ai_use_rule" && x.claim_type === "official_requirement");
    const noted = i.items.find((x) => x.part === "ai_use_rule"); // the profile's own note when the funder publishes no rule
    const cause: Ref | null = noted ? ["profile_item", noted.id] : anchor;
    if (stated && i.needs.aiRule !== "not_stated") out.push(codeClaim("code.risks.ai_rule", "risks", "official_requirement", text, [["profile_item", stated.id]]));
    else if (cause) out.push(codeClaim("code.risks.ai_rule", "risks", "missing_evidence", text, [cause], { needed_other: "The funder's own words on AI-written text", ...AGENCY }));
  }
  // eval gap 8 (fix round 1, M-2): it cites the row each of its reasons rests on: the review not approved, the check's note that the rules are
  // not reviewed (decide.ts writes it with no missing words; the note on unread documents names them); the record not verified, the check's
  // note on the record; a stale source, its section. Any other reason (no document read, the research not approved), a reason whose row is not
  // among the inputs, or none stored: the research as a whole (anchor). It names what is missing, never a reason's fix.
  const level = i.risks.confidence;
  const why = i.risks.confidenceReasons;
  const note = (kind: string, words: boolean) => i.findings.filter((f) => f.outcome === "unknown" && f.kind === kind && (f.missing !== null) === words)
    .map((f): Ref => ["finding", f.id]);
  const rowsOf = (text: string): Ref[] =>
    text === CONFIDENCE_REASONS.review_not_approved.text ? note("review", false)
    : text === CONFIDENCE_REASONS.unverified.text ? note("source", false)
    : text === CONFIDENCE_REASONS.stale_source.text ? i.risks.stale.flatMap((s): Ref[] => {
      const section = i.sections.find((x) => x.versionId === s.versionId);
      return section ? [["section", section.id]] : [];
    })
    : [];
  const cited = (why.length > 0 ? why : [null]).flatMap((r) => {
    const rows = r === null ? [] : rowsOf(r.text);
    return rows.length > 0 ? rows : anchor ? [anchor] : [];
  });
  const rests = cited.filter((ref, n) => cited.findIndex((x) => x[0] === ref[0] && x[1] === ref[1]) === n);
  if ((level === "low" || level === "insufficient") && rests.length > 0) {
    out.push(codeClaim("code.risks.confidence", "risks", "missing_evidence", `Research Confidence is ${level}.${why.map((r) => ` ${r.text}`).join("")}`, rests,
      { needed_other: "The research checks listed above", ...AGENCY }));
  }
  return out;
}

// ---------------------------------------------------------------- one call

/** What the model's claims are checked against (carry 1): the inputs as the agency may cite them, and the claims kept before this call. */
export function briefContext(i: BriefInputs, earlier: readonly ProposedClaim[]): BriefContext {
  const keys = (facts: FactRecord[]) => new Set(facts.flatMap((f) => (f.field_key === null ? [] : [f.field_key])));
  return {
    facts: new Map(i.facts.map((f) => [f.id, { key: f.field_key, text: factText(f) }])),
    unconfirmedKeys: keys(i.unconfirmed),
    usableKeys: keys(i.facts),
    heldDocKinds: new Set(i.heldDocKinds),
    findings: new Map(i.findings.map((f) => [f.id, { text: f.text, outcome: f.outcome }])),
    requirements: new Map(i.requirements.map((r) => [r.id, { text: r.text, needsFactKey: r.needsFactKey ?? null, needsDocKind: r.needsDocKind ?? null }])),
    profileItems: new Map(i.items.map((item) => [item.id, {
      claim_type: item.claim_type, text: item.text, quote: item.citation?.quote ?? null, needsFactKey: item.needsFactKey ?? null, needsDocKind: item.needsDocKind ?? null,
    }])),
    awards: new Map(i.awards.map((a) => [a.id, { text: a.text }])),
    awardNumbers: i.awardNumbers,
    sections: new Map(i.sections.map((s) => [s.id, { text: s.text, char_start: s.char_start, pageStarts: s.pageStarts, maxQuoteWords: s.maxQuoteWords, quoteAllowed: s.quoteAllowed }])),
    earlier: new Map(earlier.map((c) => [c.key, { claim_type: c.claim_type, text: c.text }])),
  };
}

/**
 * One call's answer checked. `earlier` are the claims the input numbered from 1 (briefInput); the model's own are numbered after them and
 * keyed `m<call>.<place>`. A claim outside the call's sections, or past BRIEF_MAX_CLAIMS_PER_SECTION in one, is dropped before the check,
 * so a claim built on it fails the check too.
 */
export function checkCall(call: 0 | 1 | 2 | 3, answer: BriefAnswer, i: BriefInputs, earlier: readonly ProposedClaim[]): CallResult {
  const sections: readonly string[] = BRIEF_CALLS[call];
  const first = earlier.length + 1;
  const own = (place: number) => `m${call}.${place}`;
  const keyOf = (n: number) => (n >= 1 && n < first ? earlier[n - 1]!.key : n >= first && n < first + answer.claims.length ? own(n - first) : `none.${n}`);
  const reasons: Record<string, number> = {};
  const drop = (reason: string) => void (reasons[reason] = (reasons[reason] ?? 0) + 1);
  const perSection: Record<string, number> = {};
  const proposed: BriefSectionKey[] = [];
  const offered: ProposedClaim[] = [];
  answer.claims.forEach((c, place) => {
    if (!sections.includes(c.section)) return drop("section_not_in_call");
    if (!proposed.includes(c.section)) proposed.push(c.section);
    perSection[c.section] = (perSection[c.section] ?? 0) + 1;
    if (perSection[c.section]! > BRIEF_MAX_CLAIMS_PER_SECTION) return drop("section_full");
    offered.push({
      key: own(place), section: c.section, claim_type: c.claim_type, origin: "model", text: c.text, confidence: c.confidence,
      refs: c.refs.map((r) => ({ kind: r.kind, id: r.kind === "claim" ? keyOf(r.id) : r.id, quote: r.quote })), computed: null,
      needed_fact_key: c.needed_fact_key, needed_doc_kind: c.needed_doc_kind, needed_other: c.needed_other,
    });
  });
  const checked = checkBrief(offered, briefContext(i, earlier));
  for (const [reason, n] of Object.entries(checked.reasons)) reasons[reason] = (reasons[reason] ?? 0) + n;
  return { kept: checked.kept, dropped: answer.claims.length - checked.kept.length, reasons, proposed, recommendation: call === 3 ? answer.recommendation : null };
}

// A draft is the call's kept claims and, last, one entry with what the save needs from the call beyond them. grant_brief_draft_put takes a list.
// held (Task 42d, Minor 3): how many of its drops asked for evidence already in hand, which the cap leaves out
type DraftMeta = { meta: true; proposed: BriefSectionKey[]; recommendation: CallResult["recommendation"]; held: number };
const HELD_REASONS = ["fact_already_usable", "document_already_held"] as const;
export const toDraft = (r: CallResult): { claims: (ProposedClaim | DraftMeta)[]; dropped: number } => ({
  claims: [...r.kept, { meta: true, proposed: r.proposed, recommendation: r.recommendation, held: HELD_REASONS.reduce((n, k) => n + (r.reasons[k] ?? 0), 0) }],
  dropped: r.dropped,
});
const isMeta = (e: unknown): e is DraftMeta => typeof e === "object" && e !== null && (e as { meta?: unknown }).meta === true;
/** A stored draft, or none (no claims) for a call not stored. */
export function readDraft(claims: unknown, dropped: number): DraftRead {
  const list: unknown[] = Array.isArray(claims) ? claims : [];
  const meta = list.find(isMeta);
  return { claims: list.filter((e) => !isMeta(e)) as ProposedClaim[], dropped, held: meta?.held ?? 0, proposed: meta?.proposed ?? [], recommendation: meta?.recommendation ?? null };
}

// ---------------------------------------------------------------- the save

/** grant_brief_save's p (but its research_run_id): code's claims and the four drafts' (spec §10.2 steps 4 to 6, §10.3, §13.2). */
export function assembleBrief(i: BriefInputs, drafts: readonly DraftRead[]): BriefSave {
  let claims: CodeClaim[] = [...codeClaims(i), ...drafts.flatMap((d) => d.claims)];
  // the save refuses a claim reference to a key it does not hold: a model claim built on one that is gone (a code claim of an earlier call
  // whose input changed, say) goes too, and is counted. A code claim is never dropped here: one that does not resolve refuses the save.
  let orphans = 0;
  for (;;) {
    const keys = new Set(claims.map((c) => c.key));
    const gone = new Set(claims.filter((c) => c.origin === "model" && c.refs.some((r) => r.kind === "claim" && !keys.has(r.id as string))));
    if (gone.size === 0) break;
    orphans += gone.size;
    claims = claims.filter((c) => !gone.has(c));
  }
  const present = new Set(claims.map((c) => c.section));
  const proposed = new Set(drafts.flatMap((d) => d.proposed));
  const dropped = drafts.reduce((n, d) => n + d.dropped, 0) + orphans;
  // Task 42d (Minor 3): a request for evidence already in hand is dropped but never counts toward the cap, as a claim or as a drop
  const counted = dropped - drafts.reduce((n, d) => n + d.held, 0);
  const modelKept = claims.filter((c) => c.origin === "model").length;
  return {
    // unclear items are never stored as statements; only code marks its own work (Gate 3C I-1), and grant_brief_claims checks it
    claims: claims.map((c) => ({ ...c, needs: c.origin === "code" && c.needs ? c.needs : needsFor({ section: c.section, fromUnclear: false }, i.needs) })),
    section_notes: Object.fromEntries(BRIEF_SECTIONS.filter((s) => !present.has(s)).map((s) => [s, proposed.has(s) ? "all_claims_dropped" : "no_supported_claims"])),
    dropped,
    // a proposal stands only with a claim of its section left to say why (fix round 1, concern 5); code writes none there
    recommendation_proposed: present.has("recommendation") ? (drafts[3]?.recommendation ?? null) : null,
    recommendation_cap: recommendationCap({
      decision: i.decision, closed: i.risks.closed, confidence: i.risks.confidence ?? "insufficient", modelClaims: modelKept + counted, dropped: counted, testData: i.testData,
    }),
    award_numbers: i.awardNumbers,
    funder_id: i.funderId,
    services: i.services ?? null,
    ai_rule: aiRuleOf(i),
    refs_read: { requirement: i.requirements.map((r) => r.id), profile_item: i.items.map((x) => x.id), section: i.sections.map((x) => x.id) },
    facts_used: factsRead(i).map((f) => ({ id: f.id, state: f.state, confirmed_at: f.confirmed_at, evidence_gone: evidenceGone(f) })),
    awards_used: i.comparables,
    missing_keys: [...new Set(claims.flatMap((c) => (c.needed_fact_key === null ? [] : [c.needed_fact_key])))].sort(),
    professional_points: professionalPoints(i.needs).map((p) => p.key), // carry 3: the keys only
    prompt_version: PROMPT_VERSION,
    schema_version: SCHEMA_VERSION,
  };
}
