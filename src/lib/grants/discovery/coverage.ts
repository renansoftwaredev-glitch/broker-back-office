// Phase 3 Task 46 (spec §12.5, §16.3; task-46-carries.md carries 1 to 3, 6): the coverage report, one row per state and kind of program plus
// "May cover our services". Pure and computed on each view; nothing is stored. The source counts come from public.grant_coverage_sources
// (counts only); the programs are the grants the viewer reads, each with its status as grantStatus shows it, and the leads are the agency's
// (data.ts loadCoverage builds both). Browser-safe; no I/O.
import { addDays } from "@/lib/time";

export const COVERAGE_KINDS = ["state", "local", "economic_development", "workforce_training", "research_innovation", "corporate", "industry", "foundation", "other"] as const;
export type CoverageKind = (typeof COVERAGE_KINDS)[number];
/** The sources each state is expected to have (spec §12.5): the state grants portal, an economic development office, five cities' programs. */
export const COVERAGE_TARGETS = { state: 1, economic_development: 1, local: 5 } as const;

export const NO_SOURCE = "Not covered. No official source is registered for this state and kind of program.";
export const KNOWN_NOTE = "Known counts the sources we have listed. It says nothing about programs we have not found.";
export const LEVEL_WORDS = ["none", "known", "watched", "verified"] as const;
// FR-3 (L18): what each column means and what raises a level, in one line each (the report's column tooltips and the Finder's coverage list)
export const LEVEL_HINT = "From 0 (none) to 3 (verified). Registering an official source raises it to 1. Checks on time of most of those sources raise it to 2. Every Open program seen at its official source in the last 7 days raises it to 3.";
export const COLUMN_TIPS = {
  Known: "Approved official sources registered for this state and kind of program.",
  Watched: "Known sources with a check of their own on time: a data feed synced in the last 72 hours, or a watched page read in the last 14 days.",
  Manual: "Known sources with no automatic check, which people check by hand.",
  Failing: "Known sources whose last check failed, or that cannot be read (a key not set, no license).",
  Leads: "Program leads still waiting to be checked on Programs to verify.",
} as const;
const TARGET_NOUNS: Readonly<Record<keyof typeof COVERAGE_TARGETS, string>> = { state: "state", economic_development: "economic development", local: "city" };

export type CoverageRow = {
  state: string; kind: CoverageKind | "may_cover_services"; known: number; watched: number; manual: number; failing: number; open: number; upcoming: number;
  closed: number; unverified: number; candidates: number; oldestCheck: string | null; level: 0 | 1 | 2 | 3; gap: string | null; testData: boolean;
};

type SourceCounts = { state: string; coverage: string; known: number; manual: number; failing: number };
/** One program in one state. `status`: grantStatus's shown status (its underlying one for test data); `seenAt`: the day it was last seen at its
 *  official source (YYYY-MM-DD); `forProfit` and `nonprofit`: whether its listed applicant types admit a for-profit business or a nonprofit, null
 *  when none are listed or the eligibility text decides (fix round 1, M-1: `nonprofit` left out reads as not stated). */
type ProgramIn = {
  state: string; coverage: string; status: string; seenAt: string | null; forProfit: boolean | null; nonprofit?: boolean | null; mayCoverServices: boolean; testData: boolean;
};

const isKind = (k: string): k is CoverageKind => (COVERAGE_KINDS as readonly string[]).includes(k);

function programCounts(programs: readonly ProgramIn[]) {
  const open = programs.filter((p) => p.status === "open");
  const seen = open.flatMap((p) => (p.seenAt ? [p.seenAt] : [])).sort();
  return {
    open: open.length, upcoming: programs.filter((p) => p.status === "upcoming").length,
    closed: programs.filter((p) => p.status === "closed" || p.status === "historical").length, unverified: programs.filter((p) => p.status === "unverified").length,
    oldestCheck: seen[0] ?? null,
  };
}

// Level (spec §12.5): 0 no known source; 1 known; 2 most known sources watched or checked by hand on time; 3 level 2 and every Open program seen
// within 7 days (at least one: a cell with no Open program verifies nothing).
// Ruling T46-a: only a source with a check of its own counts as checked on time: a connector that synced within 72 hours, or (Task 50, carry 6)
// a source whose watched page was read within 14 days, both of which grant_coverage_sources counts as Watched. Hand checks have no source-level
// record, so a Manual source never lifts a cell above level 1.
function levelOf(known: number, watched: number, programs: readonly ProgramIn[], today: string): 0 | 1 | 2 | 3 {
  if (known === 0) return 0;
  if (watched * 2 <= known) return 1;
  const open = programs.filter((p) => p.status === "open");
  const week = addDays(today, -7);
  return open.length > 0 && open.every((p) => p.seenAt !== null && p.seenAt.slice(0, 10) >= week) ? 3 : 2;
}

// FR-3 (L8): with no source registered but programs or leads staff found, the gap says both, beside the counts
const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
function gapOf(kind: CoverageKind, known: number, found: { programs: number; leads: number }): string | null {
  if (known === 0 && found.programs + found.leads > 0) {
    const what = [found.programs > 0 && counted(found.programs, "program"), found.leads > 0 && counted(found.leads, "lead")].filter(Boolean).join(" and ");
    return `No official source registered; ${what} found by staff.`;
  }
  if (known === 0) return NO_SOURCE;
  const target = (COVERAGE_TARGETS as Readonly<Record<string, number>>)[kind];
  return target !== undefined && known < target ? `Not covered: ${target - known} of ${target} ${TARGET_NOUNS[kind as keyof typeof COVERAGE_TARGETS]} sources missing` : null;
}

const empty = { known: 0, watched: 0, manual: 0, failing: 0, candidates: 0, level: 0 as const, gap: null };

/** The report's rows: for each state, each kind of program (its test data in a separate row right under it, where there is any), then May cover
 *  our services across the kinds. The applicant-type filter narrows the program counts only: the sources, the leads and the level stay the cell's.
 *  Watched is what the source counts leave out of Manual and Failing (grant_coverage_sources counts every known source once), so 3D-2's counts
 *  flow through unchanged (carry 1). */
export function coverageRows(input: {
  states: readonly string[]; sources: readonly SourceCounts[]; programs: readonly ProgramIn[]; candidates: readonly { state: string; coverage: string }[]; today: string;
  applicantType?: "for_profit" | "nonprofit";
}): CoverageRow[] {
  const { applicantType: type } = input;
  // a program whose listed applicant types leave the type out goes; one that lists none (or leaves it to the text) stays (fix round 1, M-1)
  const shown = (p: ProgramIn) => !type || (type === "for_profit" ? p.forProfit : p.nonprofit) !== false;
  return input.states.flatMap((state) => {
    const mine = input.programs.filter((p) => p.state === state && isKind(p.coverage));
    const rows: CoverageRow[] = COVERAGE_KINDS.flatMap((kind) => {
      const cell = mine.filter((p) => p.coverage === kind);
      const live = cell.filter((p) => !p.testData);
      const test = cell.filter((p) => p.testData);
      const counts = input.sources.filter((s) => s.state === state && s.coverage === kind);
      const known = counts.reduce((n, s) => n + s.known, 0);
      const manual = counts.reduce((n, s) => n + s.manual, 0);
      const failing = counts.reduce((n, s) => n + s.failing, 0);
      const watched = Math.max(0, known - manual - failing);
      const programs = programCounts(live.filter(shown));
      const candidates = input.candidates.filter((c) => c.state === state && c.coverage === kind).length;
      const row: CoverageRow = {
        state, kind, known, watched, manual, failing, ...programs, candidates, level: levelOf(known, watched, live, input.today), testData: false,
        gap: gapOf(kind, known, { programs: programs.open + programs.upcoming + programs.closed + programs.unverified, leads: candidates }),
      };
      // F4 (fix round 1, M-4): a test record is never checked against its source, so its row shows no oldest check
      return test.length === 0 ? [row] : [row, { state, kind, ...empty, ...programCounts(test.filter(shown)), oldestCheck: null, testData: true }];
    });
    const services = mine.filter((p) => p.mayCoverServices && !p.testData && shown(p));
    return [...rows, { state, kind: "may_cover_services" as const, ...empty, ...programCounts(services), testData: false }];
  });
}
