// Phase 3 Task 47 (spec §12.6, §13.3; task-47-carries.md): grants that may cover the services we sell. A program may cover them when its
// eligible_expense_types overlaps the agency's service_expense_types (computed, never stored; private.grant_may_cover_services is the SQL
// twin the strategy guard reads). Before staff discuss such a grant with the client they record that the client was told, in DISCLOSURE_TEXT's
// words, and a second person reviews it (grant_disclosure_record, grant_disclosure_review); until then the database refuses strategy work
// (GR037, GR038). The brief of such an application gets code's own risk claim (servicesRiskClaim). Pure; no I/O.
import type { BriefInputs, CodeClaim, Ref } from "../research/brief";

/** The expense types a program may pay for and an agency may sell (grant_program_details' and grant_settings' checks, 20261115004300). */
export const EXPENSE_TYPES = ["software", "crm", "website", "ecommerce", "marketing", "advertising", "training", "equipment", "consulting", "other"] as const;
export type ExpenseType = (typeof EXPENSE_TYPES)[number];

/** The disclosure's version; a new wording is a new version, which every grant needs recorded again (the guard reads this one). */
export const DISCLOSURE_VERSION = 1;
/** Spec §12.6, version 1, word for word: shown on the form and read to the client. */
export const DISCLOSURE_TEXT =
  "This grant may cover services that we sell. If you use the grant to buy them from us, we earn that revenue. You are free to buy from any vendor, and some programs require quotes from other vendors. Some grants have buying rules that require competing quotes, or that bar the firm that helped prepare the application from being the vendor. We will tell you when that applies. Our advice on whether to apply does not depend on whether you buy from us.";

/** How the client was told (grant_service_disclosures.told_how), in words. */
export const TOLD_HOW = { phone: "By phone", in_person: "In person", email: "By email", signed_document: "In a signed document" } as const;

/** Whether a program paying for `eligible` may cover what we sell (`sold`); an empty list on either side is none. */
export const mayCoverServices = (eligible: readonly string[], sold: readonly string[]): boolean => eligible.some((t) => sold.includes(t));

export const PAYMENT_BASES = ["reimbursement", "advance", "direct_to_vendor", "mixed", "not_stated"] as const;
export type PaymentBasis = (typeof PAYMENT_BASES)[number];
const PAYMENT: Readonly<Record<PaymentBasis, string>> = {
  reimbursement: "The client pays first and is paid back later, and only if the paperwork is accepted.", // spec §12.6
  advance: "The program pays the client before the money is spent, and the client reports how it was used.",
  direct_to_vendor: "The program pays the vendor directly, not the client.",
  mixed: "The program pays part before the client spends and part after.",
  not_stated: "The program does not say how or when it pays.",
};
/** How a program pays, in plain words, beside each program that may cover our services (spec §12.6). */
export const paymentWords = (basis: PaymentBasis): string => PAYMENT[basis];

// LIVE CHECK 16 (the controller, about 2026-11-22T17:50Z; the ledger, progress.md): the current text of each section on the official eCFR
// renderer (www.ecfr.gov's section pages refuse automated reads). Quoted word for word; never fetched or written by code.
export const CFR_200_318 = {
  cite: "2 CFR 200.318(c)(1)", quote: "must maintain written standards of conduct covering conflicts of interest",
  url: "https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-2?part=200&section=200.318",
} as const;
export const CFR_200_319 = {
  cite: "2 CFR 200.319(b)", quote: "must be excluded from competing on those procurements",
  url: "https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-2?part=200&section=200.319",
} as const;

/** Whether a program's text cites 2 CFR 200 (the Uniform Guidance): "2 CFR 200", "2 CFR Part 200", "2 C.F.R. § 200.318". */
export const cites2Cfr200 = (text: string): boolean => /(?<![\d.])2\s*C\.?\s*F\.?\s*R\.?\s*(?:part\s*|§\s*)?200(?![\d])/i.test(text);

/** What the brief reads of a grant that may cover our services (BriefInputs.services): whether federal buying rules may apply, and the
 *  program's own quote and vendor rules as its details record them (null: not stated). */
export type ServicesRisk = { federal: boolean; quotesRequired: number | null; approvedProvider: "yes" | "no" | "not_stated" };

const VENDOR_WORDS: Readonly<Record<ServicesRisk["approvedProvider"], string>> = {
  yes: "pays only vendors on its approved list", no: "does not limit which vendors it pays", not_stated: "does not say if it has an approved vendor list",
};
// fix round 1 (M-2): a blank count is a missing record (staff left it blank), never a statement of the program's
const quoteWords = (n: number | null) =>
  n === null ? "No number of competing quotes is recorded for the program" : n === 0 ? "The program requires no competing quotes"
  : `The program requires ${n} competing quote${n === 1 ? "" : "s"}`;

/**
 * The brief's risk for a grant that may cover our services (spec §12.6): code's own missing-evidence claim in section risks, naming the
 * program's quote, vendor and related-party rules; for a federal award, or a program whose documents cite 2 CFR 200, also 2 CFR 200.318(c)(1)
 * and 200.319(b) in LIVE CHECK 16's words, that the client may have to buy the service competitively from someone else, and marked for a grant
 * professional. It is the client's item (ruling T42b-a's test: the client chooses and buys from a vendor; telling them is the agency's part,
 * which the disclosure already holds), accepted by the client with a note. What creates the need is the research's own document, `cause`:
 * codeClaims passes its anchor (fix round 1, M-1: the section that cites 2 CFR 200 when one does, else the research's first section, else its
 * first statement; a program reference would read as the funds risk, which grant_brief_save compares with funds_limited). Null when the grant
 * may not cover our services, or there is no cause.
 */
export function servicesRiskClaim(i: Pick<BriefInputs, "services">, cause: Ref | null): CodeClaim | null {
  const s = i.services;
  if (!s || !cause) return null;
  const rules = `This grant may pay for services we sell. ${quoteWords(s.quotesRequired)}. It ${VENDOR_WORDS[s.approvedProvider]}, and its rule on related-party vendors, such as the firm helping with the application, is not recorded.`;
  const federal = ` Federal buying rules may apply: under ${CFR_200_318.cite} a recipient "${CFR_200_318.quote}", and under ${CFR_200_319.cite.replace("2 CFR ", "")} a contractor that drafts specifications "${CFR_200_319.quote}". So the client may have to buy the service competitively from someone else.`;
  return {
    key: "code.risks.services", section: "risks", claim_type: "missing_evidence", origin: "code", text: s.federal ? rules + federal : rules, confidence: null,
    refs: [{ kind: cause[0], id: cause[1], quote: null }], computed: null, needed_fact_key: null, needed_doc_kind: null,
    needed_other: "The client's choice of vendor, made knowing these buying rules", ...(s.federal ? { needs: "grant_professional" as const } : {}),
  };
}

/** The services risk's federal variant (only code writes a risk naming 2 CFR 200.318(c)(1)): the claim row links both CFR sections (fix round 1,
 *  M-1). A stored claim keeps no key, so this reads what code wrote. */
export const namesFederalBuyingRules = (c: { origin: string; section: string; text: string }): boolean =>
  c.origin === "code" && c.section === "risks" && c.text.includes(CFR_200_318.cite);
