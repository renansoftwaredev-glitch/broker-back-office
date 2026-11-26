import "server-only";
import { notFound } from "next/navigation";
import { cache } from "react";
import type { Supabase } from "@/lib/actions/common";
import { contactName } from "@/lib/contacts/phone";
import { allRows, getClient, one, row, rows } from "@/lib/data/load";
import { AI_MODELS, GRANT_RESEARCH_MAX_TOKENS } from "@/lib/ai/step";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";
import { CLASS_LABELS, GRANT_UPLOAD_TYPES, type VaultClass } from "@/lib/vault/files";
import { ASSESS_VERSION, type Assessment, type Component, type ConfidenceReason } from "./assess";
import { assessmentShown } from "./assess/run";
import { computePatterns, refreshOffered } from "./awards/patterns";
import { chunked } from "./bulk";
import { loadMonthCosts, loadResearchCosts, monthKey } from "./costs";
import type { FailedJobRow } from "./sources";
import { type DocumentRecord, type LinkCandidate, offerable, type UnscannedPolicy } from "./documents";
import { coverageRows } from "./discovery/coverage";
import { monitorAgent } from "./discovery/watch";
import { DISCLOSURE_VERSION, mayCoverServices, type PaymentBasis } from "./discovery/services";
import { citableFacts, knownFacts } from "./evidence";
import { type FactKey, type FactRow } from "./facts";
import { keyOfLabel } from "./findings";
import { type GuideSnapshot, type GuideStep, guideFor, WRITING_STAGES } from "./guide/steps";
import { isStale } from "./knowledge/licence";
import { withOpsSteps } from "./ops/guide";
import { cannotReadReason } from "./knowledge/words";
import { type AiUseRule, checkingWords, ruleNeedsChecking, saysLicenceEnded, strictest } from "./research/ai-rule";
import type { BriefSectionKey, ClaimType, ProfilePart } from "./research/claims";
import { pointText } from "./research/needs";
import * as INFER from "./research/prompts/infer";
import { worstCaseMicrocents } from "./research/reserve";
import { citableAs } from "./research/rule-quote";
import { citationHolds } from "./research/verify-quotes";
import type { GrantStage, RetentionRow } from "./retention";
import { httpsUrl, plainText, reviewedDeadlines, statusInput } from "./search";
import { closedOn, ENDED_STAGES, grantStatus, type StatusInput } from "./status";
import { BUILT, currentBriefs, openGapIds } from "./strategy-state";
import { PLATFORM_EXPORT_KIND } from "./writer/kinds";
import { writingChecks } from "./writing-check";

// Grant intelligence Task 9: the server reads of the grant customer pages, all through row-level security (private.grant_workspace_ids()):
// owners and admins read every workspace of their agency's clients, staff only the ones they are assigned to. A workspace the caller does
// not reach reads as none, so its page is the house 404.

const FACT_COLUMNS = "id, field_key, value, state, created_at, valid_until, supersedes_id";

export type WorkspaceListRow = {
  id: number;
  company: string;
  archived: boolean;
  staff: string[]; // user ids
  facts: FactRow[];
  openApplications: number; // Task 20: applications still being worked on (the Grant customers column, Task 23b)
};

// Task 20: an application is no longer open once submitted, decided by the funder or withdrawn (as private.grant_stage_open)
const CLOSED_STAGES = new Set<string>(ENDED_STAGES);

// The client's workspaces the caller reaches, active first, then by company name; each with its staff and its facts (for completeness).
export async function loadWorkspaces(supabase: Supabase, clientId: number): Promise<WorkspaceListRow[]> {
  const found = await allRows(
    (from, to) =>
      supabase
        .from("grant_workspaces")
        .select(`id, status, companies(name), grant_workspace_staff(user_id), grant_facts(${FACT_COLUMNS}), grant_applications!grant_applications_client_id_workspace_id_fkey(stage)`)
        .eq("client_id", clientId)
        .order("id")
        .range(from, to),
    "load the grant customers",
  );
  return found
    .map((w) => ({
      id: w.id,
      company: one(w.companies)?.name ?? "",
      archived: w.status === "archived",
      staff: w.grant_workspace_staff.map((s) => s.user_id),
      facts: w.grant_facts as FactRow[], // the field_key check list is the catalogue's keys (facts.test.ts); buildProfile checks each value
      openApplications: w.grant_applications.filter((a) => !CLOSED_STAGES.has(a.stage)).length,
    }))
    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.company.localeCompare(b.company, "en"));
}

export type Workspace = {
  id: number;
  clientId: number;
  companyId: number;
  company: string;
  archived: boolean;
  archivedAt: string | null;
  createdAt: string;
  staff: string[];
  // the primary contact, and whether it still works at the company (a contact can move to another company; the overview flags it)
  contact: { id: number; name: string; atCompany: boolean } | null;
};

// One workspace, or null when the caller does not reach it.
export async function loadWorkspace(supabase: Supabase, workspaceId: number): Promise<Workspace | null> {
  const found = row(
    await supabase
      .from("grant_workspaces")
      .select("id, client_id, company_id, status, archived_at, created_at, companies(name), contacts(id, first_name, last_name, email, phone, company_id), grant_workspace_staff(user_id)")
      .eq("id", workspaceId)
      .maybeSingle(),
    "load the grant workspace",
  );
  if (!found) return null;
  const c = one(found.contacts);
  return {
    id: found.id,
    clientId: found.client_id,
    companyId: found.company_id,
    company: one(found.companies)?.name ?? "",
    archived: found.status === "archived",
    archivedAt: found.archived_at,
    createdAt: found.created_at,
    staff: found.grant_workspace_staff.map((s) => s.user_id),
    contact: c ? { id: c.id, name: contactName(c), atCompany: c.company_id === found.company_id } : null,
  };
}

// The layout and the page of one render share the read.
export const getWorkspace = cache(async (workspaceId: number) => loadWorkspace(await createServerSupabase(), workspaceId));

export type FactRecord = FactRow & {
  claim: string;
  source: "staff_entry" | "document" | "client_statement";
  document_id: number | null;
  location: string | null;
  quote: string | null;
  extraction_confidence: number | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  confirm_note: string | null;
  rejected_by: string | null;
  rejected_at: string | null;
  reject_note: string | null;
  created_by: string | null;
};
const RECORD_COLUMNS = `${FACT_COLUMNS}, claim, source, document_id, location, quote, extraction_confidence, confirmed_by, confirmed_at, confirm_note, rejected_by, rejected_at, reject_note, created_by`;

// Task 10: every fact of the workspace with its source and who confirmed or rejected it, oldest first, and the file names of the vault
// documents they cite (metadata only, which every member reaching the client reads).
export async function loadFactRecords(supabase: Supabase, workspaceId: number): Promise<{ facts: FactRecord[]; documents: Map<number, string> }> {
  const facts = (await allRows(
    // T23-e: a staff judgement (no key, a value) is the application page's, not the library's
    (from, to) => supabase.from("grant_facts").select(RECORD_COLUMNS).eq("workspace_id", workspaceId).or("field_key.not.is.null,value.is.null").order("id").range(from, to),
    "load the grant facts",
  )) as FactRecord[];
  const ids = [...new Set(facts.flatMap((f) => (f.document_id === null ? [] : [f.document_id])))];
  // fix wave C: 200 ids a request, so the address stays short however many documents the facts cite
  const found = (await Promise.all(chunked(ids).map((part) => supabase.from("vault_documents").select("id, file_name").in("id", part).then((r) => rows(r, "load the documents the facts cite"))))).flat();
  return { facts, documents: new Map(found.map((d) => [d.id, d.file_name])) };
}

// Task 23b (spec §10): the workspace overview's count of its applications, open ones (as CLOSED_STAGES) and all, through row-level security.
export async function countApplications(supabase: Supabase, workspaceId: number): Promise<{ open: number; all: number }> {
  const count = (query: PromiseLike<{ count: number | null; error: { code?: string } | null }>) =>
    Promise.resolve(query).then(({ count: n, error }) => {
      if (error) throw new Error(`Could not count the grant applications (database error ${error.code ?? "unknown"})`);
      return n ?? 0;
    });
  const base = () => supabase.from("grant_applications").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId);
  const [open, all] = await Promise.all([count(base().not("stage", "in", `(${ENDED_STAGES.join(",")})`)), count(base())]);
  return { open, all };
}

// Every fact of the workspace, oldest first (paged past the API's row cap).
export async function loadFacts(supabase: Supabase, workspaceId: number): Promise<FactRow[]> {
  const facts = await allRows(
    (from, to) => supabase.from("grant_facts").select(FACT_COLUMNS).eq("workspace_id", workspaceId).order("id").range(from, to),
    "load the grant facts",
  );
  return facts as FactRow[];
}

// ---------------------------------------------------------------- Task 11: the Documents tab

// The workspace's linked documents, oldest first: the link, its vault row's name and status, and how many facts were read from it. A client package that
// is a version goes by its version's name, as its approval and its download do (Phase 5 bridge B4, fix round 1, S M-4).
export async function loadDocuments(supabase: Supabase, workspaceId: number): Promise<DocumentRecord[]> {
  const [links, facts, consents, runs] = await Promise.all([
    allRows(
      (from, to) =>
        supabase
          .from("grant_documents")
          .select("id, vault_document_id, kind, text_status, scan_status, unscanned_ack_at, pages, created_at, retried_at, vault_documents(file_name, status), grant_application_versions(file_name, source)")
          .eq("workspace_id", workspaceId)
          .order("id")
          .range(from, to),
      "load the grant documents",
    ),
    allRows(
      (from, to) =>
        supabase.from("grant_facts").select("id, document_id").eq("workspace_id", workspaceId).eq("source", "document").order("id").range(from, to),
      "load the facts read from the documents",
    ),
    // Task 39 (spec §4.8): the client's permissions not revoked, oldest first, so each document keeps its newest
    allRows(
      (from, to) =>
        supabase.from("grant_document_consents").select("id, document_id, scope, application_id, signer_name, signer_role, signed_on")
          .eq("workspace_id", workspaceId).is("revoked_at", null).order("id").range(from, to),
      "load the documents' permissions",
    ),
    // FR-5 fix round 1 (F-6): each document's reading runs, oldest first, so the map below keeps its newest
    allRows(
      (from, to) => supabase.from("grant_ai_runs").select("document_id, error_code, created_at").eq("workspace_id", workspaceId).order("id").range(from, to),
      "load the documents' reading runs",
    ),
  ]);
  const lastRun = new Map(runs.map((r) => [r.document_id, r]));
  const counts = new Map<number, number>();
  for (const f of facts) if (f.document_id !== null) counts.set(f.document_id, (counts.get(f.document_id) ?? 0) + 1);
  const consentOf = new Map(consents.map(({ document_id, ...c }) => [document_id, c as DocumentRecord["consent"]])); // scope: the table's check list
  return links.map(({ retried_at, grant_application_versions: versions, ...g }) => {
    const doc = one(g.vault_documents);
    // only a run since staff last chose Try again says why the reading stands as it does
    const run = lastRun.get(g.vault_document_id);
    const current = run && (retried_at === null || Date.parse(run.created_at) > Date.parse(retried_at));
    return {
      ...(g as Omit<DocumentRecord, "file_name" | "vault_status" | "facts" | "consent" | "last_code">), // text_status and scan_status: the table's own check lists
      file_name: versions.find((v) => v.source === PLATFORM_EXPORT_KIND)?.file_name ?? doc?.file_name ?? "",
      vault_status: doc?.status ?? "disposed",
      facts: counts.get(g.vault_document_id) ?? 0,
      consent: consentOf.get(g.id) ?? null,
      last_code: current ? run.error_code : null,
    };
  });
}

// A workspace's applications, each by its grant's title, for a document permission that covers one (Task 39, ruling T39-b).
export async function loadApplicationTitles(supabase: Supabase, workspaceId: number): Promise<{ id: number; label: string }[]> {
  const apps = await allRows(
    (from, to) => supabase.from("grant_applications").select("id, grant_opportunities(title)").eq("workspace_id", workspaceId).order("id").range(from, to),
    "load the grant applications",
  );
  return apps.map((a) => ({ id: a.id, label: one(a.grant_opportunities)?.title ?? "A grant application" }));
}

// The agency's rule for files not scanned for malware (no row: ask). Every member reads it.
export async function loadUnscannedPolicy(supabase: Supabase, agencyId: number): Promise<UnscannedPolicy> {
  const found = row(await supabase.from("grant_settings").select("unscanned_policy").eq("agency_id", agencyId).maybeSingle(), "load the rule for unscanned files");
  return (found?.unscanned_policy as UnscannedPolicy | undefined) ?? "ask";
}

export type LinkableDocument = { id: number; label: string };

// "Use an existing document" (spec §9.3, ruling T11-h): the vault documents of the workspace's client the caller reaches that
// grant_document_link would take (linkRefusal: every company they name, their own, their contact's and their deal's, is the workspace's;
// never disposed; never a class that is not grant evidence), stored, a PDF or a DOCX, not linked to this workspace yet. None without the
// vault power, which the database needs for an existing document (ruling T2-a). Newest first, each with its file, class and contact.
export async function linkableDocuments(supabase: Supabase, workspaceId: number): Promise<LinkableDocument[]> {
  const workspace = row(await supabase.from("grant_workspaces").select("client_id, company_id").eq("id", workspaceId).maybeSingle(), "load the grant workspace");
  if (!workspace) return [];
  const [powers] = rows(await supabase.rpc("client_powers", { p_client_id: workspace.client_id }), "load your access to the client");
  if (!powers?.vault) return [];
  const [docs, links] = await Promise.all([
    allRows(
      (from, to) =>
        supabase
          .from("vault_documents")
          .select("id, class, status, mime, company_id, file_name, contacts(company_id, first_name, last_name, email, phone), opportunities(company_id)")
          .eq("client_id", workspace.client_id)
          .eq("status", "stored")
          .in("mime", Object.keys(GRANT_UPLOAD_TYPES))
          .order("id", { ascending: false })
          .range(from, to),
      "load the vault's documents",
    ),
    allRows(
      (from, to) => supabase.from("grant_documents").select("id, vault_document_id").eq("workspace_id", workspaceId).order("id").range(from, to),
      "load the grant documents",
    ),
  ]);
  const linked = new Set(links.map((g) => g.vault_document_id));
  return docs.flatMap((d) => {
    const contact = one(d.contacts);
    const candidate: LinkCandidate = { ...d, contact_company: contact?.company_id ?? null, deal_company: one(d.opportunities)?.company_id ?? null };
    if (!offerable(candidate, workspace.company_id, linked)) return [];
    const parts = [d.file_name, CLASS_LABELS[d.class as VaultClass] ?? "Document", contact ? contactName(contact) : null];
    return [{ id: d.id, label: parts.filter(Boolean).join(" · ") }];
  });
}

// ---------------------------------------------------------------- Task 12: retention

export type RetentionPolicy = {
  id: number;
  name: string;
  basis: string;
  citation: string | null;
  citation_url: string | null;
  period_months: number;
  starts_on_event: string;
  applies_to: string;
  applies_kind: string | null;
  applies_stage: string | null; // Task 20: applies_to 'stage', the stage an application of the workspace reached
  active: boolean;
  approved_at: string | null;
};
// application_id: one application's own assignment (Task 20); null: the workspace's
export type RetentionAssignment = { id: number; workspace_id: number; application_id: number | null; vault_document_id: number | null; policy_id: number; event_date: string | null };
export type RetentionWorkspace = { id: number; company: string; archived: boolean };

// Every protected grant document of the client with its keep-until and its reasons, as grant_retention_documents says (owners and admins
// only: it refuses anyone else with GR004, which throws here). A client package that is a version goes by its version's name (S M-4, as loadDocuments).
export async function loadRetentionDocuments(supabase: Supabase, clientId: number): Promise<RetentionRow[]> {
  const found = await allRows(
    (from, to) => supabase.rpc("grant_retention_documents", { p_client_id: clientId }).order("vault_document_id").range(from, to),
    "load the grant documents' retention",
  );
  if (!found.some((d) => d.kind === PLATFORM_EXPORT_KIND)) return found;
  const versions = await allRows(
    (from, to) => supabase.from("grant_application_versions").select("id, grant_document_id, file_name").eq("client_id", clientId).eq("source", PLATFORM_EXPORT_KIND)
      .order("id").range(from, to),
    "load the released packages' names",
  );
  const names = new Map(versions.map((v) => [v.grant_document_id, v.file_name]));
  return found.map((d) => ({ ...d, file_name: names.get(d.vault_document_id) ?? d.file_name }));
}

// "Due for disposal" (spec §4.3.2; ruling T12-d; the Review page, Task 22): exactly the documents grant_dispose_confirm would dispose of,
// by the database's own rule (`due`: stored, no legal hold, not in use, a keep-until before today).
export async function loadDueForDisposal(supabase: Supabase, clientId: number): Promise<RetentionRow[]> {
  return (await loadRetentionDocuments(supabase, clientId)).filter((d) => d.due);
}

// The Retention page (spec §10): the agency's rule library, which rules apply to which of the client's workspaces, applications and
// documents, the workspaces, the grant titles of the applications that have a rule of their own (Task 23b, M-7), and each document's
// keep-until.
export async function loadRetention(supabase: Supabase, clientId: number, agencyId: number) {
  const [policies, assignments, workspaces, documents, applications] = await Promise.all([
    allRows(
      (from, to) =>
        supabase
          .from("grant_retention_policies")
          .select("id, name, basis, citation, citation_url, period_months, starts_on_event, applies_to, applies_kind, applies_stage, active, approved_at")
          .eq("owner_agency_id", agencyId)
          .order("name")
          .order("id")
          .range(from, to),
      "load the retention rules",
    ),
    allRows(
      (from, to) =>
        supabase.from("grant_retention_assignments").select("id, workspace_id, application_id, vault_document_id, policy_id, event_date").eq("client_id", clientId).order("id").range(from, to),
      "load where the retention rules apply",
    ),
    allRows(
      (from, to) => supabase.from("grant_workspaces").select("id, status, companies(name)").eq("client_id", clientId).order("id").range(from, to),
      "load the grant customers",
    ),
    loadRetentionDocuments(supabase, clientId),
    // the applications with a rule of their own, by their grant's title (one id per assignment at most)
    allRows(
      (from, to) =>
        supabase.from("grant_applications").select("id, grant_opportunities(title), grant_retention_assignments!inner(id)").eq("client_id", clientId).order("id").range(from, to),
      "load the applications with their own retention rules",
    ),
  ]);
  return {
    applications: new Map(applications.map((a) => [a.id, one(a.grant_opportunities)?.title ?? "A grant application"])),
    policies: policies as RetentionPolicy[],
    assignments: assignments as RetentionAssignment[],
    workspaces: workspaces
      .map((w): RetentionWorkspace => ({ id: w.id, company: one(w.companies)?.name ?? "", archived: w.status === "archived" }))
      .sort((a, b) => Number(a.archived) - Number(b.archived) || a.company.localeCompare(b.company, "en")),
    documents,
  };
}

// ---------------------------------------------------------------- Task 21: a grant's page

const GRANT_COLUMNS =
  "id, source_key, owner_agency_id, review_note, reviewed_at, record_type, data_origin, opportunity_number, title, funder_name, official_url, additional_info_url, instruments, is_grant, source_status, open_date, close_date, close_date_text, rolling, archive_date, close_at, close_tz, close_time_basis, award_floor_cents, award_ceiling_cents, total_funding_cents, expected_awards, cost_sharing, applicant_codes, eligibility_text, locations, assistance_listings, description, attachments, content_hash, retrieved_at, detail_retrieved_at, last_verified_at, review_state, recheck_due";

// One grant record as its page shows it (spec §10), or null when the caller does not read it (row-level security: public records for any
// agency member, an agency's own records for its members) or it is another agency's: then the page is the house 404. With its rules (not
// rejected ones; the public ones and this agency's), its changes newest first (the close date before and after, never the whole record),
// the agency's requirement review of its current version, the client's applications on it the caller reaches (private.grant_workspace_ids)
// and, for a SAM.gov listing, the opportunities that share its Assistance Listing numbers.
export async function loadGrant(supabase: Supabase, opportunityId: number, { agencyId, clientId }: { agencyId: number; clientId: number }) {
  const mine = `owner_agency_id.is.null,owner_agency_id.eq.${agencyId}`;
  const record = row(await supabase.from("grant_opportunities").select(GRANT_COLUMNS).eq("id", opportunityId).or(mine).maybeSingle(), "load the grant");
  if (!record) return null;
  const [requirements, changes, review, applications, related, details] = await Promise.all([
    allRows(
      (from, to) =>
        supabase.from("grant_requirements").select("id, kind, requirement_text, citation_url, citation_section, severity, origin, review_state, approved_hash")
          .eq("opportunity_id", record.id).neq("review_state", "rejected").or(mine).order("id").range(from, to),
      "load the grant's requirements",
    ),
    supabase.from("grant_opportunity_changes").select("id, detected_at, fields, before_close:before->>close_date, after_close:after->>close_date")
      .eq("opportunity_id", record.id).order("detected_at", { ascending: false }).order("id", { ascending: false }).limit(50)
      .then((r) => rows(r, "load the grant's changes")),
    supabase.from("grant_requirement_reviews").select("id, outcome, reviewed_at, approved_at, deadline_at, deadline_tz, deadline_citation")
      .eq("opportunity_id", record.id).eq("owner_agency_id", agencyId).eq("content_hash", record.content_hash).maybeSingle()
      .then((r) => row(r, "load the grant's requirement review")),
    allRows(
      (from, to) =>
        supabase.from("grant_applications").select("id, workspace_id, stage, eligibility_decision").eq("opportunity_id", record.id).eq("client_id", clientId).order("id").range(from, to),
      "load the customers checked",
    ),
    record.record_type === "program" && record.assistance_listings.length > 0
      ? supabase.from("grant_opportunities").select("id, title").eq("record_type", "opportunity").overlaps("assistance_listings", record.assistance_listings).or(mine)
          .order("id", { ascending: false }).limit(20).then((r) => rows(r, "load the listing's opportunities"))
      : [],
    // Task 45 (ruling T45-b): whether the date may be a letter-of-intent deadline
    supabase.from("grant_program_details").select("deadline_kind").eq("opportunity_id", record.id).maybeSingle().then((r) => row(r, "load the grant's program details")),
  ]);
  return { record, requirements, changes, review, applications, related, deadlineKind: details?.deadline_kind ?? null };
}

// The client's workspaces the caller reaches (row-level security, as loadWorkspaces), each with its company, active first, then by name:
// "Check eligibility for" and the Customers checked list on a grant's page (R1).
export async function loadWorkspaceNames(supabase: Supabase, clientId: number): Promise<RetentionWorkspace[]> {
  const found = await allRows(
    (from, to) => supabase.from("grant_workspaces").select("id, status, companies(name)").eq("client_id", clientId).order("id").range(from, to),
    "load the grant customers",
  );
  return found
    .map((w): RetentionWorkspace => ({ id: w.id, company: one(w.companies)?.name ?? "", archived: w.status === "archived" }))
    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.company.localeCompare(b.company, "en"));
}

// Fix round 1 (review 1, M-1): the judgements waiting for an owner or admin, of the client or of one workspace, oldest first, each with the
// application and rule its link goes to (grant_judgements_waiting: through the caller's reach, so staff read their own workspaces' only).
export type WaitingJudgement = { fact_id: number; workspace_id: number; application_id: number; requirement_id: number; requirement_text: string; title: string; claim: string; created_by: string | null; created_at: string };
export async function loadJudgementsWaiting(supabase: Supabase, clientId: number, workspaceId?: number): Promise<WaitingJudgement[]> {
  return allRows(
    (from, to) => supabase.rpc("grant_judgements_waiting", { p_client_id: clientId, ...(workspaceId === undefined ? {} : { p_workspace_id: workspaceId }) }).range(from, to),
    "load the judgements waiting for an owner or admin",
  );
}

// ---------------------------------------------------------------- Task 22: the requirement review and the Review page

// A rule the agency's owners and admins decide: one staff wrote, or one drafted from approved funder research (origin document_extract, Task
// 25), which carries its statement's document title and page (Task 26b) and, after a newer approval, the note "The funder research changed".
export type AgencyRule = {
  id: number; kind: string; rule: unknown; requirement_text: string; citation_url: string; citation_section: string | null; severity: string;
  origin: string; review_state: string; review_note: string | null; approved_hash: string | null; drafted: { title: string | null; page: number | null } | null;
};
const AGENCY_RULE_ORIGINS = ["staff", "document_extract"];
const STATEMENT =
  "statement:grant_profile_items!grant_requirements_profile_item_id_fkey(page, section:grant_knowledge_sections!grant_profile_items_section_id_fkey(item:grant_knowledge_items!grant_knowledge_sections_item_id_fkey(title)))";
const AGENCY_RULE_COLUMNS = `id, kind, rule, requirement_text, citation_url, citation_section, severity, origin, review_state, review_note, approved_hash, ${STATEMENT}` as const;
type Statement = { page: number | null; section: { item: { title: string } | { title: string }[] | null } | { item: { title: string } | { title: string }[] | null }[] | null };
// a rule row as AGENCY_RULE_COLUMNS reads it, with a drafted rule's document title and page
const agencyRule = <Q extends Omit<AgencyRule, "drafted"> & { statement: Statement | Statement[] | null }>({ statement, ...q }: Q) => {
  const s = one(statement);
  return { ...q, drafted: q.origin === "document_extract" ? { title: one(one(s?.section)?.item)?.title ?? null, page: s?.page ?? null } : null };
};

// A grant's requirement review page (spec §9.8): the grant as its page reads it, every staff and drafted rule of the agency on it (rejected
// ones too, with the note their author reads: ruling T22-a), and the agency's review of its current version in full. Null as loadGrant.
export async function loadRequirementReview(supabase: Supabase, opportunityId: number, scope: { agencyId: number; clientId: number }) {
  const grant = await loadGrant(supabase, opportunityId, scope);
  if (!grant) return null;
  const [rules, review] = await Promise.all([
    allRows(
      (from, to) =>
        supabase.from("grant_requirements").select(AGENCY_RULE_COLUMNS).eq("opportunity_id", grant.record.id).eq("owner_agency_id", scope.agencyId)
          .in("origin", AGENCY_RULE_ORIGINS).order("id").range(from, to),
      "load the grant's staff and drafted rules",
    ),
    supabase.from("grant_requirement_reviews")
      .select("id, sources_read, missing_sources, no_requirement, outcome, outcome_note, deadline_at, deadline_tz, deadline_citation, reviewed_at, approved_at")
      .eq("opportunity_id", grant.record.id).eq("owner_agency_id", scope.agencyId).eq("content_hash", grant.record.content_hash).maybeSingle()
      .then((r) => row(r, "load the grant's requirement review")),
  ]);
  return { ...grant, rules: rules.map(agencyRule), fullReview: review };
}

// The Review page (spec §10; rulings T12-d, T13-l): what waits for the agency's owners and admins, as grant_review_counts counts it: staff-
// entered grants waiting for review, staff and drafted rules waiting for a decision (pending, or approved for an older version of their grant), the
// requirement reviews of a grant's current version waiting for approval (neither of a rejected staff grant), staff-entered grants past their re-check, and the client's
// documents due for disposal (loadDueForDisposal exactly), and the staff judgements waiting for confirmation (fix round 1, M-1); Task 38:
// the strategy briefs waiting for approval and the documents waiting for their licence check. Task 43b (ruling T43b-b): the programs waiting
// for review (a staff grant with program details, apart from the grants entered by hand), the approved programs whose page was flagged (apart
// from the re-checks) and the program leads new or in review, so each item is listed once, as counted.
export async function loadReviewQueue(supabase: Supabase, agencyId: number, clientId: number, now = new Date()) {
  const [pending, due, rules, reviews, disposals, judgements, research, briefs, knowledge, flagged, leads] = await Promise.all([
    allRows(
      (from, to) =>
        // Task 48a (M-3): a waiting program's flag, if its page changed, so Review says so beside the decision
        supabase.from("grant_opportunities").select("id, title, funder_name, official_url, source_status, created_at, grant_program_details(opportunity_id, flagged_at, flags, page_status_words)").eq("owner_agency_id", agencyId)
          .eq("review_state", "pending").order("id").range(from, to),
      "load the grants waiting for review",
    ),
    allRows(
      (from, to) =>
        supabase.from("grant_opportunities").select("id, title, funder_name, official_url, source_status, recheck_due, grant_program_details(flagged_at, retired_at)").eq("owner_agency_id", agencyId)
          .eq("review_state", "approved").lte("recheck_due", now.toISOString()).order("recheck_due").order("id").range(from, to),
      "load the grants due for a re-check",
    ),
    // shortcut: approved rules are read to find those approved for an older version; past a few thousand, compare the versions in SQL
    allRows(
      (from, to) =>
        supabase.from("grant_requirements").select(`${AGENCY_RULE_COLUMNS}, opportunity_id, grant_opportunities(title, content_hash, review_state, data_origin)`).eq("owner_agency_id", agencyId)
          .in("origin", AGENCY_RULE_ORIGINS).in("review_state", ["pending", "approved"]).order("id").range(from, to),
      "load the rules waiting for a decision",
    ),
    allRows(
      (from, to) =>
        supabase.from("grant_requirement_reviews")
          .select("id, opportunity_id, content_hash, sources_read, missing_sources, eligibility_text_resolved, outcome, outcome_note, reviewed_at, grant_opportunities(title, content_hash, review_state, official_url, additional_info_url, attachments, data_origin)")
          .eq("owner_agency_id", agencyId).is("approved_at", null).order("id").range(from, to),
      "load the requirement reviews waiting for approval",
    ),
    loadDueForDisposal(supabase, clientId),
    loadJudgementsWaiting(supabase, clientId),
    loadResearchWaiting(supabase, agencyId),
    loadBriefsWaiting(supabase, agencyId),
    loadKnowledgeWaiting(supabase, agencyId),
    loadFlaggedPrograms(supabase, agencyId),
    allRows(
      (from, to) =>
        supabase.from("grant_program_candidates").select("id, title, funder_name, lead_url, official_url, created_at").eq("owner_agency_id", agencyId)
          .in("status", ["new", "in_review"]).order("id").range(from, to),
      "load the program leads",
    ),
  ]);
  const isProgram = (g: (typeof pending)[number]) => one(g.grant_program_details) !== null;
  const openFlag = (g: (typeof due)[number]) => {
    const d = one(g.grant_program_details);
    return d !== null && d.flagged_at !== null && d.retired_at === null;
  };
  // Task 25 fix round 1 (I-6, F4): whether each waiting judgement's grant is test data, read through its application (row-level security)
  // the waiting judgements' applications, 200 ids a request (fix wave C)
  const ids = [...new Set(judgements.map((j) => j.application_id))];
  const origins = (await Promise.all(chunked(ids).map((part) =>
    supabase.from("grant_applications").select("id, grant_opportunities(data_origin)").in("id", part).then((r) => rows(r, "load the judgements' grants"))))).flat();
  const origin = new Map(origins.map((a) => [a.id, one(a.grant_opportunities)?.data_origin]));
  // Task 44 (task-44-carries.md carry 10): each program's latest check, so the approver sees what staff recorded beside Approve
  const checks = await latestChecks(supabase, pending.filter(isProgram).map((g) => g.id));
  return {
    grants: pending.filter((g) => !isProgram(g)),
    programs: pending.filter(isProgram).map((g) => {
      const d = one(g.grant_program_details);
      return { ...g, check: checks.get(g.id) ?? null, flag: d?.flagged_at ? { at: d.flagged_at, flags: d.flags, pageSays: d.page_status_words } : null };
    }),
    rechecks: due.filter((g) => !openFlag(g)),
    flagged,
    leads,
    judgements: judgements.map((j) => ({ ...j, testData: origin.get(j.application_id) !== "live" })), // an origin not read is test data (Minor 1, F4)
    rules: rules.flatMap((q) => {
      const grant = one(q.grant_opportunities);
      // a rejected staff grant's rules wait for nothing (fix round 1, Minor 8)
      return grant && grant.review_state !== "rejected" && (q.review_state === "pending" || q.approved_hash !== grant.content_hash) ? [{ ...agencyRule(q), title: grant.title, data_origin: grant.data_origin }] : [];
    }),
    reviews: reviews.flatMap((r) => {
      const grant = one(r.grant_opportunities);
      return grant && grant.review_state !== "rejected" && grant.content_hash === r.content_hash ? [{ ...r, grant }] : [];
    }),
    disposals,
    research,
    briefs,
    knowledge,
  };
}

// ---------------------------------------------------------------- Task 44: Programs to verify (spec §12.2 to §12.4, §15.7)

// The agency's approved programs whose official page was flagged as changed and that are not retired, oldest flag first, each with its grant:
// programs_flagged's set (grant_review_counts) and the flagged part of grant_program_queue_count, so the Review page and the queue list the same.
async function loadFlaggedPrograms(supabase: Supabase, agencyId: number) {
  const found = await allRows(
    (from, to) =>
      supabase.from("grant_program_details").select("opportunity_id, flagged_at, flags, page_status_words, grant_opportunities!inner(title, data_origin, review_state)")
        .eq("owner_agency_id", agencyId).not("flagged_at", "is", null).is("retired_at", null).eq("grant_opportunities.review_state", "approved")
        .order("flagged_at").order("opportunity_id").range(from, to),
    "load the flagged programs",
  );
  return found.map((d) => ({ ...d, grant: one(d.grant_opportunities)! }));
}

export type ProgramCheck = {
  opportunity_id: number | null; status_set: string; evidence: unknown; for_profit_quote: string | null; contact_note: string | null; verified_by: string; verified_at: string;
};
const PROGRAM_CHECK_COLUMNS = "id, opportunity_id, status_set, evidence, for_profit_quote, contact_note, verified_by, verified_at";

// The latest check of each program (newest verified_at, then id, as private.grant_program_evidence reads it), 200 ids a request
async function latestChecks(supabase: Supabase, ids: number[]): Promise<Map<number, ProgramCheck>> {
  const found = (await Promise.all(chunked(ids).map((part) =>
    supabase.from("grant_program_verifications").select(PROGRAM_CHECK_COLUMNS).in("opportunity_id", part)
      .order("verified_at", { ascending: false }).order("id", { ascending: false }).then((r) => rows(r, "load the programs' checks"))))).flat();
  const latest = new Map<number, ProgramCheck>();
  for (const c of found) if (c.opportunity_id !== null && !latest.has(c.opportunity_id)) latest.set(c.opportunity_id, c);
  return latest;
}

/** A check's evidence as stored ({ url, quote, seen_at }): each page with an https address. */
export function evidencePages(evidence: unknown): { url: string; quote: string | null; seenAt: string | null }[] {
  return (Array.isArray(evidence) ? evidence : []).flatMap((e) => {
    const page = (e !== null && typeof e === "object" ? e : {}) as Record<string, unknown>;
    const url = httpsUrl(page.url);
    return url ? [{ url, quote: typeof page.quote === "string" ? page.quote : null, seenAt: typeof page.seen_at === "string" ? page.seen_at : null }] : [];
  });
}

const LEAD_COLUMNS = "id, title, funder_name, jurisdiction, coverage, lead_url, lead_source, official_url, status, opportunity_id, tries, last_tried_at, note, created_at";

// The queue (spec §16.1 Programs to verify): the agency's leads new or in review and its flagged programs, as grant_program_queue_count counts
// them, oldest first; and the leads tried without an answer (unverifiable, under three tries), which wait for their next try and are not counted.
export async function loadProgramQueue(supabase: Supabase, clientId: number) {
  const { agency_id } = await getClient(clientId);
  const [leads, flagged] = await Promise.all([
    allRows(
      (from, to) => supabase.from("grant_program_candidates").select(LEAD_COLUMNS).eq("owner_agency_id", agency_id).in("status", ["new", "in_review", "unverifiable"])
        .order("created_at").order("id").range(from, to),
      "load the program leads",
    ),
    loadFlaggedPrograms(supabase, agency_id),
  ]);
  return { leads: leads.filter((l) => l.status !== "unverifiable"), tried: leads.filter((l) => l.status === "unverifiable"), flagged };
}

/** One lead of the client's agency, or null (another agency's, or none). */
export async function loadCandidate(supabase: Supabase, clientId: number, candidateId: number) {
  const { agency_id } = await getClient(clientId);
  return row(await supabase.from("grant_program_candidates").select(LEAD_COLUMNS).eq("id", candidateId).eq("owner_agency_id", agency_id).maybeSingle(), "load the program lead");
}

const PROGRAM_COLUMNS =
  "id, source_key, record_type, data_origin, title, funder_name, official_url, source_status, open_date, close_date, close_at, close_tz, close_time_basis, rolling, archive_date, award_floor_cents, award_ceiling_cents, last_verified_at, review_state, review_note, reviewed_at, recheck_due, retrieved_at";
const DETAIL_COLUMNS =
  "coverage, eligible_expense_types, excluded_expense_types, expense_quote, excluded_quote, payment_basis, funds_limited, funds_quote, window_type, deadline_kind, reapply_limit, approved_provider_required, provider_list_url, quotes_required, retired_at, retired_reason, flagged_at, flags";

/** A staff grant of the client's agency as its verification screen shows it: the grant, its details, its latest check and its lead; or null. */
export async function loadProgram(supabase: Supabase, clientId: number, opportunityId: number) {
  const { agency_id } = await getClient(clientId);
  const grant = row(
    await supabase.from("grant_opportunities").select(PROGRAM_COLUMNS).eq("id", opportunityId).eq("owner_agency_id", agency_id).eq("source_key", "staff").maybeSingle(),
    "load the program",
  );
  if (!grant) return null;
  const [details, checks, lead] = await Promise.all([
    supabase.from("grant_program_details").select(DETAIL_COLUMNS).eq("opportunity_id", grant.id).maybeSingle().then((r) => row(r, "load the program's details")),
    latestChecks(supabase, [grant.id]),
    supabase.from("grant_program_candidates").select(LEAD_COLUMNS).eq("opportunity_id", grant.id).order("id").limit(1).maybeSingle().then((r) => row(r, "load the program's lead")),
  ]);
  return { grant, details, check: checks.get(grant.id) ?? null, lead };
}

type Program = NonNullable<Awaited<ReturnType<typeof loadProgram>>>;
const dollars = (cents: number | null) => (cents === null ? "" : String(cents / 100));
/** What the verification screen's fields start with: the program's stored grant and details, or for a lead its official page and kind only. */
export function programValues(grant: Program["grant"] | null, d: Program["details"] | null, lead: { official_url: string | null; coverage: string | null } | null) {
  return {
    official_url: grant?.official_url ?? lead?.official_url ?? "", open_date: grant?.open_date ?? "", close_date: grant?.close_date ?? "", rolling: grant?.rolling ?? false,
    award_floor: dollars(grant?.award_floor_cents ?? null), award_ceiling: dollars(grant?.award_ceiling_cents ?? null), payment_basis: d?.payment_basis ?? "not_stated",
    window_type: d?.window_type ?? "not_stated", deadline_kind: d?.deadline_kind ?? "not_stated", reapply_limit: d?.reapply_limit?.toString() ?? "",
    approved_provider_required: d?.approved_provider_required ?? "not_stated", provider_list_url: d?.provider_list_url ?? "", quotes_required: d?.quotes_required?.toString() ?? "",
    funds_limited: d?.funds_limited ?? false, funds_quote: d?.funds_quote ?? "", eligible_expense_types: d?.eligible_expense_types ?? [], expense_quote: d?.expense_quote ?? "",
    excluded_expense_types: d?.excluded_expense_types ?? [], excluded_quote: d?.excluded_quote ?? "", coverage: d?.coverage ?? lead?.coverage ?? "",
  };
}

// ---------------------------------------------------------------- Task 46: coverage (spec §12.5; task-46-carries.md)

// The day a staff program's official page was last seen (carry 2: the check's seen_at, not the approval day): its latest check's pages with a
// sentence, the earliest of them, as private.grant_program_evidence reads it.
function seenOf(check: ProgramCheck | undefined): string | null {
  const days = check ? evidencePages(check.evidence).flatMap((p) => (p.quote?.trim() && p.seenAt ? [p.seenAt] : [])) : [];
  return days.length === 0 ? null : days.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b));
}

// Whether a program's listed applicant codes admit a type (coverage.ts's forProfit and nonprofit): null when none are listed or the eligibility
// text decides (25, 99). Fix round 1 (M-1): a program open only to governments admits neither.
function admits(codes: readonly string[] | null, type: readonly string[]): boolean | null {
  return !codes || codes.length === 0 || codes.some((c) => c === "25" || c === "99") ? null : codes.some((c) => type.includes(c));
}

const COVERAGE_GRANT_COLUMNS =
  "id, content_hash, source_key, record_type, data_origin, source_status, close_date, close_at, close_tz, close_time_basis, rolling, archive_date, last_verified_at, review_state, recheck_due, locations, applicant_codes";
const COVERAGE_DETAIL_COLUMNS = `opportunity_id, coverage, eligible_expense_types, grant_opportunities!inner(${COVERAGE_GRANT_COLUMNS})` as const;

/**
 * The coverage report (spec §12.5), computed on each view (carry 6). States: `only` (the Find page's customer's state), else the agency's
 * coverage_states, else (ruling T46-b, spec §22 Q4) the confirmed states of the grant customers the viewer reads (`fromCustomers`; T46-c). Sources: grant_coverage_sources,
 * counts only (carry 4). Programs: the grants with program details the agency reads (public records and its own; a private program of another
 * agency never, T43a-b) in those states, by their record's locations or their lead's state (fix round 1, M-6: nothing else is loaded), apart from
 * rejected staff records; each with grantStatus's status as the Finder reads it, with the agency's approved deadline (M-5), the underlying one for
 * test data (which has its own row), and the day it was last seen at its official source (a staff program's check, another source's last sync).
 * Leads: the agency's own in those states that are still worked (new, in review, or tried without an answer).
 */
export async function loadCoverage(
  supabase: Supabase, agencyId: number, timeZone: string, opts: { only?: string; applicantType?: "for_profit" | "nonprofit" } = {}, now = new Date(),
) {
  const settings = row(await supabase.from("grant_settings").select("coverage_states, service_expense_types").eq("agency_id", agencyId).maybeSingle(), "load the states to cover");
  const named = settings?.coverage_states ?? [];
  const fromCustomers = !opts.only && named.length === 0;
  const states = opts.only ? [opts.only] : named.length > 0 ? named : row(await supabase.rpc("grant_coverage_default_states", { p_agency_id: agencyId }), "load the customers' states") ?? [];
  const services = settings?.service_expense_types ?? [];
  if (states.length === 0) return { states, fromCustomers, services, rows: [] };
  const [sources, leads, reviewed] = await Promise.all([
    Promise.all(states.map((state) =>
      supabase.rpc("grant_coverage_sources", { p_state: state }).then((r) => rows(r, "count the coverage sources").map((s) => ({ ...s, state }))))),
    allRows((from, to) => supabase.from("grant_program_candidates").select("id, jurisdiction, coverage, status, opportunity_id").eq("owner_agency_id", agencyId)
      .in("jurisdiction", states).order("id").range(from, to), "load the program leads"),
    reviewedDeadlines(supabase, agencyId),
  ]);
  const leadState = new Map(leads.flatMap((l) => (l.opportunity_id !== null && l.jurisdiction ? [[l.opportunity_id, l.jurisdiction] as const] : [])));
  const programsOf = () => supabase.from("grant_program_details").select(COVERAGE_DETAIL_COLUMNS).or(`owner_agency_id.is.null,owner_agency_id.eq.${agencyId}`);
  const [placed, ...led] = await Promise.all([
    allRows((from, to) => programsOf().overlaps("grant_opportunities.locations", states).order("opportunity_id").range(from, to), "load the programs"),
    ...chunked([...leadState.keys()]).map((part) => programsOf().in("opportunity_id", part).then((r) => rows(r, "load the programs of the leads"))),
  ]);
  const wanted = new Set(states);
  const seenIds = new Set<number>();
  const grants = [...placed, ...led.flat()].flatMap((d) => {
    const g = one(d.grant_opportunities);
    return g && !seenIds.has(g.id) && seenIds.add(g.id) && g.record_type === "opportunity" && g.review_state !== "rejected" ? [{ d, g }] : [];
  });
  const checks = await latestChecks(supabase, grants.filter(({ g }) => g.source_key === "staff").map(({ g }) => g.id));
  const programs = grants.flatMap(({ d, g }) => {
    const status = grantStatus(statusInput(g, reviewed), now);
    const testData = g.data_origin !== "live";
    const seen = g.source_key === "staff" ? seenOf(checks.get(g.id)) : g.last_verified_at;
    const where = new Set([leadState.get(g.id), ...(g.locations ?? [])].filter((s): s is string => s !== undefined && wanted.has(s)));
    return [...where].map((state) => ({
      state, coverage: d.coverage ?? "", status: testData ? status.underlying : status.shown, seenAt: seen ? localDate(new Date(seen), timeZone) : null,
      forProfit: admits(g.applicant_codes, ["22", "23"]), nonprofit: admits(g.applicant_codes, ["12", "13"]),
      mayCoverServices: d.eligible_expense_types.some((t) => services.includes(t)), testData,
    }));
  });
  const candidates = leads.flatMap((l) =>
    ["new", "in_review", "unverifiable"].includes(l.status) && l.jurisdiction && l.coverage ? [{ state: l.jurisdiction, coverage: l.coverage }] : []);
  return {
    states, fromCustomers, services,
    rows: coverageRows({ states, sources: sources.flat(), programs, candidates, today: localDate(now, timeZone), applicantType: opts.applicantType }),
  };
}

/** The customer's Find page (spec §12.5): the day each listed program was last seen at its official source (carry 2): a staff program's official
 *  page by its latest check, another source's program by its last sync. Never a test record's (F4), and none for a grant with no program details. */
export async function loadLastSeen(supabase: Supabase, listed: readonly { id: number; sourceKey: string; dataOrigin: string; lastVerifiedAt: string | null }[], timeZone: string) {
  const live = listed.filter((r) => r.dataOrigin === "live");
  const found = (await Promise.all(chunked(live.map((r) => r.id)).map((part) =>
    supabase.from("grant_program_details").select("opportunity_id").in("opportunity_id", part).then((r) => rows(r, "load the programs' details"))))).flat();
  const programs = new Set(found.map((d) => d.opportunity_id));
  const checks = await latestChecks(supabase, live.filter((r) => r.sourceKey === "staff" && programs.has(r.id)).map((r) => r.id));
  const seen = new Map<number, { day: string; page: boolean }>();
  for (const r of live) {
    const at = !programs.has(r.id) ? null : r.sourceKey === "staff" ? seenOf(checks.get(r.id)) : r.lastVerifiedAt;
    if (at) seen.set(r.id, { day: localDate(new Date(at), timeZone), page: r.sourceKey === "staff" });
  }
  return seen;
}

// Phase 3 Task 38 (spec §14, §16.1; ruling T38-f): the strategy briefs waiting for approval, as grant_review_counts counts briefs_waiting:
// ready (not out of date), their application at strategy_approval, or (Phase 5 bridge B6) submitted while the application is being written on the
// platform, in an active workspace of a client of the agency; oldest first, each with its grant and customer. Row-level security lets owners and admins read every workspace of their agency's clients.
async function loadBriefsWaiting(supabase: Supabase, agencyId: number) {
  const found = await allRows((from, to) => supabase.from("grant_strategy_briefs")
    .select("id, client_id, application_id, built_at, submitted_at, test_data, grant_applications!inner(stage, prep_track), grant_workspaces!inner(status, companies(name), clients!inner(agency_id, deleted_at)), grant_opportunities(title, data_origin)")
    .eq("status", "ready").in("grant_applications.stage", ["strategy_approval", ...WRITING_STAGES]).eq("grant_workspaces.status", "active")
    .eq("grant_workspaces.clients.agency_id", agencyId).is("grant_workspaces.clients.deleted_at", null).order("id").range(from, to), "load the briefs waiting for approval");
  const waits = found.filter((b) => {
    const app = one(b.grant_applications)!;
    return app.stage === "strategy_approval" || (b.submitted_at !== null && app.prep_track !== "outside");
  });
  return waits.map((b) => {
    const grant = one(b.grant_opportunities);
    return {
      id: b.id, clientId: b.client_id, applicationId: b.application_id, submittedAt: b.submitted_at ?? b.built_at, title: grant?.title ?? "",
      company: one(one(b.grant_workspaces)?.companies)?.name ?? "A grant customer", testData: b.test_data || grant?.data_origin !== "live",
    };
  });
}

// Task 38 (spec §7.2; ruling T38-f): the documents the Knowledge page labels "Waiting for licence review" (not excluded, not replaced, no licence
// check yet) that the caller may check, as grant_review_counts counts knowledge_waiting: the agency's own, and the shared ones only for the
// platform owner (who alone checks them, GR030), oldest first.
async function loadKnowledgeWaiting(supabase: Supabase, agencyId: number) {
  const { data: operator, error } = await supabase.rpc("is_platform_owner");
  if (error) throw new Error(`Could not read whether you run the platform (database error ${error.code ?? "unknown"})`);
  return allRows((from, to) => {
    const q = supabase.from("grant_knowledge_items").select("id, title, doc_type, owner_agency_id, data_origin, created_at").is("reviewed_at", null)
      .neq("licence_status", "excluded").is("superseded_by", null);
    return (operator ? q.or(`owner_agency_id.is.null,owner_agency_id.eq.${agencyId}`) : q.eq("owner_agency_id", agencyId)).order("id").range(from, to);
  }, "load the documents waiting for a license check");
}

// Phase 3 Task 26 (spec §15.2, §16.1): research waiting for approval, as grant_review_counts counts research_waiting: a grant's ready research
// the agency has not approved as it stands, on a grant where the agency has an open application or has saved a review of it (a rejected staff
// grant's left out), oldest first, each with its grant and how much of it is read.
async function loadResearchWaiting(supabase: Supabase, agencyId: number) {
  // shortcut: every open application of the agency is read to find their grants; past a few thousand, ask grant_review_counts' query for the ids
  const [reviews, applications] = await Promise.all([
    allRows((from, to) => supabase.from("grant_profile_reviews").select("id, profile_id, inputs_hash, reviewed_at, approved_at").eq("owner_agency_id", agencyId).order("id").range(from, to),
      "load the research reviews"),
    // Task 26b fix round 1 (I-1): this agency's applications only, as the count's c.agency_id = v_agency (row-level security lets a member of
    // two agencies read both); through the workspace, as an application has no key of its own to its client
    allRows((from, to) => supabase.from("grant_applications").select("id, opportunity_id, stage, grant_workspaces!inner(status, clients!inner(agency_id))")
      .eq("grant_workspaces.status", "active").eq("grant_workspaces.clients.agency_id", agencyId).order("id").range(from, to),
      "load the open applications"),
  ]);
  const saved = reviews.filter((r) => r.reviewed_at !== null).map((r) => r.profile_id);
  const open = [...new Set(applications.filter((a) => !CLOSED_STAGES.has(a.stage)).map((a) => a.opportunity_id))];
  const columns = "id, opportunity_id, inputs_hash, sections_read, sections_total, built_at, data_origin, grant_opportunities(title, review_state)";
  const ready = () => supabase.from("grant_funder_profiles").select(columns).eq("status", "ready");
  const found = (await Promise.all([
    ...chunked(saved).map((part) => ready().in("id", part).then((r) => rows(r, "load the research waiting"))),
    ...chunked(open).map((part) => ready().in("opportunity_id", part).then((r) => rows(r, "load the research waiting"))),
  ])).flat();
  const approved = new Set(reviews.filter((r) => r.approved_at !== null).map((r) => `${r.profile_id}:${r.inputs_hash}`));
  const seen = new Set<number>();
  return found
    .filter((f) => !seen.has(f.id) && seen.add(f.id) && !approved.has(`${f.id}:${f.inputs_hash}`) && one(f.grant_opportunities)?.review_state !== "rejected")
    .sort((a, b) => a.built_at.localeCompare(b.built_at) || a.id - b.id)
    .map((f) => ({ id: f.id, opportunityId: f.opportunity_id!, title: one(f.grant_opportunities)?.title ?? "", read: f.sections_read, total: f.sections_total, builtAt: f.built_at, dataOrigin: f.data_origin }));
}

// ---------------------------------------------------------------- Task 23a: applications

const APPLICATION_RECORD = "id, source_key, record_type, data_origin, title, funder_name, official_url, source_status, close_date, close_at, close_tz, close_time_basis, rolling, archive_date, last_verified_at, review_state, recheck_due, content_hash, retrieved_at";
const CHECK_COLUMNS = "id, decision, reasons, opportunity_status, readiness, days_left, trigger, checked_by, checked_at, facts_used";
const JUDGEMENT_COLUMNS = "id, requirement_id, value, state, claim, created_by, created_at, confirmed_by, confirmed_at, confirm_note, rejected_by, rejected_at, reject_note";

// A workspace's applications (spec §10), newest first: each with its grant as the status reads it (row-level security: the caller reaches
// the workspace, and reads public records and the agency's own), its latest check's time, and which check and assessment are its latest.
export async function loadApplications(supabase: Supabase, workspaceId: number) {
  return allRows(
    (from, to) =>
      supabase.from("grant_applications")
        .select(`id, opportunity_id, stage, eligibility_decision, prep_days, created_at, latest_check_id, latest_assessment_id, grant_opportunities(${APPLICATION_RECORD}), grant_eligibility_checks!grant_applications_latest_check_fkey(checked_at)`)
        .eq("workspace_id", workspaceId).order("id", { ascending: false }).range(from, to),
    "load the grant applications",
  );
}

// One application as its page shows it (spec §9.4, §9.6, §10), or null when the caller does not reach its workspace (row-level security):
// its grant and the agency's approved review of the grant's current version (the funder's stated deadline), every check newest first, the
// latest check's findings in order with the facts they cite, the stage history newest first, the record's changes the latest check read
// since the one before ("What changed"), whether its missing-information task is still open, and the staff judgements of its `other`
// rules (Task 23b, ruling T23-e).
export async function loadApplication(supabase: Supabase, applicationId: number, agencyId: number) {
  const app = row(
    await supabase.from("grant_applications").select("id, client_id, workspace_id, opportunity_id, stage, eligibility_decision, latest_check_id, latest_assessment_id, prep_days, missing_task_id, created_at")
      .eq("id", applicationId).maybeSingle(),
    "load the grant application",
  );
  if (!app) return null;
  const [record, checks, events, findings, task] = await Promise.all([
    supabase.from("grant_opportunities").select(APPLICATION_RECORD).eq("id", app.opportunity_id).maybeSingle().then((r) => row(r, "load the grant")),
    allRows((from, to) => supabase.from("grant_eligibility_checks").select(CHECK_COLUMNS).eq("application_id", app.id).eq("workspace_id", app.workspace_id)
      .order("checked_at", { ascending: false }).order("id", { ascending: false }).range(from, to), "load the eligibility checks"),
    allRows((from, to) => supabase.from("grant_application_events").select("id, at, actor, from_stage, to_stage, note").eq("application_id", app.id).eq("workspace_id", app.workspace_id)
      .order("at", { ascending: false }).order("id", { ascending: false }).range(from, to), "load the application's history"),
    app.latest_check_id === null ? [] : allRows((from, to) => supabase.from("grant_eligibility_findings")
      .select("id, requirement_id, kind, outcome, severity, requirement_text, citation_url, citation_section, fact_id, explanation, missing, action, cause")
      .eq("check_id", app.latest_check_id!).eq("workspace_id", app.workspace_id).order("id").range(from, to), "load the findings"),
    app.missing_task_id === null ? null : supabase.from("tasks").select("done_at").eq("id", app.missing_task_id).maybeSingle().then((r) => row(r, "load the task")),
  ]);
  if (!record) return null;
  const latest = checks.find((c) => c.id === app.latest_check_id) ?? null;
  const previous = latest ? (checks[checks.indexOf(latest) + 1] ?? null) : null;
  const factIds = [...new Set(findings.flatMap((f) => (f.fact_id === null ? [] : [f.fact_id])))];
  const judged = [...new Set(findings.flatMap((f) => (f.kind === "other" && f.requirement_id !== null ? [f.requirement_id] : [])))];
  const [review, facts, changes, judgements] = await Promise.all([
    supabase.from("grant_requirement_reviews").select("deadline_at, deadline_tz").eq("opportunity_id", record.id).eq("owner_agency_id", agencyId)
      .eq("content_hash", record.content_hash).not("approved_at", "is", null).maybeSingle().then((r) => row(r, "load the grant's requirement review")),
    factIds.length > 0 ? supabase.from("grant_facts").select("id, field_key, claim, state").eq("workspace_id", app.workspace_id).in("id", factIds).then((r) => rows(r, "load the facts the findings cite")) : [],
    latest?.trigger === "opportunity_change" && previous
      ? supabase.from("grant_opportunity_changes").select("id, detected_at, fields, before_close:before->>close_date, after_close:after->>close_date").eq("opportunity_id", record.id)
          .gt("detected_at", previous.checked_at).lte("detected_at", latest.checked_at).order("detected_at", { ascending: false }).order("id", { ascending: false }).limit(50)
          .then((r) => rows(r, "load what changed"))
      : [],
    // T23-e: every judgement of the latest check's `other` rules, newest first (a handful per rule)
    judged.length > 0
      ? supabase.from("grant_facts").select(JUDGEMENT_COLUMNS).eq("workspace_id", app.workspace_id).in("requirement_id", judged)
          .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(200).then((r) => rows(r, "load the judgements"))
      : [],
  ]);
  return {
    app, record, review, checks, latest, previous, events, findings, facts: new Map(facts.map((f) => [f.id, f])), changes, taskOpen: task ? task.done_at === null : false,
    judgements,
  };
}

// ---------------------------------------------------------------- Task 24: the Sources page

export type SourceView = {
  key: string;
  name: string;
  needsKey: boolean;
  retrieval: string;
  status: string;
  reason: string | null;
  errorCode: string | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastRunSkipped: number | null; // fix round 4 (review-fix3.md I-1)
  records: number;
  keyPresent: boolean; // Grants.gov: the optional Simpler.Grants.gov key; SAM.gov: its key; staff entry: none
  rows: { live: number; simulated: number; fixture: number };
  closeDefault: { time: string; tz: string; citation: string } | null;
  terms: { url: string | null; approvedAt: string | null; note: string | null }; // Phase 3 Task 3: the platform owner records them (approveSource)
};

// A key counts as set when its variable holds more than spaces (as the connectors trim it). Only this yes or no leaves the server: never
// the value, a part of it or its length (spec §14).
const keySet = (value: string | undefined) => (value?.trim() ?? "") !== "";

// Spec §10, §11 (rulings T13-j, Task 18 carry): each source with its state, key, rows by origin and default closing time; the failed jobs,
// public ones too (grant_failed_jobs: codes only); this month's AI cost per customer; the agency's rule for unscanned files. Owners and
// admins only: the page checks the role before calling this, and grant_sources and grant_failed_jobs refuse anyone else. `operator`: the
// caller owns the platform's own agency (public.is_platform_owner(), as Agency HQ's System health), the one person who can take the setup
// steps (ruling T24-d); every other owner or admin sees no setup.
// `isAdmin`: whether the caller is an owner or admin of the client's agency; with false no cost row is read or returned (Phase 3 Task 21, spec §14).
// Phase 3 Task 50 (spec §16.1, §16.2): the watched pages the caller may see (grant_watch_pages: the platform owner every one), each with its
// source, its last check and whether checks of it are automatic: off while the monitor's identity is unset, its robots file forbids it, or its
// source's terms are not approved for automation.
export async function loadSourcesView(supabase: Supabase, clientId: number, agencyId: number, isAdmin: boolean) {
  const keys: Readonly<Record<string, boolean>> = {
    grants_gov: keySet(process.env.SIMPLER_GRANTS_API_KEY),
    sam_listings: keySet(process.env.SAM_API_KEY),
    // shortcut: FAC_API_KEY is not read (always "Not set") while no connector uses it (spec §20 item 4); read it here with its connector
  };
  const onlyAdmin = <T,>(load: () => Promise<T[]>): Promise<T[]> => (isAdmin ? load() : Promise.resolve([]));
  const [sources, counts, failedJobs, costs, workflowCosts, workspaces, policy, operator, lists, pages] = await Promise.all([
    supabase
      .from("grant_sources")
      .select("key, name, needs_key, retrieval, status, status_reason, last_error_code, last_attempt_at, last_success_at, last_run_skipped, records, default_close_time, default_close_tz, default_close_citation_url, terms_url, approved_at, license_note, automation")
      .order("key")
      .then((r) => rows(r, "load the grant sources")),
    supabase.rpc("grant_source_rows").then((r) => rows(r, "count the grant records by source")),
    supabase.rpc("grant_failed_jobs", { p_client_id: clientId }).then((r) => rows(r, "load the failed grant jobs")),
    onlyAdmin(() => loadMonthCosts(supabase, clientId)),
    onlyAdmin(() => loadResearchCosts(supabase, clientId, monthKey(new Date()))),
    loadWorkspaceNames(supabase, clientId),
    loadUnscannedPolicy(supabase, agencyId),
    supabase.rpc("is_platform_owner").then(({ data, error }) => {
      if (error) throw new Error(`Could not read whether you run the platform (database error ${error.code ?? "unknown"})`);
      return data === true;
    }),
    // Task 47 (spec §12.5, §12.6): the agency's two lists, Services we sell and States to cover
    supabase.from("grant_settings").select("service_expense_types, coverage_states").eq("agency_id", agencyId).maybeSingle().then((r) => row(r, "load the services we sell")),
    supabase.rpc("grant_watch_pages").then((r) => rows(r, "load the watched pages")),
  ]);
  // Task 48a (I-1): the platform owner's Watched pages form offers the staff programs they read (retired and rejected ones aside)
  const programs = operator
    ? (await allRows(
        (from, to) => supabase.from("grant_opportunities").select("id, title, review_state, grant_program_details(retired_at)").eq("source_key", "staff")
          .order("title").order("id").range(from, to),
        "load the programs to watch",
      )).filter((g) => g.review_state !== "rejected" && !one(g.grant_program_details)?.retired_at)
    : [];
  const monitorOn = monitorAgent({ GRANT_MONITOR_AGENT_NAME: process.env.GRANT_MONITOR_AGENT_NAME, GRANT_MONITOR_CONTACT_URL: process.env.GRANT_MONITOR_CONTACT_URL }) !== null;
  const count = (key: string, origin: string) => Number(counts.find((c) => c.source_key === key && c.data_origin === origin)?.n ?? 0);
  const company = new Map(workspaces.map((w) => [w.id, w.company]));
  return {
    sources: sources.map((s): SourceView => ({
      key: s.key, name: s.name, needsKey: s.needs_key, retrieval: s.retrieval, status: s.status, reason: s.status_reason, errorCode: s.last_error_code,
      lastAttemptAt: s.last_attempt_at, lastSuccessAt: s.last_success_at, lastRunSkipped: s.last_run_skipped, records: s.records, keyPresent: keys[s.key] ?? false,
      rows: { live: count(s.key, "live"), simulated: count(s.key, "simulated"), fixture: count(s.key, "fixture") },
      closeDefault: s.default_close_time && s.default_close_tz && s.default_close_citation_url
        ? { time: s.default_close_time, tz: s.default_close_tz, citation: s.default_close_citation_url } : null,
      terms: { url: s.terms_url, approvedAt: s.approved_at, note: s.license_note },
    })),
    failedJobs: failedJobs as FailedJobRow[], // finished_at and last_error_code: null for a job that never ran (the generated types say string)
    costs: costs.map((c) => ({ ...c, company: company.get(c.workspaceId) ?? "" })),
    workflowCosts,
    policy,
    operator,
    services: lists?.service_expense_types ?? [],
    states: lists?.coverage_states ?? [],
    watched: pages.map((p) => {
      const source = sources.find((s) => s.key === p.source_key);
      return {
        id: p.id, url: p.url, source: source?.name ?? p.source_key, forProgram: p.opportunity_id !== null, active: p.active, nextCheckAt: p.next_check_at,
        programRetired: p.program_retired, // Task 48a fix round 1 (m-2): its page stays stopped, so no Watch again
        automatic: monitorOn && p.robots_status !== "disallowed" && p.check_error_code !== "blocked_terms" && source?.approved_at != null && source.automation === "allowed",
        // the last check, or null before the first (the generated types say these columns are never null; a page with no check has nulls)
        check: p.check_fetched_at ? { at: p.check_fetched_at, read: p.check_read, httpStatus: p.check_http_status as number | null, flags: p.check_flags ?? [], errorCode: p.check_error_code as string | null } : null,
      };
    }),
    // Task 48a (I-1): what the form may watch: sources whose terms are approved for automatic checks (grant_watched_page_add's GR042), and programs
    watchSources: sources.filter((s) => s.approved_at !== null && s.automation === "allowed").map((s) => ({ key: s.key, name: s.name })),
    watchPrograms: programs.map((g) => ({ id: g.id, title: g.title })),
  };
}

// ---------------------------------------------------------------- Phase 3 Task 8: the Knowledge page

export type KnowledgeItemView = {
  id: number;
  title: string;
  versionLabel: string | null;
  docType: string;
  scope: string;
  funder: string | null;
  publisher: string | null;
  sourceUrl: string | null;
  mirrorUrl: string | null;
  summaryNote: string | null;
  licenceStatus: string;
  licenceScope: string[] | null; // an open licence with none is link only (neverFetched)
  reviewed: boolean;
  revoked: boolean;
  expired: boolean;
  supersededBy: string | null; // the replacing item's title (replacedTitle)
  ownerAgencyId: number | null; // null: shared
  retrievedAt: string | null; // the current version's
  lastCheckedAt: string | null;
  lastCheckCode: string | null;
  dataOrigin: string;
};

export const KNOWLEDGE_LIST_MAX = 100;

// Task 28b: what replaced a superseded knowledge item, as "Replaced by <this>" says it; one the caller cannot read is still a newer document
const replacedTitle = (item: { superseded_by: number | null; replacement: { title: string } | { title: string }[] | null }): string | null =>
  item.superseded_by === null ? null : (one(item.replacement)?.title ?? "a newer document");

const KNOWLEDGE_COLUMNS =
  "id, title, version_label, doc_type, scope, publisher, source_url, mirror_url, summary_note, licence_status, licence_scope, licence_expires_on, revoked_at, reviewed_at, owner_agency_id, last_checked_at, last_check_code, data_origin, funder:grant_funders(name), superseded_by, replacement:superseded_by(title), version:grant_knowledge_versions!grant_knowledge_items_current_version_fkey(retrieved_at)";

// Spec §16.1: the client's agency's items and the shared ones (fix round 1, M-7: never another agency of the caller's; row-level security
// as well), those without a licence check first, then the newest reviewed, then the excluded ones (M-9: nobody acts on them), at most
// KNOWLEDGE_LIST_MAX, with how many there are; the funders for the filters and the add form; and whether the caller is the platform owner,
// who alone adds and reviews shared items (GR030).
export async function loadKnowledgeView(supabase: Supabase, agencyId: number, today = new Date().toISOString().slice(0, 10)) {
  const items = (excluded: boolean) => {
    const q = supabase.from("grant_knowledge_items").select(KNOWLEDGE_COLUMNS, { count: "exact" }).or(`owner_agency_id.is.null,owner_agency_id.eq.${agencyId}`);
    return (excluded ? q.eq("licence_status", "excluded") : q.neq("licence_status", "excluded"))
      .order("reviewed_at", { ascending: false, nullsFirst: true })
      .order("id", { ascending: false })
      .limit(KNOWLEDGE_LIST_MAX)
      .then((r) => ({ items: rows(r, "load the knowledge items"), total: r.count ?? 0 }));
  };
  const [kept, excluded, funders, operator] = await Promise.all([
    items(false),
    items(true),
    supabase.from("grant_funders").select("id, name").order("name").order("id").then((r) => rows(r, "load the funders")),
    supabase.rpc("is_platform_owner").then(({ data, error }) => {
      if (error) throw new Error(`Could not read whether you run the platform (database error ${error.code ?? "unknown"})`);
      return data === true;
    }),
  ]);
  const found = { items: [...kept.items, ...excluded.items].slice(0, KNOWLEDGE_LIST_MAX), total: kept.total + excluded.total };
  return {
    items: found.items.map((i): KnowledgeItemView => ({
      id: i.id, title: i.title, versionLabel: i.version_label, docType: i.doc_type, scope: i.scope, funder: one(i.funder)?.name ?? null, publisher: i.publisher,
      sourceUrl: i.source_url, mirrorUrl: i.mirror_url, summaryNote: i.summary_note, licenceStatus: i.licence_status, licenceScope: i.licence_scope, reviewed: i.reviewed_at !== null,
      revoked: i.revoked_at !== null, expired: i.licence_expires_on !== null && i.licence_expires_on < today, supersededBy: replacedTitle(i),
      ownerAgencyId: i.owner_agency_id, retrievedAt: one(i.version)?.retrieved_at ?? null, lastCheckedAt: i.last_checked_at, lastCheckCode: i.last_check_code,
      dataOrigin: i.data_origin,
    })),
    total: found.total,
    funders,
    operator,
  };
}

// ---------------------------------------------------------------- Phase 3 Task 16: the Funder research page and the AI rules

export type AiRuleView = {
  id: number;
  level: "funder" | "grant"; // a funder-level rule binds every grant of the funder and of the bodies under it; a grant-level one, this agency's work
  funderId: number | null; // a funder-level rule's funder
  funder: string | null;
  rule: AiUseRule;
  quote: string | null; // none for a rule from a link-only document (Gate 3A I-1)
  attested: boolean; // from a link-only document: the recorder confirmed the quote, no code checked it
  sourceUrl: string;
  disclosureText: string | null;
  recordedAt: string;
  approvedAt: string | null;
  /** Task 37 (carry 3): a rule that opens drafting whose source changed or whose cited item's licence term ended, as the gate reads it */
  needsChecking: boolean;
  /** Task 42d (ruling T42c-c): its words say its licence ended (checkingWords): the reason stored with its mark, or its item's term (saysLicenceEnded) */
  licenceEnded: boolean;
};
const RULE_COLUMNS =
  "id, funder_id, rule, quote, attested, source_url, disclosure_text, recorded_at, approved_at, source_changed_at, source_changed_reason, funder:grant_funders(name), item:grant_knowledge_items!grant_ai_use_rules_item_id_fkey(licence_expires_on)";
type RuleRow = {
  id: number; funder_id: number | null; rule: string; quote: string | null; attested: boolean; source_url: string; disclosure_text: string | null; recorded_at: string;
  approved_at: string | null; source_changed_at: string | null; source_changed_reason: string | null; funder: { name: string } | { name: string }[] | null;
  item: { licence_expires_on: string | null } | { licence_expires_on: string | null }[] | null;
};
// as public.grant_ai_drafting_scope (20261124100124): a strict rule only limits, so it never needs checking; one that opens drafting does once its
// source stopped holding it or its cited item's licence ended (an item the caller cannot read counts as ended: it fails closed, as the gate)
const ruleView = (r: RuleRow, today = new Date().toISOString().slice(0, 10)): AiRuleView => ({
  id: r.id, level: r.funder_id === null ? "grant" : "funder", funderId: r.funder_id, funder: one(r.funder)?.name ?? null, rule: r.rule as AiUseRule, quote: r.quote, attested: r.attested,
  sourceUrl: r.source_url, disclosureText: r.disclosure_text, recordedAt: r.recorded_at, approvedAt: r.approved_at,
  needsChecking: ruleNeedsChecking(r.rule as AiUseRule, r.source_changed_at, one(r.item), today),
  licenceEnded: saysLicenceEnded(r.source_changed_at, r.source_changed_reason, one(r.item), today),
});

// The AI rules that bind one grant for one agency (spec §4.4.1, §8.4): every funder-level rule of its funder and the funders above it, and the
// agency's own grant-level rules (the gate's own filter, written here too, so a member of two agencies never sees the other's), none replaced;
// those in force (approved) and those waiting, newest first, and the strictest in force (rule check is the table's own list). Display only:
// grant_ai_drafting_scope decides. Task 37 (carry 3): `stale` when the strictest in force is one that needs checking (a fresh rule of the same
// kind wins the tie, as the gate ranks them): it is then shown as needing checking, never as in force.
export async function loadAiRules(supabase: Supabase, opportunityId: number, agencyId: number, funderChain: readonly number[]) {
  const targets = [`and(opportunity_id.eq.${opportunityId},owner_agency_id.eq.${agencyId})`, ...(funderChain.length > 0 ? [`funder_id.in.(${funderChain.join(",")})`] : [])];
  const found = rows(
    await supabase.from("grant_ai_use_rules").select(RULE_COLUMNS).is("superseded_at", null).or(targets.join(","))
      .order("recorded_at", { ascending: false }).order("id", { ascending: false }).limit(100),
    "load the AI rules",
  ).map((r) => ruleView(r as RuleRow));
  const inForce = found.filter((r) => r.approvedAt !== null);
  const effective = strictest(inForce.map((r) => r.rule));
  const strictestInForce = inForce.filter((r) => r.rule === effective);
  const stale = effective !== "not_stated" && strictestInForce.every((r) => r.needsChecking);
  // Task 42d (ruling T42c-c): what the stale rule says, its licence ended or its source changed
  return { inForce, waiting: found.filter((r) => r.approvedAt === null), effective, stale, checking: checkingWords(strictestInForce) };
}

// The grant's funder and every funder above it, nearest first (none when no funder code maps it); grant_funder_of and grant_funder_chain read
// what the caller reads.
async function funderChainOf(supabase: Supabase, opportunityId: number): Promise<number[]> {
  const { data: funderId, error } = await supabase.rpc("grant_funder_of", { p_opportunity_id: opportunityId });
  if (error) throw new Error(`Could not read the grant's funder (database error ${error.code ?? "unknown"})`);
  if (!funderId) return [];
  const { data: chain, error: chainError } = await supabase.rpc("grant_funder_chain", { p_funder_id: funderId });
  if (chainError) throw new Error(`Could not read the funder's parents (database error ${chainError.code ?? "unknown"})`);
  return chain ?? [];
}

// "Rule on AI-written text" on a grant's page (spec §15.10: the rule shows there too), for the client's agency: the strictest rule in force,
// and (Task 37 carry 3; fix round 1, M-2) whether it needs checking, so it is shown as recorded and needing checking, never as in force.
export async function loadGrantAiRule(supabase: Supabase, opportunityId: number, agencyId: number) {
  const { effective, stale, checking } = await loadAiRules(supabase, opportunityId, agencyId, await funderChainOf(supabase, opportunityId));
  return { effective, stale, checking };
}

export type ResearchSource = {
  id: number;
  title: string;
  versionLabel: string | null;
  docType: string;
  funderLevel: boolean; // the funder's own document, not this grant's
  sourceUrl: string;
  licenceStatus: string;
  licenceScope: string[] | null; // an open licence with none is link only (neverFetched)
  reviewed: boolean;
  retrievedAt: string | null; // the current version's
  lastCheckedAt: string | null;
  lastCheckCode: string | null;
  dataOrigin: string;
  citable: "text" | "link_only" | null; // what an AI rule may cite it for: its stored text, a quote its recorder confirms (link only), or nothing yet
  currentVersionId: number | null; // Task 26 (T24-d): a funder document whose current version the research has not read shows so
  cannotRead: string | null; // Task 28a (T26 N-4): why its current version can never be read for research (cannotReadReason), or null
  agencyOwn: boolean; // Task 28a fix round 1 (T28a-a I-B): the agency's own document on a grant that is not its own, which shared research never reads
  replacedBy: string | null; // Task 28b: superseded by a newer item (replacedTitle), so never shown as the current document
};
export type AwardRow = {
  id: number;
  recipient: string | null;
  title: string | null;
  amountCents: number | null;
  fiscalYear: number | null;
  state: string | null;
  classes: string[];
  officialUrl: string;
  retrievedAt: string;
  dataOrigin: string;
  enrichedFrom: string[];
};
export type AwardGroup = { level: "exact" | "program"; total: number; rows: AwardRow[] };

/** Award rows shown per match level, newest first; the count says how many there are. */
export const AWARDS_SHOWN = 20;
const AWARD_COLUMNS = "id, recipient_name, title, amount_obligated_cents, fiscal_year, recipient_state, recipient_classes, official_url, retrieved_at, data_origin, enriched_from";
const SOURCE_COLUMNS =
  "id, owner_agency_id, title, version_label, doc_type, scope, funder_id, source_url, licence_status, licence_scope, licence_expires_on, reviewed_at, revoked_at, superseded_by, replacement:superseded_by(title), evidence_label, last_checked_at, last_check_code, data_origin, current_version_id, version:grant_knowledge_versions!grant_knowledge_items_current_version_fkey(retrieved_at, text_stored, text_status)";
type SourceRow = {
  id: number; owner_agency_id: number | null; title: string; version_label: string | null; doc_type: string; scope: string; funder_id: number | null; source_url: string | null; licence_status: string;
  licence_scope: string[] | null; licence_expires_on: string | null; reviewed_at: string | null; revoked_at: string | null; superseded_by: number | null; evidence_label: string; last_checked_at: string | null; last_check_code: string | null;
  data_origin: string; current_version_id: number | null; replacement: { title: string } | { title: string }[] | null;
  version: { retrieved_at: string; text_stored: boolean; text_status: string } | { retrieved_at: string; text_stored: boolean; text_status: string }[] | null;
};
// what a rule may cite it for: citableAs, the writer's own rule (fix round 1, M1: never a document whose licence forbids quoting). grantOwner:
// the grant's own agency (null for a public grant), whose documents its research reads (researchVersions)
const sourceView = (i: SourceRow, grantOwner: number | null = null, today = new Date().toISOString().slice(0, 10)): ResearchSource => {
  const version = one(i.version);
  return {
    id: i.id, title: i.title, versionLabel: i.version_label, docType: i.doc_type, funderLevel: i.scope !== "program", sourceUrl: i.source_url ?? "", licenceStatus: i.licence_status,
    licenceScope: i.licence_scope, reviewed: i.reviewed_at !== null, retrievedAt: version?.retrieved_at ?? null, lastCheckedAt: i.last_checked_at, lastCheckCode: i.last_check_code, dataOrigin: i.data_origin,
    citable: citableAs({ ...i, text_stored: version?.text_stored ?? false }, today), currentVersionId: i.current_version_id,
    cannotRead: version ? cannotReadReason(i, version, today) : null, agencyOwn: i.owner_agency_id !== null && i.owner_agency_id !== grantOwner,
    replacedBy: replacedTitle(i),
  };
};

// The Funder research page (spec §9.1, §9.2, §9.4, §16.1), or null when the caller does not read the client or the grant (the house 404):
//  * the grant (public, or the client's agency's own);
//  * its award records by match level (each award one row: a link is exact or program, never both), newest first, AWARDS_SHOWN of each with
//    the count; the patterns computePatterns writes from the numbers SQL computed over every linked award (none under PATTERN_MIN_AWARDS);
//    "as of" the oldest finished pass of its listings (grant_award_pattern_numbers' own as_of); USAspending failing, with its last success
//    (grant_source_state: those two values only, for every member, staff included: fix round 1, M2);
//  * the documents read: the grant's own and its funders' (shared or the agency's), each with its licence, retrieval and last check;
//  * the AI rules that bind it for the agency (loadAiRules); whether the caller is the platform owner; whether SAM.gov's key is set.
export async function loadResearchPage(supabase: Supabase, clientId: number, opportunityId: number) {
  const client = row(await supabase.from("clients").select("agency_id").eq("id", clientId).maybeSingle(), "load the client");
  if (!client) return null;
  const agencyId = client.agency_id;
  const mine = `owner_agency_id.is.null,owner_agency_id.eq.${agencyId}`;
  const grant = row(
    await supabase.from("grant_opportunities").select("id, title, funder_name, opportunity_number, assistance_listings, data_origin, source_key, owner_agency_id, official_url, additional_info_url, attachments")
      .eq("id", opportunityId).or(mine).maybeSingle(),
    "load the grant",
  );
  if (!grant) return null;
  const chain = await funderChainOf(supabase, grant.id);
  const awardsAt = (level: "exact" | "program") =>
    supabase.from("grant_awards").select(`${AWARD_COLUMNS}, grant_award_links!inner(match_level)`, { count: "exact" })
      .eq("grant_award_links.opportunity_id", grant.id).eq("grant_award_links.match_level", level)
      .order("award_date", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).limit(AWARDS_SHOWN)
      .then((r): AwardGroup => ({
        level,
        total: r.count ?? 0,
        rows: rows(r, "load the award records").map((a) => ({
          id: a.id, recipient: a.recipient_name, title: a.title, amountCents: a.amount_obligated_cents, fiscalYear: a.fiscal_year, state: a.recipient_state,
          classes: a.recipient_classes, officialUrl: a.official_url, retrievedAt: a.retrieved_at, dataOrigin: a.data_origin, enrichedFrom: a.enriched_from,
        })),
      }));
  const [exact, program, patterns, listings, usaspending, sources, rules, operator] = await Promise.all([
    awardsAt("exact"),
    awardsAt("program"),
    computePatterns(supabase, grant.id),
    grant.assistance_listings.length > 0
      ? supabase.from("grant_award_listings").select("listing, detail_done_at").in("listing", grant.assistance_listings).then((r) => rows(r, "load the award listings"))
      : [],
    supabase.rpc("grant_source_state", { p_key: "usaspending" }).maybeSingle().then((r) => row(r, "load the award source's state")),
    supabase.from("grant_knowledge_items").select(SOURCE_COLUMNS).not("source_url", "is", null).or(mine)
      .or([`opportunity_id.eq.${grant.id}`, ...(chain.length > 0 ? [`and(scope.eq.funder,funder_id.in.(${chain.join(",")}))`] : [])].join(","))
      .order("scope", { ascending: false }).order("id").limit(100)
      .then((r) => rows(r, "load the documents read").map((i) => sourceView(i as SourceRow, grant.owner_agency_id))),
    loadAiRules(supabase, grant.id, agencyId, chain),
    supabase.rpc("is_platform_owner").then(({ data, error }) => {
      if (error) throw new Error(`Could not read whether you run the platform (database error ${error.code ?? "unknown"})`);
      return data === true;
    }),
  ]);
  const done = listings.flatMap((l) => (l.detail_done_at ? [l.detail_done_at] : [])).sort();
  return {
    agencyId,
    grant,
    awards: {
      exact, program, m: exact.total + program.total, patterns, asOf: done[0] ?? null,
      failing: usaspending?.status === "failing" ? { since: usaspending.last_success_at } : null,
    },
    sources,
    rules,
    operator,
    samKey: keySet(process.env.SAM_API_KEY),
  };
}

// ---------------------------------------------------------------- Phase 3 Task 26: the research profile, its review and approval

export type ProfileCitation = { quote: string; page: number | null; title: string; url: string; retrievedAt: string | null; replacedBy: string | null };
export type ProfileItemView = {
  id: number;
  part: ProfilePart;
  claimType: ClaimType;
  origin: string; // extract, code or infer (the worker's), or staff (added by your agency)
  text: string;
  citation: ProfileCitation | null; // a published statement's; none when its document's stored text no longer holds the quote
  stale: boolean; // a published statement whose stored text no longer holds its quote (citationHolds)
  checkAgain: boolean; // its document is past its freshness window (isStale)
  buildsOn: string[]; // an analysis: the statements it rests on, in their words
  confidence: string | null;
  m: number | null; // a pattern: the award records it was computed over
  documentId: number | null; // the official document its quote is from
};
/** Fix round 1 (I-5, spec §6.1 S5): a decision-gating statement the support check answered no or unclear on, kept for staff to check. */
export type UnclearItemView = { part: ProfilePart; text: string; quote: string; title: string | null; url: string | null; page: number | null };
export type ProfileView = Awaited<ReturnType<typeof loadProfileView>>;

const PROFILE_COLUMNS = "id, version, inputs_hash, sections_read, sections_total, dropped_unsupported, as_of, built_at, data_origin, source_version_ids, prompt_versions, unclear_items, pattern_award_ids";
const REVIEW_COLUMNS = "inputs_hash, removed_item_ids, removed_notes, licence_checked, reviewed_by, reviewed_at, approved_by, approved_at, changed_at";
const CITED_COLUMNS =
  "id, char_start, page_from, text, version:grant_knowledge_versions!grant_knowledge_sections_version_id_fkey(retrieved_at), item:grant_knowledge_items!grant_knowledge_sections_item_id_fkey(id, title, source_url, doc_type, scope, last_checked_at, last_check_code, superseded_by, replacement:superseded_by(title))";

// A check that found the official page unchanged since its retrieval (isStale counts from the later of the two)
const confirmedAt = (item: { last_checked_at: string | null; last_check_code: string | null }) =>
  item.last_checked_at !== null && (item.last_check_code === "ok" || item.last_check_code === "not_modified") ? new Date(item.last_checked_at) : null;

/**
 * The Funder research page's profile (spec §8.2, §8.3, §16.1) as the client's agency sees it (grant_profile_visible_items: its own
 * statements, without those it removed or any resting on one), or `profile: null` before one is ready. `versions`: how many versions the grant
 * has (none: "No research yet."). Each published statement with its quote, page, document, link and retrieval date while its document's stored
 * text still holds the quote (citationHolds; otherwise no citation, marked stale), and whether that document is past its freshness window (a
 * grant the client has an open application on is pursued); each analysis with the words of what it builds on; the statements the agency
 * removed, with why; its review (saved, ticked, approved, changed since saved); the funder's own sentence on AI-written text when the research
 * found one; and whether award records were linked or unlinked since the version's patterns were computed (Refresh analysis, spec §8.3.5;
 * fix round 1, I-4: refreshOffered, over the version's pattern_award_ids since Task 28a; never a retrieval date). Fix round 1 (I-5): the
 * gating statements the support check did not confirm.
 */
export async function loadProfileView(supabase: Supabase, clientId: number, opportunityId: number, now = new Date()) {
  const client = row(await supabase.from("clients").select("agency_id").eq("id", clientId).maybeSingle(), "load the client");
  const [{ data: currentId, error }, built] = await Promise.all([
    supabase.rpc("grant_profile_current", { p_opportunity_id: opportunityId }),
    supabase.from("grant_funder_profiles").select("id", { count: "exact", head: true }).eq("opportunity_id", opportunityId),
  ]);
  if (error) throw new Error(`Could not read the grant's research (database error ${error.code ?? "unknown"})`);
  if (built.error) throw new Error(`Could not count the grant's research (database error ${built.error.code ?? "unknown"})`);
  const none = {
    versions: built.count ?? 0, profile: null, published: [], patterns: [], analysis: [], unclear: [], removed: [], review: null, approved: false, aiRuleQuote: null,
    newerAwards: false, refreshMicrocents: 0,
  };
  if (!client || !currentId) return none;
  const profile = row(await supabase.from("grant_funder_profiles").select(PROFILE_COLUMNS).eq("id", currentId).maybeSingle(), "load the research");
  if (!profile) return none;

  const [items, review, applications] = await Promise.all([
    allRows((from, to) => supabase.rpc("grant_profile_visible_items", { p_profile_id: profile.id }).range(from, to), "load the research's statements"),
    supabase.from("grant_profile_reviews").select(REVIEW_COLUMNS).eq("profile_id", profile.id).eq("owner_agency_id", client.agency_id).maybeSingle()
      .then((r) => row(r, "load the research's review")),
    supabase.from("grant_applications").select("stage").eq("opportunity_id", opportunityId).eq("client_id", clientId).then((r) => rows(r, "load the grant's applications")),
  ]);
  const unclearRows = (Array.isArray(profile.unclear_items) ? profile.unclear_items : []) as { part: ProfilePart; text: string; quote: string; section_id: number }[];
  const sectionIds = [...new Set([...items.flatMap((i) => (i.section_id === null ? [] : [i.section_id])), ...unclearRows.map((u) => u.section_id)])];
  const [sections, removedRows, linked] = await Promise.all([
    Promise.all(chunked(sectionIds).map((part) => supabase.from("grant_knowledge_sections").select(CITED_COLUMNS).in("id", part).then((r) => rows(r, "load the cited sections"))))
      .then((r) => r.flat()),
    Promise.all(chunked(review?.removed_item_ids ?? []).map((part) => supabase.from("grant_profile_items").select("id, text").in("id", part).then((r) => rows(r, "load the removed statements"))))
      .then((r) => r.flat()),
    allRows((from, to) => supabase.from("grant_award_links").select("award_id").eq("opportunity_id", opportunityId).order("award_id").range(from, to), "load the linked award records"),
  ]);
  const pursued = applications.some((a) => !CLOSED_STAGES.has(a.stage));
  const cited = new Map(sections.map((s) => [s.id, s]));
  const textOf = new Map(items.map((i) => [i.id, i.text]));
  const view = (i: (typeof items)[number]): ProfileItemView => {
    const s = i.section_id === null ? undefined : cited.get(i.section_id);
    const doc = one(s?.item);
    const retrievedAt = one(s?.version)?.retrieved_at ?? null;
    const holds = s?.text != null && i.quote !== null && i.char_start !== null && i.char_end !== null
      && citationHolds({ text: s.text, char_start: s.char_start }, { quote: i.quote, char_start: i.char_start, char_end: i.char_end });
    // a staff statement quoted from a document whose text is not stored stands on the person's own words (support staff)
    const shown = Boolean(doc && i.quote !== null && (holds || (i.support === "staff" && s?.text == null)));
    return {
      id: i.id, part: i.part as ProfilePart, claimType: i.claim_type as ClaimType, origin: i.origin, text: i.text,
      citation: shown && doc ? { quote: i.quote!, page: i.page, title: doc.title, url: doc.source_url ?? "", retrievedAt, replacedBy: replacedTitle(doc) } : null,
      stale: i.claim_type === "official_requirement" && !shown,
      checkAgain: shown && !!doc && retrievedAt !== null
        && isStale({ retrievedAt: new Date(retrievedAt), confirmedAt: confirmedAt(doc), docType: doc.doc_type, pursued, scope: doc.scope }, now),
      buildsOn: i.builds_on.flatMap((id) => textOf.get(id) ?? []), confidence: i.confidence,
      m: i.claim_type === "historical_pattern" ? i.award_ids.length : null, documentId: doc?.id ?? null,
    };
  };
  const all = items.map(view);
  const notes = (review?.removed_notes ?? {}) as Record<string, string>;
  const rule = all.find((i) => i.part === "ai_use_rule" && i.citation !== null);
  const approved = review?.approved_at != null && review.inputs_hash === profile.inputs_hash;
  return {
    versions: none.versions,
    profile: {
      id: profile.id, version: profile.version, sectionsRead: profile.sections_read, sectionsTotal: profile.sections_total, removedCount: profile.dropped_unsupported,
      asOf: profile.as_of, builtAt: profile.built_at, dataOrigin: profile.data_origin, sourceVersionIds: profile.source_version_ids,
      analysed: typeof (profile.prompt_versions as { infer?: unknown } | null)?.infer === "string",
    },
    // the funder's words, and code's "publishes no" lines for the parts with none (a statement your agency added fills its part); the
    // patterns; the analysis (the model's, its missing-evidence notes too)
    published: all.filter((i) => i.claimType === "official_requirement"
      || (i.claimType === "missing_evidence" && i.origin === "code" && !all.some((s) => s.part === i.part && s.claimType === "official_requirement"))),
    patterns: all.filter((i) => i.claimType === "historical_pattern"),
    analysis: all.filter((i) => i.origin === "infer"),
    removed: removedRows.map((r) => ({ id: r.id, text: r.text, note: notes[String(r.id)] ?? "" })),
    review: review && {
      savedAt: review.reviewed_at, savedBy: review.reviewed_by, licenceChecked: review.licence_checked,
      approvedAt: approved ? review.approved_at : null, approvedBy: approved ? review.approved_by : null,
      // a statement added or removed after the save (or before any): the review is saved again before approval (GR033)
      changed: review.changed_at !== null && (review.reviewed_at === null || review.changed_at > review.reviewed_at),
    },
    approved,
    unclear: unclearRows.map((u): UnclearItemView => {
      const s = cited.get(u.section_id);
      const doc = one(s?.item);
      return { part: u.part, text: u.text, quote: u.quote, title: doc?.title ?? null, url: doc?.source_url ?? null, page: s?.page_from ?? null };
    }),
    aiRuleQuote: rule?.documentId ? { documentId: rule.documentId, quote: rule.citation!.quote } : null,
    newerAwards: refreshOffered(linked.map((l) => l.award_id), profile.pattern_award_ids),
    // Refresh analysis's most (Task 26 carry 6): one analysis call over these statements and patterns
    // shortcut: the refreshed patterns are counted at this version's length; a sync that linked many more records writes a few more characters
    refreshMicrocents: worstCaseMicrocents({
      systemChars: INFER.SYSTEM.length,
      inputChars: INFER.inferInput(all.filter((i) => i.origin === "extract").map((i, n) => ({ id: n + 1, part: i.part, text: i.text })), all.filter((i) => i.claimType === "historical_pattern").map((i, n) => ({ id: n + 1, text: i.text }))).length,
      maxTokens: GRANT_RESEARCH_MAX_TOKENS.grant_infer,
    }, AI_MODELS.grant_infer),
  };
}

/**
 * "Research reviewed on <date> by …" on a grant's page (spec §15.2): the agency's approval of the grant's current research, or null; the
 * whole result is null when the grant has no research yet (Task 28c, task-26-review.md M-10: then it is not "not reviewed yet").
 */
export async function loadResearchApproval(supabase: Supabase, opportunityId: number, agencyId: number): Promise<{ approval: { at: string; by: string | null } | null } | null> {
  const { data: currentId, error } = await supabase.rpc("grant_profile_current", { p_opportunity_id: opportunityId });
  if (error) throw new Error(`Could not read the grant's research (database error ${error.code ?? "unknown"})`);
  if (!currentId) return null;
  const [profile, review] = await Promise.all([
    supabase.from("grant_funder_profiles").select("inputs_hash").eq("id", currentId).maybeSingle().then((r) => row(r, "load the research")),
    supabase.from("grant_profile_reviews").select("inputs_hash, approved_at, approved_by").eq("profile_id", currentId).eq("owner_agency_id", agencyId).maybeSingle()
      .then((r) => row(r, "load the research's review")),
  ]);
  return { approval: review?.approved_at && review.inputs_hash === profile?.inputs_hash ? { at: review.approved_at, by: review.approved_by } : null };
}

// The Sources page (spec §16.1): every funder-level AI rule (any agency member reads them; none replaced), newest first; and, for the platform
// owner's form, the funders with the funders above each one, and the shared documents a funder-level rule may cite (global or funder scope,
// naming a funder: private.grant_ai_rule_cite's own rule), with what each may be cited for.
export async function loadFunderAiRules(supabase: Supabase) {
  const [rules, funders, documents] = await Promise.all([
    supabase.from("grant_ai_use_rules").select(RULE_COLUMNS).not("funder_id", "is", null).is("superseded_at", null)
      .order("recorded_at", { ascending: false }).order("id", { ascending: false }).limit(200)
      .then((r) => rows(r, "load the funders' AI rules").map((x) => ruleView(x as RuleRow))),
    supabase.from("grant_funders").select("id, name, parent_funder_id").order("name").order("id").then((r) => rows(r, "load the funders")),
    supabase.from("grant_knowledge_items").select(SOURCE_COLUMNS).is("owner_agency_id", null).is("opportunity_id", null).in("scope", ["global", "funder"])
      .not("funder_id", "is", null).not("source_url", "is", null).order("title").order("id").limit(500)
      .then((r) => rows(r, "load the funders' documents").flatMap((i) => {
        const view = sourceView(i as SourceRow);
        return view.citable && i.funder_id !== null ? [{ id: view.id, title: view.title, funderId: i.funder_id, linkOnly: view.citable === "link_only" }] : [];
      })),
  ]);
  const parent = new Map(funders.map((f) => [f.id, f.parent_funder_id]));
  // the funder and those above it (grant_funder_chain's walk; the cycle trigger keeps it finite, the bound guards it anyway)
  const chainOf = (id: number) => {
    const chain: number[] = [];
    for (let at: number | null | undefined = id; at != null && chain.length < 20 && !chain.includes(at); at = parent.get(at)) chain.push(at);
    return chain;
  };
  return { rules, funders: funders.map((f) => ({ id: f.id, name: f.name, chain: chainOf(f.id) })), documents };
}

// ---------------------------------------------------------------- Phase 3 Task 37: the guide, the assessments and the Strategy page

const BRIEF_COLUMNS =
  "id, version, status, built_at, stale_reason, fail_code, dropped, section_notes, recommendation_proposed, recommendation_cap, recommendation, recommendation_note, professional_review, professional_points, awards_used, test_data, submitted_at, approved_by, approved_at";
const SIGNOFF_COLUMNS = "id, step_key, kind, person_name, person_role, note, points_acknowledged, recorded_by, recorded_at";
const SNAPSHOT_FACTS = "id, field_key, value, state, created_at, valid_until, supersedes_id, document_id, quote";
type Signoff = { kind: string; points_acknowledged: unknown };
/** A professional review, else an owner's or admin's waiver, recorded since the brief was built and covering every point it lists. */
export function professionalOf(signoffs: readonly Signoff[], points: readonly string[]): "reviewed" | "waived" | "none" {
  const covers = (s: Signoff) => points.every((p) => Array.isArray(s.points_acknowledged) && s.points_acknowledged.includes(p));
  if (signoffs.some((s) => s.kind === "professional_reviewed" && covers(s))) return "reviewed";
  return signoffs.some((s) => s.kind === "professional_waived" && covers(s)) ? "waived" : "none";
}

// Task 38 (ruling T38-a): the rows one application's guide is built from, read for one application (loadGuideSnapshot) or for every open
// application of many workspaces at once (loadNextSteps). Both read the same columns and both build through guideSnapshotOf.
const GUIDE_APP = "id, workspace_id, opportunity_id, stage, eligibility_decision, latest_check_id, prep_track";
const GUIDE_FINDINGS = "check_id, fact_id, outcome, missing";
const GUIDE_BRIEFS = "id, application_id, version, status, built_at, stale_reason, recommendation, professional_points, test_data";
const GUIDE_PROFILES = "id, opportunity_id, version, status, inputs_hash";
const GUIDE_PROFILE_REVIEWS = "profile_id, inputs_hash, approved_at";
const GUIDE_REVIEWS = "opportunity_id, content_hash, deadline_at, deadline_tz, outcome";
const GUIDE_SIGNOFFS = `application_id, ${SIGNOFF_COLUMNS}`;
const GUIDE_GAPS = "id, brief_id, needed_fact_key, needed_doc_kind, needs"; // Gate 3C I-1: needs, so the agency's own work is left out
const GUIDE_DOCUMENTS = "workspace_id, kind, text_status, valid_until, vault_documents(status)"; // Task 39 fix round 1: stored or disposed
const RESEARCH_STATES = ["ready", "building"];

export type GuideRows = {
  app: { id: number; workspace_id: number; opportunity_id: number; stage: string; eligibility_decision: string | null; latest_check_id: number | null; prep_track?: string | null };
  record: { id: number; data_origin: string; content_hash: string };
  timeZone: string;
  /** the latest check's */
  findings: readonly { fact_id: number | null; outcome: string; missing: string | null }[];
  briefs: readonly { id: number; version: number; status: string; built_at: string | null; stale_reason?: string | null; recommendation: string | null; professional_points: unknown; test_data: boolean }[];
  /** the grant's research, ready or building; the agency's reviews of research (narrowed here to the current version's) */
  profiles: readonly { id: number; version: number; status: string; inputs_hash: string | null }[];
  profileReviews: readonly { profile_id: number; inputs_hash: string | null; approved_at: string | null }[];
  /** the agency's approved requirement reviews of the grant (narrowed here to its current version) */
  reviews: readonly { content_hash: string; deadline_at: string | null; deadline_tz: string | null; outcome: string }[];
  /** the application's (narrowed here to those since the brief was built) */
  signoffs: readonly (Signoff & { step_key: string; recorded_at: string })[];
  /** missing_evidence claims not removed (narrowed here to the built brief's) */
  gaps: readonly { id: number; brief_id: number; needed_fact_key: string | null; needed_doc_kind: string | null; needs: string }[];
  facts: readonly (FactRow & { document_id: number | null; quote: string | null })[];
  documents: readonly { kind: string; text_status: string; valid_until: string | null; vault_documents: { status: string } | { status: string }[] | null }[];
  /** Task 47 (spec §12.6): whether the grant may cover what the agency sells, and whether the client's disclosure of it is reviewed */
  services: { mayCover: boolean; reviewed: boolean };
};

/**
 * One application's guided-mode state (spec §13; guideFor reads it), from its rows as stored now: the latest check's findings (a key not on
 * file, a fact still to confirm), the agency's complete review of the grant's current version, the research (building, ready, or its newest
 * ready version approved by the agency as it stands: grant_profile_current's order), the newest built brief with the sign-offs recorded since
 * it was built, and each of its missing items still open (openGapIds, the one definition: neither accepted with a note nor fixed). Fix round 1
 * (ruling T37-b): `openGapIds` lists them, so the Strategy page's lists read the same items as the guide's count. Task 47: whether the grant
 * may cover our services, and the disclosure's review (disclosureStates). Pure: rows read for more than this application are narrowed here.
 */
export function guideSnapshotOf(clientId: number, r: GuideRows, now: Date): GuideSnapshot & { openGapIds: number[] } {
  const { app, record } = r;
  const { built, pending } = currentBriefs(r.briefs);
  const today = localDate(now, r.timeZone);
  const reviews = r.reviews.filter((v) => v.content_hash === record.content_hash);
  const review = reviews[0] ?? null;
  const input = { ...record, reviewed_deadline: review?.deadline_at && review.deadline_tz ? { at: review.deadline_at, tz: review.deadline_tz } : null } as unknown as StatusInput;
  const state = new Map(r.facts.map((f) => [f.id, f.state]));
  const knownKeys = new Set(knownFacts(r.facts, today).keys()); // ruling T42b-b: the fact rule Readiness and the match read (T31-a)
  const signoffs = built ? r.signoffs.filter((s) => Date.parse(s.recorded_at) >= Date.parse(built.built_at!)) : [];
  const confirmed = new Set(signoffs.filter((s) => s.kind === "client_confirmed").map((s) => s.step_key));
  const points = (built?.professional_points ?? []) as string[];
  const open = openGapIds(r.gaps.filter((g) => g.brief_id === built?.id).map((g) => ({ id: g.id, neededFactKey: g.needed_fact_key, neededDocKind: g.needed_doc_kind, needs: g.needs })),
    { knownKeys, documents: r.documents.map((d) => ({ ...d, stored: one(d.vault_documents)?.status === "stored" })), accepted: confirmed, today });
  const current = r.profiles.filter((p) => p.status === "ready").sort((a, b) => b.version - a.version || b.id - a.id)[0] ?? null;
  const approved = current !== null && r.profileReviews.some((v) => v.profile_id === current.id && v.approved_at !== null && v.inputs_hash === current.inputs_hash);
  return {
    base: `/clients/${clientId}/grants/applications/${app.id}`, clientId, applicationId: app.id, opportunityId: record.id, workspaceId: app.workspace_id, stage: app.stage,
    decision: app.eligibility_decision as GuideSnapshot["decision"],
    closed: closedOn(input, grantStatus(input, now), now).closed,
    missingFactKeys: [...new Set(r.findings.flatMap((f) => (f.outcome === "unknown" && f.fact_id === null ? [keyOfLabel(f.missing)] : [])).filter((k): k is FactKey => k !== null))],
    unconfirmedRuleFacts: new Set(r.findings.flatMap((f) => (f.fact_id !== null && state.get(f.fact_id) === "unconfirmed" ? [f.fact_id] : []))).size,
    reviewApproved: reviews.some((v) => v.outcome === "complete"),
    mayCoverServices: r.services.mayCover,
    disclosureReviewed: r.services.reviewed,
    profileState: approved ? "approved" : current ? "ready" : r.profiles.some((p) => p.status === "building") ? "building" : "none",
    brief: {
      state: pending?.status === "building" ? "building" : ((built?.status ?? "none") as GuideSnapshot["brief"]["state"]),
      recommendation: (built?.status === "approved" ? built.recommendation : null) as GuideSnapshot["brief"]["recommendation"],
    },
    signoffs: { objectives: confirmed.has("objectives"), budget: confirmed.has("budget"), professional: professionalOf(signoffs, points) },
    openEvidence: open.length,
    openGapIds: open,
    professionalPoints: points.map((key) => ({ key, text: pointText(key) ?? key })),
    testData: record.data_origin !== "live" || (built?.test_data ?? false),
    outside: app.prep_track === "outside",
    staleReason: built?.status === "stale" ? (built.stale_reason ?? null) : null,
  };
}

/** One application's guide state (guideSnapshotOf), through row-level security; the house 404 when the caller does not reach the application
 *  or it is not this client's. */
export async function loadGuideSnapshot(supabase: Supabase, clientId: number, applicationId: number): Promise<GuideSnapshot & { openGapIds: number[] }> {
  const app = row(await supabase.from("grant_applications").select(GUIDE_APP).eq("id", applicationId).eq("client_id", clientId).maybeSingle(), "load the grant application");
  const client = row(await supabase.from("clients").select("agency_id, timezone").eq("id", clientId).maybeSingle(), "load the client");
  if (!app || !client) notFound();
  const [record, findings, briefs, profiles, facts, documents] = await Promise.all([
    supabase.from("grant_opportunities").select(APPLICATION_RECORD).eq("id", app.opportunity_id).maybeSingle().then((r) => row(r, "load the grant")),
    app.latest_check_id === null ? [] : supabase.from("grant_eligibility_findings").select(GUIDE_FINDINGS).eq("check_id", app.latest_check_id)
      .eq("workspace_id", app.workspace_id).then((r) => rows(r, "load the findings")),
    supabase.from("grant_strategy_briefs").select(GUIDE_BRIEFS).eq("application_id", app.id).then((r) => rows(r, "load the strategy briefs")),
    supabase.from("grant_funder_profiles").select(GUIDE_PROFILES).eq("opportunity_id", app.opportunity_id).in("status", RESEARCH_STATES)
      .then((r) => rows(r, "load the grant's research")),
    allRows((from, to) => supabase.from("grant_facts").select(SNAPSHOT_FACTS).eq("workspace_id", app.workspace_id).order("id").range(from, to), "load the grant facts"),
    supabase.from("grant_documents").select(GUIDE_DOCUMENTS).eq("workspace_id", app.workspace_id).then((r) => rows(r, "load the grant documents")),
  ]);
  if (!record) notFound();
  const { built } = currentBriefs(briefs);
  const ready = profiles.filter((p) => p.status === "ready").map((p) => p.id);
  const [reviews, profileReviews, signoffs, gaps, services] = await Promise.all([
    supabase.from("grant_requirement_reviews").select(GUIDE_REVIEWS).eq("opportunity_id", record.id).eq("owner_agency_id", client.agency_id)
      .eq("content_hash", record.content_hash).not("approved_at", "is", null).then((r) => rows(r, "load the grant's requirement review")),
    ready.length === 0 ? [] : supabase.from("grant_profile_reviews").select(GUIDE_PROFILE_REVIEWS).in("profile_id", ready).eq("owner_agency_id", client.agency_id)
      .then((r) => rows(r, "load the research's review")),
    built ? supabase.from("grant_step_signoffs").select(GUIDE_SIGNOFFS).eq("application_id", app.id).gte("recorded_at", built.built_at!).then((r) => rows(r, "load the sign-offs")) : [],
    built ? supabase.from("grant_brief_claims").select(GUIDE_GAPS).eq("brief_id", built.id).eq("claim_type", "missing_evidence").is("removed_at", null)
      .then((r) => rows(r, "load the brief's missing items")) : [],
    disclosureStates(supabase, client.agency_id, [app]),
  ]);
  const now = new Date();
  const snapshot = guideSnapshotOf(clientId, { app, record, timeZone: client.timezone, findings, briefs, profiles, profileReviews, reviews, signoffs, gaps, facts: facts as GuideRows["facts"], documents,
    services: services(app) }, now);
  return { ...snapshot, check: (await writingChecks(supabase, client, [{ snapshot, latestCheckId: app.latest_check_id }], now)).get(app.id) };
}

export type NextStep = GuideStep & { applicationId: number; grantTitle: string };

/**
 * Task 38 (spec §13.1; rulings T38-a to T38-d): each workspace's next step, through row-level security, from one set of reads for all of them
 * (every id list chunked, 200 ids a request; never a read per customer). Of a workspace's open applications (stage not in CLOSED_STAGES), the
 * step of the one whose step has an action, then whose grant closes soonest (no close date last), then the lowest id; with the grant it
 * belongs to. Fix round 1 (ruling T38-h): an open application whose guide is finished gives its last step, Ready for writing (done, no
 * action), so its workspace never reads as pursuing nothing. A workspace with no open application is left out.
 */
export async function loadNextSteps(supabase: Supabase, clientId: number, workspaceIds: number[]): Promise<Map<number, NextStep>> {
  const steps = new Map<number, NextStep>();
  if (workspaceIds.length === 0) return steps;
  const [client, apps] = await Promise.all([
    supabase.from("clients").select("agency_id, timezone").eq("id", clientId).maybeSingle().then((r) => row(r, "load the client")),
    byIds(workspaceIds, (part) => allRows((from, to) => supabase.from("grant_applications").select(GUIDE_APP).eq("client_id", clientId).in("workspace_id", part)
      .order("id").range(from, to), "load the grant applications")),
  ]);
  const open = apps.filter((a) => !CLOSED_STAGES.has(a.stage));
  if (!client || open.length === 0) return steps;
  const grantIds = open.map((a) => a.opportunity_id);
  const spaces = open.map((a) => a.workspace_id);
  const [records, findings, briefs, profiles, reviews, signoffs, facts, documents] = await Promise.all([
    byIds(grantIds, (part) => supabase.from("grant_opportunities").select(APPLICATION_RECORD).in("id", part).then((r) => rows(r, "load the grants"))),
    byIds(open.flatMap((a) => a.latest_check_id ?? []), (part) => allRows((from, to) => supabase.from("grant_eligibility_findings").select(`id, ${GUIDE_FINDINGS}`)
      .in("check_id", part).order("id").range(from, to), "load the findings")),
    byIds(open.map((a) => a.id), (part) => allRows((from, to) => supabase.from("grant_strategy_briefs").select(GUIDE_BRIEFS).in("application_id", part)
      .order("id").range(from, to), "load the strategy briefs")),
    byIds(grantIds, (part) => allRows((from, to) => supabase.from("grant_funder_profiles").select(GUIDE_PROFILES).in("opportunity_id", part).in("status", RESEARCH_STATES)
      .order("id").range(from, to), "load the grants' research")),
    byIds(grantIds, (part) => allRows((from, to) => supabase.from("grant_requirement_reviews").select(`id, ${GUIDE_REVIEWS}`).in("opportunity_id", part)
      .eq("owner_agency_id", client.agency_id).not("approved_at", "is", null).order("id").range(from, to), "load the grants' requirement reviews")),
    byIds(open.map((a) => a.id), (part) => allRows((from, to) => supabase.from("grant_step_signoffs").select(GUIDE_SIGNOFFS).in("application_id", part)
      .order("id").range(from, to), "load the sign-offs")),
    byIds(spaces, (part) => allRows((from, to) => supabase.from("grant_facts").select(`workspace_id, ${SNAPSHOT_FACTS}`).in("workspace_id", part)
      .order("id").range(from, to), "load the grant facts")),
    byIds(spaces, (part) => allRows((from, to) => supabase.from("grant_documents").select(`id, ${GUIDE_DOCUMENTS}`).in("workspace_id", part)
      .order("id").range(from, to), "load the grant documents")),
  ]);
  const [profileReviews, gaps, servicesOf] = await Promise.all([
    byIds(profiles.filter((p) => p.status === "ready").map((p) => p.id), (part) => supabase.from("grant_profile_reviews").select(GUIDE_PROFILE_REVIEWS)
      .in("profile_id", part).eq("owner_agency_id", client.agency_id).then((r) => rows(r, "load the research's reviews"))),
    byIds(briefs.filter((b) => BUILT.has(b.status)).map((b) => b.id), (part) => allRows((from, to) => supabase.from("grant_brief_claims").select(GUIDE_GAPS)
      .in("brief_id", part).eq("claim_type", "missing_evidence").is("removed_at", null).order("id").range(from, to), "load the briefs' missing items")),
    disclosureStates(supabase, client.agency_id, open),
  ]);
  // fix round 1 (M-4): each kind of row grouped once by its key, not filtered again for every application
  const recordBy = new Map(records.map((r) => [r.id, r]));
  const findingsBy = Map.groupBy(findings, (f) => f.check_id);
  const briefsBy = Map.groupBy(briefs, (b) => b.application_id);
  const profilesBy = Map.groupBy(profiles, (p) => p.opportunity_id);
  const reviewsBy = Map.groupBy(reviews, (v) => v.opportunity_id);
  const signoffsBy = Map.groupBy(signoffs, (s) => s.application_id);
  const factsBy = Map.groupBy(facts, (f) => f.workspace_id);
  const documentsBy = Map.groupBy(documents, (d) => d.workspace_id);
  const now = new Date();
  const snapshots = open.flatMap((app) => {
    const record = recordBy.get(app.opportunity_id);
    if (!record) return []; // a grant the caller does not read: its page is the house 404 too
    // profile reviews and gaps are narrowed by guideSnapshotOf itself (to the current research and the built brief, ids of their own)
    const snapshot = guideSnapshotOf(clientId, {
      app, record, timeZone: client.timezone, profileReviews, gaps,
      findings: (app.latest_check_id !== null && findingsBy.get(app.latest_check_id)) || [],
      briefs: briefsBy.get(app.id) ?? [],
      profiles: profilesBy.get(app.opportunity_id) ?? [],
      reviews: reviewsBy.get(app.opportunity_id) ?? [],
      signoffs: signoffsBy.get(app.id) ?? [],
      facts: (factsBy.get(app.workspace_id) ?? []) as GuideRows["facts"],
      documents: documentsBy.get(app.workspace_id) ?? [],
      services: servicesOf(app),
    }, now);
    return [{ app, record, snapshot, latestCheckId: app.latest_check_id }];
  });
  const checks = await writingChecks(supabase, client, snapshots, now);
  const ranked = snapshots.map(({ app, record, snapshot }) => {
    // bridge B2-e: the same track filter as the application page, so an outside-track application is never told to build research or a brief
    const guide = withOpsSteps(guideFor({ ...snapshot, check: checks.get(app.id) }), { track: app.prep_track as "platform" | "outside" | null, stage: app.stage as GrantStage, base: `/clients/${clientId}/grants/applications/${app.id}` }, null);
    // ruling T38-h: the current step (nextStep's), else the guide's last, Ready for writing, done
    const step = guide.find((s) => s.state === "current") ?? guide.at(-1)!;
    return { app, close: record.close_date, step: { ...step, applicationId: app.id, grantTitle: plainText(record.title) } };
  });
  // ruling T38-b: an action first, then the nearest close date (none last), then the lowest id
  ranked.sort((a, b) => Number(b.step.action !== null) - Number(a.step.action !== null)
    || (a.close ?? "9999-12-31").localeCompare(b.close ?? "9999-12-31") || a.app.id - b.app.id);
  for (const { app, step } of ranked) if (!steps.has(app.workspace_id)) steps.set(app.workspace_id, step);
  return steps;
}

export type AssessmentShown = {
  shown: "show" | "recalculating" | "none";
  assessment: Assessment | null;
  packageMissing: { label: string; href: string }[];
  byHand: string[];
  reasons: ConfidenceReason[];
};
type AssessmentComponents = {
  match?: Component[]; match_decision?: Assessment["match_decision"]; package_scope?: Assessment["package_scope"];
  package_missing?: { label: string; href: string }[]; by_hand?: string[]; confidence_reasons?: ConfidenceReason[];
};
const ASSESSMENT_COLUMNS = "id, application_id, eligibility_check_id, match_points, match_possible, match_band, match_hidden_reason, package_in_hand, package_total, research_confidence, components";
type AssessedApp = { id: number; latest_check_id: number | null; latest_assessment_id: number | null };
type AssessmentRow = {
  eligibility_check_id: number; match_points: number | null; match_possible: number | null; match_band: string | null; match_hidden_reason: string | null;
  package_in_hand: number; package_total: number; research_confidence: string; components: unknown;
};

/** The application's assessments as its row shows them (spec §4.7, §11): the one shown only when computed under its latest check
 *  (assessmentShown), "Being recalculated" while an older one waits for the re-check, none before the first. */
export async function loadAssessment(supabase: Supabase, app: AssessedApp): Promise<AssessmentShown> {
  const query = supabase.from("grant_assessments").select(ASSESSMENT_COLUMNS);
  const found = row(await (app.latest_assessment_id !== null ? query.eq("id", app.latest_assessment_id) : query.eq("application_id", app.id).order("id", { ascending: false }).limit(1))
    .maybeSingle(), "load the assessment");
  return assessmentView(app, found);
}

/** Task 38 (ruling T38-e): the assessments of many applications (the Applications list), in one chunked read, each as loadAssessment shows it:
 *  the latest one when it is set, else the newest. */
export async function loadApplicationAssessments(supabase: Supabase, apps: readonly AssessedApp[]): Promise<Map<number, AssessmentShown>> {
  // shortcut: every assessment of the listed applications is read (a check adds one); past a few hundred an application, read the latest by id
  const found = await byIds(apps.map((a) => a.id), (part) => allRows((from, to) => supabase.from("grant_assessments").select(ASSESSMENT_COLUMNS).in("application_id", part)
    .order("id", { ascending: false }).range(from, to), "load the assessments"));
  const byId = new Map(found.map((f) => [f.id, f]));
  const newest = new Map<number, (typeof found)[number]>();
  for (const f of found) if (!newest.has(f.application_id)) newest.set(f.application_id, f); // read newest first
  return new Map(apps.map((app) => [app.id, assessmentView(app,
    (app.latest_assessment_id !== null ? byId.get(app.latest_assessment_id) : newest.get(app.id)) ?? null)]));
}

function assessmentView(app: AssessedApp, found: AssessmentRow | null): AssessmentShown {
  const shown = assessmentShown(app, found);
  if (shown !== "show" || !found) return { shown, assessment: null, packageMissing: [], byHand: [], reasons: [] };
  const c = (found.components ?? {}) as AssessmentComponents;
  return {
    shown,
    assessment: {
      match_points: found.match_points, match_possible: found.match_possible, match_band: found.match_band as Assessment["match_band"],
      match_hidden_reason: found.match_hidden_reason as Assessment["match_hidden_reason"], match_decision: c.match_decision ?? "needs_verification",
      package_scope: c.package_scope ?? "full", package_in_hand: found.package_in_hand, package_total: found.package_total,
      research_confidence: found.research_confidence as Assessment["research_confidence"], components: c.match ?? [], engine_version: ASSESS_VERSION,
    },
    packageMissing: c.package_missing ?? [], byHand: c.by_hand ?? [], reasons: c.confidence_reasons ?? [],
  };
}

export type ClaimSource =
  | { kind: "fact"; claim: string; quote: string | null; location: string | null; file: string | null; confirmedAt: string | null }
  | { kind: "finding"; text: string; explanation: string | null; url: string | null }
  | { kind: "requirement"; text: string; url: string | null; section: string | null }
  | { kind: "statement"; text: string; analysis: boolean; quote: string | null; page: number | null; title: string | null; url: string | null; retrievedAt: string | null }
  | { kind: "section"; quote: string | null; page: number | null; title: string | null; url: string | null; retrievedAt: string | null }
  | { kind: "award"; award: AwardRow }
  | { kind: "claim"; text: string; claimType: ClaimType; section: string; sourceKinds: string[] } // fix round 1 (M-3): what the cited claim rests on
  /** Task 43a (ruling G3C-c): the program's own words that funds are limited (its details' funds quote), on its official page */
  | { kind: "program"; quote: string | null; url: string | null };
export type ClaimView = {
  id: number; section: BriefSectionKey; claimType: ClaimType; text: string; origin: string; needs: string;
  neededFactKey: string | null; neededDocKind: string | null; neededOther: string | null;
  removed: { note: string; at: string } | null;
  /** a pattern: how many award records it was computed over (its sources are those records, never listed one by one: carry 1) */
  awardCount: number | null;
  sources: ClaimSource[];
};
const CLAIM_COLUMNS = "id, section, position, claim_type, text, origin, needs, needed_fact_key, needed_doc_kind, needed_other, removed_at, remove_note";
const REF_COLUMNS = "claim_id, kind, fact_id, finding_id, requirement_id, profile_item_id, award_id, section_id, ref_claim_id, program_id, quote";
const SECTION_COLUMNS =
  "id, page_from, version:grant_knowledge_versions!grant_knowledge_sections_version_id_fkey(retrieved_at), item:grant_knowledge_items!grant_knowledge_sections_item_id_fkey(title, source_url)";
// Task 47 (spec §12.6): for each application, whether its grant may cover what the agency sells (mayCoverServices, the strategy guard's twin)
// and whether the client's disclosure of the current version (DISCLOSURE_VERSION) for its workspace is reviewed, through row-level security.
// Nothing more is read when the agency sells nothing.
async function disclosureStates(supabase: Supabase, agencyId: number, apps: readonly { workspace_id: number; opportunity_id: number }[]) {
  const settings = row(await supabase.from("grant_settings").select("service_expense_types").eq("agency_id", agencyId).maybeSingle(), "load the services we sell");
  const sold = settings?.service_expense_types ?? [];
  const grantIds = [...new Set(apps.map((a) => a.opportunity_id))];
  const details = sold.length === 0 ? [] : await byIds(grantIds, (part) => supabase.from("grant_program_details").select("opportunity_id, eligible_expense_types")
    .in("opportunity_id", part).then((r) => rows(r, "load the programs' expense types")));
  const covers = new Set(details.filter((d) => mayCoverServices(d.eligible_expense_types, sold)).map((d) => d.opportunity_id));
  // fix round 1 (M-5): only the workspaces of the applications shown, chunked as the grant ids are
  const spaces = [...new Set(apps.map((a) => a.workspace_id))];
  const told = await byIds([...covers], (part) => byIds(spaces, (ws) => allRows((from, to) => supabase.from("grant_service_disclosures")
    .select("id, workspace_id, opportunity_id, second_reviewed_at").in("opportunity_id", part).in("workspace_id", ws).eq("disclosure_version", DISCLOSURE_VERSION)
    .order("id").range(from, to), "load the disclosures")));
  return (a: { workspace_id: number; opportunity_id: number }) => ({
    mayCover: covers.has(a.opportunity_id),
    reviewed: told.some((d) => d.workspace_id === a.workspace_id && d.opportunity_id === a.opportunity_id && d.second_reviewed_at !== null),
  });
}

const DISCLOSURE_COLUMNS = "id, disclosure_version, client_person_name, told_how, told_at, recorded_by, second_reviewer, second_reviewed_at, review_note, evidence_document_id";
export type Disclosure = {
  id: number; disclosure_version: number; client_person_name: string; told_how: string; told_at: string; recorded_by: string | null; second_reviewer: string | null;
  second_reviewed_at: string | null; review_note: string | null; evidence_document_id: number | null;
};
/** Task 47 (spec §12.6): the client's disclosure of the current version for one customer and grant, through row-level security; null when none. */
export async function loadDisclosure(supabase: Supabase, workspaceId: number, opportunityId: number): Promise<Disclosure | null> {
  return row(await supabase.from("grant_service_disclosures").select(DISCLOSURE_COLUMNS).eq("workspace_id", workspaceId).eq("opportunity_id", opportunityId)
    .eq("disclosure_version", DISCLOSURE_VERSION).maybeSingle(), "load the disclosure");
}

/**
 * Task 47 (spec §12.6): what the agency sells (empty: the owner has not said yet) and the programs that may cover it, each with how it pays,
 * as the viewer reads them (public records and the agency's own). The Finder's and Find's filter "May cover our services" and their payment
 * words read it.
 */
export async function loadServiceMatches(supabase: Supabase, agencyId: number): Promise<{ services: string[]; programs: Map<number, PaymentBasis> }> {
  const settings = row(await supabase.from("grant_settings").select("service_expense_types").eq("agency_id", agencyId).maybeSingle(), "load the services we sell");
  const services = settings?.service_expense_types ?? [];
  const found = services.length === 0 ? [] : await allRows((from, to) => supabase.from("grant_program_details").select("opportunity_id, payment_basis")
    .overlaps("eligible_expense_types", services).or(`owner_agency_id.is.null,owner_agency_id.eq.${agencyId}`).order("opportunity_id").range(from, to),
    "load the programs that may cover our services");
  return { services, programs: new Map(found.map((d) => [d.opportunity_id, d.payment_basis as PaymentBasis])) };
}

const byIds = async <T>(ids: number[], load: (part: number[]) => PromiseLike<T[]>): Promise<T[]> =>
  ids.length === 0 ? [] : (await Promise.all(chunked([...new Set(ids)]).map(load))).flat();

/**
 * The Strategy page (spec §10, §15.3, §16.1), or null when the caller does not reach the application or it is not this client's: the
 * application and its grant; the newest built brief with every claim in its order and the sources each cites, opened in place (a fact with its
 * document's words and file, a rule, a statement of the research with its quote, page, document and retrieval date, an award record, the
 * claims an analysis builds on; a pattern's award records counted, never listed); a newer brief building or failed; how many award records
 * were retrieved for the grant; the sign-offs recorded since the brief was built; the research's statements and the customer's usable facts a
 * staff claim may cite; and the AI rule as the gate reads it.
 */
export async function loadStrategyPage(supabase: Supabase, clientId: number, applicationId: number) {
  const app = row(await supabase.from("grant_applications")
    .select("id, client_id, workspace_id, opportunity_id, stage, eligibility_decision, latest_check_id, latest_assessment_id, created_at, prep_track")
    .eq("id", applicationId).eq("client_id", clientId).maybeSingle(), "load the grant application");
  if (!app) return null;
  const client = row(await supabase.from("clients").select("agency_id, timezone").eq("id", clientId).maybeSingle(), "load the client");
  const [record, briefs, linked, profileId, chain] = await Promise.all([
    supabase.from("grant_opportunities").select(APPLICATION_RECORD).eq("id", app.opportunity_id).maybeSingle().then((r) => row(r, "load the grant")),
    supabase.from("grant_strategy_briefs").select(BRIEF_COLUMNS).eq("application_id", app.id).then((r) => rows(r, "load the strategy briefs")),
    supabase.from("grant_award_links").select("award_id", { count: "exact", head: true }).eq("opportunity_id", app.opportunity_id).then(({ count, error }) => {
      if (error) throw new Error(`Could not count the award records (database error ${error.code ?? "unknown"})`);
      return count ?? 0;
    }),
    supabase.rpc("grant_profile_current", { p_opportunity_id: app.opportunity_id }).then(({ data, error }) => {
      if (error) throw new Error(`Could not read the grant's research (database error ${error.code ?? "unknown"})`);
      return data;
    }),
    funderChainOf(supabase, app.opportunity_id),
  ]);
  if (!record || !client) return null;
  const { built, pending } = currentBriefs(briefs);
  const today = localDate(new Date(), client.timezone);
  const [claims, refs, signoffs, aiRule, statements, facts] = await Promise.all([
    built ? allRows((from, to) => supabase.from("grant_brief_claims").select(CLAIM_COLUMNS).eq("brief_id", built.id).order("position").order("id").range(from, to), "load the brief's claims") : [],
    built ? allRows((from, to) => supabase.from("grant_brief_claim_refs").select(REF_COLUMNS).eq("brief_id", built.id).order("id").range(from, to), "load the brief's sources") : [],
    built ? supabase.from("grant_step_signoffs").select(SIGNOFF_COLUMNS).eq("application_id", app.id).gte("recorded_at", built.built_at!).order("recorded_at", { ascending: false })
      .then((r) => rows(r, "load the sign-offs")) : [],
    loadAiRules(supabase, app.opportunity_id, client.agency_id, chain),
    profileId ? allRows((from, to) => supabase.rpc("grant_profile_visible_items", { p_profile_id: profileId }).range(from, to), "load the research's statements") : [],
    allRows((from, to) => supabase.from("grant_facts").select(`${SNAPSHOT_FACTS}, claim`).eq("workspace_id", app.workspace_id).order("id").range(from, to), "load the grant facts"),
  ]);

  // what the claims cite, one read per kind (a pattern's award records are counted, never read)
  const patterns = new Set(claims.filter((c) => c.claim_type === "historical_pattern").map((c) => c.id));
  const ids = (key: "fact_id" | "finding_id" | "requirement_id" | "profile_item_id" | "section_id" | "award_id" | "program_id") =>
    refs.flatMap((r) => (r[key] === null || (key === "award_id" && patterns.has(r.claim_id)) ? [] : [r[key] as number]));
  const [citedFacts, findings, requirements, items, awards, programs] = await Promise.all([
    byIds(ids("fact_id"), (part) => supabase.from("grant_facts").select("id, claim, source, quote, location, document_id, confirmed_at").eq("workspace_id", app.workspace_id)
      .in("id", part).then((r) => rows(r, "load the facts the brief cites"))),
    byIds(ids("finding_id"), (part) => supabase.from("grant_eligibility_findings").select("id, requirement_text, explanation, citation_url").eq("workspace_id", app.workspace_id)
      .in("id", part).then((r) => rows(r, "load the findings the brief cites"))),
    byIds(ids("requirement_id"), (part) => supabase.from("grant_requirements").select("id, requirement_text, citation_url, citation_section").in("id", part)
      .then((r) => rows(r, "load the rules the brief cites"))),
    byIds(ids("profile_item_id"), (part) => supabase.from("grant_profile_items").select("id, text, quote, page, claim_type, section_id").in("id", part)
      .then((r) => rows(r, "load the statements the brief cites"))),
    byIds(ids("award_id"), (part) => supabase.from("grant_awards").select(AWARD_COLUMNS).in("id", part).then((r) => rows(r, "load the award records the brief cites"))),
    byIds(ids("program_id"), (part) => supabase.from("grant_program_details").select("opportunity_id, funds_quote").in("opportunity_id", part)
      .then((r) => rows(r, "load the program details the brief cites"))),
  ]);
  const [sections, files] = await Promise.all([
    byIds([...ids("section_id"), ...items.flatMap((i) => (i.section_id === null ? [] : [i.section_id]))], (part) =>
      supabase.from("grant_knowledge_sections").select(SECTION_COLUMNS).in("id", part).then((r) => rows(r, "load the documents the brief cites"))),
    // the file names of the vault documents the cited facts quote: metadata of rows the facts name, as loadFactRecords reads them
    byIds(citedFacts.flatMap((f) => (f.document_id === null ? [] : [f.document_id])), (part) =>
      supabase.from("vault_documents").select("id, file_name").in("id", part).then((r) => rows(r, "load the documents the facts cite"))),
  ]);
  const by = <T extends { id: number }>(list: readonly T[]) => new Map(list.map((x) => [x.id, x]));
  const [factBy, findingBy, ruleBy, itemBy, awardBy, sectionBy, fileBy, claimBy] = [by(citedFacts), by(findings), by(requirements), by(items), by(awards), by(sections), by(files), by(claims)];
  const doc = (sectionId: number | null) => {
    const s = sectionId === null ? undefined : sectionBy.get(sectionId);
    const item = one(s?.item);
    return { page: s?.page_from ?? null, title: item?.title ?? null, url: httpsUrl(item?.source_url ?? null), retrievedAt: one(s?.version)?.retrieved_at ?? null };
  };
  const source = (r: (typeof refs)[number]): ClaimSource[] => {
    if (r.fact_id !== null) {
      const f = factBy.get(r.fact_id);
      return f ? [{ kind: "fact", claim: f.claim, quote: f.source === "document" ? f.quote : null, location: f.location, confirmedAt: f.confirmed_at,
        file: f.document_id === null ? null : (fileBy.get(f.document_id)?.file_name ?? null) }] : [];
    }
    if (r.finding_id !== null) {
      const f = findingBy.get(r.finding_id);
      return f ? [{ kind: "finding", text: f.requirement_text, explanation: f.explanation, url: httpsUrl(f.citation_url) }] : [];
    }
    if (r.requirement_id !== null) {
      const q = ruleBy.get(r.requirement_id);
      return q ? [{ kind: "requirement", text: q.requirement_text, url: httpsUrl(q.citation_url), section: q.citation_section }] : [];
    }
    if (r.profile_item_id !== null) {
      const i = itemBy.get(r.profile_item_id);
      return i ? [{ kind: "statement", text: i.text, analysis: i.claim_type !== "official_requirement", quote: i.quote, ...doc(i.section_id) }] : [];
    }
    if (r.section_id !== null) return [{ kind: "section", quote: r.quote, ...doc(r.section_id) }];
    if (r.award_id !== null) {
      const a = awardBy.get(r.award_id);
      return a ? [{ kind: "award", award: {
        id: a.id, recipient: a.recipient_name, title: a.title, amountCents: a.amount_obligated_cents, fiscalYear: a.fiscal_year, state: a.recipient_state,
        classes: a.recipient_classes, officialUrl: a.official_url, retrievedAt: a.retrieved_at, dataOrigin: a.data_origin, enrichedFrom: a.enriched_from,
      } }] : [];
    }
    // Task 43a: a program reference is the brief's own grant (grant_claim_valid), so its page is the record's official page
    if (r.program_id !== null) {
      const d = programs.find((x) => x.opportunity_id === r.program_id);
      return d ? [{ kind: "program", quote: d.funds_quote, url: httpsUrl(record.official_url) }] : [];
    }
    const c = r.ref_claim_id === null ? undefined : claimBy.get(r.ref_claim_id);
    return c ? [{ kind: "claim", text: c.text, claimType: c.claim_type as ClaimType, section: c.section,
      sourceKinds: refs.filter((x) => x.claim_id === c.id).map((x) => (x.award_id !== null ? "award" : "other")) }] : [];
  };
  const views = claims.map((c): ClaimView => {
    const own = refs.filter((r) => r.claim_id === c.id);
    const pattern = patterns.has(c.id) && own.some((r) => r.award_id !== null);
    return {
      id: c.id, section: c.section as BriefSectionKey, claimType: c.claim_type as ClaimType, text: c.text, origin: c.origin, needs: c.needs,
      neededFactKey: c.needed_fact_key, neededDocKind: c.needed_doc_kind, neededOther: c.needed_other,
      removed: c.removed_at && c.remove_note ? { note: c.remove_note, at: c.removed_at } : null,
      awardCount: pattern ? own.filter((r) => r.award_id !== null).length : null,
      sources: own.filter((r) => !(pattern && r.award_id !== null)).flatMap(source),
    };
  });
  // Task 42d fix round 1 (I-4, ruling T42b-b): only what grant_claim_valid lets a verified fact cite: a key's newest usable fact
  const usable = citableFacts(facts as (FactRow & { document_id: number | null; quote: string | null; claim: string })[], today);
  return {
    app, record, agencyId: client.agency_id, timeZone: client.timezone, today, brief: built, pending, claims: views, awardsRetrieved: linked, signoffs, aiRule,
    // what a staff claim may cite (spec §10.4): the research's published statements and the customer's usable facts, beside the brief's claims
    options: {
      items: statements.filter((i) => i.claim_type === "official_requirement").map((i) => ({ id: i.id, text: i.text })),
      facts: usable.map((f) => ({ id: f.id, text: f.claim })),
    },
  };
}
export type StrategyPage = NonNullable<Awaited<ReturnType<typeof loadStrategyPage>>>;
