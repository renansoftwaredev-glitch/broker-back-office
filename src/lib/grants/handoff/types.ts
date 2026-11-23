// Phase 3 Task 35 (spec §18.1): the first of the Phase 4 packet's view types, which the strategy brief reads its inputs as. Task 51 completes
// this file: WriterPacket, WriterBlocked, PacketVersions and the other views. Every view carries its label (claim_type), its citations and its
// row id, so the writer can link each sentence to the ids behind it; the refs (DocumentRef, KnowledgeRef, SectionRef) are sources, not claims,
// and carry their row ids and licences. Fields beyond spec §18.1 are listed for Phase 4 in docs/grants/phase-4-contract-additions.md. Pure types.
import type { PageText } from "@/lib/grants/extract/text";
import type { GrantDocKind } from "@/lib/grants/documents";
import type { GuideStep } from "@/lib/grants/guide/steps";
import type { AiUseRule } from "@/lib/grants/research/ai-rule";
import type { BriefSectionKey, ClaimType, ProfilePart } from "@/lib/grants/research/claims";

export type { PageText };

/** Where an official statement was read: the section, the words, the page, the document's title and link, when it was read, its licence. */
export type Citation = { sectionId: number; quote: string; page: number | null; title: string; url: string | null; retrievedAt: string; licenceStatus: string };

/** One finding of the application's current eligibility check. */
export type FindingView = {
  id: number; requirementId: number | null; kind: string; outcome: "met" | "not_met" | "unknown"; text: string; factId: number | null; claim_type: "verified_fact";
};

/** One rule approved for the grant as it is now. */
export type RequirementView = {
  id: number; kind: string; rule: unknown; text: string; severity: "hard" | "adjustable"; citation: Citation | null; claim_type: "official_requirement";
};

/** One statement of the approved research, as the application's agency sees it. */
export type ProfileItemView = {
  id: number; part: ProfilePart; claim_type: ClaimType; text: string; value: unknown | null; citation: Citation | null; awardIds: number[]; buildsOn: number[];
};

/** Why the writer gets no packet (spec §18.1). */
export type PacketBlock = "not_eligible" | "grant_closed" | "profile_not_approved" | "brief_missing" | "brief_not_approved" | "brief_stale"
  | "recommendation_not_proceed" | "disclosure_missing" | "test_data";

/** Contract addition A8: the licence of the record a quoted text field quotes, in the knowledge views' shape, and its link (kept when the text
 *  is cut or withheld). */
export type QuoteLicence = { licenceStatus: string; maxQuoteWords: number | null; url: string | null };

/** A published criterion (spec §4.4 value); value null where the research stored none. */
export type CriterionView = ProfileItemView & {
  part: "criterion"; claim_type: "official_requirement";
  value: { points: number | null; weight_pct: number | null; parent_item_id: number | null; scored: boolean } | null;
};
/** A submission rule (spec §4.4 value). Contract addition A7: a registration's link to the met registration finding it restates. */
export type SubmissionView = ProfileItemView & {
  part: "submission_rule"; claim_type: "official_requirement";
  value: { kind: "page_limit" | "word_limit" | "attachment" | "format" | "registration"; number: number | null; unit: string | null; name: string | null; doc_kind: GrantDocKind | null } | null;
  requirementFindingId: number | null;
};
/** Contract addition A5: the narrative part an instruction names; null where the research stored none. */
export type InstructionView = ProfileItemView & { part: "application_instruction"; claim_type: "official_requirement"; value: { name: string } | null };
/** Contract addition A6: a budget rule's kind is free text. */
export type BudgetRuleView = ProfileItemView & {
  part: "budget_rule"; claim_type: "official_requirement"; value: { kind: string; amount_cents: number | null; pct: number | null } | null;
};

/** A public record of money awarded (spec §9.1): never an application. Its citation is its official page and retrieval date. */
export type AwardView = {
  id: number; claim_type: "verified_fact"; title: string | null; recipientName: string | null; amountObligatedCents: number | null; awardDate: string | null;
  officialUrl: string; retrievedAt: string;
};

/** One claim of the approved brief that was not removed: its references by row id, and its section references as citations. */
export type ClaimView = {
  id: number; claim_type: ClaimType; text: string;
  /** "agency": the agency's own work, never the client's (T42b-a) */
  needs: "none" | "ask_client" | "grant_professional" | "agency";
  neededFactKey: string | null; neededDocKind: string | null; neededOther: string | null;
  refs: { kind: "fact" | "finding" | "requirement" | "profile_item" | "award" | "claim" | "program"; id: number }[];
  citations: Citation[];
};

/** One customer fact. In client.facts a usable one (verified_fact); in client.claimsWithoutEvidence one whose document was disposed of
 *  (missing_evidence: never stated as fact, spec §18.3). Its citation is its document's quote and location. */
export type FactView = {
  id: number; claim_type: "verified_fact" | "missing_evidence"; fieldKey: string | null; value: unknown; claim: string;
  source: "document" | "staff_entry" | "client_statement"; documentId: number | null; location: string | null; quote: string | null; confirmedAt: string;
};

/** A workspace document (grant_documents): its text only through readDocumentPages. */
export type DocumentRef = { id: number; kind: GrantDocKind; pages: number | null; docDate: string | null; validUntil: string | null };

/** One section of a licence-cleared example (a sample application or playbook), or the item alone when it has none (a link_only item is never
 *  fetched): text only where the licence allows quoting and model_processing (never for link_only), whole; maxQuoteWords is the usable limit
 *  (0 where either is banned, null for none) and bounds what the writer may print (§18.4). */
export type KnowledgeRef = {
  itemId: number; sectionId: number | null; title: string; heading: string | null; licenceStatus: string; url: string | null; summaryNote: string | null;
  maxQuoteWords: number | null; text: string | null;
};

/** One section of this funder's reviewer guidance or form instructions: text and maxQuoteWords as KnowledgeRef's. */
export type SectionRef = {
  id: number; title: string; heading: string | null; licenceStatus: string; url: string | null; retrievedAt: string; page: number | null;
  maxQuoteWords: number | null; text: string | null;
};
/** getSection: one knowledge section with its document. */
export type SectionView = SectionRef & { itemId: number; docType: string };

/** The application's assessment shown now (assessmentShown): its Research Confidence and the reasons, in words. */
export type AssessmentView = { id: number; researchConfidence: "high" | "medium" | "low" | "insufficient" | "test_data"; reasons: string[] };

/** What a packet was built from; packetIsCurrent compares them before each section is written. */
export type PacketVersions = { opportunityHash: string; profileInputsHash: string; briefInputsHash: string; checkId: number; engineVersion: string; assessVersion: string };

export type WriterBlocked = { blocked: PacketBlock; step: GuideStep };

export type WriterPacket = {
  application: { id: number; workspaceId: number; opportunityId: number };
  versions: PacketVersions;
  aiUse: {
    rule: AiUseRule | "not_stated"; ruleId: number | null; citation: Citation | null;
    /** read from public.grant_ai_drafting_scope, never computed here */
    scope: "full_drafting" | "strategy_outline_review_only";
    /** the funder's own quoted wordings: every text of `disclosures`, in its order, joined by a blank line; null when there is none */
    disclosureText: string | null;
    /** A8 and ruling T51-b (T32): every fresh disclosure rule that applies, in id order, with its wording cut to its source's licence (null when
     *  quoting is banned) and that licence with its link */
    disclosures: { ruleId: number; text: string | null; licence: QuoteLicence }[];
  };
  eligibility: { decision: "eligible"; checkedAt: string; findings: FindingView[] };
  requirements: {
    rules: RequirementView[];
    submission: SubmissionView[];
    instructions: InstructionView[];
    budgetRules: BudgetRuleView[];
    /** text cut to its licence (A8); textLicence: the licence of the record it quotes, null when there is no text */
    deadline: { closeAt: string | null; basis: "stated" | "source_default" | "unknown"; text: string | null; textLicence: QuoteLicence | null };
  };
  rubric: { published: true; criteria: CriterionView[] } | { published: false; note: ProfileItemView };
  funder: {
    mission: ProfileItemView[]; priorities: ProfileItemView[]; purpose: ProfileItemView[]; restrictions: ProfileItemView[];
    reviewerGuidance: ProfileItemView[]; outcomes: ProfileItemView[];
    /** reasonable_analysis items only; no published list holds one */
    analysis: ProfileItemView[];
  };
  /** note: the §9.1 line */
  awards: { comparables: AwardView[]; patterns: ProfileItemView[]; note: string };
  strategy: {
    briefId: number; approvedAt: string; approvedBy: string; recommendation: "proceed"; sections: Record<BriefSectionKey, ClaimView[]>;
    /** null: the brief listed no professional points, so none was needed */
    professionalReview: "recorded" | "waived" | null;
  };
  client: { facts: FactView[]; claimsWithoutEvidence: FactView[]; documents: DocumentRef[]; ownPastApplications: DocumentRef[] };
  guidance: { examples: KnowledgeRef[]; sections: SectionRef[] };
  /** null while the assessment of the current check is being recalculated */
  assessments: AssessmentView | null;
};
