import "server-only";
// Phase 3 Task 31 (spec §4.7, §11; Review Focus 5; task-31-carries.md): the three assessments of one application, computed from what is
// stored now and saved through grant_assessment_save (service role, ruling P7). The re-check runs it after every check. Its inputs:
//  * the application's latest check: the decision the match is computed under, and its findings (rules met, the small-business size);
//  * the customer's usable facts only (usableFacts: confirmed, unexpired, not replaced by an edit, the document behind them not disposed of);
//  * the agency's approved current research (grant_profile_approved_for, grant_profile_visible_items), so removed statements never count and
//    unclear ones were never stored; without approval, purpose and criteria are not assessed and the count is before_profile (carries 4, 5);
//  * the newest approved brief for each criterion's and priority's support (spec §11.1); the newest built one (ready, approved or stale:
//    currentBriefs, as the guide and the Strategy page read it) for its gaps, section notes and dropped claims, and the client's confirmations
//    recorded since it was built (Task 33). Gate 3C I-2 (ruling T37-b): its gaps are closed by openGapIds, with the guide's documents and
//    usable keys, and the agency's own work is never one (Gate 3C I-1);
//  * the grant's award records over every link (grant_award_pattern_numbers) and its approved cost-share rules.
// One test-data flag (the grant, the research, a document version it read or an award record not live) goes to the match and the confidence
// alike (carry 2). Facts carry no data origin: they are the customer's own. Errors hold codes and ids only.
import type { Json } from "@/lib/database.types";
import { allRows, one } from "@/lib/data/load";
import { localDate } from "@/lib/time";
import { patternNumbers } from "../awards/patterns";
import { engineRequirements, RULE_COLUMNS, type RequirementRow } from "../check-service";
import { usableFacts } from "../evidence";
import { FACT_CATALOGUE, type EntityType, type FactKey, type FactRow } from "../facts";
import { type Admin, JobError } from "../jobs/queue";
import { isStale } from "../knowledge/licence";
import { buildProfile } from "../profile";
import { canonicalJson } from "../research/cache-key";
import { criteriaPoints, type ProfileItemDraft, PUBLISHES_NO } from "../research/profile";
import { sha256Hex } from "../research/split";
import { currentBriefs, forClient, openGapIds } from "../strategy-state";
import { assess, type ConfidenceInput, type MatchInput, packageCount, type PackageInput, recipientClassOf, researchConfidence } from "./index";
import type { Support } from "./match";

/**
 * What the assessments row shows (spec §4.7): `a` is the application's newest assessment. Only one computed under the application's latest
 * check, and still the one the application names, is shown; any other is being recalculated. None: nothing has been assessed yet.
 */
export function assessmentShown(app: { latest_check_id: number | null; latest_assessment_id: number | null }, a: { eligibility_check_id: number } | null): "show" | "recalculating" | "none" {
  if (a === null || app.latest_check_id === null) return "none";
  return app.latest_assessment_id !== null && a.eligibility_check_id === app.latest_check_id ? "show" : "recalculating";
}

type Result<T> = { data: T | null; error: { code?: string } | null };
function got<T>(result: Result<T>, what: string): T {
  if (result.error || result.data === null) throw new Error(`Could not ${what} (database error ${result.error?.code ?? "none"})`);
  return result.data;
}

const FACT_COLUMNS = "id, field_key, value, state, created_at, valid_until, supersedes_id, document_id, quote";
type CriterionValue = { points?: unknown; parent_item_id?: unknown; scored?: unknown } | null;
type SubmissionValue = { kind?: unknown; name?: unknown; doc_kind?: unknown } | null;
const words = (key: string) => key.replaceAll("_", " ");

/** Assesses one application on the data as stored now and saves it (see the top of this file). An application never checked has nothing to assess. */
export async function runAssessment(admin: Admin, applicationId: number): Promise<void> {
  const now = new Date(); // when it reads its data: an older reading saved later never replaces the one shown
  const { data: app, error } = await admin.from("grant_applications").select("id, client_id, workspace_id, opportunity_id, latest_check_id").eq("id", applicationId).maybeSingle();
  if (error) throw new Error(`Could not read the grant application (database error ${error.code ?? "unknown"})`);
  if (!app) throw new JobError("application_not_found", false);
  if (app.latest_check_id === null) return;
  const [client, record, check] = await Promise.all([
    admin.from("clients").select("agency_id, timezone").eq("id", app.client_id).single().then((r) => got(r, "read the client")),
    admin.from("grant_opportunities").select("id, data_origin, content_hash, award_floor_cents, award_ceiling_cents, locations, cost_sharing")
      .eq("id", app.opportunity_id).single().then((r) => got(r, "read the grant record")),
    admin.from("grant_eligibility_checks").select("id, decision, opportunity_status").eq("id", app.latest_check_id).single().then((r) => got(r, "read the check")),
  ]);
  const agency = client.agency_id;
  const [findings, facts, rules, reviews, briefs, profileId, awards, testAward, documents] = await Promise.all([
    admin.from("grant_eligibility_findings").select("requirement_id, kind, outcome, fact_id, missing, requirement_text").eq("check_id", check.id).order("id")
      .then((r) => got(r, "read the check's findings")),
    allRows((from, to) => admin.from("grant_facts").select(FACT_COLUMNS).eq("workspace_id", app.workspace_id).order("id").range(from, to), "load the grant facts"),
    admin.from("grant_requirements").select(RULE_COLUMNS).eq("opportunity_id", record.id).neq("review_state", "rejected")
      .or(`owner_agency_id.is.null,owner_agency_id.eq.${agency}`).order("id").then((r) => got(r, "read the grant's rules")),
    admin.from("grant_requirement_reviews").select("id").eq("opportunity_id", record.id).eq("owner_agency_id", agency).eq("content_hash", record.content_hash)
      .eq("outcome", "complete").not("approved_at", "is", null).limit(1).then((r) => got(r, "read the requirement review")),
    admin.from("grant_strategy_briefs").select("id, version, status, dropped, section_notes, built_at").eq("application_id", app.id)
      .in("status", ["approved", "ready", "stale"]).order("version", { ascending: false }).then((r) => got(r, "read the briefs")),
    admin.rpc("grant_profile_current", { p_opportunity_id: record.id }).then(({ data, error: e }) => {
      if (e) throw new Error(`Could not read the grant's research (database error ${e.code ?? "unknown"})`);
      return data as number | null; // none before the grant's research is ready
    }),
    patternNumbers(admin, record.id),
    admin.from("grant_award_links").select("award_id, grant_awards!inner(data_origin)").eq("opportunity_id", record.id).neq("grant_awards.data_origin", "live").limit(1)
      .then((r) => got(r, "read the award records' origin")),
    admin.from("grant_documents").select("kind, text_status, valid_until, vault_documents(status)").eq("workspace_id", app.workspace_id)
      .then((r) => got(r, "read the workspace's documents")),
  ]);

  // the research: the grant's current ready version, as this agency approved it (or not)
  const profile = profileId
    ? await admin.from("grant_funder_profiles").select("id, data_origin, source_version_ids, sections_read, sections_total").eq("id", profileId).single()
      .then((r) => got(r, "read the research"))
    : null;
  const [approved, items, versions] = profile
    ? await Promise.all([
      admin.rpc("grant_profile_approved_for", { p_profile_id: profile.id, p_agency_id: agency }).then((r) => got(r, "read the research's approval")),
      allRows((from, to) => admin.rpc("grant_profile_visible_items", { p_profile_id: profile.id, p_agency_id: agency }).range(from, to), "load the research's statements"),
      profile.source_version_ids.length === 0 ? [] : admin.from("grant_knowledge_versions")
        .select("data_origin, retrieved_at, item:grant_knowledge_items!grant_knowledge_versions_item_id_fkey(doc_type, scope, last_checked_at, last_check_code)")
        .in("id", profile.source_version_ids).then((r) => got(r, "read the documents the research read")),
    ])
    : [false, [], []];
  const statements = approved ? items : []; // carry 4: only approved research counts

  // the brief: support is judged only in an approved one (spec §11.1); gaps, section notes and dropped claims come from the newest built one,
  // the brief the guide and the Strategy page read (Gate 3C I-2: after Build the brief again, v2 before its approval, not the approved v1)
  const approvedBrief = briefs.find((b) => b.status === "approved") ?? null;
  const { built: brief } = currentBriefs(briefs);
  const claimsOf = (briefId: number) => allRows((from, to) => admin.from("grant_brief_claims")
    .select("id, claim_type, origin, text, needs, needed_fact_key, needed_doc_kind, removed_at").eq("brief_id", briefId).order("id").range(from, to), "load the brief's claims");
  const [claims, approvedClaims, refs, signoffs] = await Promise.all([
    brief ? claimsOf(brief.id) : [],
    approvedBrief && approvedBrief.id !== brief?.id ? claimsOf(approvedBrief.id) : null, // null: the built brief is the approved one
    approvedBrief ? allRows((from, to) => admin.from("grant_brief_claim_refs").select("claim_id, kind, fact_id, profile_item_id").eq("brief_id", approvedBrief.id)
      .order("id").range(from, to), "load the brief's references") : [],
    // Task 33 (carry 1): the client's confirmations of this build of the brief, as grant_brief_approve counts them
    brief ? allRows((from, to) => admin.from("grant_step_signoffs").select("step_key").eq("application_id", app.id).eq("kind", "client_confirmed")
      .gte("recorded_at", brief.built_at!).order("id").range(from, to), "load the client's confirmations") : [],
  ]);
  const confirmed = new Set(signoffs.map((s) => s.step_key));

  // the customer: usable facts only, the newest of each key (Review Focus 5). Ruling T31-a (I-2): a key whose newest confirmed fact lost its
  // document is not known; the older value that fact displaced never comes back, as the check and readiness read the disposed one as in force
  const today = localDate(now, client.timezone);
  const { usable, evidenceGone } = usableFacts(facts as (FactRow & { document_id: number | null; quote: string | null })[], today);
  const usableIds = new Set(usable.map((f) => f.id));
  const known = new Map([...buildProfile([...usable, ...evidenceGone], today)].filter(([, entry]) => usableIds.has(entry.factId)));
  const fact = <T>(key: FactKey) => (known.get(key)?.value ?? null) as T | null;
  const evidenced = (factId: number | null) => factId === null || usableIds.has(factId); // a finding on no fact, or on a usable one

  // purpose: each scored criterion and each priority or purpose statement, with its support in the approved brief
  const live = approvedBrief ? (approvedClaims ?? claims).filter((c) => c.removed_at === null) : [];
  const refsOf = (claimId: number) => refs.filter((r) => r.claim_id === claimId);
  const support = (itemId: number): Support => {
    const citing = live.filter((c) => refsOf(c.id).some((r) => r.kind === "profile_item" && r.profile_item_id === itemId));
    const verified = citing.some((c) => c.claim_type === "verified_fact" && refsOf(c.id).some((r) => r.kind === "fact" && r.fact_id !== null && usableIds.has(r.fact_id)));
    return !verified ? "none" : citing.some((c) => c.claim_type === "missing_evidence") ? "partial" : "supported";
  };
  const published = statements.filter((i) => i.claim_type === "official_requirement");
  const criteria = published
    .filter((i) => i.part === "criterion" && (i.value as CriterionValue)?.scored !== false)
    .map((i) => {
      const v = i.value as CriterionValue;
      return { itemId: i.id, points: typeof v?.points === "number" ? v.points : null, support: support(i.id), parentItemId: typeof v?.parent_item_id === "number" ? v.parent_item_id : null };
    });
  const priorities = published.filter((i) => i.part === "priority" || i.part === "program_purpose").map((i) => ({ itemId: i.id, support: support(i.id) }));
  // carry 1: criteriaPoints reads a stored row as a draft whose position is its id (the save turned the positions of its links into ids)
  const criteriaClear = criteriaPoints(statements.map((i) => ({ ...i, position: i.id, builds_on_positions: [] }) as unknown as ProfileItemDraft)) !== null;

  // the award records and the rules
  const entity = fact<EntityType>("entity_type");
  const small = findings.some((f) => f.kind === "small_business_size" && f.outcome === "met" && evidenced(f.fact_id));
  const own = entity === null ? null : recipientClassOf(entity, small);
  const classes = awards.kinds.recipient_class_share;
  const engine = engineRequirements(rules as RequirementRow[], record.content_hash);
  const approvedRules = new Set(engine.filter((r) => r.approved).map((r) => r.id));
  const shares = engine.filter((r) => r.approved && r.kind === "cost_share").map((r) => (r.rule as { share_pct?: unknown }).share_pct).filter((s): s is number => typeof s === "number");
  const desired = fact<number>("desired_amount");
  const testData = record.data_origin !== "live" || (profile !== null && profile.data_origin !== "live") || versions.some((v) => v.data_origin !== "live") || testAward.length > 0;

  const match: MatchInput = {
    decision: check.decision as MatchInput["decision"],
    testData,
    briefApproved: approvedBrief !== null && approved,
    criteriaClear,
    criteria,
    priorities,
    awards: {
      m: awards.m, k: classes.n, likeCustomer: own === null ? null : (classes.numbers[own] ?? 0),
      p10Cents: awards.kinds.amount_range.numbers.p10_cents ?? null, p90Cents: awards.kinds.amount_range.numbers.p90_cents ?? null,
    },
    grant: {
      floorCents: record.award_floor_cents, ceilingCents: record.award_ceiling_cents, locations: record.locations,
      costSharing: engine.some((r) => r.approved && r.kind === "cost_share") ? true : record.cost_sharing,
      requiredShareCents: shares.length > 0 && desired !== null ? Math.ceil((desired * Math.max(...shares)) / 100) : null,
    },
    customer: { desiredAmountCents: desired, state: fact<string>("state"), matchingFundsCents: fact<number>("matching_funds") },
  };

  // Application Readiness (spec §11.2)
  const base = `/clients/${app.client_id}/grants`;
  const evidenceHref = `${base}/customers/${app.workspace_id}/evidence`;
  const documentsHref = `${base}/customers/${app.workspace_id}/documents`;
  const applicationHref = `${base}/applications/${app.id}`;
  const docInHand = (kind: string) =>
    documents.some((d) => d.kind === kind && d.text_status === "read" && (d.valid_until === null || d.valid_until >= today) && one(d.vault_documents)?.status !== "disposed");
  const byKey = new Map<string, { label: string; inHand: boolean; href: string }>();
  for (const f of findings) {
    if (f.requirement_id === null || !approvedRules.has(f.requirement_id) || f.kind === "registration" || f.kind === "other") continue;
    const key = facts.find((x) => x.id === f.fact_id)?.field_key ?? null;
    const label = key !== null && Object.hasOwn(FACT_CATALOGUE, key) ? FACT_CATALOGUE[key as FactKey].label : (f.missing ?? f.requirement_text);
    const inHand = f.fact_id !== null && usableIds.has(f.fact_id);
    const seen = byKey.get(key ?? label);
    byKey.set(key ?? label, { label, inHand: (seen?.inHand ?? true) && inHand, href: evidenceHref });
  }
  const attachments = statements.filter((i) => i.part === "submission_rule" && (i.value as SubmissionValue)?.kind === "attachment");
  const named = (i: (typeof statements)[number]) => {
    const name = (i.value as SubmissionValue)?.name;
    return typeof name === "string" && name.trim() !== "" ? name : i.text;
  };
  const kindOf = (i: (typeof statements)[number]) => (i.value as SubmissionValue)?.doc_kind;
  // the client's missing items (forClient), each open or fixed by openGapIds with the guide's documents and usable keys (ruling T37-b): any usable
  // fact of its key, a stored reviewer comments document (T39-i), a read document not disposed of
  const gaps = claims.filter((c) => c.removed_at === null && c.claim_type === "missing_evidence" && forClient(c));
  const open = new Set(openGapIds(gaps.map((c) => ({ id: c.id, neededFactKey: c.needed_fact_key, neededDocKind: c.needed_doc_kind, needs: c.needs })), {
    usableKeys: new Set(usable.flatMap((f) => f.field_key ?? [])), // as guideSnapshotOf reads them
    documents: documents.map((d) => ({ ...d, stored: one(d.vault_documents)?.status === "stored" })),
    accepted: confirmed,
    today,
  }));
  // a missing item the client accepted with a note (evidence:<claim id>) leaves the gaps and counts, in hand, among the confirmations
  const accepted = (c: (typeof gaps)[number]) => confirmed.has(`evidence:${c.id}`);
  const strategyHref = `${applicationHref}/strategy`;
  const pkg: PackageInput = {
    groups: [
      { key: "facts", items: [...byKey.values()] },
      {
        key: "registrations",
        items: findings.filter((f) => f.kind === "registration" && f.requirement_id !== null && approvedRules.has(f.requirement_id))
          .map((f) => ({ label: f.requirement_text, inHand: f.outcome === "met" && evidenced(f.fact_id), href: evidenceHref })),
      },
      {
        key: "attachments",
        items: attachments.filter((i) => typeof kindOf(i) === "string").map((i) => ({ label: named(i), inHand: docInHand(kindOf(i) as string), href: documentsHref })),
      },
      { key: "criteria", items: criteria.filter((c) => c.parentItemId === null).map((c) => ({ label: statements.find((i) => i.id === c.itemId)!.text, inHand: c.support === "supported", href: applicationHref })) },
      {
        key: "evidence_gaps",
        items: [
          ...gaps.filter((c) => !accepted(c)).map((c) => ({
            label: c.text,
            inHand: !open.has(c.id),
            href: c.needed_doc_kind !== null ? documentsHref : c.needed_fact_key !== null ? evidenceHref : applicationHref,
          })),
          ...Object.keys((brief?.section_notes ?? {}) as Record<string, unknown>)
            .map((section) => ({ label: `The brief's ${words(section)} section has no supported content`, inHand: false, href: applicationHref })),
        ],
      },
      {
        key: "confirmations",
        items: [
          { label: "Client confirmation of the objectives", inHand: confirmed.has("objectives"), href: strategyHref },
          { label: "Client confirmation of the budget", inHand: confirmed.has("budget"), href: strategyHref },
          ...gaps.filter(accepted).map((c) => ({ label: c.text, inHand: true, href: strategyHref })),
        ],
      },
    ],
    byHand: attachments.filter((i) => typeof kindOf(i) !== "string").map(named),
    profileApproved: approved,
  };

  // Research Confidence (spec §11.3)
  const modelClaims = claims.filter((c) => c.origin === "model").length;
  const confidence: ConfidenceInput = {
    testData,
    documentsRead: profile?.source_version_ids.length ?? 0,
    unverified: check.opportunity_status === "unverified",
    reviewApproved: reviews.length > 0,
    profileApproved: approved,
    sourcePastFreshness: versions.some((v) => {
      const doc = one(v.item);
      const checked = doc?.last_checked_at && (doc.last_check_code === "ok" || doc.last_check_code === "not_modified") ? new Date(doc.last_checked_at) : null;
      return doc !== null && isStale({ retrievedAt: new Date(v.retrieved_at), confirmedAt: checked, docType: doc.doc_type, pursued: true, scope: doc.scope }, now);
    }),
    criteriaPresent: statements.some((i) => i.part === "criterion" && (i.claim_type === "official_requirement" || (i.origin === "code" && i.text.startsWith(`${PUBLISHES_NO} scoring criteria`)))),
    awardDataPresent: awards.m > 0,
    sectionsRead: profile?.sections_read ?? 0,
    sectionsTotal: profile?.sections_total ?? 0,
    droppedShare: brief && brief.dropped + modelClaims > 0 ? brief.dropped / (brief.dropped + modelClaims) : 0,
  };

  const input = { match, package: pkg, confidence };
  const a = assess(input);
  const p = {
    eligibility_check_id: check.id, brief_id: brief?.id ?? null,
    match_points: a.match_points, match_possible: a.match_possible, match_band: a.match_band, match_hidden_reason: a.match_hidden_reason,
    package_in_hand: a.package_in_hand, package_total: a.package_total, research_confidence: a.research_confidence,
    // the "How this is calculated" panels read these (spec §11)
    components: {
      match: a.components, match_decision: a.match_decision, package_scope: a.package_scope, package_missing: packageCount(pkg).missing, by_hand: pkg.byHand,
      confidence_reasons: researchConfidence(confidence).reasons,
    },
    inputs_hash: sha256Hex(canonicalJson(input)), engine_version: a.engine_version, computed_at: now.toISOString(),
  };
  const saved = await admin.rpc("grant_assessment_save", { p_application_id: app.id, p: p as unknown as Json });
  if (saved.error) throw new Error(`Could not save the assessment (database error ${saved.error.code ?? "unknown"})`);
}
