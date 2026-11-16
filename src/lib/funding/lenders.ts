// The words and fields of the lender screens (Funding Task 21, spec §5.3). Pure: the lender pages, their forms and the actions import it.
// A code (a class, a status, a channel, a criterion column) never reaches a screen as itself: each one has its words here, and what a
// lender or an agreement does not state reads "not stated", never a market figure (spec §5.3; DL §4.2).
import { dayWords, formatCount, formatMoney, plural } from "@/lib/format";
import { dollarsText } from "@/lib/money";
import { pct, usd } from "@/lib/proposals/figure";
import { isRecord } from "@/lib/record";
import { CLASS_LABELS, type VaultClass } from "@/lib/vault/files";
import { LENDER_CLASS_LABELS } from "./authorizations";
import { LENDER_STATUS_WORDS, type LenderStatus } from "./match";
import type { BrokerFigures, Gate, Question } from "./programs";
import { NO_REPLY_BUSINESS_DAYS } from "./thresholds";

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

// The Lenders page's tabs (Task 98-3b): Working with is active and applying, Not applied is prospect, Paused is paused; an offboarded
// lender is kept out of the tabs (⋮ Show offboarded). The status words above stay as they are.
export type LenderTab = "working" | "not-applied" | "paused" | "offboarded";
export const LENDER_TABS: { key: Exclude<LenderTab, "offboarded">; words: string }[] = [
  { key: "working", words: "Working with" },
  { key: "not-applied", words: "Not applied" },
  { key: "paused", words: "Paused" },
];
export const lenderTab = (status: LenderStatus): LenderTab =>
  status === "active" || status === "applying" ? "working" : status === "prospect" ? "not-applied" : status;

export const CHANNELS = ["portal", "email", "api", "online_application"] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABELS: Record<Channel, string> = { portal: "Lender portal", email: "Email", api: "API", online_application: "Online application" };


export const turnTimeWords = (hours: number | null) => (hours === null ? NOT_STATED : plural(hours, "hour"));
export const yesNo = (value: boolean | null) => (value === null ? NOT_STATED : value ? "Yes" : "No");

export { dayWords };

export type LenderListRow = {
  id: number;
  name: string;
  class: string;
  status: LenderStatus;
  channel: string | null;
  turn_time_hours: number | null;
  hasActiveAgreement: boolean;
  programKey?: string | null; // its first program, whose card on the program hub "see how to join" links to (Task 21 M12)
  programName?: string | null; // that program's name (the Not applied tab's Program column, Task 98-3 review m5)
};

// The program hub's row of a program (Task 22): where "Not applied yet — see how to join" leads. `?program=` opens its tab and its details
// (Task 98-3 review m2: the hub shows one group at a time).
export const programHref = (clientId: number, key: string) => `/clients/${clientId}/funding/programs?program=${encodeURIComponent(key)}#program-${key}`;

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
  { key: "renewal_check_days", label: "Days after funding to check for a renewal", kind: "days", section: true },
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

// F2-3: Mark funded counts these days from funding to the client's renewal check; the agreement's own renewal is the terms above. What
// Mark funded does today (EN877); F2-F moves it to spec §13's words once a payment schedule can set the check instead.
export const RENEWAL_CHECK_HINT = "Mark funded sets the client's renewal check this many days after the funding day. It is not this agreement's own renewal.";
export const ENDS_ON_HINT = "The agreement file is kept 5 years after this date. Moving the date earlier later does not shorten that.";
export const AGREEMENT_FILE = "Attach the signed agreement file (a lender agreement), not another document.";

// A stored term as the agreement form shows it: yes/no as "yes" or "no", cents as dollars, "" when not stated.
export function termFormValue(kind: TermKind, value: string | number | boolean | null): string {
  if (value === null) return "";
  if (kind === "yesno") return value ? "yes" : "no";
  if (kind === "money") return dollarsText(Number(value));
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
  const refs = isRecord(sectionRefs) ? sectionRefs : {};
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
  if (kind === "money") return dollarsText(Number(value));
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

// ---------------------------------------------------------------- the program hub and the broker profile (Task 22)

// The hub's own words; each passes claimProblems (a test checks). Gaps are gateGap's sentences, unchanged.
export const PROGRAM_WORDS = {
  // the page's one help sentence (Task 98-3d, its review m2: one sentence): what starting an application does, said once, not on every row
  intro: "Lender programs from the research, by whether your figures meet their requirements; starting an application tracks it as a deal and marks its lender as applying.",
  open: "Open now",
  notPublished: "Requirements not published", // UI-1 (EN858): "Requirements", never "gates", in the tabs and the cells
  notYet: "Not yet",
  noneOpen: "No program has every requirement met yet.",
  none: "None.",
  missing: "What is missing",
  start: "Start the application",
  started: "Application started. It is tracked as a deal.",
  markSubmitted: "Mark submitted",
  pack: "Application pack",
  kitAsked: "Documents it asks for",
  kitFiles: "Broker kit files, each its own download (every download is recorded)",
  noKit: "No broker kit files yet — add them on the broker profile",
  everyGate: "Every requirement met",
  details: "Details",
} as const;

// The Programs page's tabs (Task 98-3 review m2), the same pattern as Lenders: one group at a time, with counts.
export type ProgramTab = "open" | "not-published" | "not-yet";
export const PROGRAM_TABS: { key: ProgramTab; words: string }[] = [
  { key: "open", words: PROGRAM_WORDS.open },
  { key: "not-published", words: PROGRAM_WORDS.notPublished },
  { key: "not-yet", words: PROGRAM_WORDS.notYet },
];
// "2 of 4 requirements met" for a program with unmet requirements (its gates); every requirement met; or none published.
export const gatesWords = (tab: ProgramTab, met: number, total: number) =>
  tab === "open" ? PROGRAM_WORDS.everyGate : tab === "not-published" ? PROGRAM_WORDS.notPublished : `${met} of ${total} requirements met`;
export const PRODUCTS_HEADING = "Products this lender offers (from the research)";
export const NOT_ON_FILE = "Not on file yet — add it on the broker profile";
export const FUNDED_30D_LABEL = "Total funded in the last 30 days (all lenders)";
// The tracker deal's stages before Submitted (packs/overlays/funding.json, pipeline lender_programs): Mark submitted is offered there.
export const BEFORE_SUBMITTED = ["target", "eligibility_check", "applying"] as const;

// The reply time as the lender states it (DL §2.4), else in hours, else "not stated".
export const replyWords = (hours: number | null, text: string | null) => text?.trim() || turnTimeWords(hours);

// When Mark submitted makes the follow-up due: as program_mark_submitted works it out (a reply time in hours, the text "1 business day",
// else NO_REPLY_BUSINESS_DAYS).
export function followUpWords(hours: number | null, text: string | null): string {
  if (hours !== null || text === "1 business day") return `Adds a follow-up task due when the lender's stated reply time ends (${replyWords(hours, text)}).`;
  return `Adds a follow-up task due in ${NO_REPLY_BUSINESS_DAYS} business days, at 5 pm (reply time: ${replyWords(hours, text)}).`;
}

// The broker's computed figures (spec §5.2), never typed, as labels and values: one compact summary row on Programs and the broker profile
// (UI-1, EN858).
export const figureItems = (f: BrokerFigures): [string, string][] => [
  ["Months in business", f.monthsInBusiness === null ? "Not on file" : formatCount(f.monthsInBusiness)],
  ["Funded, last 30 days", usd(f.funded30dCents)],
  ["Funded, last 90 days", usd(f.funded90dCents)],
  ["Submissions, last 30 days", formatCount(f.submissions30d)],
  ["Lender relationships", formatCount(f.lenderRelationships)],
];

const GATE_KINDS: readonly string[] = ["months_in_business", "monthly_funded_volume_cents", "monthly_submissions", "insurance", "secure_site"];
// A gate this page cannot read is never met: gateGap says "has a requirement that is not a number".
const UNREADABLE_GATE: Gate = { kind: "monthly_submissions", value: true, source: "", url: "", verified_on: "" };

// lender_programs.gates and .questions as stored (jsonb; the directory load writes them, and a member could write anything).
export function readGates(value: unknown): Gate[] {
  if (!Array.isArray(value)) return [UNREADABLE_GATE];
  return value.map((g) => (isRecord(g) && GATE_KINDS.includes(String(g.kind)) && (typeof g.value === "number" || g.value === true) ? (g as Gate) : UNREADABLE_GATE));
}
export const readQuestions = (value: unknown): Question[] =>
  (Array.isArray(value) ? value : []).filter(
    (q): q is Question => isRecord(q) && typeof q.key === "string" && typeof q.label === "string" && typeof q.profile_field === "string",
  );

// broker_profiles.trade_references: one entry per reference, { text } (the profile form writes them); a name or a plain string is read too.
export function referenceTexts(value: unknown): string[] {
  return (Array.isArray(value) ? value : [])
    .map((r) => (typeof r === "string" ? r : isRecord(r) ? (r.text ?? r.name) : null))
    .filter((t): t is string => typeof t === "string" && t.trim() !== "")
    .map((t) => t.trim());
}

// Where each answer of an application pack comes from, said beside it.
export const PACK_FROM = {
  months_in_business: "Months in business, from the formation date",
  sales_staff: "Sales staff, from the broker profile",
  lender_relationships: "Active lender relationships",
  funded_30d: FUNDED_30D_LABEL,
  submissions_30d: "Submissions in the last 30 days",
  trade_references: "References, from the broker profile",
  dob: "Owner date of birth, in the vault",
  ssn: "Owner SSN, in the vault",
  ssnLast4: "Owner SSN in the vault; only its last 4 digits are shown",
  ein: "EIN, in the vault",
} as const;

export type PackAnswer =
  | { kind: "text"; key: string; label: string; from: string; text: string }
  | { kind: "vault"; key: string; label: string; from: string; valueId: number; last4: string; lastFour: boolean }
  | { kind: "missing"; key: string; label: string }
  | { kind: "kit"; key: string; label: string };

export type PackFacts = {
  figures: BrokerFigures;
  profile: { sales_staff: number | null; trade_references: unknown } | null;
  activeLenders: string[];
  values: { id: number; kind: string; last4: string }[]; // the broker's own numbers in the vault, not disposed of
};

// Each question of a program with its answer (Task 19's profile_field notation): a profile field or a computed figure as text; a vault
// value masked (a question for the last 4 SSN digits reveals only those, carry 5); a broker kit document; or, with nothing on file, said so.
export function packAnswers(questions: readonly Question[], facts: PackFacts): PackAnswer[] {
  const { figures: f, profile } = facts;
  return questions.map(({ key, label, profile_field: field }): PackAnswer => {
    const text = (from: string, value: string | null): PackAnswer => (value === null ? { kind: "missing", key, label } : { kind: "text", key, label, from, text: value });
    switch (field) {
      case "months_in_business":
        return text(PACK_FROM.months_in_business, f.monthsInBusiness === null ? null : plural(f.monthsInBusiness, "month"));
      case "sales_staff":
        return text(PACK_FROM.sales_staff, profile?.sales_staff == null ? null : String(profile.sales_staff));
      case "lender_relationships": // brokerFigures' count is of these same lenders
        return text(PACK_FROM.lender_relationships, facts.activeLenders.length === 0 ? "0" : `${facts.activeLenders.length}: ${facts.activeLenders.join(", ")}`);
      case "funded_30d":
        return text(PACK_FROM.funded_30d, usd(f.funded30dCents));
      case "submissions_30d":
        return text(PACK_FROM.submissions_30d, String(f.submissions30d));
      case "trade_references": {
        const refs = referenceTexts(profile?.trade_references);
        return text(PACK_FROM.trade_references, refs.length === 0 ? null : refs.join("; "));
      }
      case "vault:broker_kit":
        return { kind: "kit", key, label };
      case "vault:dob":
      case "vault:ssn":
      case "vault:ein": {
        const kind = field.slice("vault:".length) as "dob" | "ssn" | "ein";
        const value = facts.values.filter((v) => v.kind === kind).at(-1);
        if (!value) return { kind: "missing", key, label };
        const lastFour = kind === "ssn" && key.endsWith("last4");
        return { kind: "vault", key, label, from: lastFour ? PACK_FROM.ssnLast4 : PACK_FROM[kind], valueId: value.id, last4: value.last4, lastFour };
      }
      default:
        return { kind: "missing", key, label };
    }
  });
}
