// Authorization kinds (Funding Task 10, spec §7), in the order the document link shows them. The database checks the same list
// (authorization_texts.kind, authorizations.kind). The labels are for staff; clients see only the published text.
export const AUTH_KINDS = [
  "e_records",
  "data_sharing",
  "credit_pull",
  "application",
  "fee_terms",
  "texts",
  "privacy_notice",
  "report_import",
  "share_summary",
] as const;

export type AuthKind = (typeof AUTH_KINDS)[number];

export const AUTH_KIND_LABELS: Record<AuthKind, string> = {
  e_records: "Consent to electronic records",
  data_sharing: "Sharing with lenders",
  credit_pull: "Credit report authorization",
  application: "Application authorization",
  fee_terms: "Fee terms",
  texts: "Text messages",
  privacy_notice: "Privacy notice",
  report_import: "Credit report import",
  share_summary: "Sharing a summary for funding",
};

// Ruling FR7: only clients on the funding or credit-repair packs have authorization texts (the Authorizations settings tab and page).
export const isFundingPack = (packKey: string | null): boolean => packKey === "funding" || packKey === "credit-repair";

// The scope keys a request of each kind may hold (FR27), a copy of public.authorization_scope_keys, and the ones it must hold, a copy of
// public.authorization_scope_required: no box without its recipient (Task 13). tests/integration/document-link.test.ts ties both to SQL.
// A data-sharing or application box may name its recipient by lender instead (lender_ids and lender_names, Tasks 18, 23, 24), and a
// credit pull may name the lenders that check (Task 24).
export const AUTH_SCOPE_KEYS: Readonly<Record<AuthKind, readonly string[]>> = {
  e_records: [],
  data_sharing: ["data_classes", "lender_classes", "lender_ids", "lender_names"],
  credit_pull: ["lender_ids", "lender_names", "pull_type"],
  application: ["attested", "issuer", "lender_ids", "lender_names", "product"],
  // FX-0: the fee, an amount or a rate with what it applies to (one of them, the database checks); F2-B: the fee agreement's own 4 keys,
  // which only its exact terms carry (FEE_AGREEMENT_TERMS)
  fee_terms: ["agreement_version", "due_business_days", "fee_basis", "fee_bp", "fee_cents", "late_cents_per_business_day", "late_max_business_days"],
  texts: [],
  privacy_notice: [],
  report_import: [],
  share_summary: ["reports", "target_client_id", "target_name"],
};
export const AUTH_SCOPE_REQUIRED: Readonly<Record<AuthKind, readonly string[]>> = {
  e_records: [],
  data_sharing: ["lender_classes"],
  credit_pull: [],
  application: ["issuer"],
  fee_terms: [],
  texts: [],
  privacy_notice: [],
  report_import: [],
  share_summary: ["target_client_id", "target_name"],
};

// The kinds of lender and of shared data staff choose from. The /d/ page shows a scope's values as stored, so they are plain words,
// never codes (Task 12). The package check (Task 23) matches a lender's class against these words. Rulings FR36 and FR37: merchant cash
// advance and revenue-based financing providers are on the list; like every word here, they pass the claims check.
export const LENDER_CLASS_WORDS = [
  "Banks and SBA lenders",
  "Term loan lenders",
  "Equipment finance lenders",
  "Merchant cash advance providers",
  "Revenue-based financing providers",
  "Card issuers",
  "Personal loan lenders",
  // FR42: a marketplace passes the file to lenders of mixed kinds. A scope entry holds at most 60 characters; the ruling's wording with
  // "several lenders" is 61, so this says "many".
  "Lending marketplaces (they pass your file to many lenders)",
] as const;
// lenders.class (Task 18) in those words (FR36, FR37, FR42). A class code never appears in client-facing text: show its label.
export const LENDER_CLASS_LABELS = {
  mca: "Merchant cash advance providers",
  revenue_based: "Revenue-based financing providers",
  term: "Term loan lenders",
  equipment: "Equipment finance lenders",
  bank_sba: "Banks and SBA lenders",
  card_issuer: "Card issuers",
  personal: "Personal loan lenders",
  marketplace: "Lending marketplaces (they pass your file to many lenders)",
} as const satisfies Record<string, (typeof LENDER_CLASS_WORDS)[number]>;
export const DATA_CLASS_WORDS = ["Application", "Bank statements", "Tax returns", "Business documents", "ID documents", "Credit reports"] as const;

// FR29: the funding pack's product options (packs/overlays/funding.json, opportunity field "product"), in order, as
// public.funding_product_options() holds them. FR36 and FR37 add merchant cash advances and revenue-based financing.
export const FUNDING_PRODUCTS = [
  "Line of credit",
  "Term loan",
  "Business credit card",
  "SBA",
  "Equipment",
  "Merchant cash advance",
  "Revenue-based financing",
  "Personal loan",
  "0% card",
  "Consolidation loan",
] as const;

// `scope` (EN901, I1): read to tell the fee agreement's fee consent from another fee's; a row read without it counts as another fee's
export type AuthorizationRow = { id: number; contact_id: number | null; kind: string; status: string; revokes_id: number | null; captured_at: string; scope?: unknown };

// EN901 (I1): a fee consent is the fee agreement's (its scope has agreement_version) or another fee's; a revocation withdraws only its own sort
const agreementSort = (r: AuthorizationRow) => typeof r.scope === "object" && r.scope !== null && Object.hasOwn(r.scope, "agreement_version");
/** Whether a revocation of `r`'s contact and kind withdraws `grant` (FR25): the same kind, and for a fee consent the same sort (EN901, I1). */
export const sameSort = (r: AuthorizationRow, grant: AuthorizationRow): boolean =>
  r.contact_id === grant.contact_id && r.kind === grant.kind && (grant.kind !== "fee_terms" || agreementSort(r) === agreementSort(grant));

// Ruling FR25, as private.authorization_in_force and authorization_revoke read it: a grant is in force until a revocation points at it or
// a revocation of the same contact and kind (for a fee consent, of the same sort: EN901, I1) is captured after it. A deleted contact's grant
// (contact_id null) is never in force.
// ponytail: compares at millisecond precision, the database at microseconds; the database refuses the rare tie (22023).
export const inForce = (grant: AuthorizationRow, rows: AuthorizationRow[]): boolean =>
  grant.status === "granted" &&
  grant.contact_id !== null &&
  !rows.some((r) => r.status === "revoked" && (r.revokes_id === grant.id || (sameSort(r, grant) && Date.parse(r.captured_at) > Date.parse(grant.captured_at))));

// Whether a credit-pull grant's scope covers this lender, as package_check reads it (credit_pull_recipients): it names the lender by id,
// or by name when it names no ids, or names no lender at all. With no lender chosen, any grant covers (Task 25 carry 11).
export function pullCoversLender(scope: Record<string, unknown>, lender: { id: number; name: string } | null): boolean {
  if (lender === null) return true;
  if (Object.hasOwn(scope, "lender_ids")) return Array.isArray(scope.lender_ids) && scope.lender_ids.includes(lender.id);
  if (Object.hasOwn(scope, "lender_names")) return Array.isArray(scope.lender_names) && scope.lender_names.includes(lender.name);
  return true;
}

export type GivenGrant = { id: number; kind: AuthKind; captured_at: string; inForce: boolean };

// The grants to list, newest first, each in force or not (FR25) over all of the contact's rows. On a deal (dealId): its own grants and
// those given on no deal, so that every grant can be revoked somewhere; on the contact page: all of them.
export const givenGrants = (all: (AuthorizationRow & { opportunity_id: number | null })[], dealId?: number): GivenGrant[] =>
  all
    .filter((a) => a.status === "granted" && (dealId === undefined || a.opportunity_id === dealId || a.opportunity_id === null))
    .sort((a, b) => Date.parse(b.captured_at) - Date.parse(a.captured_at))
    .map((a) => ({ id: a.id, kind: a.kind as AuthKind, captured_at: a.captured_at, inForce: inForce(a, all) }));
