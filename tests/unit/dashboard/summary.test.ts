import { describe, expect, it } from "vitest";
import { type DashboardInput, googleRatings, summarizeDashboard } from "@/lib/dashboard/summary";

const p1 = { id: 1, name: "Service", key: "service" };
const p2 = { id: 2, name: "Install", key: "install" };
const stage = (id: number, pipeline_id: number, kind = "open") => ({ id, name: `Stage ${id}`, kind, pipeline_id });
const s1 = stage(10, 1);
const s2 = stage(11, 1);
const empty: DashboardInput = { pipelines: [p1], stages: [s1, s2], openDeals: [], wonValues: [], leadSources: [], packKey: "hvac" };
const deal = (pipeline_id: number, stage_id: number, value_cents: number) => ({ pipeline_id, stage_id, value_cents });

describe("summarizeDashboard", () => {
  it("sums open deals across pipelines", () => {
    const summary = summarizeDashboard({ ...empty, pipelines: [p1, p2], stages: [s1, s2, stage(20, 2)], openDeals: [deal(1, 10, 100), deal(1, 11, 250), deal(2, 20, 1000)] });
    expect(summary.open).toEqual({ valueCents: 1350, deals: 3 });
  });

  it("won average is the rounded mean", () => {
    expect(summarizeDashboard({ ...empty, wonValues: [100, 201] }).won).toEqual({ valueCents: 301, deals: 2, averageCents: 151 });
  });

  it("an empty client summarizes to zeros and no average", () => {
    expect(summarizeDashboard(empty)).toMatchObject({
      open: { valueCents: 0, deals: 0 },
      won: { valueCents: 0, deals: 0, averageCents: null },
      leads: { count: 0, sources: [] },
      pipeline: { stages: [{ deals: 0, valueCents: 0 }, { deals: 0, valueCents: 0 }] },
    });
  });

  it("no pipelines means no stage panel", () => {
    expect(summarizeDashboard({ ...empty, pipelines: [], stages: [] }).pipeline).toBeNull();
  });

  it("top three lead sources, blank as No source, ties by name, No source last", () => {
    const sources = ["Referral", "Google Ads", "Google Ads", null, "", "Website", "Zillow"];
    expect(summarizeDashboard({ ...empty, leadSources: sources }).leads).toEqual({
      count: 7,
      sources: [{ label: "Google Ads", count: 2 }, { label: "No source", count: 2 }, { label: "Referral", count: 1 }],
    });
  });

  it("No source comes after every named source of equal count", () => {
    expect(summarizeDashboard({ ...empty, leadSources: ["Zillow", null, "Referral"] }).leads.sources.map((source) => source.label)).toEqual([
      "Referral",
      "Zillow",
      "No source",
    ]);
  });

  it("the stage panel shows only the first pipeline's open stages, in order", () => {
    const stages = [s1, stage(12, 1, "won"), s2, stage(13, 1, "lost"), stage(20, 2)];
    const summary = summarizeDashboard({ ...empty, pipelines: [p1, p2], stages, openDeals: [deal(1, 11, 300), deal(1, 10, 100), deal(1, 11, 50), deal(2, 20, 9000)] });
    expect(summary.pipeline).toEqual({
      id: 1,
      name: "Service",
      deals: 3,
      valueCents: 450,
      others: 1,
      otherPipelines: 1,
      stages: [
        { id: 10, name: "Stage 10", deals: 1, valueCents: 100 },
        { id: 11, name: "Stage 11", deals: 2, valueCents: 350 },
      ],
    });
  });

  // UI-1 (EN858): a funding client's card is Business funding, and the card says how many open deals sit in other pipelines, so it adds
  // up to the open deals counted above it
  it("a funding client's stage panel is Business funding, with the open deals of its other pipelines counted beside it", () => {
    const sales = { id: 1, name: "Sales", key: "sales" };
    const funding = { id: 3, name: "Business funding", key: "business_funding" };
    const stages = [stage(10, 1), stage(30, 3), stage(31, 3)];
    const input = { ...empty, packKey: "funding", pipelines: [sales, funding], stages, openDeals: [deal(3, 30, 5000), deal(3, 31, 2500), deal(1, 10, 100)] };
    const summary = summarizeDashboard(input);
    expect(summary.pipeline).toMatchObject({ id: 3, name: "Business funding", deals: 2, valueCents: 7500, others: 1 });
    expect(summary.open.deals).toBe(summary.pipeline!.deals + summary.pipeline!.others);
    expect(summarizeDashboard({ ...input, packKey: "hvac" }).pipeline).toMatchObject({ id: 1, name: "Sales", deals: 1, others: 2 });
    // fix round 1 (EN860, M6): how many other pipelines hold them, so the line can say "in 1 other pipeline"
    expect(summary.pipeline!.otherPipelines).toBe(1);
    const third = { id: 4, name: "Renewals", key: "renewals" };
    expect(summarizeDashboard({ ...input, pipelines: [sales, funding, third], stages: [...stages, stage(40, 4)], openDeals: [...input.openDeals, deal(4, 40, 10)] }).pipeline).toMatchObject({ others: 2, otherPipelines: 2 });
  });
});

describe("googleRatings (Task 31, EN172)", () => {
  it("is Google's own rating and count, one decimal, never an average of ours", () => {
    expect(googleRatings([{ title: "Main St", average_rating: 4.8333, total_reviews: 120 }])).toEqual(["Google rating 4.8 from 120 reviews"]);
  });

  it("names each location when there are several, and says when nothing was read or there is nothing", () => {
    expect(
      googleRatings([
        { title: "Main St", average_rating: 5, total_reviews: 1 },
        { title: "Oak Ave", average_rating: null, total_reviews: null },
        { title: "Elm Rd", average_rating: null, total_reviews: 0 },
      ]),
    ).toEqual(["Main St: Google rating 5.0 from 1 review", "Oak Ave: Google rating not read yet", "Elm Rd: no reviews on Google yet"]);
  });
});
