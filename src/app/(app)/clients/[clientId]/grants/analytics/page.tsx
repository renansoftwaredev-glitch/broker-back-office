import { Kanban } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Section } from "@/components/contact-sections";
import { FilterForm } from "@/components/filter-form";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { SelectField } from "@/components/text-field";
import { buttonVariants } from "@/components/ui/button";
import { canManageBilling, getClient, getMemberRoles, param, parseId, row } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatCount, formatMoney, humanize, plural } from "@/lib/format";
import { medianLine, monthWords, pairWords, PERIODS, periodRange, shapeAnalytics } from "@/lib/grants/ops/analytics";
import { AWARDS_LINE } from "@/lib/grants/ops/words";
import { GRANT_STAGES } from "@/lib/grants/retention";
import { dateWords } from "@/lib/grants/time";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";
import { Term } from "@/components/grants/term";

export const metadata = { title: "Grant analytics" };

// A row of figures, each with what it counts
function Figures({ items }: { items: [ReactNode, number | string][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
      {items.map(([label, value], i) => (
        <div key={i} className="flex min-w-0 flex-col gap-0.5">
          <dt className="meta [&_button]:text-left">{label}</dt>
          <dd className="text-lg leading-7 font-semibold tabular-nums">{typeof value === "number" ? formatCount(value) : value}</dd>
        </div>
      ))}
    </dl>
  );
}

// Grant analytics (spec §7, §8; rulings T12-a, T11-a, T1-a, C-8): owners and admins only (staff get the house 404; the database refuses them
// too, GR004). One read, public.grant_ops_analytics, of recorded rows only: staff workload, throughput, deadline compliance, submitted funding
// and actual awards. Every figure says what it counts and over how many; a median over fewer than 3 lists the values. Test data is left out
// of every figure and the page says how many test-data records were. Nothing is a rate, a chance or a prediction. Filters: the period (days
// and months in the client's zone) and the lead. Funding clients only (404 otherwise); the grant desk gates it.
export default async function GrantAnalyticsPage({ params, searchParams }: PageProps<"/clients/[clientId]/grants/analytics">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  if (!canManageBilling(await getMemberRoles(), client.agency_id)) notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange />;
  const query = await searchParams;
  const team = await getClientTeam(client.id);
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const person = (id: string | null) => (id === null ? "No lead" : (emails.get(id) ?? "A former team member"));

  // the filters, each read only as one of its own values
  const period = PERIODS.find(([key]) => key === param(query.period))?.[0] ?? "all";
  const leadParam = param(query.lead);
  const lead = emails.has(leadParam) ? leadParam : "";
  const range = periodRange(period, localDate(new Date(), client.timezone));
  const supabase = await createServerSupabase();
  const view = shapeAnalytics(row(await supabase.rpc("grant_ops_analytics", {
    p_client_id: client.id,
    p_from: range.from ?? (null as unknown as string), // null: from the first record
    p_to: range.to ?? (null as unknown as string),
    ...(lead ? { p_lead: lead } : {}),
  }), "load the grant analytics"));

  const periodText = range.from && range.to ? `${dateWords(range.from)} to ${dateWords(range.to)}` : "All time";
  const filtered = period !== "all" || lead !== "";
  const { workload, throughput, compliance, submitted, awards } = view;
  const submissions = compliance.on_time + compliance.late + compliance.deadline_unknown;
  const tasks = compliance.tasks_on_time + compliance.tasks_late + compliance.tasks_open + compliance.tasks_closed_unticked;
  const decided = awards.awarded + awards.declined;
  const stageOrder = (s: string) => GRANT_STAGES.indexOf(s as (typeof GRANT_STAGES)[number]);
  const entries = [...throughput.entries].sort((a, b) => b.month.localeCompare(a.month) || stageOrder(a.stage) - stageOrder(b.stage));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Grant analytics"
        intro="Counts, sums and days taken from what the team recorded on grant applications, so you can see who carries what, how work moves, which deadlines were met and what was asked for and awarded."
        meta={`${periodText} · days and months in ${client.timezone.replaceAll("_", " ")}`}
        actions={
          <Link href={`/clients/${client.id}/grants/board`} className={buttonVariants()}>
            <Kanban aria-hidden="true" />
            Open the board
          </Link>
        }
      />

      <FilterForm
        action={`/clients/${client.id}/grants/analytics`}
        label="Filter the analytics"
        filtered={filtered}
        result={filtered ? `Figures for ${periodText}${lead ? `, the applications ${person(lead)} leads` : ""}.` : ""}
      >
        <SelectField label="Period" id="period" defaultValue={period}>
          {PERIODS.map(([key, words]) => (
            <option key={key} value={key}>{words}</option>
          ))}
        </SelectField>
        <SelectField label="Lead" id="lead" defaultValue={lead}>
          <option value="">Anyone</option>
          {team.map((m) => (
            <option key={m.userId} value={m.userId}>{m.email}</option>
          ))}
        </SelectField>
      </FilterForm>
      <p className="meta">
        <Term term="testData">{plural(view.excluded_test_rows, "test-data application")} and their records not counted</Term>, whatever the period.
      </p>

      <Section id="workload" title="Staff workload">
        <p className="meta max-w-[70ch]">
          <Term term="workload">Counted now</Term>, over the applications each person leads. A task is <Term term="overdue">overdue</Term> past its due time.
        </p>
        {workload.length === 0 ? (
          <p className="text-sm">No open applications or open milestone tasks.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <caption className="sr-only">Staff workload, by lead</caption>
              <thead>
                {/* a term's button lines up as its header does */}
                <tr className="[&_button]:[text-align:inherit]">
                  <th scope="col"><Term term="lead">Lead</Term></th>
                  <th scope="col" className="num"><Term term="openApplications">Open applications</Term></th>
                  <th scope="col" className="num"><Term term="milestone">Open milestone tasks</Term></th>
                  <th scope="col" className="num"><Term term="overdue">Overdue tasks</Term></th>
                  <th scope="col" className="num"><Term term="deadlinesSoon">Funder deadlines in the next 14 days</Term></th>
                </tr>
              </thead>
              <tbody>
                {[...workload].sort((a, b) => person(a.lead).localeCompare(person(b.lead))).map((w) => (
                  <tr key={w.lead ?? "none"}>
                    <th scope="row" className="[overflow-wrap:anywhere]">{person(w.lead)}</th>
                    <td className="num">{formatCount(w.open_applications)}</td>
                    <td className="num">{formatCount(w.open_tasks)}</td>
                    <td className="num">{formatCount(w.overdue_tasks)}</td>
                    <td className="num">{formatCount(w.deadlines_14_days)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section id="throughput" title="Throughput">
        <h3 className="text-sm font-semibold">Applications that entered each stage, by month</h3>
        <p className="meta max-w-[70ch]">
          <Term term="entered">Counted from each application&apos;s stage history</Term>, in the period.
        </p>
        {entries.length === 0 ? (
          <p className="text-sm">No application changed stage in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <caption className="sr-only">Applications that entered each stage, by month</caption>
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  <th scope="col"><Term term="entered">Stage entered</Term></th>
                  <th scope="col" className="num">Applications</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={`${e.month}-${e.stage}`}>
                    <td className="whitespace-nowrap">{monthWords(e.month)}</td>
                    <th scope="row">{humanize(e.stage)}</th>
                    <td className="num">{formatCount(e.applications)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <h3 className="text-sm font-semibold">
          <Term term="between">Days between stages</Term>
        </h3>
        <dl className="flex flex-col gap-1.5 text-sm">
          {throughput.between.map((b) => (
            <div key={`${b.from}-${b.to}`} className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">{pairWords(b)}:</dt>
              <dd className="tabular-nums">{medianLine(b.days)}</dd>
            </div>
          ))}
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground"><Term term="reviewRounds">Review rounds before release</Term>:</dt>
            <dd className="tabular-nums">{medianLine(throughput.review_rounds, "round")}</dd>
          </div>
        </dl>
      </Section>

      <Section id="compliance" title="Deadline compliance">
        <h3 className="text-sm font-semibold">Submissions in the period: {formatCount(submissions)}</h3>
        <p className="meta max-w-[70ch]">The newest submission of each application, against the funder&apos;s deadline recorded with it.</p>
        <Figures
          items={[
            [<Term key="t" term="onTime">On time</Term>, compliance.on_time],
            [<Term key="t" term="late">Late</Term>, compliance.late],
            [<Term key="t" term="deadlineUnknown">No deadline date</Term>, compliance.deadline_unknown],
          ]}
        />
        <h3 className="text-sm font-semibold">
          <Term term="milestone">Milestone tasks</Term> due in the period: {formatCount(tasks)}
        </h3>
        <Figures
          items={[
            ["Done by their due time", compliance.tasks_on_time],
            ["Done late", compliance.tasks_late],
            ["Still open", compliance.tasks_open],
            [<Term key="t" term="unticked">Closed without being ticked</Term>, compliance.tasks_closed_unticked],
          ]}
        />
      </Section>

      <Section id="submitted" title="Submitted funding">
        <p className="text-sm">
          <span className="text-lg font-semibold tabular-nums">{formatMoney(submitted.cents)}</span>{" "}
          <Term term="requested">asked for</Term> in {plural(submitted.submissions, "submission")}
          {submitted.no_amount > 0 ? `, ${formatCount(submitted.no_amount)} of them with no amount recorded` : ""}.
        </p>
        {submitted.submissions > 0 && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="overflow-x-auto">
              <table className="data-table">
                <caption className="sr-only">Submitted funding by month</caption>
                <thead>
                  <tr>
                    <th scope="col">Month</th>
                    <th scope="col" className="num">Asked for</th>
                    <th scope="col" className="num">Submissions</th>
                  </tr>
                </thead>
                <tbody>
                  {[...submitted.by_month].reverse().map((m) => (
                    <tr key={m.month}>
                      <th scope="row" className="whitespace-nowrap">{monthWords(m.month)}</th>
                      <td className="num">{formatMoney(m.cents)}</td>
                      <td className="num">{formatCount(m.submissions)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="overflow-x-auto">
              <table className="data-table">
                <caption className="sr-only">Submitted funding by funder</caption>
                <thead>
                  <tr>
                    <th scope="col">Funder</th>
                    <th scope="col" className="num">Asked for</th>
                    <th scope="col" className="num">Submissions</th>
                  </tr>
                </thead>
                <tbody>
                  {submitted.by_funder.map((f) => (
                    <tr key={f.funder ?? "none"}>
                      <th scope="row" className="[overflow-wrap:anywhere]">{f.funder ?? "Funder not recorded"}</th>
                      <td className="num">{formatMoney(f.cents)}</td>
                      <td className="num">{formatCount(f.submissions)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Section>

      <Section id="awards" title="Actual awards">
        <p className="meta max-w-[70ch]">
          <Term term="decisions">The funder&apos;s decisions and the client&apos;s withdrawals</Term> dated in the period. Awarded{" "}
          {formatCount(awards.awarded)} of {formatCount(decided)} decided.
        </p>
        <Figures
          items={[
            ["Awarded", awards.awarded],
            ["Declined", awards.declined],
            [<Term key="t" term="withdrawnAfter">Withdrawn after submission</Term>, awards.withdrawn],
            ["Total awarded", formatMoney(awards.cents)],
          ]}
        />
        <p className="text-sm text-muted-foreground">{AWARDS_LINE}</p>
      </Section>
    </div>
  );
}
