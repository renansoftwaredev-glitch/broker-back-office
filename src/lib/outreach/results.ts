// Task R6e-1 (lead engine spec rev 8 "R6e — Results and costs", Screen decision 15, Ruling EN417; EN428 C21): the Results page's figures in
// words, from the counts the database measured (public.outreach_results) and the costs it holds or an owner entered. Pure. Every figure is
// measured or entered and labelled; a rate shows only once its row has 100 contacted leads; nothing is estimated silently: person time is
// counts times the spec's stated minutes, said with them.
import { GOOGLE_PRICES } from "@/lib/business-audit/costs";

/** [A] Screen decision 15: a row's rate shows only once it has this many contacted leads. */
export const MIN_CONTACTED = 100;

/**
 * Cost per booked call (Ruling EN417), in cents: money only, and money plus person time at the Settings rate; null with no booked call.
 * `personMinutes` × `rateCentsPerHour` / 60 is the person time's cost.
 */
export function costPerBookedCall(moneyCents: number, personMinutes: number, rateCentsPerHour: number, booked: number): {
  moneyOnlyCents: number | null; withPeopleCents: number | null;
} {
  if (booked <= 0) return { moneyOnlyCents: null, withPeopleCents: null };
  return { moneyOnlyCents: Math.round(moneyCents / booked), withPeopleCents: Math.round((moneyCents + (personMinutes * rateCentsPerHour) / 60) / booked) };
}

const percent = (part: number, of: number) => {
  const p = (part / of) * 100;
  return p < 10 ? `${p.toFixed(1)}%` : `${Math.round(p)}%`;
};

/** A row's rate, or "Too few to judge (n of 100)" below 100 contacted. */
export const rateWords = (part: number, contacted: number): string =>
  contacted < MIN_CONTACTED ? `Too few to judge (${contacted.toLocaleString("en-US")} of ${MIN_CONTACTED})` : `${((part / contacted) * 100).toFixed(1)}%`;

export type FunnelStep = { label: string; count: number; share: string | null };
/** Each step with its share of the step before, shown only once that step has 100 (the same minimum as a row's rate). */
export const funnelSteps = (steps: { label: string; count: number }[]): FunnelStep[] =>
  steps.map((s, i) => {
    const before = steps[i - 1]?.count ?? 0;
    return { ...s, share: i > 0 && before >= MIN_CONTACTED ? percent(s.count, before) : null };
  });

export type RowCounts = { contacted: number; replied: number; positive: number; booked: number; licensed?: number };
export type BreakdownRow = RowCounts & { label: string; rate: string };
export const breakdownRow = (label: string, c: RowCounts | undefined): BreakdownRow => {
  const counts = { contacted: 0, replied: 0, positive: 0, booked: 0, licensed: 0, ...c };
  return { label, ...counts, rate: rateWords(counts.replied, counts.contacted) };
};

export type SourceKey = "open_map" | "upload" | "paid" | "person_site";
const SOURCES: [SourceKey, string][] = [["open_map", "Open map data"], ["upload", "Uploads"], ["paid", "Paid contact data"], ["person_site", "Site found by a person"]];
export const SOURCE_LABELS = SOURCES.map(([, label]) => label);
/** The by-source rows (Screen decision 15, revision 4's sources); paid contact data has its row only while it is on. */
export const sourceRows = (counts: Partial<Record<SourceKey, RowCounts>>, paidOn: boolean): BreakdownRow[] =>
  SOURCES.filter(([key]) => paidOn || key !== "paid").map(([key, label]) => breakdownRow(label, counts[key]));

/** [A] spec "Person time": 20 seconds an approval, half a minute a checked site, 5 minutes an answer, about 20 minutes a test call. */
export const PERSON_SECONDS = { approval: 20, check: 30, answer: 300, testCall: 1200 } as const;
export const personMinutes = (c: { approvals: number; checks: number; answers: number; testCalls: number }): number =>
  (c.approvals * PERSON_SECONDS.approval + c.checks * PERSON_SECONDS.check + c.answers * PERSON_SECONDS.answer + c.testCalls * PERSON_SECONDS.testCall) / 60;

/** What the month's Google calls cost: each SKU's calls past its free amount at its price per 1,000, rounded to the cent. */
export function googleCents(usage: Record<string, number>): number {
  return Math.round(GOOGLE_PRICES.skus.reduce((sum, s) => sum + (Math.max(0, (usage[s.sku] ?? 0) - s.free) * s.cents_per_1000) / 1000, 0));
}

export type CostLine = { item: string; how: "Entered" | "Measured" | "Not entered" | "Off"; cents: number | null };
/** The month's cost lines (spec "Costs": measured where possible, the rest entered), the total of the known ones and the lines not entered. */
export function costLines(c: {
  seatsCents: number | null; domainsCents: number | null; seedsCents: number | null; aiMicrocents: number; googleCents: number; lightChecks: number;
}): { lines: CostLine[]; totalCents: number; missing: string[] } {
  const entered = (item: string, cents: number | null): CostLine => ({ item, how: cents === null ? "Not entered" : "Entered", cents });
  const lines: CostLine[] = [
    entered("Outreach workspace seats", c.seatsCents),
    entered("Outreach domains", c.domainsCents),
    entered("Seed inboxes", c.seedsCents),
    { item: "AI writing and checks (all of this account's AI use)", how: "Measured", cents: Math.round(c.aiMicrocents / 1_000_000) },
    { item: `Light site checks (${c.lightChecks.toLocaleString("en-US")})`, how: "Measured", cents: 0 }, // PageSpeed's price is 0 [S]
    { item: "Google data (the agency's site checks)", how: "Measured", cents: c.googleCents },
    { item: "Paid contact data", how: "Off", cents: 0 }, // not built (R6a-9 waits on Renan's decision): nothing is bought
  ];
  return {
    lines,
    totalCents: lines.reduce((sum, l) => sum + (l.cents ?? 0), 0),
    missing: lines.filter((l) => l.how === "Not entered").map((l) => l.item),
  };
}
