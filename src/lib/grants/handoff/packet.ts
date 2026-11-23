import "server-only";
// Phase 3 Task 51 (spec §18; task-51-brief.md, task-51-carries.md): the Phase 4 handoff. The writer reads stored, approved rows only.
//  * getWriterPacket: one application's packet under the caller's row-level security, or the block packetBlock gives (carry 7: never worked out
//    here) with the guide's next step. The guide reads its usual snapshot; whether the grant may cover our services and whether the disclosure
//    is reviewed come from public.grant_packet_flags only (carry 9), which also gives the knowledge the agency may retrieve and the past
//    applications whose permission is in force (carry 8).
//  * packetIsCurrent: the block and the six versions again, before each section is written (spec §18.3).
//  * getSection: one knowledge section the application's agency may retrieve, its text only where its licence allows quoting and model processing.
//  * readDocumentPages: the worker's read of a workspace document's pages (grant_page_read_open): decrypted in memory, read, discarded.
// Documents are listed from grant_documents only, never vault_documents (spec §18.1). Nothing here calls a model or the network (carry 12).
// Errors hold codes and ids only.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { allRows, one, row, rows } from "@/lib/data/load";
import { localDate } from "@/lib/time";
import { fromBase64, unseal } from "@/lib/vault/crypto";
import { documentContext, type VaultClass } from "@/lib/vault/files";
import { checkPath, openDataKey } from "@/lib/vault/server";
import { assessmentShown } from "../assess/run";
import { type FactRecord, loadGuideSnapshot } from "../data";
import type { GrantDocKind } from "../documents";
import { citableFacts, usableFacts } from "../evidence";
import { documentPages } from "../extract/text";
import { guideFor, nextStep, packetBlock } from "../guide/steps";
import { PACKET_BLOCK_WORDS } from "../guide/words";
import type { Admin } from "../jobs/queue";
import { autoLicence, type LicenceFields, licenceAllows, sentLicence, STATE_LOCAL_QUOTE_WORDS } from "../knowledge/licence";
import type { AiUseRule } from "../research/ai-rule";
import { BRIEF_SECTIONS, type BriefSectionKey, type ClaimType, type ProfilePart } from "../research/claims";
import { scanFile, scanVerdict } from "../scan";
import type {
  AnalysisView, AwardView, BudgetRuleView, Citation, ClaimView, CriterionView, DocumentRef, FactView, FindingView, InstructionView, KnowledgeRef, PacketVersions,
  PageText, PatternView, ProfileItemView, QuoteLicence, RequirementView, ReviewerGuidanceView, RubricNoteView, SectionRef, SectionView, StatementView,
  SubmissionView, WriterBlocked, WriterPacket,
} from "./types";

type Db = SupabaseClient<Database>;

/** The §9.1 line, as AWARD_RECORDS_LINE (components/grants/award-records.tsx; the unit test holds them equal). */
export const AWARD_NOTE =
  "These are public records of money awarded. They are not applications, and they do not show why an applicant was chosen or how many applied.";

// ---------------------------------------------------------------- pure rules

/** A record's licence fields, as grant_knowledge_items stores them. */
export type LicenceRecord = LicenceFields & { max_quote_words: number | null };

/** The most words of a knowledge item the writer may print: null for no limit, 0 for none. Nothing goes to the writer's model unless the
 *  licence allows model_processing (spec §7.2, T51-d I-2), and nothing is printed unless it allows quoting; then the item's own limit. */
export function usableQuoteWords(l: LicenceRecord, today: string): number | null {
  return licenceAllows(l, "model_processing", today) && licenceAllows(l, "quote", today) ? l.max_quote_words : 0;
}

/** `text` cut to `max` words (null: whole; 0: none). A cut quote ends in "…" joined to its last word, so it holds at most `max` whitespace
 *  tokens (T51-d M-7). */
function cutWords(text: string | null, max: number | null): string | null {
  if (text === null || max === 0) return null;
  const words = text.split(/\s+/).filter(Boolean);
  return max === null || words.length <= max ? text : `${words.slice(0, max).join(" ")}…`;
}

/** Contract addition A8: a quoted field never holds more than its record's licence allows: whole, cut to the allowed words (marked "…"), or
 *  null when quoting or model processing is banned. */
export const quotedUnder = (text: string | null, l: LicenceRecord, today: string): string | null => cutWords(text, usableQuoteWords(l, today));

const licenceOf = (l: LicenceRecord, url: string | null, today: string): QuoteLicence => ({ licenceStatus: l.licence_status, maxQuoteWords: usableQuoteWords(l, today), url });

/** A statement's citation in the packet. Final review M-3: its stored quote is held to its document's licence today (quotedUnder), as every
 *  other quoted field is; a quote the licence now withholds (ended, revoked, no quoting or model processing) withholds the citation. */
export function packetCitation(
  s: { id: number; page_from: number | null } | undefined, version: { final_url: string | null; retrieved_at: string } | null,
  doc: (LicenceRecord & { title: string; source_url: string | null }) | undefined, quote: string | null, page: number | null, today: string,
): Citation | null {
  const shown = doc ? quotedUnder(quote, doc, today) : null;
  const licenceStatus = doc ? sentLicence(doc.licence_status) : null; // FR-k: never an excluded document's
  if (!s || !version || !doc || shown === null || licenceStatus === null) return null;
  return { sectionId: s.id, quote: shown, page: page ?? s.page_from, title: doc.title, url: version.final_url ?? doc.source_url, retrievedAt: version.retrieved_at, licenceStatus };
}

/** Ruling T51-e: the licence of a deadline sentence quoted from the grant record. A federal host's record is public domain and quoted whole; any
 *  other is a short quote kept on the program record (at most STATE_LOCAL_QUOTE_WORDS, spec §7.2), not the source page's link_only. */
export function recordQuoteLicence(url: string | null): QuoteLicence {
  let federal = false;
  try {
    federal = autoLicence(new URL(url ?? "").hostname).licence_status === "public_domain_us_gov";
  } catch {
    // no usable address: a program record's short quote
  }
  return federal ? { licenceStatus: "public_domain_us_gov", maxQuoteWords: null, url } : { licenceStatus: "program_record", maxQuoteWords: STATE_LOCAL_QUOTE_WORDS, url };
}

const blank = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
/** T51-d M-6: a statement's typed value as Phase 4 may read it: no empty string (an empty unit or name is null, a budget rule with no kind
 *  keeps no typed value) and no share outside 0 to 100 (null). */
export function packetValue(part: ProfilePart, value: unknown): unknown | null {
  if (value === null || typeof value !== "object") return value ?? null;
  const v = value as Record<string, unknown>;
  if (part === "submission_rule") return { ...v, unit: blank(v.unit), name: blank(v.name) };
  if (part === "budget_rule") {
    if (!blank(v.kind)) return null;
    return { ...v, pct: typeof v.pct === "number" && v.pct >= 0 && v.pct <= 100 ? v.pct : null };
  }
  return value;
}

// The registrations a funder's words can name, by the registration rule's keys (FLAG_PARTS.registrations)
const REGISTRATIONS: Readonly<Record<string, RegExp>> = {
  sam_gov: /\bSAM(\.gov)?\b|System for Award Management|\bUEI\b/i,
  grants_gov: /\bGrants\.gov\b/i,
  state_good_standing: /good standing/i,
};

/** Contract addition A7: the met registration finding a submission registration restates: the one met finding whose rule is the one
 *  registration the item names (its name, else its text). Null for any other submission rule, or when none or more than one matches. */
export function requirementFindingIdOf(
  item: { text: string; value: unknown },
  findings: readonly Pick<FindingView, "id" | "requirementId" | "kind" | "outcome">[],
  rules: readonly { id: number; rule: unknown }[],
): number | null {
  const v = item.value as { kind?: unknown; name?: unknown } | null;
  if (v?.kind !== "registration") return null;
  const words = typeof v.name === "string" && v.name.trim() ? v.name : item.text;
  const named = Object.keys(REGISTRATIONS).filter((k) => REGISTRATIONS[k]!.test(words));
  if (named.length !== 1) return null;
  const met = findings.filter((f) => f.kind === "registration" && f.outcome === "met"
    && (rules.find((r) => r.id === f.requirementId)?.rule as { name?: unknown } | null)?.name === named[0]);
  return met.length === 1 ? met[0]!.id : null;
}

// ---------------------------------------------------------------- the application's state: the block and the versions

type Flags = {
  may_cover_services: boolean; disclosure_reviewed: boolean; retrievable_item_ids: number[]; consented_document_ids: number[]; disclosure_rule_ids: number[];
  stored_document_ids: number[];
};

async function stateOf(db: Db, applicationId: number) {
  const app = row(await db.from("grant_applications").select("id, client_id, workspace_id, opportunity_id, latest_check_id, latest_assessment_id")
    .eq("id", applicationId).maybeSingle(), "load the grant application");
  if (!app) throw new Error(`The grant application ${applicationId} was not found`);
  const [snapshot, flags, client, record, check, briefs, profile, assessment] = await Promise.all([
    loadGuideSnapshot(db, app.client_id, app.id),
    db.rpc("grant_packet_flags", { p_application_id: app.id }).then((r) => row(r, "load the packet's flags") as Flags | null),
    db.from("clients").select("agency_id, timezone").eq("id", app.client_id).single().then((r) => row(r, "load the client")),
    db.from("grant_opportunities").select("content_hash, official_url, close_at, close_time_basis, close_date_text").eq("id", app.opportunity_id).single()
      .then((r) => row(r, "load the grant")),
    app.latest_check_id === null ? null
      : db.from("grant_eligibility_checks").select("id, engine_version, checked_at").eq("id", app.latest_check_id).single().then((r) => row(r, "load the check")),
    db.from("grant_strategy_briefs").select("id, version, status, inputs_hash, approved_at, approved_by, professional_review, awards_used").eq("application_id", app.id)
      .eq("status", "approved").order("version", { ascending: false }).limit(1).then((r) => rows(r, "load the approved brief")),
    // the grant's current research, as the guide reads it: the newest ready version
    db.from("grant_funder_profiles").select("id, inputs_hash").eq("opportunity_id", app.opportunity_id).eq("status", "ready")
      .order("version", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle().then((r) => row(r, "load the research")),
    db.from("grant_assessments").select("id, eligibility_check_id, research_confidence, components, engine_version").eq("application_id", app.id)
      .order("id", { ascending: false }).limit(1).maybeSingle().then((r) => row(r, "load the assessment")),
  ]);
  if (!flags || !client || !record) throw new Error(`The grant application ${applicationId} was not found`);
  const s = { ...snapshot, mayCoverServices: flags.may_cover_services, disclosureReviewed: flags.disclosure_reviewed };
  const shown = assessmentShown(app, assessment) === "show" ? assessment : null;
  const brief = briefs[0] ?? null;
  const versions: PacketVersions = {
    opportunityHash: record.content_hash, profileInputsHash: profile?.inputs_hash ?? "", briefInputsHash: brief?.inputs_hash ?? "", checkId: check?.id ?? 0,
    engineVersion: check?.engine_version ?? "", assessVersion: shown?.engine_version ?? "none",
  };
  return { app, s, flags, client, record, check, brief, profile, assessment: shown, versions };
}

/** One application's packet, or why there is none and the guide's next step (spec §18.1). All reads run under the caller's RLS. */
export async function getWriterPacket(db: Db, applicationId: number): Promise<WriterPacket | WriterBlocked> {
  const st = await stateOf(db, applicationId);
  const blocked = packetBlock(st.s);
  if (blocked) {
    const step = nextStep(st.s);
    if (!step) throw new Error(`The guide of grant application ${applicationId} has no next step`); // a block leaves the writing step open
    return { blocked, step };
  }
  return buildPacket(db, st);
}

/** Whether a packet built from `versions` still holds: no block now, and the same six versions (spec §18.3). A fact edit, a new grant version,
 *  new research, a services change or a new check each answers false. */
export async function packetIsCurrent(db: Db, applicationId: number, versions: PacketVersions): Promise<boolean> {
  const st = await stateOf(db, applicationId);
  return packetBlock(st.s) === null && (Object.keys(versions) as (keyof PacketVersions)[]).every((k) => st.versions[k] === versions[k]);
}

// ---------------------------------------------------------------- the packet

const KNOWLEDGE_SECTION = "id, item_id, heading, page_from, text, version:grant_knowledge_versions!grant_knowledge_sections_version_id_fkey(retrieved_at, final_url)";
const ITEM_LICENCE = "id, scope, doc_type, title, source_url, summary_note, licence_status, licence_scope, licence_expires_on, revoked_at, max_quote_words, current_version_id";
const FACT_COLUMNS = "id, field_key, value, state, created_at, valid_until, supersedes_id, claim, source, document_id, location, quote, extraction_confidence, confirmed_by, confirmed_at, confirm_note, rejected_by, rejected_at, reject_note, created_by";
const EXAMPLE_DOCS = ["sample_application", "playbook"];
const GUIDANCE_DOCS = ["reviewer_guidance", "form_instructions"];

async function buildPacket(db: Db, st: Awaited<ReturnType<typeof stateOf>>): Promise<WriterPacket | WriterBlocked> {
  const { app, client, record, check, brief, profile, flags } = st;
  // a packet is built only when nothing blocks it: Eligible (a check), approved research and an approved Proceed brief
  if (!check || !brief || !profile) throw new Error(`The grant application ${app.id} has no check, research or approved brief`);
  const today = localDate(new Date(), client.timezone);
  const agency = client.agency_id;
  const [findingRows, ruleRows, itemRows, scope, review, claimRows, refRows, factRows, documents, knowledge, settings] = await Promise.all([
    db.from("grant_eligibility_findings").select("id, requirement_id, kind, outcome, fact_id, explanation").eq("check_id", check.id).eq("workspace_id", app.workspace_id)
      .order("id").then((r) => rows(r, "load the findings")),
    db.from("grant_requirements").select("id, kind, rule, requirement_text, severity, origin, approved_hash, profile_item_id").eq("opportunity_id", app.opportunity_id)
      .eq("review_state", "approved").or(`owner_agency_id.is.null,owner_agency_id.eq.${agency}`).order("id").then((r) => rows(r, "load the rules")),
    allRows((from, to) => db.rpc("grant_profile_visible_items", { p_profile_id: profile.id, p_agency_id: agency }).order("position").order("id").range(from, to),
      "load the research's statements"),
    db.rpc("grant_ai_drafting_scope", { p_application_id: app.id }).then((r) => rows(r, "read the AI rule")),
    db.from("grant_requirement_reviews").select("deadline_at, deadline_citation").eq("opportunity_id", app.opportunity_id).eq("owner_agency_id", agency)
      .eq("content_hash", record.content_hash).eq("outcome", "complete").not("approved_at", "is", null).limit(1).maybeSingle().then((r) => row(r, "load the review")),
    allRows((from, to) => db.from("grant_brief_claims").select("id, section, claim_type, text, needs, needed_fact_key, needed_doc_kind, needed_other, removed_at")
      .eq("brief_id", brief.id).order("position").order("id").range(from, to), "load the brief's claims"),
    allRows((from, to) => db.from("grant_brief_claim_refs").select("claim_id, kind, fact_id, finding_id, requirement_id, profile_item_id, award_id, section_id, ref_claim_id, program_id, quote")
      .eq("brief_id", brief.id).order("id").range(from, to), "load the brief's sources"),
    allRows((from, to) => db.from("grant_facts").select(FACT_COLUMNS).eq("workspace_id", app.workspace_id).order("id").range(from, to), "load the grant facts"),
    // the workspace's documents, never a vault read: whether a file is stored comes from grant_packet_flags (T51-d M-2)
    db.from("grant_documents").select("id, kind, pages, doc_date, valid_until, scan_status, unscanned_ack_at").eq("workspace_id", app.workspace_id).order("id")
      .then((r) => rows(r, "load the grant documents")),
    flags.retrievable_item_ids.length === 0 ? []
      : db.from("grant_knowledge_items").select(ITEM_LICENCE).in("id", flags.retrievable_item_ids).order("id").then((r) => rows(r, "load the knowledge")),
    db.from("grant_settings").select("unscanned_policy").eq("agency_id", agency).maybeSingle().then((r) => row(r, "load the rule for unscanned files")),
  ]);

  // the knowledge sections the packet cites: the statements', the claims' and the AI rule's, and the guidance items' current versions
  const gate = scope[0];
  // the gate's rule (its citation) and every fresh disclosure rule (their wordings, ruling T51-b), in id order
  const ruleIds = [...new Set([...(gate?.rule_id ? [gate.rule_id] : []), ...flags.disclosure_rule_ids])];
  const aiRules = ruleIds.length === 0 ? []
    : rows(await db.from("grant_ai_use_rules").select("id, section_id, quote, source_url, disclosure_text, item_id").in("id", ruleIds).order("id"), "load the AI rules");
  const rule = aiRules.find((r) => r.id === gate?.rule_id) ?? null;
  // FR-k: an excluded document is never sent (sentLicence)
  const guides = knowledge.flatMap((k) => {
    const licenceStatus = sentLicence(k.licence_status);
    return licenceStatus !== null && (EXAMPLE_DOCS.includes(k.doc_type) || (GUIDANCE_DOCS.includes(k.doc_type) && k.scope !== "global")) ? [{ ...k, licenceStatus }] : [];
  });
  const cited = [...new Set([...itemRows.map((i) => i.section_id), ...refRows.map((r) => r.section_id), rule?.section_id ?? null]
    .filter((x): x is number => x !== null))];
  const ruleItemIds = [...new Set(aiRules.map((r) => r.item_id))];
  const versionIds = guides.flatMap((k) => (k.current_version_id === null ? [] : [k.current_version_id]));
  const [citedSections, guideSections, ruleItems, awardRows] = await Promise.all([
    cited.length === 0 ? [] : db.from("grant_knowledge_sections").select(KNOWLEDGE_SECTION).in("id", cited).then((r) => rows(r, "load the cited sections")),
    versionIds.length === 0 ? [] : db.from("grant_knowledge_sections").select(KNOWLEDGE_SECTION).in("version_id", versionIds).order("section_no").order("id")
      .then((r) => rows(r, "load the guidance sections")),
    ruleItemIds.length === 0 ? [] : db.from("grant_knowledge_items").select(ITEM_LICENCE).in("id", ruleItemIds).then((r) => rows(r, "load the AI rules' sources")),
    (() => {
      const ids = (brief.awards_used as { award_id?: unknown }[]).map((a) => Number(a.award_id)).filter(Number.isSafeInteger);
      return ids.length === 0 ? []
        : db.from("grant_awards").select("id, title, recipient_name, amount_obligated_cents, award_date, official_url, retrieved_at").in("id", ids).order("id")
          .then((r) => rows(r, "load the comparable award records"));
    })(),
  ]);
  const sectionItems = [...new Set(citedSections.map((s) => s.item_id))].filter((i) => !knowledge.some((k) => k.id === i));
  const citedItems = sectionItems.length === 0 ? []
    : rows(await db.from("grant_knowledge_items").select(ITEM_LICENCE).in("id", sectionItems), "load the cited documents");
  const itemBy = new Map([...knowledge, ...citedItems, ...ruleItems].map((k) => [k.id, k]));
  const sectionBy = new Map(citedSections.map((s) => [s.id, s]));
  const citation = (sectionId: number | null, quote: string | null, page: number | null = null): Citation | null => {
    const s = sectionId === null ? undefined : sectionBy.get(sectionId);
    return packetCitation(s, one(s?.version ?? null), s ? itemBy.get(s.item_id) : undefined, quote, page, today);
  };

  // findings, rules and the research's statements as the agency sees them (a removed statement is never returned)
  const findings: FindingView[] = findingRows.map((f) => ({
    id: f.id, requirementId: f.requirement_id, kind: f.kind, outcome: f.outcome as FindingView["outcome"], text: f.explanation, factId: f.fact_id, claim_type: "verified_fact",
  }));
  const items: ProfileItemView[] = itemRows.map((i) => ({
    id: i.id, part: i.part as ProfilePart, claim_type: i.claim_type as ClaimType, text: i.text, value: packetValue(i.part as ProfilePart, i.value ?? null),
    citation: citation(i.section_id, i.quote, i.page),
    awardIds: i.award_ids, buildsOn: i.builds_on,
  }));
  // ruling T29-a (c): a rule counts only when approved for the grant as it is now
  const ruleList = ruleRows.filter((r) => r.origin === "source_field" || r.approved_hash === record.content_hash);
  const rules: RequirementView[] = ruleList.map((r) => ({
    id: r.id, kind: r.kind, rule: r.rule, text: r.requirement_text, severity: r.severity as RequirementView["severity"],
    citation: items.find((i) => i.id === r.profile_item_id)?.citation ?? null, claim_type: "official_requirement",
  }));
  const official = (part: ProfilePart) => items.filter((i) => i.part === part && i.claim_type === "official_requirement");
  const submission = official("submission_rule").map((i): SubmissionView => ({
    ...(i as SubmissionView), requirementFindingId: requirementFindingIdOf(i, findings, ruleList),
  }));
  const instructions = official("application_instruction").map((i): InstructionView => {
    const name = (i.value as { name?: unknown } | null)?.name; // A5: only a name the research stored
    return { ...(i as InstructionView), value: typeof name === "string" && name.trim() ? { name } : null };
  });
  const criteria = official("criterion") as CriterionView[];
  const statements = <P extends ProfilePart>(part: P) => official(part).map((i) => ({ ...i, value: null })) as StatementView<P>[];
  const note = items.find((i) => i.part === "criterion" && i.claim_type === "missing_evidence") as RubricNoteView | undefined;
  // T51-d M-9: research that states neither criteria nor that none are published is not research the writer can use: its step again
  if (criteria.length === 0 && !note) {
    const research = guideFor(st.s).find((x) => x.key === "research")!;
    return { blocked: "profile_not_approved", step: { ...research, state: "current", blockedBy: PACKET_BLOCK_WORDS.profile_not_approved } };
  }

  // the AI rule as the database gate reads it (never computed here); every fresh disclosure rule's wording, each cut to its own source's
  // licence (A8, ruling T51-b). A rule whose source the caller cannot read gives no wording.
  const disclosures = aiRules.filter((r) => flags.disclosure_rule_ids.includes(r.id)).flatMap((r) => {
    const source = ruleItems.find((k) => k.id === r.item_id);
    return source ? [{ ruleId: r.id, text: quotedUnder(r.disclosure_text, source, today), licence: licenceOf(source, r.source_url, today) }] : [];
  });
  const worded = disclosures.flatMap((d) => (d.text === null ? [] : [d.text]));
  const aiUse: WriterPacket["aiUse"] = {
    rule: (gate?.rule ?? "not_stated") as AiUseRule | "not_stated", ruleId: gate?.rule_id ?? null, citation: rule ? citation(rule.section_id, rule.quote) : null,
    scope: (gate?.scope ?? "strategy_outline_review_only") as WriterPacket["aiUse"]["scope"],
    disclosureText: worded.length === 0 ? null : worded.join("\n\n"), disclosures,
  };
  // the deadline: the agency's reviewed one with its page's words, else the grant record's own
  const reviewed = review?.deadline_at ? (review.deadline_citation as { quote?: string; url?: string } | null) : null;
  const deadlineUrl = reviewed ? (reviewed.url ?? null) : record.official_url;
  const deadlineText = reviewed ? (reviewed.quote ?? null) : record.close_date_text;
  const deadlineLicence = recordQuoteLicence(deadlineUrl);
  const deadline: WriterPacket["requirements"]["deadline"] = {
    closeAt: reviewed ? review!.deadline_at : record.close_at, basis: (reviewed ? "stated" : record.close_time_basis) as WriterPacket["requirements"]["deadline"]["basis"],
    text: cutWords(blank(deadlineText), deadlineLicence.maxQuoteWords), textLicence: blank(deadlineText) === null ? null : deadlineLicence,
  };

  // the approved brief: its claims not removed, by section, each with its references by id and its section quotes as citations
  const kept = claimRows.filter((c) => c.removed_at === null);
  const keptIds = new Set(kept.map((c) => c.id));
  const sections = Object.fromEntries(BRIEF_SECTIONS.map((k) => [k, [] as ClaimView[]])) as Record<BriefSectionKey, ClaimView[]>;
  for (const c of kept) {
    const own = refRows.filter((r) => r.claim_id === c.id);
    const refs = own.flatMap((r): ClaimView["refs"] => {
      const target = r.kind === "claim" ? r.ref_claim_id : r.kind === "section" ? null : r[`${r.kind}_id` as "fact_id"];
      return target === null || (r.kind === "claim" && !keptIds.has(target)) ? [] : [{ kind: r.kind as ClaimView["refs"][number]["kind"], id: target }];
    });
    sections[c.section as BriefSectionKey]?.push({
      id: c.id, claim_type: c.claim_type as ClaimType, text: c.text, needs: c.needs as ClaimView["needs"], neededFactKey: c.needed_fact_key,
      neededDocKind: c.needed_doc_kind as GrantDocKind | null, neededOther: c.needed_other, refs, // grant_brief_claims holds GRANT_DOC_KINDS
      citations: own.flatMap((r) => (r.kind === "section" ? [citation(r.section_id, r.quote)].filter((x): x is Citation => x !== null) : [])),
    });
  }

  // the customer's facts: usable ones that are their key's newest (citableFacts, built on usableFacts), and those whose document was disposed of
  const facts = factRows as FactRecord[];
  const factView = <T extends FactView["claim_type"]>(claim_type: T) => (f: FactRecord): FactView & { claim_type: T } => ({
    id: f.id, claim_type, fieldKey: f.field_key, value: f.value, claim: f.claim, source: f.source, documentId: f.document_id, location: f.location, quote: f.quote,
    confirmedAt: f.confirmed_at!,
  });
  const docRef = (d: (typeof documents)[number]): DocumentRef => ({ id: d.id, kind: d.kind as GrantDocKind, pages: d.pages, docDate: d.doc_date, validUntil: d.valid_until });
  // a document is listed only when its file is stored and extraction's scan rule lets it be read (T51-d I-1)
  const policy = settings?.unscanned_policy ?? "ask";
  const readable = (d: (typeof documents)[number]) => flags.stored_document_ids.includes(d.id)
    && scanVerdict(d.scan_status as Parameters<typeof scanVerdict>[0], policy, d.unscanned_ack_at !== null) === "read";

  // guidance: each licence-cleared example's sections (the item alone when it has none), and this funder's reviewer guidance and form
  // instructions; text only where the licence allows quoting, never for link_only
  // a section's text comes whole where its licence allows quoting and model processing; maxQuoteWords bounds what the writer may print (§18.4)
  const textOf = (k: (typeof knowledge)[number], text: string | null) => (usableQuoteWords(k, today) === 0 ? null : text);
  const maxWords = (k: (typeof knowledge)[number]) => usableQuoteWords(k, today);
  const sectionsOf = (k: (typeof knowledge)[number]) => guideSections.filter((s) => s.item_id === k.id);
  const examples = guides.filter((k) => EXAMPLE_DOCS.includes(k.doc_type)).flatMap((k): KnowledgeRef[] => {
    const base = { itemId: k.id, title: k.title, licenceStatus: k.licenceStatus, url: k.source_url, summaryNote: k.summary_note, maxQuoteWords: maxWords(k) };
    const own = sectionsOf(k);
    return own.length === 0 ? [{ ...base, sectionId: null, heading: null, text: null }]
      : own.map((s) => ({ ...base, sectionId: s.id, heading: s.heading, url: one(s.version)?.final_url ?? k.source_url, text: textOf(k, s.text) }));
  });
  const guidance = guides.filter((k) => GUIDANCE_DOCS.includes(k.doc_type)).flatMap((k) => sectionsOf(k).map((s) => sectionRef(k, s, textOf(k, s.text), maxWords(k))));

  return {
    application: { id: app.id, workspaceId: app.workspace_id, opportunityId: app.opportunity_id },
    versions: st.versions,
    aiUse,
    eligibility: { decision: "eligible", checkedAt: check.checked_at, findings },
    requirements: { rules, submission, instructions, budgetRules: official("budget_rule") as BudgetRuleView[], deadline },
    rubric: criteria.length > 0 ? { published: true, criteria } : { published: false, note: note! },
    // FR-k: each list holds its one part; these parts store no typed value (VALUE_SHAPES), so none is sent
    funder: {
      mission: statements("mission"), priorities: statements("priority"), purpose: statements("program_purpose"), restrictions: statements("restriction"),
      reviewerGuidance: official("reviewer_guidance") as ReviewerGuidanceView[], outcomes: statements("outcome_information"),
      analysis: items.filter((i) => i.claim_type === "reasonable_analysis").map((i) => ({ ...i, value: null })) as AnalysisView[],
    },
    awards: {
      comparables: awardRows.map((a): AwardView => ({
        id: a.id, claim_type: "verified_fact", title: a.title, recipientName: a.recipient_name, amountObligatedCents: a.amount_obligated_cents, awardDate: a.award_date,
        officialUrl: a.official_url, retrievedAt: a.retrieved_at,
      })),
      patterns: items.filter((i) => i.claim_type === "historical_pattern" && i.part === "historical_award") as PatternView[], // code's patterns
      note: AWARD_NOTE,
    },
    strategy: {
      briefId: brief.id, approvedAt: brief.approved_at!, approvedBy: brief.approved_by!, recommendation: "proceed", sections,
      professionalReview: brief.professional_review as WriterPacket["strategy"]["professionalReview"],
    },
    client: {
      facts: citableFacts(facts, today).map(factView("verified_fact")),
      claimsWithoutEvidence: usableFacts(facts, today).evidenceGone.map(factView("missing_evidence")),
      // reviewer comments are kept and never read (spec §4.8); a past application only with its permission in force (carry 8)
      documents: documents.filter((d) => d.kind !== "reviewer_feedback" && d.kind !== "past_application" && readable(d)).map(docRef),
      ownPastApplications: documents.filter((d) => d.kind === "past_application" && flags.consented_document_ids.includes(d.id) && readable(d)).map(docRef),
    },
    guidance: { examples, sections: guidance },
    assessments: st.assessment && {
      id: st.assessment.id, researchConfidence: st.assessment.research_confidence as NonNullable<WriterPacket["assessments"]>["researchConfidence"],
      reasons: ((st.assessment.components as { confidence_reasons?: { text: string }[] } | null)?.confidence_reasons ?? []).map((r) => r.text),
    },
  };
}

type SectionRow = { id: number; heading: string | null; page_from: number | null; version: { retrieved_at: string; final_url: string | null } | { retrieved_at: string; final_url: string | null }[] | null };
const sectionRef = (k: { title: string; licenceStatus: SectionRef["licenceStatus"]; source_url: string | null }, s: SectionRow, text: string | null, maxQuoteWords: number | null): SectionRef => {
  const version = one(s.version);
  return { id: s.id, title: k.title, heading: s.heading, licenceStatus: k.licenceStatus, url: version?.final_url ?? k.source_url, retrievedAt: version?.retrieved_at ?? "",
    page: s.page_from, maxQuoteWords, text };
};

/** One knowledge section of the application's grant, its funder or the shared store that the application's agency may retrieve
 *  (grant_packet_flags' retrievable_item_ids: a superseded, unreviewed or ended item is not); its text only where its licence allows quoting
 *  and model processing, on the client's date (T51-d I-2, M-3). Beyond spec §18.1: the application whose packet names the section. */
export async function getSection(db: Db, sectionId: number, applicationId: number): Promise<SectionView> {
  const app = row(await db.from("grant_applications").select("id, client_id").eq("id", applicationId).maybeSingle(), "load the grant application");
  if (!app) throw new Error(`The grant application ${applicationId} was not found`);
  const [client, flags, s] = await Promise.all([
    db.from("clients").select("timezone").eq("id", app.client_id).maybeSingle().then((r) => row(r, "load the client")),
    db.rpc("grant_packet_flags", { p_application_id: app.id }).then((r) => row(r, "load the packet's flags") as Flags | null),
    db.from("grant_knowledge_sections").select(`${KNOWLEDGE_SECTION}, version_id, item:grant_knowledge_items!grant_knowledge_sections_item_id_fkey(${ITEM_LICENCE})`)
      .eq("id", sectionId).maybeSingle().then((r) => row(r, "load the section")),
  ]);
  const k = one(s?.item ?? null);
  const licenceStatus = k ? sentLicence(k.licence_status) : null; // FR-k: never an excluded document's
  // ruling FR-v: a section of an older version of its item (the item was fetched again) is not retrievable; the packet names the current ones
  if (!client || !flags || !s || !k || licenceStatus === null || !flags.retrievable_item_ids.includes(k.id) || s.version_id !== k.current_version_id) {
    throw new Error(`The knowledge section ${sectionId} was not found`);
  }
  const today = localDate(new Date(), client.timezone);
  const words = usableQuoteWords(k, today);
  return { ...sectionRef({ ...k, licenceStatus }, s, words === 0 ? null : s.text, words), itemId: k.id, docType: k.doc_type };
}

/**
 * The text of the asked pages of one workspace document, for the writer's worker (service role): grant_page_read_open logs the read (reason
 * grant_page_read) and refuses reviewer comments (GR041), a disposed document (GR015), a file the scan rule does not let be read (42501,
 * GR010, GR009) and a past application without permission, before any key; the file is decrypted in memory only, scanned as extraction scans
 * it, read, and only the asked pages are returned. Pages it cannot read give an error, never an empty answer.
 */
export async function readDocumentPages(admin: Admin, workspaceId: number, grantDocumentId: number, pages: number[]): Promise<PageText[]> {
  const { data, error } = await admin.rpc("grant_page_read_open", { p_workspace_id: workspaceId, p_grant_document_id: grantDocumentId });
  if (error) throw new Error(`Could not open the grant document ${grantDocumentId} (database error ${error.code ?? "unknown"})`);
  const file = data?.[0];
  if (!file) throw new Error(`The grant document ${grantDocumentId} cannot be read`);
  checkPath(file.client_id, file.storage_path);
  const { data: blob, error: storageError } = await admin.storage.from("vault").download(file.storage_path);
  if (storageError || !blob) throw new Error(`Could not fetch the grant document ${grantDocumentId} (storage)`);
  const key = await openDataKey(fromBase64(file.wrapped_key), file.kek_version);
  const bytes = await unseal(key, new Uint8Array(await blob.arrayBuffer()), documentContext(file.vault_document_id, file.class as VaultClass));
  // the worker's own scan of the bytes, under the same rule as extraction (scanVerdict) and before anything parses them
  const scanned = await scanFile(bytes).catch(() => "scan_failed" as const);
  const verdict = scanVerdict(scanned, file.policy, file.acked);
  if (verdict !== "read") {
    throw new Error(`The grant document ${grantDocumentId} cannot be read (${verdict === "ask" ? "GR009" : scanned === "unscanned" ? "GR010" : scanned})`);
  }
  const read = await documentPages(bytes, file.mime);
  if (read.status !== "read") throw new Error(`Could not read the grant document ${grantDocumentId} (${read.code})`);
  const wanted = new Set(pages);
  return read.pages.filter((p) => wanted.has(p.page));
}
