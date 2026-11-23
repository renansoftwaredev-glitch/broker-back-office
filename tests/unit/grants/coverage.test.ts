import { describe, expect, it } from "vitest";
import { COVERAGE_KINDS, COVERAGE_TARGETS, coverageRows, NO_SOURCE } from "@/lib/grants/discovery/coverage";

// Phase 3 Task 46 (spec §12.5, §16.3; task-46-carries.md carries 1 to 3): the coverage report's rows, computed on each view from the source
// counts (grant_coverage_sources), the programs the viewer reads and the agency's leads. Nothing is stored.
const today = "2026-11-22";
type Program = Parameters<typeof coverageRows>[0]["programs"][number];
const program = (over: Partial<Program> = {}): Program => ({
  state: "VT", coverage: "state", status: "open", seenAt: "2026-11-20", forProfit: true, mayCoverServices: false, testData: false, ...over,
});
const source = (coverage: string, known: number, over: { manual?: number; failing?: number; state?: string } = {}) => ({
  state: over.state ?? "VT", coverage, known, manual: over.manual ?? known, failing: over.failing ?? 0,
});
const rows = (input: Partial<Parameters<typeof coverageRows>[0]>) =>
  coverageRows({ states: ["VT"], sources: [], programs: [], candidates: [], today, ...input });
const cell = (r: ReturnType<typeof coverageRows>, kind: string, testData = false) => r.find((x) => x.kind === kind && x.testData === testData)!;

describe("coverageRows", () => {
  it("gives one row per state and kind of program, then May cover our services, in the spec's order", () => {
    const r = coverageRows({ states: ["VT", "CA"], sources: [], programs: [], candidates: [], today });
    expect(r.map((x) => `${x.state}:${x.kind}`)).toEqual(["VT", "CA"].flatMap((s) => [...COVERAGE_KINDS, "may_cover_services"].map((k) => `${s}:${k}`)));
    expect(COVERAGE_TARGETS).toEqual({ state: 1, economic_development: 1, local: 5 });
  });

  it("a cell with no source is level 0 with the not-covered words", () => {
    const r = cell(rows({}), "foundation");
    expect(r).toMatchObject({ known: 0, watched: 0, manual: 0, failing: 0, level: 0, gap: NO_SOURCE, testData: false });
    expect(NO_SOURCE).toBe("Not covered. No official source is registered for this state and kind of program.");
  });

  it("2 local sources against a target of 5 say how many city sources are missing", () => {
    const r = cell(rows({ sources: [source("local", 2)] }), "local");
    expect(r.gap).toBe("Not covered: 3 of 5 city sources missing");
    expect(r.level).toBe(1);
    expect(cell(rows({ sources: [source("local", 5)] }), "local").gap).toBeNull();
    expect(cell(rows({ sources: [source("state", 1)] }), "state").gap).toBeNull(); // the state target is one
    expect(cell(rows({ sources: [source("corporate", 1)] }), "corporate").gap).toBeNull(); // no target: a known source is enough
  });

  it("a known source with nothing checked on time is level 1", () => {
    expect(cell(rows({ sources: [source("state", 1)] }), "state").level).toBe(1);
    expect(cell(rows({ sources: [source("state", 1)], programs: [program({ status: "unverified" })] }), "state").level).toBe(1);
    expect(cell(rows({ sources: [source("state", 1)], programs: [program({ status: "closed", seenAt: "2026-11-21" })] }), "state").level).toBe(1);
    // a failing source is neither watched nor checked by hand
    expect(cell(rows({ sources: [source("state", 1, { manual: 0, failing: 1 })], programs: [program()] }), "state")).toMatchObject({ failing: 1, level: 1 });
    // ruling T46-a (fix round 1, I-1): programs checked this week do not stand for sources nobody checked; five unchecked city pages stay level 1
    expect(cell(rows({ sources: [source("local", 5)], programs: [1, 2, 3].map(() => program({ coverage: "local" })) }), "local")).toMatchObject({ open: 3, manual: 5, level: 1 });
    expect(cell(rows({ sources: [source("state", 1)], programs: [program({ status: "upcoming" })] }), "state").level).toBe(1);
  });

  it("most known sources checked on their own make level 2; every Open program seen within 7 days then gives level 3", () => {
    // a connector that synced within 72 hours is Watched (grant_coverage_sources leaves it out of Manual and Failing)
    const synced = source("state", 1, { manual: 0 });
    const seen = (seenAt: string) => cell(rows({ sources: [synced], programs: [program({ seenAt }), program({ status: "upcoming", seenAt: "2026-11-01" })] }), "state");
    expect(seen("2026-11-15")).toMatchObject({ watched: 1, level: 3 }); // 7 days before today
    expect(seen("2026-11-14").level).toBe(2); // 8 days: not seen this week
    expect(cell(rows({ sources: [synced] }), "state").level).toBe(2); // checked, and no Open program to verify
    // most known sources: two of five city sources checked is not most; three is
    expect(cell(rows({ sources: [source("local", 5, { manual: 3 })], programs: [program({ coverage: "local" })] }), "local")).toMatchObject({ watched: 2, level: 1 });
    expect(cell(rows({ sources: [source("local", 5, { manual: 2 })], programs: [program({ coverage: "local" })] }), "local")).toMatchObject({ watched: 3, level: 3 });
  });

  it("oldestCheck is the oldest seenAt among Open programs", () => {
    const r = cell(rows({
      sources: [source("state", 1)],
      programs: [program({ seenAt: "2026-11-19" }), program({ seenAt: "2026-11-12" }), program({ status: "closed", seenAt: "2026-10-01" }), program({ status: "upcoming", seenAt: "2026-09-01" })],
    }), "state");
    expect(r).toMatchObject({ open: 2, upcoming: 1, closed: 1, oldestCheck: "2026-11-12" });
    expect(cell(rows({ programs: [program({ status: "closed" })] }), "state").oldestCheck).toBeNull();
  });

  it("counts test-data programs in a separate row with testData: true", () => {
    const r = rows({ sources: [source("state", 1)], programs: [program(), program({ testData: true }), program({ testData: true, status: "closed" })] });
    expect(cell(r, "state")).toMatchObject({ open: 1, closed: 0, known: 1, testData: false });
    expect(cell(r, "state", true)).toMatchObject({ state: "VT", kind: "state", open: 1, closed: 1, known: 0, testData: true, gap: null });
    expect(cell(r, "state", true).oldestCheck).toBeNull(); // F4 (fix round 1, M-4): test data is never checked against its source
    expect(r.filter((x) => x.testData)).toHaveLength(1); // only where test data exists
    expect(r.indexOf(cell(r, "state", true))).toBe(r.indexOf(cell(r, "state")) + 1); // under its live row
  });

  it("with no watched pages every source is Manual and watched = 0", () => {
    const r = cell(rows({ sources: [source("state", 3)] }), "state");
    expect(r).toMatchObject({ known: 3, manual: 3, watched: 0, failing: 0 });
    // carry 1: what the source counts leave out of Manual and Failing is Watched, so 3D-2's counts flow through unchanged
    expect(cell(rows({ sources: [source("state", 3, { manual: 0, failing: 1 })] }), "state")).toMatchObject({ watched: 2, manual: 0, failing: 1, level: 2 });
    expect(cell(rows({ sources: [source("state", 3, { manual: 1, failing: 1 })] }), "state")).toMatchObject({ watched: 1, level: 1 }); // one of three is not most
  });

  it("the applicant-type filter narrows program counts and leaves source counts", () => {
    const input = {
      sources: [source("state", 2, { manual: 0 })],
      programs: [
        program({ forProfit: true, nonprofit: false }), program({ forProfit: false, nonprofit: true }), program({ forProfit: null, nonprofit: null }),
        program({ forProfit: false, nonprofit: false }), // fix round 1 (M-1): open to governments only, so in neither count
      ],
      candidates: [{ state: "VT", coverage: "state" }],
    };
    expect(cell(rows(input), "state")).toMatchObject({ open: 4, known: 2, candidates: 1 });
    const forProfit = cell(rows({ ...input, applicantType: "for_profit" }), "state");
    expect(forProfit).toMatchObject({ open: 2, known: 2, watched: 2, candidates: 1 });
    const nonprofit = cell(rows({ ...input, applicantType: "nonprofit" }), "state");
    expect(nonprofit).toMatchObject({ open: 2, known: 2, watched: 2, candidates: 1 });
    expect(forProfit.level).toBe(3);
    expect(cell(rows({ ...input, applicantType: "nonprofit", programs: [] }), "state").level).toBe(2);
    expect(cell(rows({ ...input, applicantType: "nonprofit", programs: input.programs.slice(0, 1) }), "state")).toMatchObject({ open: 0, level: 3 }); // the cell's level, whoever may apply
    // a program that does not say whether nonprofits may apply stays in their count
    expect(cell(rows({ programs: [program({ forProfit: true })], applicantType: "nonprofit" }), "state").open).toBe(1);
  });

  it("counts leads per state and kind, programs of other states nowhere, and May cover our services across kinds", () => {
    const r = rows({
      sources: [source("state", 1), source("local", 1, { state: "CA" })],
      programs: [program({ mayCoverServices: true }), program({ coverage: "local", status: "upcoming", mayCoverServices: true }), program({ state: "CA" }), program({ coverage: "federal" })],
      candidates: [{ state: "VT", coverage: "local" }, { state: "VT", coverage: "local" }, { state: "CA", coverage: "local" }],
    });
    expect(cell(r, "local")).toMatchObject({ known: 0, upcoming: 1, candidates: 2 });
    expect(cell(r, "state").open).toBe(1);
    expect(cell(r, "may_cover_services")).toMatchObject({ open: 1, upcoming: 1, known: 0, level: 0, gap: null });
    expect(r.every((x) => x.state === "VT")).toBe(true);
  });
});

// FR-3 (L8): a kind of program with no official source but programs or leads staff found says both
describe("FR-3: the gap beside what staff found", () => {
  it("says no source is registered and what staff found, beside the counts", () => {
    const rows = coverageRows({
      states: ["VT"], sources: [], today, candidates: [{ state: "VT", coverage: "workforce_training" }],
      programs: [program({ coverage: "workforce_training" }), program({ coverage: "workforce_training", testData: true })],
    });
    const live = rows.find((r) => r.kind === "workforce_training" && !r.testData)!;
    expect(live.gap).toBe("No official source registered; 1 program and 1 lead found by staff.");
    expect(rows.find((r) => r.kind === "state")!.gap).toBe(NO_SOURCE);
    expect(coverageRows({ states: ["VT"], sources: [], today, candidates: [], programs: [program({ coverage: "local", status: "closed" }), program({ coverage: "local" })] })
      .find((r) => r.kind === "local")!.gap).toBe("No official source registered; 2 programs found by staff.");
  });
});
