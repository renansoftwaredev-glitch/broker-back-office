import { stageTotals } from "@/lib/pipelines/board";

export type DashboardInput = {
  /** In position order. */
  pipelines: { id: number; name: string }[];
  /** In position order. */
  stages: { id: number; name: string; kind: string; pipeline_id: number }[];
  openDeals: { pipeline_id: number; stage_id: number; value_cents: number }[];
  /** The value of each deal won in the period. */
  wonValues: number[];
  /** The source of each new lead; null or blank when it has none. */
  leadSources: (string | null)[];
};

export type DashboardSummary = {
  open: { valueCents: number; deals: number };
  won: { valueCents: number; deals: number; averageCents: number | null };
  leads: { count: number; sources: { label: string; count: number }[] };
  pipeline: { id: number; name: string; deals: number; valueCents: number; stages: { id: number; name: string; deals: number; valueCents: number }[] } | null;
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

export function summarizeDashboard({ pipelines, stages, openDeals, wonValues, leadSources }: DashboardInput): DashboardSummary {
  const first = pipelines[0];
  let pipeline: DashboardSummary["pipeline"] = null;
  if (first) {
    const openStages = stages.filter((stage) => stage.pipeline_id === first.id && stage.kind === "open");
    const totals = stageTotals(openStages, openDeals.filter((deal) => deal.pipeline_id === first.id));
    pipeline = {
      id: first.id,
      name: first.name,
      deals: sum(totals.map((total) => total.deals)),
      valueCents: sum(totals.map((total) => total.value_cents)),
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
