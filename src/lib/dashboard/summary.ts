import { defaultPipeline, stageTotals } from "@/lib/pipelines/board";

export type DashboardInput = {
  /** In position order. */
  pipelines: { id: number; name: string; key: string }[];
  /** In position order. */
  stages: { id: number; name: string; kind: string; pipeline_id: number }[];
  openDeals: { pipeline_id: number; stage_id: number; value_cents: number }[];
  /** The value of each deal won in the period. */
  wonValues: number[];
  /** The source of each new lead; null or blank when it has none. */
  leadSources: (string | null)[];
  /** The client's pack: a funding client's stage panel is Business funding (UI-1). */
  packKey: string | null;
};

export type DashboardSummary = {
  open: { valueCents: number; deals: number };
  won: { valueCents: number; deals: number; averageCents: number | null };
  leads: { count: number; sources: { label: string; count: number }[] };
  /** `others`: the open deals in the client's other pipelines, so the panel adds up to the open deals above it (UI-1); `otherPipelines`: how
   *  many pipelines hold them (fix round 1, EN860 M6: "in 1 other pipeline"). */
  pipeline: {
    id: number;
    name: string;
    deals: number;
    valueCents: number;
    others: number;
    otherPipelines: number;
    stages: { id: number; name: string; deals: number; valueCents: number }[];
  } | null;
};

/** The most leads whose sources are read; the lead count itself is not limited. */
export const LEAD_SOURCE_LIMIT = 2000;
export const NO_SOURCE = "No source";

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

// Top three sources by count, then name; the "No source" bucket comes after every named source of equal count.
function topSources(leadSources: (string | null)[]) {
  const counts = new Map<string, number>();
  for (const source of leadSources) {
    const label = source?.trim() || NO_SOURCE;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const rank = (label: string) => (label === NO_SOURCE ? 1 : 0);
  return [...counts]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || rank(a.label) - rank(b.label) || a.label.localeCompare(b.label))
    .slice(0, 3);
}

export function summarizeDashboard({ pipelines, stages, openDeals, wonValues, leadSources, packKey }: DashboardInput): DashboardSummary {
  const first = defaultPipeline(pipelines, packKey);
  let pipeline: DashboardSummary["pipeline"] = null;
  if (first) {
    const openStages = stages.filter((stage) => stage.pipeline_id === first.id && stage.kind === "open");
    const totals = stageTotals(openStages, openDeals.filter((deal) => deal.pipeline_id === first.id));
    const deals = sum(totals.map((total) => total.deals));
    pipeline = {
      id: first.id,
      name: first.name,
      deals,
      valueCents: sum(totals.map((total) => total.value_cents)),
      others: openDeals.length - deals,
      otherPipelines: new Set(openDeals.filter((deal) => deal.pipeline_id !== first.id).map((deal) => deal.pipeline_id)).size,
      stages: openStages.map((stage, index) => ({ id: stage.id, name: stage.name, deals: totals[index]!.deals, valueCents: totals[index]!.value_cents })),
    };
  }
  const wonCents = sum(wonValues);
  return {
    open: { valueCents: sum(openDeals.map((deal) => deal.value_cents)), deals: openDeals.length },
    won: { valueCents: wonCents, deals: wonValues.length, averageCents: wonValues.length ? Math.round(wonCents / wonValues.length) : null },
    leads: { count: leadSources.length, sources: topSources(leadSources) },
    pipeline,
  };
}

// ---------------------------------------------------------------- reviews (engine Task 31)

/** A review kept for at most 30 days (EN172), so new reviews are counted over the last 30 days. */
export const REVIEW_DAYS = 30;

export type ReviewLocationSnapshot = { title: string; average_rating: number | null; total_reviews: number | null };

/**
 * Google's own rating of each chosen location, in words, as the latest check read it (EN172: Google's averageRating and totalReviewCount,
 * never an average of ours): "Google rating 4.8 from 120 reviews", led by the location's name when there are several. A location not
 * checked yet, or with no reviews on Google, says so.
 */
export function googleRatings(locations: ReviewLocationSnapshot[]): string[] {
  return locations.map((location) => {
    const named = locations.length > 1 ? `${location.title}: ` : "";
    if (location.total_reviews === null) return `${named}Google rating not read yet`;
    if (location.total_reviews === 0 || location.average_rating === null) return `${named}no reviews on Google yet`;
    const reviews = `${location.total_reviews} review${location.total_reviews === 1 ? "" : "s"}`;
    return `${named}Google rating ${location.average_rating.toFixed(1)} from ${reviews}`;
  });
}
