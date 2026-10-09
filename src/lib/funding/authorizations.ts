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
