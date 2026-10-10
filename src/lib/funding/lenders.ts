// The words and fields of the lender screens (Funding Task 21, spec §5.3). Pure: the lender pages, their forms and the actions import it.
// A code (a class, a status, a channel, a criterion column) never reaches a screen as itself: each one has its words here, and what a
// lender or an agreement does not state reads "not stated", never a market figure (spec §5.3; DL §4.2).
import { formatMoney } from "@/lib/format";
import { pct } from "@/lib/proposals/figure";
import { CLASS_LABELS, type VaultClass } from "@/lib/vault/files";
import { LENDER_CLASS_LABELS } from "./authorizations";
import { LENDER_STATUS_WORDS, type LenderStatus } from "./match";

export const NOT_STATED = "not stated";

// ---------------------------------------------------------------- lenders

export const LENDER_STATUSES = ["prospect", "applying", "active", "paused", "offboarded"] as const satisfies readonly LenderStatus[];
export type LenderClass = keyof typeof LENDER_CLASS_LABELS;
export const LENDER_CLASSES = Object.keys(LENDER_CLASS_LABELS) as LenderClass[];

// How a lender's status reads (carry 3): the matching words for prospect, applying and active (FR37(b)); paused and offboarded say what
// they do (spec §5.3, DL §9.1).
export function lenderStatusWords(status: LenderStatus, hasActiveAgreement: boolean): string {
  if (status === "paused") return "Paused: left out of matching; open files continue";
  if (status === "offboarded") return "Offboarded: records kept";
  if (status === "active") return hasActiveAgreement ? LENDER_STATUS_WORDS.active : LENDER_STATUS_WORDS.activeNoAgreement;
  return LENDER_STATUS_WORDS[status];
}

// The status buttons of the lender page, each with what it does. Pause and Offboard are what staff use in place of deleting (FR39).
export const STATUS_BUTTONS: Record<LenderStatus, { button: string; effect: string }> = {
  prospect: { button: "Mark as not applied yet", effect: "Listed in matching as a program to join." },
  applying: { button: "Mark as applying", effect: "Listed in matching while the application is open." },
  active: { button: "Mark as active", effect: "Listed in matching; files go to it once an agreement is on file." },
  paused: { button: "Pause", effect: "Leaves matching; open files continue." },
  offboarded: { button: "Offboard", effect: "Leaves matching and keeps every record." },
};

export const CHANNELS = ["portal", "email", "api", "online_application"] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABELS: Record<Channel, string> = { portal: "Lender portal", email: "Email", api: "API", online_application: "Online application" };

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export const turnTimeWords = (hours: number | null) => (hours === null ? NOT_STATED : plural(hours, "hour"));
export const yesNo = (value: boolean | null) => (value === null ? NOT_STATED : value ? "Yes" : "No");

// A date column ("2027-01-31") as "Jan 31, 2027": a calendar day, so read in UTC.
export const dayWords = (iso: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso));

export type LenderListRow = {
  id: number;
  name: string;
  class: string;
  status: LenderStatus;
  channel: string | null;
  turn_time_hours: number | null;
  hasActiveAgreement: boolean;
};

// One row of the lenders list in words (a code the words do not know shows as "not stated", never as itself).
export const lenderListWords = (l: LenderListRow) => ({
  kind: Object.hasOwn(LENDER_CLASS_LABELS, l.class) ? LENDER_CLASS_LABELS[l.class as LenderClass] : NOT_STATED,
  status: lenderStatusWords(l.status, l.hasActiveAgreement),
  channel: l.channel !== null && Object.hasOwn(CHANNEL_LABELS, l.channel) ? CHANNEL_LABELS[l.channel as Channel] : NOT_STATED,
  turnTime: turnTimeWords(l.turn_time_hours),
  agreement: l.hasActiveAgreement ? "Yes" : "No",
});

export const CREDENTIALS_HINT = "Where the login is kept, for example: the agency password manager. Never type the password here.";
export const CREDENTIALS_PASSWORD = "That looks like a password. Say where the login is kept instead.";
// The database's check (lenders.credentials_location): a guard against pasting "password: ...", not a detector.
export const looksLikePassword = (text: string) => /password\s*:/i.test(text);

// ---------------------------------------------------------------- agreements

type TermKind = "date" | "months" | "days" | "yesno" | "money" | "text";
// Every term of lender_agreements, in the order the page shows them. `section`: the term can name the agreement section it comes from.
export const AGREEMENT_TERMS = [
  { key: "signed_on", label: "Signed on", kind: "date", section: true },
  { key: "ends_on", label: "Ends on", kind: "date", section: true },
  { key: "term_months", label: "Term", kind: "months", section: true },
  { key: "auto_renew", label: "Renews by itself", kind: "yesno", section: true },
  { key: "notice_days", label: "Notice to end it", kind: "days", section: true },
  { key: "renewal_check_days", label: "Check before it renews", kind: "days", section: true },
  { key: "clawback_days", label: "Clawback window", kind: "days", section: true },
  { key: "clawback_returns_after_repayment", label: "Clawed-back commission returns after full repayment", kind: "yesno", section: true },
  { key: "extra_client_fee_allowed", label: "A client fee on top is allowed", kind: "yesno", section: true },
  { key: "volume_minimum_cents", label: "Volume minimum", kind: "money", section: true },
  { key: "non_circumvention", label: "Non-circumvention", kind: "text", section: true },
  { key: "prospect_protection", label: "Prospect protection", kind: "text", section: true },
  { key: "exclusivity", label: "Exclusivity", kind: "text", section: true },
  { key: "insurance_duty", label: "Insurance duty", kind: "text", section: true },
  { key: "data_security_duty", label: "Data security duty", kind: "text", section: true },
  { key: "counsel_reviewed_on", label: "Counsel reviewed on", kind: "date", section: false },
] as const satisfies readonly { key: string; label: string; kind: TermKind; section: boolean }[];
export type TermKey = (typeof AGREEMENT_TERMS)[number]["key"];
export type AgreementTerms = Record<TermKey, string | number | boolean | null>;

export const ENDS_ON_HINT = "The agreement file is kept 5 years after this date. Moving the date earlier later does not shorten that.";
export const AGREEMENT_FILE = "Attach the signed agreement file (a lender agreement), not another document.";

// A stored term as the agreement form shows it: yes/no as "yes" or "no", cents as dollars, "" when not stated.
export function termFormValue(kind: TermKind, value: string | number | boolean | null): string {
  if (value === null) return "";
  if (kind === "yesno") return value ? "yes" : "no";
  if (kind === "money") return (Number(value) / 100).toFixed(2);
  return String(value);
}

function termValue(kind: TermKind, value: string | number | boolean): string {
  if (kind === "date") return dayWords(String(value));
  if (kind === "months") return plural(Number(value), "month");
  if (kind === "days") return plural(Number(value), "day");
  if (kind === "yesno") return value ? "Yes" : "No";
  if (kind === "money") return formatMoney(Number(value));
  return String(value);
}

// Each term in words: its value and, beside a stated term, the section it comes from; "not stated" for every null.
export function agreementTermWords(terms: AgreementTerms, sectionRefs: unknown): { key: TermKey; label: string; value: string; section: string | null }[] {
  const refs = typeof sectionRefs === "object" && sectionRefs !== null && !Array.isArray(sectionRefs) ? (sectionRefs as Record<string, unknown>) : {};
  return AGREEMENT_TERMS.map(({ key, label, kind }) => {
    const value = terms[key];
    const ref = refs[key];
    return value === null
      ? { key, label, value: NOT_STATED, section: null }
      : { key, label, value: termValue(kind, value), section: typeof ref === "string" && ref.trim() ? ref.trim() : null };
  });
}

// ---------------------------------------------------------------- commission rules

export const COMMISSION_BASES = ["funded_amount", "net_disbursed", "other"] as const;
export type CommissionBasis = (typeof COMMISSION_BASES)[number];
export const BASIS_LABELS: Record<CommissionBasis, string> = { funded_amount: "the funded amount", net_disbursed: "the net disbursed", other: "another basis" };
// Basis points as a form shows them, as a percent (999 is "9.99"); "" when not stated.
export const percentFormValue = (bp: number | null) => (bp === null ? "" : String(bp / 100));

export const MONEY_ONLY = "Only people with money access can change commission rules.";

export type CommissionRuleRow = {
  id: number;
  product: string | null;
  position: number | null;
  rate_bp: number | null;
  basis: string | null;
  payout_timing: string | null;
  payout_days: number | null;
  renewal_rate_bp: number | null;
  section_ref: string | null;
};

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
const basisWords = (basis: string | null) => (basis !== null && Object.hasOwn(BASIS_LABELS, basis) ? BASIS_LABELS[basis as CommissionBasis] : NOT_STATED);

// A rule in words, every unstated part saying so.
export const commissionRuleWords = (r: CommissionRuleRow) => [
  ["Product", r.product ?? "Every product"],
  ["Position", r.position === null ? "Any position" : `${ordinal(r.position)} position`],
  ["Rate", r.rate_bp === null ? NOT_STATED : `${pct(r.rate_bp / 10_000)}${r.basis === null ? " (basis not stated)" : ` of ${basisWords(r.basis)}`}`],
  ["Paid", [r.payout_timing, r.payout_days === null ? null : `within ${plural(r.payout_days, "day")}`].filter(Boolean).join(", ") || NOT_STATED],
  ["Renewal rate", r.renewal_rate_bp === null ? NOT_STATED : pct(r.renewal_rate_bp / 10_000)],
  ["Section", r.section_ref ?? NOT_STATED],
] as const;

// ---------------------------------------------------------------- criteria

// The funding pack's entity_type options (packs/overlays/funding.json; a test keeps them equal). The criteria editor offers exactly these.
export const ENTITY_TYPES = ["LLC", "Corporation", "S corporation", "Partnership", "Sole proprietorship", "Nonprofit"] as const;

type CriterionKind = "count" | "money" | "percent" | "text" | "states" | "list" | "choice" | "entity" | "documents";
// Every criterion column of lender_criteria (a test keeps this list equal to the database's source check), in the order the page shows
// them. Money is typed in dollars and stored in cents; a percent is stored in basis points.
export const CRITERIA = [
  { key: "min_score", label: "Minimum credit score", kind: "count", min: 300, max: 900 },
  { key: "score_model", label: "Score model", kind: "text", max: 60 },
  { key: "min_months", label: "Minimum months in business", kind: "count", min: 0, max: 1200 },
  { key: "min_monthly_revenue_cents", label: "Minimum monthly revenue", kind: "money", min: 0 },
  { key: "min_annual_revenue_cents", label: "Minimum annual revenue", kind: "money", min: 1 },
  { key: "min_avg_deposits_cents", label: "Minimum average monthly deposits", kind: "money", min: 0 },
  { key: "min_avg_daily_balance_cents", label: "Minimum average daily balance", kind: "money", min: 0 },
  { key: "max_nsfs_90d", label: "Maximum NSFs in 90 days", kind: "count", min: 0, max: 1000 },
  { key: "max_negative_days_90d", label: "Maximum negative days in 90 days", kind: "count", min: 0, max: 90 },
  { key: "max_positions", label: "Maximum open positions", kind: "count", min: 0, max: 20 },
  { key: "entity_types", label: "Entity types it funds", kind: "entity" },
  { key: "bankruptcy_rule", label: "Bankruptcy", kind: "choice", options: { no_open: "No open bankruptcy", allowed: "An open bankruptcy is allowed" } },
  { key: "excluded_states", label: "States it does not fund", kind: "states" },
  { key: "excluded_industries", label: "Industries it does not fund", kind: "list" },
  { key: "min_amount_cents", label: "Smallest amount", kind: "money", min: 0 },
  { key: "max_amount_cents", label: "Largest amount", kind: "money", min: 0 },
  { key: "min_term_months", label: "Shortest term in months", kind: "count", min: 0, max: 1200 },
  { key: "max_term_months", label: "Longest term in months", kind: "count", min: 0, max: 1200 },
  { key: "pull_type", label: "Credit pull", kind: "choice", options: { soft: "Soft pull", hard: "Hard pull" } },
  { key: "hard_pull_when", label: "When it pulls hard", kind: "text", max: 500 },
  { key: "required_documents", label: "Documents it needs", kind: "documents" },
  { key: "max_dti_bp", label: "Maximum debt-to-income", kind: "percent" },
  { key: "min_annual_income_cents", label: "Minimum annual income", kind: "money", min: 0 },
] as const satisfies readonly { key: string; label: string; kind: CriterionKind; min?: number; max?: number; options?: Record<string, string> }[];
export type CriterionKey = (typeof CRITERIA)[number]["key"];
export type CriterionValue = number | string | string[] | null;
export type Sources = Partial<Record<CriterionKey, { source: string; verified_on: string; url?: string }>>;

export const SOURCE_MISSING = "Say where this rule comes from";

// A stated value in words (a list joined, money in dollars, basis points as a percent, a code in its words).
export function criterionWords(key: CriterionKey, value: Exclude<CriterionValue, null>): string {
  const spec = CRITERIA.find((c) => c.key === key)!;
  const list = Array.isArray(value) ? value : [String(value)];
  switch (spec.kind) {
    case "money":
      return formatMoney(Number(value));
    case "percent":
      return pct(Number(value) / 10_000);
    case "choice":
      return (spec.options as Record<string, string>)[String(value)] ?? NOT_STATED;
    case "documents":
      return list.map((k) => (Object.hasOwn(CLASS_LABELS, k) ? CLASS_LABELS[k as VaultClass] : NOT_STATED)).join(", ");
    default:
      return list.join(", ");
  }
}

// A stored value as the form shows it: dollars for cents, a percent for basis points, one entry per line for a list.
export function criterionFormValue(key: CriterionKey, value: CriterionValue): string | string[] {
  if (value === null) return "";
  const kind = CRITERIA.find((c) => c.key === key)!.kind;
  if (kind === "money") return (Number(value) / 100).toFixed(2);
  if (kind === "percent") return percentFormValue(Number(value));
  if (kind === "entity" || kind === "documents") return value as string[];
  if (kind === "states") return (value as string[]).join(", ");
  if (kind === "list") return (value as string[]).join("\n");
  return String(value);
}

// What the lender page reads of a criteria row and passes to the browser: the criterion columns (CRITERIA, in its order; a test keeps
// them equal), id, product and sources. Named, so a column added later is not sent until it is listed here.
export const CRITERIA_COLUMNS =
  "id, product, sources, min_score, score_model, min_months, min_monthly_revenue_cents, min_annual_revenue_cents, min_avg_deposits_cents, min_avg_daily_balance_cents, max_nsfs_90d, max_negative_days_90d, max_positions, entity_types, bankruptcy_rule, excluded_states, excluded_industries, min_amount_cents, max_amount_cents, min_term_months, max_term_months, pull_type, hard_pull_when, required_documents, max_dti_bp, min_annual_income_cents";
