import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { StartSyncForm } from "@/components/sync-start";
import { ErrorsTable, JobsTable } from "@/components/sync-jobs";
import { getClient, parseId, row, rows } from "@/lib/data/load";
import { positiveInt } from "@/lib/ids";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Sync" };

const ERRORS_PER_PAGE = 50;
const JOBS_SHOWN = 20;
const param = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

export default async function SyncSettingsPage({ params, searchParams }: PageProps<"/clients/[clientId]/settings/sync">) {
  const client = await getClient(parseId((await params).clientId));
  const query = await searchParams;
  const page = (positiveInt(param(query.page)) ?? 1) - 1; // the URL counts pages from 1
  const base = `/clients/${client.id}/settings/sync`;

  const supabase = await createServerSupabase();
  const [connection, jobRows] = await Promise.all([
    supabase.from("ghl_connections").select("status").eq("client_id", client.id).maybeSingle(),
    supabase
      .from("sync_jobs")
      .select("id, direction, mode, status, cursor, counts, error, started_at, finished_at")
      .eq("client_id", client.id)
      .order("id", { ascending: false })
      .limit(JOBS_SHOWN),
  ]);
  const jobs = rows(jobRows, "load the sync jobs");
  const connected = row(connection, "load the GHL connection")?.status === "connected";
  const active = jobs.find((job) => job.status === "queued" || job.status === "running");
  // The errors of the job in the address (one of the jobs shown), else of the newest job.
  const wanted = positiveInt(param(query.job));
  const selected = jobs.find((job) => job.id === wanted) ?? jobs[0];

  const errorRows = selected
    ? rows(
        await supabase
          .from("sync_errors")
          .select("id, record_type, record_id, message")
          .eq("client_id", client.id)
          .eq("job_id", selected.id)
          .order("id")
          .range(page * ERRORS_PER_PAGE, (page + 1) * ERRORS_PER_PAGE), // one more than a page: tells whether there is a next page
        "load the sync errors",
      )
    : [];

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="start-heading" className="card flex flex-col gap-3 p-5">
        <h2 id="start-heading" className="section-title">Start a sync</h2>
        {!connected ? (
          <p>
            GHL is not connected. <AppLink href={`/clients/${client.id}/settings/ghl`}>Connect GHL</AppLink> first.
          </p>
        ) : active ? (
          <p role="status">A sync job is {active.status}. Wait for it to finish, or cancel it below, before starting another.</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">A started job is picked up by the sync worker within a minute.</p>
            <Collapsible flat title="Start export to GHL">
              <StartSyncForm clientId={client.id} direction="export" />
            </Collapsible>
            <Collapsible flat title="Start import from GHL">
              <StartSyncForm clientId={client.id} direction="import" />
            </Collapsible>
          </>
        )}
      </section>

      <section aria-labelledby="jobs-heading" className="card flex min-w-0 flex-col gap-3 p-5">
        <h2 id="jobs-heading" className="section-title">Sync jobs</h2>
        {jobs.length === 0 ? <p className="meta">No sync jobs yet.</p> : <JobsTable jobs={jobs} base={base} timeZone={client.timezone} selected={selected?.id ?? null} />}
      </section>

      {selected && (
        <ErrorsTable errors={errorRows.slice(0, ERRORS_PER_PAGE)} jobId={selected.id} page={page} hasMore={errorRows.length > ERRORS_PER_PAGE} base={base} />
      )}
    </div>
  );
}
