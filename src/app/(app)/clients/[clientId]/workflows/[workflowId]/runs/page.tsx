import { Play } from "lucide-react";
import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { PageHeader } from "@/components/page-header";
import { MarkReplied } from "@/components/contact-automations";
import { BulkAdds, FindRuns, RunTable } from "@/components/run-log";
import { StatusBadge } from "@/components/status-badge";
import { SelectField, TextField } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { loadRunLog, PAGE_SIZES, parseRunFilters, RUN_STATUSES, type RunLogFilters, STEP_RESULTS } from "@/lib/automation/load";
import { getClient, parseId } from "@/lib/data/load";
import { formatCount, plural } from "@/lib/format";

export const metadata = { title: "Run log" };

const RESULT_WORDS: Record<keyof typeof STEP_RESULTS, string> = { done: "Done", failed: "Failed", unknown: "Not sure it ran", held: "Held", blocked: "Blocked", skipped: "Skipped" };

// One workflow's run log (engine Task 14): its runs, newest first, with why each started, the step it is at and when its next step runs;
// or (?view=steps) every step result. The filters live in the address (codes, numbers and dates only, never contact data); finding a
// contact's runs posts its words instead. Owners and admins retry, skip or remove runs in bulk. A run's timeline opens with ?run=<id>.
// Task 95l: a tab of the workflow (the builder's Build, Settings, Run log and Versions), under the page header every page has (Task 96).
export default async function RunLogPage({ params, searchParams }: PageProps<"/clients/[clientId]/workflows/[workflowId]/runs">) {
  const route = await params;
  const clientId = parseId(route.clientId);
  const workflowId = parseId(route.workflowId);
  const filters = parseRunFilters(await searchParams);
  const [data, client] = await Promise.all([loadRunLog(clientId, workflowId, filters), getClient(clientId)]);
  const base = `/clients/${clientId}/workflows/${workflowId}/runs`;
  // The address for these filters with `change` applied; defaults are left out, so "Failed" is …/runs?status=failed.
  const href = (change: Partial<RunLogFilters>) => {
    const f = { ...filters, ...change };
    const search = new URLSearchParams();
    if (f.view === "steps") search.set("view", "steps");
    if (f.view === "runs" && f.status) search.set("status", f.status);
    if (f.view === "runs" && f.version !== null) search.set("version", String(f.version));
    if (f.view === "runs" && f.from) search.set("from", f.from);
    if (f.view === "runs" && f.to) search.set("to", f.to);
    if (f.view === "steps" && f.step) search.set("step", f.step);
    if (f.view === "steps" && f.result) search.set("result", f.result);
    if (f.size !== 25) search.set("size", String(f.size));
    if (f.run !== null) search.set("run", String(f.run));
    return search.size ? `${base}?${search}` : base;
  };
  const tab = (current: boolean) => (current ? "font-semibold no-underline" : "");
  const builder = `/clients/${clientId}/workflows/${workflowId}`;
  const filtered = filters.status !== null || filters.version !== null || filters.from !== null || filters.to !== null;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="-mx-4 flex flex-col gap-3 border-b px-4 md:-mx-8 md:px-8">
        <PageHeader
          back={{ href: `/clients/${clientId}/workflows`, label: "Workflows" }}
          title={data.workflow.name}
          intro="Everyone this workflow started for: where each one is now, and every step it took."
        />
        {/* the workflow's tabs, as the builder shows them; Run log is this page */}
        <nav aria-label="Workflow" className="-mb-px flex gap-5 overflow-x-auto">
          <AppLink href={builder} className="tab-link shrink-0 font-medium no-underline">
            Build
          </AppLink>
          <AppLink href={`${builder}?tab=settings`} className="tab-link shrink-0 font-medium no-underline">
            Settings
          </AppLink>
          <AppLink href={base} aria-current="page" className="tab-link shrink-0 font-medium no-underline">
            Run log
          </AppLink>
          <AppLink href={`${builder}?tab=versions`} className="tab-link shrink-0 font-medium no-underline">
            Versions
          </AppLink>
        </nav>
      </div>

      <nav aria-label="Run log views" className="flex flex-wrap gap-4 text-sm">
        <AppLink href={href({ view: "runs", run: null })} aria-current={filters.view === "runs" ? "page" : undefined} className={tab(filters.view === "runs")}>
          Runs
        </AppLink>
        <AppLink href={href({ view: "steps", run: null })} aria-current={filters.view === "steps" ? "page" : undefined} className={tab(filters.view === "steps")}>
          Steps
        </AppLink>
      </nav>

      {data.timeline && (
        <section id="timeline" aria-labelledby="timeline-title" className="card flex min-w-0 scroll-mt-12 flex-col gap-3 p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h2 id="timeline-title" className="section-title [overflow-wrap:anywhere]">
              Timeline: {data.timeline.run.contact}
              {data.timeline.run.test && (
                <span className="ml-2 align-middle">
                  <StatusBadge status="Test" />
                </span>
              )}
            </h2>
            <AppLink href={href({ run: null })} className="text-sm">
              Close the timeline
            </AppLink>
          </div>
          <p className="meta">
            {data.timeline.run.status}. {data.timeline.run.reason}. Started {data.timeline.run.started}.
          </p>
          {data.timeline.reviewLink && (
            <AppLink href={data.timeline.reviewLink} className="w-fit text-sm">
              See the review on the Reviews page
            </AppLink>
          )}
          {data.timeline.replyContact !== null && <MarkReplied contactId={data.timeline.replyContact} />}
          {data.timeline.cut && <p className="meta">Showing the latest 300 lines.</p>}
          {data.timeline.lines.length === 0 ? (
            <p>Nothing has happened in this run yet.</p>
          ) : (
            <ol className="flex flex-col gap-2 text-sm">
              {data.timeline.lines.map((line) => (
                <li key={line.id} className="grid gap-x-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
                  <span className="meta tabular-nums">{line.when}</span>
                  <span className="[overflow-wrap:anywhere]">
                    {line.text}
                    {line.by && <span className="meta"> (by {line.by})</span>}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {filters.view === "runs" ? (
        <section aria-labelledby="runs-title" className="flex min-w-0 flex-col gap-4">
          <h2 id="runs-title" className="sr-only">
            Runs
          </h2>
          <nav aria-label="Filter by status" className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            <AppLink href={href({ status: null, run: null })} aria-current={filters.status === null ? "page" : undefined} className={tab(filters.status === null)}>
              All
            </AppLink>
            {(Object.keys(RUN_STATUSES) as (keyof typeof RUN_STATUSES)[]).map((status) => (
              <AppLink key={status} href={href({ status, run: null })} aria-current={filters.status === status ? "page" : undefined} className={tab(filters.status === status)}>
                {RUN_STATUSES[status]}
              </AppLink>
            ))}
          </nav>
          <form aria-label="More filters" action={base} method="get" className="flex flex-wrap items-end gap-3">
            {filters.status && <input type="hidden" name="status" value={filters.status} />}
            <SelectField id="version" label="Version" defaultValue={filters.version === null ? "" : String(filters.version)}>
              <option value="">All versions</option>
              {data.versions.map((version) => (
                <option key={version} value={version}>
                  Version {version}
                </option>
              ))}
            </SelectField>
            <TextField id="from" label="Started from" type="date" defaultValue={filters.from ?? ""} />
            <TextField id="to" label="Started to" type="date" defaultValue={filters.to ?? ""} />
            <SelectField id="size" label="Runs to a page" defaultValue={String(filters.size)}>
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </SelectField>
            <Button type="submit" variant="outline">
              Apply
            </Button>
          </form>
          {data.total > 0 && (
            <p className="meta">
              {data.total > data.runs.length ? `Showing the newest ${formatCount(data.runs.length)} of ${formatCount(data.total)} runs.` : `${plural(data.total, "run")}.`} Days are in the
              client&apos;s time zone.
            </p>
          )}
          <RunTable
            rows={data.runs}
            subject={data.workflow.reviews ? "Review" : "Contact"}
            canManage={data.canManage}
            enabled={data.workflow.enabled}
            link={href({ run: null })}
            empty={
              filtered ? undefined : (
                // Task 95m: nobody has gone through it yet; a test shows what would happen
                <div data-slot="empty-state" className="card flex flex-col items-center gap-3 px-6 py-10 text-center">
                  <p className="max-w-[46ch] font-medium text-balance">No one has gone through this workflow yet. Test it with a contact to see what would happen.</p>
                  <Link href={`${builder}?test=1`} className={buttonVariants({ variant: "outline" })}>
                    <Play aria-hidden="true" />
                    Test with a contact
                  </Link>
                </div>
              )
            }
          />
          {/* review runs have no contact to find (Task 33 review I3) */}
          {!data.workflow.reviews && <FindRuns workflowId={workflowId} labels={data.labels} zone={client.timezone} link={href({ run: null })} />}
        </section>
      ) : (
        <section aria-labelledby="steps-title" className="flex min-w-0 flex-col gap-4">
          <h2 id="steps-title" className="sr-only">
            Step results
          </h2>
          <form aria-label="Filter the step results" action={base} method="get" className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="view" value="steps" />
            <SelectField id="step" label="Step" defaultValue={filters.step ?? ""}>
              <option value="">Any step</option>
              {data.stepOptions.map((step) => (
                <option key={step.id} value={step.id}>
                  {step.label}
                </option>
              ))}
            </SelectField>
            <SelectField id="result" label="Result" defaultValue={filters.result ?? ""}>
              <option value="">Any result</option>
              {(Object.keys(RESULT_WORDS) as (keyof typeof RESULT_WORDS)[]).map((result) => (
                <option key={result} value={result}>
                  {RESULT_WORDS[result]}
                </option>
              ))}
            </SelectField>
            <Button type="submit" variant="outline">
              Show
            </Button>
          </form>
          {data.results.length === 0 ? (
            <p className="meta">No step results match.</p>
          ) : (
            <div className="card relative overflow-x-auto">
              <table className="data-table">
                <caption className="sr-only">Step results</caption>
                <thead>
                  <tr>
                    <th scope="col">Step</th>
                    <th scope="col">Result</th>
                    <th scope="col">When</th>
                    <th scope="col">{data.workflow.reviews ? "Review" : "Contact"}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.results.map((result) => (
                    <tr key={result.id}>
                      <th scope="row" className="min-w-48 font-normal [overflow-wrap:anywhere]">
                        {result.step}
                      </th>
                      <td className="min-w-56">{result.result}</td>
                      <td className="whitespace-nowrap">{result.when}</td>
                      <td className="min-w-32 [overflow-wrap:anywhere]">
                        {result.runId === null ? result.contact : <AppLink href={`${href({ run: result.runId })}#timeline`}>{result.contact}</AppLink>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <BulkAdds rows={data.bulk} canManage={data.canManage} />

      {data.setAside.length > 0 && (
        <section id="set-aside" aria-labelledby="set-aside-title" className="card flex min-w-0 scroll-mt-12 flex-col gap-2 p-5">
          <h2 id="set-aside-title" className="section-title">
            Events that could not start this workflow
          </h2>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            {data.setAside.map((event) => (
              <li key={event.id} className="[overflow-wrap:anywhere]">
                {event.text}
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="meta">History is kept for 13 months.</p>
    </div>
  );
}
