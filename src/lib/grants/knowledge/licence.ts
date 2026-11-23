// Grant knowledge: what each licence status allows (spec §7.2), the licence a grant's own document enters with (ruling P3-12: only federal
// bodies' hosts are public domain; state and city .gov sites are not federal works), quote limits and re-check intervals (spec §7.3). Pure.
// The migrations 20261115000500_grants_knowledge.sql and its fix 20261115000510 hold the same licence and host rules in SQL, and
// 20261115004300_grants_programs.sql the state-or-local host rule.

export const LICENCE_USES = ["store", "quote", "summarize", "model_processing"] as const;
export type LicenceUse = (typeof LICENCE_USES)[number];

/** grant_knowledge_items.licence_status, the table's own list (20261115000500; handoff-types.test.ts compares them). */
export const LICENCE_STATUSES = ["public_domain_us_gov", "open_licence", "licensed", "permission_on_file", "agency_owned", "link_only", "excluded"] as const;
export type LicenceStatus = (typeof LICENCE_STATUSES)[number];
/** FR-1 fix round 1 (ruling FR-k): a licence the writer's packet names. Never "excluded": an excluded document is never cited, retrieved or
 *  quoted. */
export type SentLicenceStatus = Exclude<LicenceStatus, "excluded">;
/** The licence a packet may name, or null for an excluded document or a value outside the table's list. */
export const sentLicence = (status: string): SentLicenceStatus | null =>
  status !== "excluded" && (LICENCE_STATUSES as readonly string[]).includes(status) ? (status as SentLicenceStatus) : null;

// The columns of grant_knowledge_items the rule reads; licence_status is a string, as the database types give it.
export type LicenceFields = {
  licence_status: string;
  licence_scope: readonly string[] | null;
  licence_expires_on: string | null; // YYYY-MM-DD
  revoked_at: string | null;
};

// The registrable domains of federal bodies (plan values table). Only these, .mil and .fed.us are public_domain_us_gov. Task 43a fix round 1
// (M-1, ruling T43a-d): doe.gov, neh.gov and sbir.gov, the federal grant-making bodies the repo itself names (doe.gov as the contact domain
// id.doe.gov in a recorded Grants.gov notice; neh.gov and sbir.gov as the knowledge seed's NEH and SBA sources); a host is added only when
// the repo shows it, never guessed. private.grant_knowledge_federal_host
// (20261115004310) is the same list.
export const FEDERAL_DOMAINS: readonly string[] = [
  "grants.gov", "nsf.gov", "nih.gov", "hhs.gov", "energy.gov", "usda.gov", "sba.gov", "ed.gov", "commerce.gov", "eda.gov", "osti.gov", "ftc.gov",
  "ecfr.gov", "govinfo.gov", "federalregister.gov", "sam.gov", "usaspending.gov", "doe.gov", "neh.gov", "sbir.gov",
];

export const STATE_LOCAL_QUOTE_WORDS = 30;

// today: YYYY-MM-DD. A licence still allows on its expiry day.
export function licenceAllows(item: LicenceFields, use: LicenceUse, today: string): boolean {
  if (item.revoked_at !== null || (item.licence_expires_on !== null && item.licence_expires_on < today)) return false;
  const scope = item.licence_scope ?? [];
  switch (item.licence_status) {
    case "public_domain_us_gov":
    case "agency_owned":
      return true;
    case "open_licence": // one that permits commercial use and derivatives is recorded with every use in its scope; any other is link_only
      return LICENCE_USES.every((u) => scope.includes(u));
    case "licensed":
    case "permission_on_file":
      return scope.includes(use);
    default: // link_only, excluded
      return false;
  }
}

// A plain host name, as the migration's address check requires (fix round 1: no trailing dot, no user info, no backslash).
const PLAIN_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;

/** A federal body's host: under FEDERAL_DOMAINS, .mil or .fed.us. The licence and the fetcher (hostAllowed) both read it (Task 13b). */
export function federalHost(host: string): boolean {
  const h = host.toLowerCase();
  return PLAIN_HOST.test(h) && (h.endsWith(".mil") || h.endsWith(".fed.us") || FEDERAL_DOMAINS.some((d) => h === d || h.endsWith(`.${d}`)));
}

/**
 * Task 43a (Gate 3A M-3, ruling G3A-d): a state, county or city host, which is never public_domain_us_gov (17 U.S.C. 105 covers federal works
 * only): a .gov host federalHost does not name (ruling P3-12 counts only FEDERAL_DOMAINS, .mil and .fed.us as federal, so ca.gov, boston.gov
 * and a federal body outside the list, such as epa.gov, all count here), or one in the .us locality namespace (state.nj.us, ci.berkeley.ca.us;
 * never .fed.us). private.grant_knowledge_state_local_host is this rule in SQL; both answer the same cases.
 */
export function stateLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  return PLAIN_HOST.test(h) && !federalHost(h) && (h.endsWith(".gov") || /(^|\.)[a-z]{2}\.us$/.test(h));
}

// Throws a RangeError for a host that is not a plain host name: the migration refuses its address the same way.
export function autoLicence(host: string): {
  licence_status: "public_domain_us_gov" | "link_only";
  licence_basis: string;
  max_quote_words: number | null;
} {
  const h = host.toLowerCase();
  if (!PLAIN_HOST.test(h)) throw new RangeError("autoLicence: not a plain host name");
  return federalHost(h)
    ? { licence_status: "public_domain_us_gov", licence_basis: `17 U.S.C. 105; federal notice from ${h}`, max_quote_words: null }
    : { licence_status: "link_only", licence_basis: `Not a federal work (${h}): link only`, max_quote_words: STATE_LOCAL_QUOTE_WORDS };
}

export function quoteWithinLimit(quote: string, maxQuoteWords: number | null): boolean {
  return maxQuoteWords === null || quote.split(/\s+/).filter(Boolean).length <= maxQuoteWords;
}

const PURSUED_DOCS = ["nofo", "application_guide", "rubric", "faq"];
const GUIDANCE_DOCS = ["notice", "policy_guide", "guidance_page", "reviewer_guidance", "form_instructions"];
const NEVER_SCHEDULED = ["sample_application", "playbook"]; // never fetched (spec §7.3): reviewed by hand

// Days between fetches; null: not fetched on a schedule (a grant's own documents only while it is pursued; samples and playbooks by hand).
// Task 13 fix round 1 (ruling T13-c): a grant's own document (`program` scope) of a type with no rule, as Task 7 registers them ("other"),
// is re-checked weekly, as a NOFO. private.grant_freshness_days is this rule in SQL; both are tested on the same cases.
export function freshnessDays(docType: string, pursued: boolean, scope?: string): number | null {
  if (PURSUED_DOCS.includes(docType)) return pursued ? 7 : null;
  if (GUIDANCE_DOCS.includes(docType)) return 90;
  if (docType === "regulation") return 180;
  return scope === "program" && !NEVER_SCHEDULED.includes(docType) ? 7 : null;
}

const DAY_MS = 86_400_000;
/**
 * Task 28b (the 27a carry): whether a document is past its freshness window ("Check the official page again"), the one rule for the profile
 * page and the E5 eval. It counts from the later of its retrieval and a check that found it unchanged (`confirmedAt`), and it is stale only
 * once strictly more days than freshnessDays have passed. `pursued` and `scope` are freshnessDays' own (a grant's NOFO, a program document).
 */
export function isStale(item: { retrievedAt: Date; confirmedAt: Date | null; docType: string; pursued?: boolean; scope?: string }, today: Date): boolean {
  const days = freshnessDays(item.docType, item.pursued ?? false, item.scope);
  const from = Math.max(item.retrievedAt.getTime(), item.confirmedAt?.getTime() ?? -Infinity);
  return days !== null && today.getTime() - from > days * DAY_MS;
}

// Task 8 fix round 1 (ruling T8-a: spec §7.2, §7.3 win over the plan): a link-only or excluded document is never fetched. We keep its title,
// link and our note only, so the fetch job ends on it without a request, a licence check that leaves it link only queues none, and Check again
// is neither offered nor taken for it. Task 9 fix round 1 (ruling T9-e, spec §7.3): nor is a sample application, whatever its licence says
// (grant_knowledge_item_review keeps one link only; the job is given the document type as well). Task 13b: every caller passes the item's
// document type (null only where there is no item, as for the search's licence filter). Gate 3A M-2 (spec §7.2): an open licence that allows
// nothing (no commercial use or derivatives, which the form records as an empty scope) is link only too; grant_knowledge_version_save and
// both branches of private.grant_research_daily hold the same rule.
export const neverFetched = (licenceStatus: string, docType: string | null, licenceScope: readonly string[] | null): boolean =>
  licenceStatus === "link_only" || licenceStatus === "excluded" || docType === "sample_application" || (licenceStatus === "open_licence" && !licenceScope?.length);

export const REVIEW_STATUSES = ["public_domain_us_gov", "open_licence", "licensed", "permission_on_file", "link_only", "excluded"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/**
 * The licence check's choices and where it starts (the review form). A sample application is its applicant's copyrighted work: Link only or
 * Exclude, starting on Link only (ruling T9-e, spec §5.8). Otherwise licensed and permission_on_file are one agency's (refused on a shared
 * item), a state, county or city page is never offered Public domain (stateLocalHost; Task 43a), and a federal body's page starts on Public
 * domain with its 17 U.S.C. 105 basis, any other on Link only.
 */
export function reviewChoices(item: { host: string | null; docType: string; shared: boolean }): { statuses: ReviewStatus[]; status: ReviewStatus; basis: string } {
  if (item.docType === "sample_application") return { statuses: ["link_only", "excluded"], status: "link_only", basis: "" };
  const stateLocal = item.host !== null && stateLocalHost(item.host);
  const statuses = REVIEW_STATUSES.filter((s) => !(item.shared && (s === "licensed" || s === "permission_on_file")) && !(stateLocal && s === "public_domain_us_gov"));
  try {
    const auto = item.host ? autoLicence(item.host) : null;
    if (auto?.licence_status === "public_domain_us_gov") return { statuses, status: "public_domain_us_gov", basis: auto.licence_basis };
  } catch {
    // not a plain host name: the address check refused it already
  }
  return { statuses, status: "link_only", basis: "" };
}

/** "Check again" (review M-6): a document with an address whose licence check is recorded and in force, and that may be fetched at all. */
export const mayFetchAgain = (d: { hasUrl: boolean; reviewed: boolean; licenceStatus: string; licenceScope: readonly string[] | null; docType: string; revoked: boolean; expired: boolean }): boolean =>
  d.hasUrl && d.reviewed && !neverFetched(d.licenceStatus, d.docType, d.licenceScope) && !d.revoked && !d.expired;
