// The fee agreement (F2-B, funding F-2 spec §5.2 (a); broker P0 Task 12): a template of 7 clauses, each initialled by the client, then
// their full name, signature and date. Each broker fills it with its company and numbers and publishes it once per copy
// (scripts/publish-fee-agreement.ts calls public.fee_agreement_publish); the database keeps the published text, its SHA-256 and its terms,
// and private.fee_agreement_body(), fee_agreement_sha256() and fee_agreement_terms() read them. Pure, and safe for the browser.

export const FEE_AGREEMENT_TITLE = "Fee agreement"; // its text's title (Settings, Authorizations)

// Renan's clause wording with the company, the numbers and the invoicing sentence made generic (two typos fixed). In the lawyer packet.
export const FEE_AGREEMENT_TEMPLATE: readonly string[] = [
  "I agree that {company} has a loan funding contingency fee of {fee_percent}% of the total loan amount. The funding contingency fee is due to {company} within {due_days} business days from receiving access to the funds. A late fee of {late_dollars} for each business day will accrue starting {due_days} business days after I receive access to the funds, until {company} receives payment. Once funded you will receive an invoice, payable by check, debit or credit card, or ACH bank transfer.",
  "I agree that by proceeding with {company} I am granting {company} power of attorney to represent me, only in the act of the application and loan process, either written, electronically, verbally, or otherwise. {company} does not have the authority to either accept or decline any loan on my behalf. I grant {company} the right to communicate with all lenders on my behalf verbally or through e-mail. I also grant access to my credit report and understand that {company} may pull and view my credit report for up to {noncirc_days} days from ending service with {company}. This would only be required to verify if the loan was taken and if the loan funding contingency fee was not paid.",
  "I understand that {company} may refer me to apply or have me applied with several different financial establishments. Some credit providers have direct relationships with, and some will use their expert placement skills to obtain my approvals. Each individual lender will do its own credit check.",
  "I will not use the same lenders that {company} has applied or recommended to me for up to {noncirc_days} days regarding an unsecured loan, revenue-based funding, equipment, or credit card lenders. If I decide to accept a loan with any lender that I was recommended or applied to, I understand that the funding contingency fee would be due at that time plus any applicable late charges.",
  "There will never be any application costs or fees to be paid up front. Fees would only be paid if I take the loan and only then after the loan funded to my account.",
  "I am under no obligation to accept any loan presented to me from {company}.",
  "I understand that there will be a late fee of {late_dollars} per business day if I am not able to make payment within {due_days} business days of receiving access to the funds.",
];

/** The terms the signature writes as the fee consent's scope (fee_bp: basis points of the funded amount). */
export type FeeAgreementTerms = {
  fee_bp: number;
  fee_basis: "funded_amount";
  due_business_days: number;
  late_cents_per_business_day: number;
  late_max_business_days: number;
  agreement_version: number;
};

/** What a broker fills the template with. */
export type FeeAgreementInput = {
  company: string;
  feePercent: number;
  dueBusinessDays: number;
  lateDollarsPerBusinessDay: number;
  lateMaxBusinessDays: number;
  nonCircumventionDays: number;
};

/** The published agreement, as public.fee_agreement_current() returns it. history: the hex of every version published, oldest first. */
export type FeeAgreement = { clauses: readonly string[]; body: string; sha256: string; terms: FeeAgreementTerms; history: readonly string[] };

const dollars = (amount: number) => `$${amount.toFixed(2)}`;
const percent = (value: number) => String(Number(value.toFixed(2)));

/** The template filled with a broker's company and numbers, and the terms that go with it. */
export function renderFeeAgreement(input: FeeAgreementInput, version: number): { clauses: string[]; terms: FeeAgreementTerms } {
  const values: Record<string, string> = {
    company: input.company.trim(),
    fee_percent: percent(input.feePercent),
    due_days: String(input.dueBusinessDays),
    late_dollars: dollars(input.lateDollarsPerBusinessDay),
    noncirc_days: String(input.nonCircumventionDays),
  };
  const clauses = FEE_AGREEMENT_TEMPLATE.map((clause) => clause.replace(/\{([a-z_]+)\}/g, (_, key: string) => values[key]!));
  const terms: FeeAgreementTerms = {
    fee_bp: Math.round(input.feePercent * 100),
    fee_basis: "funded_amount",
    due_business_days: input.dueBusinessDays,
    late_cents_per_business_day: Math.round(input.lateDollarsPerBusinessDay * 100),
    late_max_business_days: input.lateMaxBusinessDays,
    agreement_version: version,
  };
  return { clauses, terms };
}

// The 4 keys only the agreement's scope holds (authorization_scope_valid refuses them on any other fee).
export const AGREEMENT_KEYS = ["due_business_days", "late_cents_per_business_day", "late_max_business_days", "agreement_version"] as const;

/** Whether a scope is exactly the published agreement's terms (no key more, none less, no value changed). */
export function isAgreementScope(scope: unknown, terms: FeeAgreementTerms): boolean {
  if (scope === null || typeof scope !== "object" || Array.isArray(scope)) return false;
  const entries = Object.entries(scope);
  return entries.length === Object.keys(terms).length && entries.every(([k, v]) => (terms as Record<string, unknown>)[k] === v);
}

const TERM_KEYS = ["agreement_version", "due_business_days", "fee_basis", "fee_bp", "late_cents_per_business_day", "late_max_business_days"];
const whole = (value: unknown, min: number) => Number.isSafeInteger(value) && (value as number) >= min;

/**
 * Broker P0 Task 13: whether a scope has the shape of an agreement's terms, whichever version (an agreement signed before a republish
 * keeps its own terms). The pages that describe or refuse a scope read this; the action that asks for the agreement and the sign route
 * hold a scope to the published terms with isAgreementScope.
 */
export function isAgreementShaped(scope: unknown): boolean {
  if (scope === null || typeof scope !== "object" || Array.isArray(scope)) return false;
  const s = scope as Record<string, unknown>;
  return (
    Object.keys(s).sort().join() === TERM_KEYS.join() &&
    s.fee_basis === "funded_amount" &&
    whole(s.fee_bp, 1) &&
    whole(s.due_business_days, 0) &&
    whole(s.late_cents_per_business_day, 1) &&
    whole(s.late_max_business_days, 1) &&
    whole(s.agreement_version, 1)
  );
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
