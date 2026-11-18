import "server-only";
// Phase 3 Task 8 (spec §7.4, §18): the knowledge search in one typed call, for the Knowledge page and Phase 4. Sections, through
// public.grant_knowledge_search (security invoker: the caller's own session decides what it reads). Award records have their own call,
// searchAwards (Task 10, ruling T10-b), and so do funder research statements, searchProfileItems (Task 22, as T10-b: our sentences are never
// shown as a document's text). A hit's headline is null unless its licence allows quoting; its matched words sit between HEADLINE_START and
// HEADLINE_STOP (words.ts, headlineParts).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database.types";
import type { ClaimType, ProfilePart } from "@/lib/grants/research/claims";
import { DOC_TYPE_WORDS, LICENCE_WORDS, SECTION_KIND_WORDS } from "./words";

export type KnowledgeFilters = {
  agencyId?: number | null; // only this agency's own items and the shared ones (fix round 1, M-7: the client's agency)
  funderId?: number | null; // the funder and its parents
  opportunityId?: number | null;
  assistanceListing?: string | null;
  docTypes?: readonly string[];
  sectionKinds?: readonly string[];
  licenceStatuses?: readonly string[];
  scope?: "global" | "funder" | "program" | null;
  includeSuperseded?: boolean;
  limit?: number; // 20 by default, at most 100
};

// heading, versionLabel and dataOrigin beyond the plan's fields: a section's own heading, the document's version, and test data (F4).
// attribution (fix round 1, I-2): the credit line an open licence asks for, shown with any quote of it (spec §7.2).
export type KnowledgeHit = {
  kind: "section" | "profile_item" | "award";
  id: number;
  title: string;
  heading: string | null;
  versionLabel: string | null;
  headline: string | null;
  licenceStatus: string | null;
  sourceUrl: string | null;
  retrievedAt: string | null;
  supersededBy: string | null; // the title of the item that replaced this one
  dataOrigin: string;
  attribution: string | null;
};

export const QUERY_MAX = 200;

export async function searchKnowledge(db: SupabaseClient<Database>, query: string, filters: KnowledgeFilters = {}): Promise<KnowledgeHit[]> {
  const q = query.trim().slice(0, QUERY_MAX);
  if (!q) return [];
  const f = filters;
  const p = Object.fromEntries(
    Object.entries({
      agency_id: f.agencyId, funder_id: f.funderId, opportunity_id: f.opportunityId, assistance_listing: f.assistanceListing, scope: f.scope,
      doc_type: f.docTypes?.length ? f.docTypes : null, section_kind: f.sectionKinds?.length ? f.sectionKinds : null,
      licence_status: f.licenceStatuses?.length ? f.licenceStatuses : null, include_superseded: f.includeSuperseded || null,
    }).filter(([, v]) => v !== null && v !== undefined),
  );
  const { data, error } = await db.rpc("grant_knowledge_search", { p_query: q, p_filters: p as Json, p_limit: f.limit ?? 20 });
  if (error) throw new Error(`Could not search the knowledge store (database error ${error.code ?? "unknown"})`);
  return (data ?? []).map((r) => ({
    kind: "section",
    id: r.section_id,
    title: r.title,
    heading: r.heading,
    versionLabel: r.version_label,
    headline: r.headline,
    licenceStatus: r.licence_status,
    sourceUrl: r.source_url,
    retrievedAt: r.retrieved_at,
    supersededBy: r.superseded_by_title,
    dataOrigin: r.data_origin,
    attribution: r.attribution_text,
  }));
}

// Phase 3 Task 10 (ruling T10-b): award records through public.grant_award_search (security invoker), with the same query cap. Rows as the
// database gives them: public records of money awarded, with their USAspending page and retrieval date.
export type AwardFilters = {
  funderId?: number | null; // the funder and its children
  assistanceListing?: string | null;
  fiscalYear?: number | null;
  recipientState?: string | null;
  recipientClass?: string | null;
  limit?: number; // 20 by default, at most 100
};
export type AwardHit = Database["public"]["Functions"]["grant_award_search"]["Returns"][number];

export async function searchAwards(db: SupabaseClient<Database>, query: string, filters: AwardFilters = {}): Promise<AwardHit[]> {
  const q = query.trim().slice(0, QUERY_MAX);
  if (!q) return [];
  const f = filters;
  const p = Object.fromEntries(
    Object.entries({
      funder_id: f.funderId, assistance_listing: f.assistanceListing, fiscal_year: f.fiscalYear, recipient_state: f.recipientState,
      recipient_class: f.recipientClass,
    }).filter(([, v]) => v !== null && v !== undefined),
  );
  const { data, error } = await db.rpc("grant_award_search", { p_query: q, p_filters: p as Json, p_limit: f.limit ?? 20 });
  if (error) throw new Error(`Could not search the award records (database error ${error.code ?? "unknown"})`);
  return data ?? [];
}

// Phase 3 Task 22: statements of funder research through public.grant_profile_item_search (security invoker), with the same query cap. Only
// research the caller's agency approved, as that agency sees it (its removed statements hidden). Rows as the database gives them: our
// sentence (statement, headline) beside the funder's quote and its document.
export type ProfileItemFilters = {
  agencyId?: number | null; // one of the caller's agencies: the client's
  funderId?: number | null; // the funder and its parents
  opportunityId?: number | null;
  parts?: readonly ProfilePart[];
  claimTypes?: readonly ClaimType[];
  limit?: number; // 20 by default, at most 100
};
export type ProfileItemHit = Database["public"]["Functions"]["grant_profile_item_search"]["Returns"][number];

export async function searchProfileItems(db: SupabaseClient<Database>, query: string, filters: ProfileItemFilters = {}): Promise<ProfileItemHit[]> {
  const q = query.trim().slice(0, QUERY_MAX);
  if (!q) return [];
  const f = filters;
  const p = Object.fromEntries(
    Object.entries({
      agency_id: f.agencyId, funder_id: f.funderId, opportunity_id: f.opportunityId, part: f.parts?.length ? f.parts : null,
      claim_type: f.claimTypes?.length ? f.claimTypes : null,
    }).filter(([, v]) => v !== null && v !== undefined),
  );
  const { data, error } = await db.rpc("grant_profile_item_search", { p_query: q, p_filters: p as Json, p_limit: f.limit ?? 20 });
  if (error) throw new Error(`Could not search the funder research (database error ${error.code ?? "unknown"})`);
  return data ?? [];
}

// ---------------------------------------------------------------- the Knowledge page's address

type Raw = Record<string, string | string[] | undefined>;
const param = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] : value) ?? ""; // the first when it repeats
const one =(raw: Raw, key: string, allowed: Readonly<Record<string, unknown>>) => {
  const v = param(raw[key]);
  return Object.hasOwn(allowed, v) ? v : "";
};

/** The Knowledge page's search from its address (?q, kind, doc, licence, funder, aln, old). A value it does not know is left out. */
export function knowledgeQuery(raw: Raw) {
  const q = param(raw.q).trim().slice(0, QUERY_MAX);
  const kind = one(raw, "kind", SECTION_KIND_WORDS);
  const doc = one(raw, "doc", DOC_TYPE_WORDS);
  const licence = one(raw, "licence", LICENCE_WORDS);
  const funder = /^[1-9]\d{0,17}$/.test(param(raw.funder)) ? param(raw.funder) : "";
  const aln = /^\d{2}\.\d{3}$/.test(param(raw.aln).trim()) ? param(raw.aln).trim() : "";
  const old = param(raw.old) === "1";
  const filters: KnowledgeFilters = {
    funderId: funder ? Number(funder) : null,
    assistanceListing: aln || null,
    docTypes: doc ? [doc] : [],
    sectionKinds: kind ? [kind] : [],
    licenceStatuses: licence ? [licence] : [],
    includeSuperseded: old,
  };
  return { q, values: { q, kind, doc, licence, funder, aln, old }, filters, filtered: Boolean(kind || doc || licence || funder || aln || old) };
}
