// Grant intelligence Task 4 (spec §4.3.2, R4): a grant document's effective keep-until date. private.grant_keep_until
// (supabase/migrations/20261114000400_grants_retention.sql) is the same rule in SQL, and both test files pin the same cases.
//  * Each rule keeps the document periodMonths after its event date, as Postgres's `date + interval` counts (a day past the month's end
//    becomes its last day).
//  * While any rule's event date is unknown, the date is unknown and the document is kept; reasons are those rules.
//  * Otherwise the latest of the rules' dates and the vault's own date; reasons are the rules that give that date (none when the vault's
//    own date is later).
// Reasons are policy ids, each once, smallest first.
import { dayWords, humanize, plural } from "@/lib/format";
import { DOC_KIND_LABELS, type GrantDocKind } from "./documents";

export type RetentionRule = { policyId: number; periodMonths: number; startsOn: string | null /* event date, null = unknown */ };

export function effectiveKeepUntil(rules: readonly RetentionRule[], vaultOwn: string | null): { until: string | null; unknown: boolean; reasons: number[] } {
  const ids = (list: readonly RetentionRule[]) => [...new Set(list.map((r) => r.policyId))].sort((a, b) => a - b);
  const unknown = rules.filter((r) => r.startsOn === null);
  if (unknown.length > 0) return { until: null, unknown: true, reasons: ids(unknown) };
  const dated = rules.map((r) => ({ rule: r, until: addMonths(r.startsOn as string, r.periodMonths) }));
  // ISO dates compare as strings
  const until = dated.reduce<string | null>((latest, d) => (latest === null || d.until > latest ? d.until : latest), vaultOwn);
  return { until, unknown: false, reasons: ids(dated.filter((d) => d.until === until).map((d) => d.rule)) };
}

function addMonths(isoDate: string, months: number): string {
  const [y = 0, m = 1, d = 1] = isoDate.split("-").map(Number); // a date column's text: always YYYY-MM-DD
  const total = y * 12 + (m - 1) + months;
  const year = Math.floor(total / 12);
  const month = total - year * 12; // 0-based
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const pad = (n: number, w: number) => String(n).padStart(w, "0");
  return `${pad(year, 4)}-${pad(month + 1, 2)}-${pad(Math.min(d, lastDay), 2)}`;
}

// ---------------------------------------------------------------- Task 12: the Retention page's words (spec §4.3.2, §10; T12-c, T12-e)

export const RETENTION_BASES = ["federal", "state", "funder", "contract", "agency", "legal"] as const;
export type RetentionBasis = (typeof RETENTION_BASES)[number];
export const BASIS_LABELS: Record<RetentionBasis, string> = {
  federal: "Federal award rule",
  state: "State rule",
  funder: "Funder's terms",
  contract: "Contract with the customer",
  agency: "Agency rule",
  legal: "Legal requirement",
};

// grant_retention_policies.starts_on_event; each label reads as "the <label> date"
export const RETENTION_EVENTS = [
  "final_financial_report", "award_closeout", "contract_end", "application_declined", "application_withdrawn", "workspace_archived", "custom_date",
] as const;
export type RetentionEvent = (typeof RETENTION_EVENTS)[number];
export const EVENT_LABELS: Record<RetentionEvent, string> = {
  final_financial_report: "final financial report",
  award_closeout: "award closeout",
  contract_end: "contract end",
  application_declined: "application decline",
  application_withdrawn: "application withdrawal",
  workspace_archived: "workspace archive",
  custom_date: "chosen start",
};
/** "Final financial report date": the label as a field or option name. */
export const eventDateName = (event: RetentionEvent) => `${EVENT_LABELS[event][0]!.toUpperCase()}${EVENT_LABELS[event].slice(1)} date`;

/** "36 months (3 years)". */
export const periodWords = (months: number) => `${plural(months, "month")}${months % 12 === 0 ? ` (${plural(months / 12, "year")})` : ""}`;

/** A document as grant_retention_documents returns it (20261114001200_grants_retention_page.sql). */
export type RetentionRow = {
  vault_document_id: number;
  workspace_id: number;
  company: string;
  file_name: string;
  kind: string;
  keep_until: string | null;
  unknown: boolean;
  deciding_policy_ids: number[];
  policy_ids: number[];
  legal_hold: boolean;
  in_use: boolean;
  due: boolean;
};
export type PolicyRef = { id: number; name: string; period_months: number; starts_on_event: string };

export type KeepView = {
  keep: string; // the date, or why there is none; never a default period (T12-e)
  decidedBy: string[]; // each follows "Decided by": which policy gave the date, and the date it counts from
  applies: string[]; // every policy that applies
  state: { words: string; tone: "neutral" | "success" | "warning" | "info" | "danger"; detail: string | null };
};

const listWords = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const eventOf = (policy: PolicyRef | undefined) => (policy && Object.hasOwn(EVENT_LABELS, policy.starts_on_event) ? EVENT_LABELS[policy.starts_on_event as RetentionEvent] : "event");

/**
 * The keep-until of one document in words (T12-c). `eventDate(policyId)` is the event date the document's assignment of that policy holds
 * (its latest, when the policy is assigned to the workspace and to the document). Unknown keeps the document, and so does no rule at all.
 */
export function keepView(doc: RetentionRow, policies: ReadonlyMap<number, PolicyRef>, eventDate: (policyId: number) => string | null): KeepView {
  const name = (id: number) => policies.get(id)?.name ?? "A removed rule";
  let keep: string;
  if (doc.unknown && doc.deciding_policy_ids.length > 0) {
    const events = [...new Set(doc.deciding_policy_ids.map((id) => eventOf(policies.get(id))))];
    keep = `Unknown until the ${listWords(events)} ${events.length === 1 ? "date is" : "dates are"} entered`;
  } else if (doc.unknown) {
    // a loan document with no vault date of its own: in use (its deal or contact's deal is open), or not dated by the vault (fix round 1, M7)
    keep = doc.in_use
      ? "Unknown while its contact or deal is in use: the vault keeps a loan document until then"
      : "Unknown until the vault dates this loan document: it is kept until then";
  } else if (doc.keep_until === null) {
    keep = "No retention rule assigned";
  } else {
    keep = `Keep until ${dayWords(doc.keep_until)}`;
  }
  const decidedBy =
    doc.unknown || doc.keep_until === null
      ? []
      : doc.deciding_policy_ids.length === 0
        ? ["the vault's own retention for this loan document"]
        : doc.deciding_policy_ids.map((id) => {
            const policy = policies.get(id);
            const from = eventDate(id);
            return `${name(id)}: ${policy ? periodWords(policy.period_months) : "its period"} from the ${eventOf(policy)} date${from ? `, ${dayWords(from)}` : ""}`;
          });
  const state: KeepView["state"] = doc.legal_hold
    ? { words: "Legal hold", tone: "info", detail: "Kept whatever the dates say until the hold is lifted." }
    : doc.in_use
      ? { words: "In use", tone: "neutral", detail: "Kept while its contact or deal is in use." }
      : doc.due
        ? { words: "Due for disposal", tone: "warning", detail: "Its keep-until date has passed. It stays until an owner or admin confirms disposal." }
        : { words: "Kept", tone: "success", detail: null };
  return { keep, decidedBy, applies: doc.policy_ids.map(name), state };
}

// ---------------------------------------------------------------- Task 23b (Task 20 review M-7): stage policies, application assignments

// The application stages (DIR §14, ruling T20-a), in order: grant_retention_policies.applies_stage's check list (retention.test.ts pins it)
export const GRANT_STAGES = [
  "discovered", "eligibility_review", "client_information_needed", "strategy_in_progress", "strategy_approval", "drafting", "internal_review", "client_review",
  "ready_to_submit", "submitted", "awarded", "declined", "withdrawn",
] as const;
export type GrantStage = (typeof GRANT_STAGES)[number];

/** What a rule keeps: "All grant documents", "Award notice only" or "Applications that reached Awarded". */
export function appliesWords(p: { applies_to: string; applies_kind: string | null; applies_stage: string | null }): string {
  if (p.applies_to === "stage" && p.applies_stage) return `Applications that reached ${humanize(p.applies_stage)}`;
  if (p.applies_kind !== null) return `${Object.hasOwn(DOC_KIND_LABELS, p.applies_kind) ? DOC_KIND_LABELS[p.applies_kind as GrantDocKind] : "Other"} only`;
  return "All grant documents";
}

/** Where an assignment applies: one document or every one, of the workspace or of one application (named by its grant). */
export const assignmentScope = (fileName: string | null, applicationTitle: string | null) =>
  `${applicationTitle !== null ? `Application: ${applicationTitle} · ` : ""}${fileName ?? "Every document"}`;

