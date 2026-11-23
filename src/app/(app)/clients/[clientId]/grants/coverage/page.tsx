import { MapPinned } from "lucide-react";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { EmptyState } from "@/components/empty-state";
import { FilterForm } from "@/components/filter-form";
import { Termed, TermTip } from "@/components/grants/term-tip";
import { TestDataTag } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { SelectField } from "@/components/text-field";
import { type DataColumn, DataList } from "@/components/ui/data-list";
import { canManageBilling, getClient, getMemberRoles, param, parseId } from "@/lib/data/load";
import { formatCount } from "@/lib/format";
import { stateName } from "@/lib/funding/rules";
import { loadCoverage } from "@/lib/grants/data";
import { COLUMN_TIPS, type CoverageRow, KNOWN_NOTE, LEVEL_HINT, LEVEL_WORDS } from "@/lib/grants/discovery/coverage";
import { COVERAGE_WORDS } from "@/lib/grants/program-words";
import { dateWords } from "@/lib/grants/time";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Coverage" };

const PURPOSE = "Shows, for each state we cover, which kinds of programs have an official source and how many of their programs staff have checked, so you can see where to look next.";
// the page's term of art (Termed on its first use)
const TERMS = {
  "official source": "The program owner's own website or data, such as a state's grants portal or a city's grants page. A listing site or a news article never counts.",
} as const;
const APPLICANTS = { for_profit: "For-profit businesses", nonprofit: "Nonprofits" } as const;

// "Not counted" for a row a column does not apply to (a test-data row has no sources; May cover our services is a list across the kinds). On a
// phone, where the cells stack without their headings, such a cell goes (NA_CELL), so no row shows a line of bare dashes.
const none = (
  <span className="na">
    <span aria-hidden="true">—</span>
    <span className="sr-only">Not counted</span>
  </span>
);
const NA_CELL = "max-md:has-[.na]:hidden";
const sourceRow = (r: CoverageRow) => !r.testData && r.kind !== "may_cover_services";
// FR-3 (L18): a column heading of the report's own terms carries its meaning (TermTip), so it reads without opening How to read this report
const tipped = (term: keyof typeof COLUMN_TIPS) => <TermTip term={term} tip={COLUMN_TIPS[term]} />;
const count = (header: ReactNode, unit: (n: number) => string, value: (r: CoverageRow) => number, applies: (r: CoverageRow) => boolean = () => true): DataColumn<CoverageRow> => ({
  header, phone: "meta", num: true, wrapHeader: true, className: NA_CELL, cell: (r) => (applies(r) ? formatCount(value(r)) : none),
  unit: (r) => (applies(r) ? unit(value(r)) : ""),
});

const COLUMNS: DataColumn<CoverageRow>[] = [
  {
    header: "Kind of program",
    phone: "title",
    className: "md:min-w-40",
    cell: (r) => (
      <span className="flex min-w-0 flex-col items-start gap-1">
        <span className="font-medium">{r.kind === "may_cover_services" ? "May cover our services" : COVERAGE_WORDS[r.kind]}</span>
        {r.testData && <TestDataTag words="Test data" />}
        {r.gap && <span className="text-sm font-normal text-muted-foreground">{r.gap}</span>}
      </span>
    ),
  },
  {
    header: <TermTip term="Level" tip={LEVEL_HINT} />,
    phone: "aside",
    className: NA_CELL,
    cell: (r) => (sourceRow(r) ? <span className="flex flex-col whitespace-nowrap md:gap-0.5 max-md:flex-row max-md:gap-1"><span>Level {r.level}</span><span className="text-muted-foreground">{LEVEL_WORDS[r.level]}</span></span> : none),
  },
  count(tipped("Known"), () => "known", (r) => r.known, sourceRow),
  // ruling T46-a: a data feed that synced within 72 hours is checked automatically, and (Task 50) a source whose watched page was read within 14 days
  count(tipped("Watched"), () => "watched", (r) => r.watched, sourceRow),
  count(tipped("Manual"), () => "manual", (r) => r.manual, sourceRow),
  count(tipped("Failing"), () => "failing", (r) => r.failing, sourceRow),
  count("Open", () => "open", (r) => r.open),
  count("Upcoming", () => "upcoming", (r) => r.upcoming),
  count("Closed", () => "closed", (r) => r.closed),
  count("Unverified", () => "unverified", (r) => r.unverified),
  count(tipped("Leads"), (n) => (n === 1 ? "lead" : "leads"), (r) => r.candidates, sourceRow),
  {
    header: "Oldest check",
    phone: "below",
    wrapHeader: true,
    className: NA_CELL,
    // a narrow column breaks the date before the year only ("Nov 20," over "2026")
    cell: (r) => (r.oldestCheck ? <><span className="md:hidden">Oldest Open program last seen at its official source </span>{dateWords(r.oldestCheck).replace(" ", "\u00a0")}</> : none),
  },
];

const LEGEND: [string, ReactNode][] = [
  ["Level 0, none", "No official source is registered for this state and kind of program."],
  ["Level 1, known", "At least one official source is registered."],
  ["Level 2, watched", "Most of the known sources have a check of their own that is on time."],
  ["Level 3, verified", "Level 2, and at least one Open program, every one of them seen at its official source in the last 7 days."],
  ["Checked sources", "Only a source with a check of its own counts as checked: an official data feed that synced in the last 72 hours, or a watched official page read in the last 14 days. A kind of program whose sources are all Manual stays at level 1."],
  ["Known", COLUMN_TIPS.Known],
  ["Watched", COLUMN_TIPS.Watched],
  ["Manual", COLUMN_TIPS.Manual],
  ["Failing", COLUMN_TIPS.Failing],
  ["Open to Unverified", "Programs by the status the Grant Finder shows today."],
  ["Leads", COLUMN_TIPS.Leads],
  ["Oldest check", "The day the Open program seen longest ago was last seen at its official source: its official page, or for an official data feed its last sync."],
  ["Test data", "Records from a test server or test files, counted apart. They are never real programs."],
];

// Coverage (grant spec §12.5, §16.1, §16.3; task-46-carries.md): for each state in the agency's coverage_states (or, while it names none, its
// grant customers' confirmed states: ruling T46-b), one row per kind of program and one for May cover our services: its official sources (counts only, grant_coverage_sources) and the programs staff checked (loadCoverage,
// computed on each view; nothing is stored). Test data sits in its own labelled row. A filter narrows the program counts to one applicant type.
// Every member of the agency; a client off the funding pack is a 404, one without the grant desk the locked page. A report with links: its
// only form is the filter, so it has no primary action (as Review).
export default async function CoveragePage({ params, searchParams }: PageProps<"/clients/[clientId]/grants/coverage">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const applicant = param((await searchParams).applicant);
  const applicantType = applicant === "for_profit" || applicant === "nonprofit" ? applicant : undefined;
  const report = await loadCoverage(await createServerSupabase(), client.agency_id, client.timezone, { applicantType });
  const base = `/clients/${client.id}/grants`;
  const names = report.states.map(stateName);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader title="Coverage" intro={<Termed text={PURPOSE} terms={TERMS} />} meta={names.length > 0 ? names.join(", ") : undefined} />

      {report.states.length === 0 ? (
        <EmptyState icon={MapPinned} title="No states to cover yet.">
          No state is named, and no grant customer has a confirmed state. <StatesToCover admin={admin} sources={`${base}/sources`} />
        </EmptyState>
      ) : (
        <>
          {report.fromCustomers && (
            <p className="max-w-[70ch] text-sm text-muted-foreground">
              No states are named to cover yet, so this shows the states of the grant customers you can open. <StatesToCover admin={admin} sources={`${base}/sources`} />
            </p>
          )}
          <FilterForm action={`${base}/coverage`} label="Filter the program counts" filtered={applicantType !== undefined}
            result={applicantType ? `Program counts leave out programs whose listed applicant types exclude ${APPLICANTS[applicantType].toLowerCase()}. Sources, leads and the level are not filtered.` : ""}
            className="card p-4">
            <SelectField label="Who may apply" id="applicant" defaultValue={applicantType ?? ""}>
              <option value="">Any applicant</option>
              {Object.entries(APPLICANTS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </SelectField>
          </FilterForm>

          {report.states.map((state, i) => (
            <section key={state} aria-labelledby={`state-${state}-heading`} className="flex min-w-0 flex-col gap-2">
              <h2 id={`state-${state}-heading`} className="section-title">{names[i]}</h2>
              {/* a narrow desktop window scrolls the table sideways, so keyboard users can reach the scroll (WCAG 2.1.1); a phone stacks the rows */}
              <div role="region" aria-label={`${names[i]}: coverage by kind of program`} tabIndex={0}
                className="card min-w-0 overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-md:overflow-x-visible">
                <DataList bare caption={names[i]!} rows={report.rows.filter((r) => r.state === state)} rowKey={(r) => `${r.kind}:${r.testData}`} columns={COLUMNS} />
              </div>
            </section>
          ))}

          <div className="flex max-w-[70ch] flex-col gap-3 text-sm">
            <p className="font-medium">{KNOWN_NOTE}</p>
            <p className="text-muted-foreground">
              To fill a gap, add the programs you find on <AppLink href={`${base}/programs#add-lead`}>Programs to verify</AppLink> and check each against its official
              page.{" "}
              {admin ? (
                <>
                  New official sources are registered on <AppLink href={`${base}/sources`}>Sources</AppLink>.
                </>
              ) : (
                "An owner or admin registers new official sources."
              )}
            </p>
          </div>

          <Collapsible title="How to read this report">
            <dl className="grid max-w-[80ch] grid-cols-[10rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm max-md:grid-cols-1 max-md:gap-y-0.5">
              {LEGEND.map(([term, meaning]) => (
                <div key={term} className="contents">
                  <dt className="font-medium max-md:mt-2">{term}</dt>
                  <dd className="text-muted-foreground">{meaning}</dd>
                </div>
              ))}
            </dl>
          </Collapsible>
        </>
      )}
    </div>
  );
}

// where the states to cover are named (Task 47 builds the section on Sources; owners and admins only, as the page itself)
function StatesToCover({ admin, sources }: { admin: boolean; sources: string }) {
  return admin ? (
    <>
      Name them on <AppLink href={`${sources}#states-to-cover`}>Sources</AppLink>, under States to cover.
    </>
  ) : (
    <>An owner or admin names them on the Sources page.</>
  );
}
