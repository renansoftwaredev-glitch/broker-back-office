// Grant writer Phase 4 Task 2 (contract §2.2, §4, §6; spec §6): the writer-packet/1 schema. Phase 4 reads Phase 3's research only as a
// WriterInputV1: the P3 §18.1 packet, field for field, plus the grant header of contract §3. Every object is strict, so a field the
// provider added fails loudly; a packet that fails is blocked with GR100, never patched (contract §1). The view types carry the fields
// Phase 4 reads, named as Phase 3's spec and plan (Task 35) name them; contract §10.2 proves the two agree at S3.
// The label rules live here: the published lists and the rubric hold only official requirements, funder.analysis only analysis,
// awards.patterns only computed patterns. Pure: unit tests and the seed script import it, so it never imports "server-only".
import { z } from "zod";
import { PATTERN_KINDS } from "@/lib/grants/awards/patterns";
import { GRANT_DOC_KINDS } from "@/lib/grants/documents";
import { OpportunityHeaderV1 } from "./extras";

export const CONTRACT_VERSION = "writer-packet/1";
export const FIXTURE_LABEL = "TEST DATA: hand-written stand-in for a Phase 3 packet";
export const WRITER_FACTS_MAX = 200;
const NEWER_FORMAT = "This research is in a newer format than the writer reads. Update the writer."; // contract §6
const DISPOSED = "[document disposed]"; // the quote disposal writes on a document fact (P3 §4.7)
const LIST_MAX = 500;
const IDS_MAX = 5_000; // a pattern's award ids are the whole retrieved set (P3 §9.5)

const CLAIM_TYPES = ["official_requirement", "verified_fact", "historical_pattern", "reasonable_analysis", "missing_evidence"] as const;
export const BRIEF_SECTION_KEYS = [
  "eligibility", "mission_fit", "criteria", "comparable_awards", "strengths", "weaknesses", "missing_evidence", "objectives", "positioning",
  "budget", "risks", "recommendation",
] as const; // P3 §10.1, in the brief's order
export type BriefSectionKey = (typeof BRIEF_SECTION_KEYS)[number];
const PROFILE_PARTS = [
  "mission", "priority", "program_purpose", "eligibility", "application_instruction", "submission_rule", "restriction", "criterion",
  "budget_rule", "reviewer_guidance", "historical_award", "outcome_information", "ai_use_rule",
] as const; // P3 §4.4
// P3 §7.2; an excluded item never reaches a packet (G5)
const LICENCE_STATUSES = ["public_domain_us_gov", "open_licence", "licensed", "permission_on_file", "agency_owned", "link_only"] as const;
const AI_RULES = ["prohibited", "no_substantial_ai", "disclosure_required", "disclosure_encouraged", "allowed", "not_stated"] as const;
const DRAFTING_RULES: readonly string[] = ["allowed", "disclosure_encouraged", "disclosure_required"]; // the rules under which P3 §4.4.1 allows drafting

const Id = z.int();
const Ids = z.array(Id).max(IDS_MAX);
const words = (max: number) => z.string().min(1).max(max);
const list = <T extends z.ZodType>(schema: T) => z.array(schema).max(LIST_MAX);
const Time = z.iso.datetime({ offset: true });
const Day = z.iso.date();
const Https = z.url({ protocol: /^https$/ }).max(2000);
const Official = z.literal("official_requirement");

const Citation = z.strictObject({
  sectionId: Id,
  quote: z.string().max(2000),
  page: z.int().min(1).nullable(),
  title: words(2000),
  url: Https.nullable(),
  retrievedAt: Time,
  licenceStatus: z.enum(LICENCE_STATUSES),
});

// One grant_profile_items row (P3 §4.4) as the Task 35 view: each list of the packet fixes its part and its label.
const item = <P extends z.ZodType, C extends z.ZodType, V extends z.ZodType>(part: P, claim_type: C, value: V) =>
  z.strictObject({ id: Id, part, claim_type, text: words(600), value, citation: Citation.nullable(), awardIds: Ids, buildsOn: Ids });

// value typed per part (P3 §4.4) where Phase 4 reads it; null where the funder does not state the field, and (Phase 3's note) a whole value
// null where the research stored none
const SubmissionItem = item(z.literal("submission_rule"), Official, z.strictObject({
  kind: z.enum(["page_limit", "word_limit", "attachment", "format", "registration"]),
  number: z.number().min(0).nullable(),
  unit: words(50).nullable(), // "words", "characters", ...: any other unit is a hand check (spec §9.1 rule 3)
  name: words(300).nullable(), // the part or attachment it applies to, in the funder's words
  doc_kind: z.enum(GRANT_DOC_KINDS).nullable(),
}).nullable()).extend({ requirementFindingId: Id.nullable() }); // A7: the met registration finding a registration restates
// A5: the narrative part an instruction names (spec §9.1 rule 1), never empty; null where the research stored none (the caller's fallback)
const InstructionItem = item(z.literal("application_instruction"), Official, z.strictObject({ name: words(300) }).nullable());
const BudgetRuleItem = item(z.literal("budget_rule"), Official, z.strictObject({
  kind: words(100), // A6: "cost_share", "indirect_rate", "cap", ...: free text, P3 names no list
  amount_cents: z.int().nullable(),
  pct: z.number().min(0).max(100).nullable(),
}).nullable());
const CriterionItem = item(z.literal("criterion"), Official, z.strictObject({
  points: z.number().min(0).nullable(),
  weight_pct: z.number().min(0).max(100).nullable(),
  parent_item_id: Id.nullable(),
  scored: z.boolean(), // as Phase 3 types it (CriterionView)
}).nullable());
const RubricNote = item(z.literal("criterion"), z.literal("missing_evidence"), z.null()); // "the funder publishes no criteria"; no value (RubricNoteView)
// null criterion_item_id: the guidance explains no single criterion
const GuidanceItem = item(z.literal("reviewer_guidance"), Official, z.strictObject({ criterion_item_id: Id.nullable() }).nullable());
// sync S3b: these parts store no typed value, and the research's analysis none (Phase 3's StatementView and AnalysisView), so value is null
const published = <P extends (typeof PROFILE_PARTS)[number]>(part: P) => list(item(z.literal(part), Official, z.null()));
const AnalysisItem = item(z.enum(PROFILE_PARTS), z.literal("reasonable_analysis"), z.null());
const PatternItem = item(z.literal("historical_award"), z.literal("historical_pattern"), z.strictObject({
  pattern_kind: z.enum(PATTERN_KINDS),
  query: z.strictObject({ listings: z.array(words(100)).max(LIST_MAX), fiscal_years: z.array(z.int()).max(LIST_MAX), filters: z.record(z.string(), z.string()) }),
  m: z.int().min(0),
  n: z.int().min(0),
  numbers: z.record(z.string(), z.int()),
  capped: z.boolean(),
}));

const factView = <C extends z.ZodType>(claim_type: C) => z.strictObject({
  id: Id,
  claim_type,
  fieldKey: words(100).nullable(), // the fact catalogue key; null for a free claim
  value: z.unknown(),
  claim: words(1000), // the value in words
  source: z.enum(["document", "staff_entry", "client_statement"]),
  documentId: Id.nullable(),
  location: z.string().max(300).nullable(),
  quote: z.string().max(2000).nullable(), // the document's own words, for a document fact
  confirmedAt: Time,
});
const FactView = factView(z.literal("verified_fact"));
// a fact whose document was disposed of (Phase 3's note): never a verified fact (spec §18.3), never a ref (refsOf does not walk it)
const GoneFactView = factView(z.literal("missing_evidence"));
const FindingView = z.strictObject({
  id: Id,
  requirementId: Id.nullable(),
  kind: words(100),
  outcome: z.enum(["met", "not_met", "unknown"]),
  text: words(20_000),
  factId: Id.nullable(),
  claim_type: z.literal("verified_fact"),
});
const RequirementView = z.strictObject({
  id: Id,
  kind: words(100),
  rule: z.unknown(),
  text: words(5000),
  severity: z.enum(["hard", "adjustable"]),
  citation: Citation.nullable(),
  claim_type: Official,
});
const AwardView = z.strictObject({
  id: Id,
  claim_type: z.literal("verified_fact"),
  title: words(2000).nullable(),
  recipientName: words(500).nullable(),
  amountObligatedCents: z.int().nullable(), // a de-obligation is negative
  awardDate: Day.nullable(),
  officialUrl: Https,
  retrievedAt: Time,
});
const ClaimView = z.strictObject({
  id: Id,
  claim_type: z.enum(CLAIM_TYPES),
  text: words(600),
  needs: z.enum(["none", "ask_client", "grant_professional", "agency"]), // agency: the agency's own work, never the client's (P3 T42b-a)
  neededFactKey: words(100).nullable(),
  neededDocKind: z.enum(GRANT_DOC_KINDS).nullable(),
  neededOther: words(500).nullable(),
  // program: a claim citing the grant's program details (P3 Task 43a); the claim itself is its ref (claim:<id>), as for every other kind
  refs: list(z.strictObject({ kind: z.enum(["fact", "finding", "requirement", "profile_item", "award", "claim", "program"]), id: Id })),
  citations: list(Citation), // the claim's section references, with their quotes
});
const DocumentRef = z.strictObject({ id: Id, kind: z.enum(GRANT_DOC_KINDS), pages: z.int().min(0).nullable(), docDate: Day.nullable(), validUntil: Day.nullable() });
const linkOnlyHasNoText = (v: { licenceStatus: string; text: string | null }) => v.licenceStatus !== "link_only" || v.text === null;
const NO_TEXT = { message: "A link_only source carries no text", path: ["text"] };
// one section of a licence-cleared example (a sample application or playbook), its text only where the licence allows quoting and model
// processing; or (Phase 3's note) a link_only item alone, never fetched: sectionId and text null, listed for the operator, never sent to the
// model and never cited (refsOf leaves it out)
const KnowledgeRef = z.strictObject({
  itemId: Id,
  sectionId: Id.nullable(),
  title: words(2000),
  heading: words(500).nullable(),
  licenceStatus: z.enum(LICENCE_STATUSES),
  url: Https.nullable(),
  summaryNote: words(1000).nullable(), // our own note: all a link_only item shows
  maxQuoteWords: z.int().min(0).nullable(),
  text: words(60_000).nullable(),
}).refine(linkOnlyHasNoText, NO_TEXT).refine((v) => v.sectionId !== null || v.text === null, { message: "An example without a section carries no text", path: ["text"] });
// reviewer guidance and form instructions of this funder (P3 §18.1)
const SectionRef = z.strictObject({
  id: Id,
  title: words(2000),
  heading: words(500).nullable(),
  licenceStatus: z.enum(LICENCE_STATUSES),
  url: Https.nullable(),
  retrievedAt: Time,
  page: z.int().min(1).nullable(),
  maxQuoteWords: z.int().min(0).nullable(),
  text: words(60_000).nullable(),
}).refine(linkOnlyHasNoText, NO_TEXT);
const AssessmentView = z.strictObject({
  id: Id,
  researchConfidence: z.enum(["high", "medium", "low", "insufficient", "test_data"]),
  reasons: z.array(words(1000)).max(50),
});

// A8: the licence of the record a quoted field quotes, and its link (kept when the text is cut or withheld). Ruling T26b-d: some state
// agencies' pages are plain http, so either scheme; any other (javascript:, a relative link) is refused
const QuoteLicence = z.strictObject({
  licenceStatus: words(100), maxQuoteWords: z.int().min(0).nullable(), url: z.url({ protocol: /^https?$/ }).max(2000).nullable(),
});

const claims = list(ClaimView);
const BriefSections = z.strictObject(Object.fromEntries(BRIEF_SECTION_KEYS.map((k) => [k, claims])) as Record<BriefSectionKey, typeof claims>);

export const WriterPacketV1 = z
  .strictObject({
    application: z.strictObject({ id: Id, workspaceId: Id, opportunityId: Id }),
    versions: z.strictObject({
      opportunityHash: words(200),
      profileInputsHash: words(200),
      briefInputsHash: words(200),
      checkId: Id,
      engineVersion: words(100),
      assessVersion: words(100),
    }),
    // scope is read from the database gate (G6), never worked out here; the refine below only refuses a scope the rule forbids
    aiUse: z.strictObject({
      rule: z.enum(AI_RULES),
      ruleId: Id.nullable(),
      citation: Citation.nullable(),
      scope: z.enum(["full_drafting", "strategy_outline_review_only"]),
      // the join of disclosures' texts (refine below): two or more can pass 2,000 characters; each text stays within it
      disclosureText: z.string().min(1).nullable(),
      // A8 (P3 ruling T51-b): every fresh disclosure rule, in id order, its wording cut to its source's licence (null when quoting is banned)
      disclosures: list(z.strictObject({ ruleId: Id, text: words(2000).nullable(), licence: QuoteLicence })),
    }),
    eligibility: z.strictObject({ decision: z.literal("eligible"), checkedAt: Time, findings: list(FindingView) }),
    requirements: z.strictObject({
      rules: list(RequirementView),
      submission: list(SubmissionItem),
      instructions: list(InstructionItem),
      budgetRules: list(BudgetRuleItem),
      // A8: text cut to its licence; textLicence null when there is no text
      deadline: z.strictObject({
        closeAt: Time.nullable(), basis: z.enum(["stated", "source_default", "unknown"]), text: words(1000).nullable(), textLicence: QuoteLicence.nullable(),
      }),
    }),
    rubric: z.discriminatedUnion("published", [
      z.strictObject({ published: z.literal(true), criteria: list(CriterionItem).min(1) }),
      z.strictObject({ published: z.literal(false), note: RubricNote }),
    ]),
    funder: z.strictObject({
      mission: published("mission"),
      priorities: published("priority"),
      purpose: published("program_purpose"),
      restrictions: published("restriction"),
      reviewerGuidance: list(GuidanceItem),
      outcomes: published("outcome_information"),
      analysis: list(AnalysisItem),
    }),
    awards: z.strictObject({ comparables: list(AwardView), patterns: list(PatternItem), note: words(1000) }),
    strategy: z.strictObject({
      briefId: Id,
      approvedAt: Time,
      approvedBy: words(200),
      recommendation: z.literal("proceed"),
      sections: BriefSections,
      professionalReview: z.enum(["recorded", "waived"]).nullable(), // null: the brief listed no professional points
    }),
    client: z.strictObject({
      facts: z.array(FactView).max(WRITER_FACTS_MAX),
      claimsWithoutEvidence: list(GoneFactView),
      documents: list(DocumentRef),
      ownPastApplications: list(DocumentRef),
    }),
    guidance: z.strictObject({ examples: list(KnowledgeRef), sections: list(SectionRef) }),
    assessments: AssessmentView.nullable(), // null while the assessment of the current check is being recalculated
  })
  .superRefine((p, ctx) => {
    const gone = new Set(p.client.claimsWithoutEvidence.map((f) => f.id));
    p.client.facts.forEach((f, i) => {
      if (gone.has(f.id)) ctx.addIssue({ code: "custom", path: ["client", "facts", i, "id"], message: "A fact with its evidence gone is never a usable fact (G2)" });
      if (f.source === "document" && f.quote === DISPOSED)
        ctx.addIssue({ code: "custom", path: ["client", "facts", i, "quote"], message: "A fact whose document was disposed of is never a usable fact (G2)" });
    });
    const worded = p.aiUse.disclosures.flatMap((d) => (d.text === null ? [] : [d.text]));
    if (p.aiUse.disclosureText !== (worded.length === 0 ? null : worded.join("\n\n")))
      ctx.addIssue({ code: "custom", path: ["aiUse", "disclosureText"], message: "The disclosure wording is not the join of the disclosure rules' wordings" });
    if (p.aiUse.scope === "full_drafting" && !DRAFTING_RULES.includes(p.aiUse.rule))
      ctx.addIssue({ code: "custom", path: ["aiUse", "scope"], message: "The funder's AI-use rule does not allow drafting" });
  });

export const WriterInputV1 = z
  .strictObject({
    recorded: words(200).optional(), // a fixture's first field: "hand-written <date> by the Phase 4 build" (contract §9)
    fixture: z.literal(true).optional(),
    fixtureLabel: z.literal(FIXTURE_LABEL).optional(),
    contractVersion: z.literal(CONTRACT_VERSION, { error: NEWER_FORMAT }), // the only version this writer reads
    origin: z.enum(["phase3", "fixture"]),
    dataOrigin: z.enum(["live", "fixture"]),
    takenAt: Time,
    packet: WriterPacketV1,
    opportunity: OpportunityHeaderV1,
  })
  .superRefine((input, ctx) => {
    const bad = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
    if (input.origin === "fixture") {
      if (input.fixtureLabel === undefined) bad(["fixtureLabel"], "A fixture carries the test-data label");
      if (input.fixture !== true) bad(["fixture"], "A fixture carries \"fixture\": true");
      if (input.dataOrigin !== "fixture") bad(["dataOrigin"], "A fixture's data origin is fixture");
      if (input.opportunity.dataOrigin === "live") bad(["opportunity", "dataOrigin"], "A fixture never stands on a live grant");
    } else {
      if (input.dataOrigin !== "live") bad(["dataOrigin"], "Research from Phase 3 is always live (G1)");
      if (input.opportunity.dataOrigin !== "live") bad(["opportunity", "dataOrigin"], "Research from Phase 3 stands on a live grant");
      for (const key of ["recorded", "fixture", "fixtureLabel"] as const)
        if (input[key] !== undefined) bad([key], "Only a fixture carries test-data marks");
    }
    if (input.opportunity.id !== input.packet.application.opportunityId) bad(["opportunity", "id"], "The grant header is not this application's grant");
  });

export type WriterPacketV1 = z.infer<typeof WriterPacketV1>;
export type WriterInputV1 = z.infer<typeof WriterInputV1>;
type P = WriterPacketV1;
export type Citation = z.infer<typeof Citation>;
export type FactView = z.infer<typeof FactView>;
export type GoneFactView = z.infer<typeof GoneFactView>;
export type FindingView = z.infer<typeof FindingView>;
export type RequirementView = z.infer<typeof RequirementView>;
export type CriterionView = z.infer<typeof CriterionItem>;
export type ProfileItemView =
  | P["requirements"]["submission" | "instructions" | "budgetRules"][number]
  | CriterionView
  | z.infer<typeof RubricNote>
  | P["funder"][keyof P["funder"]][number]
  | P["awards"]["patterns"][number];
export type AwardView = z.infer<typeof AwardView>;
export type ClaimView = z.infer<typeof ClaimView>;
export type DocumentRef = z.infer<typeof DocumentRef>;
export type KnowledgeRef = z.infer<typeof KnowledgeRef>;
export type SectionRef = z.infer<typeof SectionRef>;
export type AssessmentView = z.infer<typeof AssessmentView>;

type ParsedInput = { ok: true; input: WriterInputV1 } | { ok: false; code: "GR100"; issues: string[] };

// Validates a packet before any use (contract §1 rule 3). The issues name paths and rules, never the packet's text.
export function parseWriterInput(raw: unknown): ParsedInput {
  const r = WriterInputV1.safeParse(raw);
  if (r.success) return { ok: true, input: r.data };
  return { ok: false, code: "GR100", issues: r.error.issues.map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`) };
}
