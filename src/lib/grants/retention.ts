// Grant intelligence Task 4 (spec §4.3.2, R4): a grant document's effective keep-until date. private.grant_keep_until
// (supabase/migrations/20261114000400_grants_retention.sql) is the same rule in SQL, and both test files pin the same cases.
//  * Each rule keeps the document periodMonths after its event date, as Postgres's `date + interval` counts (a day past the month's end
//    becomes its last day).
//  * While any rule's event date is unknown, the date is unknown and the document is kept; reasons are those rules.
//  * Otherwise the latest of the rules' dates and the vault's own date; reasons are the rules that give that date (none when the vault's
//    own date is later).
// Reasons are policy ids, each once, smallest first.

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
