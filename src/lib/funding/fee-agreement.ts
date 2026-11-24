// The Fee Agreement (F2-B, funding F-2 spec §5.2 (a), Appendix A): Renan's own document ("Trifecta Fee Agreement 2026"), its 7 clauses
// word for word (no legal rewrite, D1), each initialled by the client, then their full name, signature and date. Pure, and safe for the
// browser: the portal's step 5 and Sign stop show the clauses, the link panel and the action send the terms. Its SQL twins are
// private.fee_agreement_body(), fee_agreement_sha256() and fee_agreement_terms() (the F2-B migration), pinned by
// tests/unit/funding/fee-agreement.test.ts and supabase/tests/funding_f2_agreement.test.sql through the hash and
// tests/fixtures/funding/fee-agreement-terms.json. A changed word fails the hash in both.

export const FEE_AGREEMENT_VERSION = 1;
export const FEE_AGREEMENT_TITLE = "Fee agreement 2026"; // its text's title (Settings, Authorizations); the client reads "Fee agreement"

export const CLAUSES = [
  "I agree that Trifecta Credit Solutions has a loan funding contingency fee of 10% of the total loan amount. The funding contingency fee is due to Trifecta Credit Solutions within 2 business days from receiving access to the funds. A late fee will accrue 2 business days after I receive access to the funds, the accruing late fees will be $25.00 each day Trifecta Credit Solutions accepts payment through their processing company FastAppPros LLC. Once funded you will receive an invoice. Invoices will be submitted through a third-party processing company that accepts check, debit or credit card, or through an ACH bank wire.",
  "I agree that by proceeding with Trifecta Credit Solutions that I am granting Trifecta Credit Solutions power of attorney to represent me, only in the act of the application and loan process, either written, electronically, verbally, or otherwise Trifecta Credit Solutions does not have the authority to either accept or decline any loan on my behalf. I grant Trifecta Credit Solutions the right to communicate with all lenders on my behalf verbally or through e-mail. I also grant access to my credit report and understand that Trifecta Credit Solutions may pull and view my credit report for up to 120 days from ending service with Trifecta Credit Solutions. This would only be required to verify if the loan was taken and if the loan funding contingency fee was not paid.",
  "I understand that Trifecta Credit Solutions may refer me to apply or have me applied from 3-6 different financial establishments. Some credit providers have direct relationships with, and some will use their expert placement skills to obtain my approvals. Each individual lender will do its own credit check.",
  "I will not utilize the same lenders that Trifecta Credit Solutions has applied or recommended to me for up to 120 days regarding an unsecured loan, revenue-based funding, equipment, or credit card lenders. If I decide to accept a loan with any lender that I was recommended or applied to, I understand that their funding contingency fee would be due at that time plus and applicable late charges.",
  "There will never be any application costs or fees to be paid up front. Fees would only be paid if I take the loan and only then after the loan funded to my account.",
  "I am under no obligation to accept any loan presented to me from Trifecta Credit Solutions.",
  "I understand that there will be a late fee of $25 per day if I am not able to make payment within 2 business days of receiving access to the funds.",
] as const;

// The hashed string: the 7 clause bodies, without their numbers, joined by a blank line, UTF-8, no trailing newline (2,515 characters).
export const FEE_AGREEMENT_BODY = CLAUSES.join("\n\n");
export const FEE_AGREEMENT_SHA256 = "4c1447ea87c939aa86d3b9ace34d478c7b4f062e8d845ddd87c6c3b75f61c18c";

// The fee consent the signature writes (D1, D2): 10% of the funded amount, due 2 business days after funding, $25 for each business day
// late, at most 100 business days [A]. Every SQL function that writes or compares the agreement's scope reads private.fee_agreement_terms().
export const FEE_AGREEMENT_TERMS = {
  fee_bp: 1000,
  fee_basis: "funded_amount",
  due_business_days: 2,
  late_cents_per_business_day: 2500,
  late_max_business_days: 100,
  agreement_version: FEE_AGREEMENT_VERSION,
} as const;

// The 4 keys only the agreement's scope holds (authorization_scope_valid refuses them on any other fee).
export const AGREEMENT_KEYS = ["due_business_days", "late_cents_per_business_day", "late_max_business_days", "agreement_version"] as const;

/** Whether a scope is exactly the agreement's terms (no key more, none less, no value changed). */
export function isAgreementScope(scope: unknown): boolean {
  if (scope === null || typeof scope !== "object" || Array.isArray(scope)) return false;
  const entries = Object.entries(scope);
  return entries.length === Object.keys(FEE_AGREEMENT_TERMS).length && entries.every(([k, v]) => (FEE_AGREEMENT_TERMS as Record<string, unknown>)[k] === v);
}

// Initials as the client types them next to a point: 1 to 10 characters the agreement's PDF can print (Latin-1, as its standard font),
// with at least one letter and no control character. The sign route and the page read the same rule.
const PRINTABLE = /^[\x20-\x7e\xa0-\xff]+$/;
export const MAX_INITIALS = 10;
export function initialsProblem(initials: string): boolean {
  const t = initials.trim();
  return Array.from(t).length < 1 || Array.from(t).length > MAX_INITIALS || !PRINTABLE.test(t) || !/\p{L}/u.test(t);
}

/**
 * EN901 (M5): a link still applies while it asks the application and that is not signed yet: step 5 then holds the fee agreement, and only
 * once it does not (on an open file) does the agreement's own Sign stop show. The portal page and the sign route read this one rule.
 */
export const stillApplying = (application: { asked: boolean; signed: boolean }): boolean => application.asked && !application.signed;
