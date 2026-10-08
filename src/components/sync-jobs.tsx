import { AppLink } from "@/components/app-link";
import { JobActions } from "@/components/sync-actions";
import { formatDateTime } from "@/lib/format";
import { countsSummary, directionLabel, modeLabel, phaseLabel, statusLabel } from "@/lib/sync/describe";

export type JobRow = {
  id: number;
  direction: string;
  mode: string;
  status: string;
  cursor: unknown;
  counts: unknown;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
};

const cell = "border-b px-2 py-2 align-top";

// The client's recent sync jobs, newest first. `base` is /clients/<id>/settings/sync; `selected` is the job whose errors are listed below.
export function JobsTable({ jobs, base, timeZone, selected }: { jobs: JobRow[]; base: string; timeZone: string; selected: number | null }) {
  const when = (iso: string | null) => (iso ? formatDateTime(iso, timeZone) : "—");
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">Sync jobs</caption>
        <thead>
          <tr>
            {["Job", "Direction", "Mode", "Phase", "Counts", "Status", "Started", "Finished", "Actions"].map((heading) => (
              <th key={heading} scope="col" className="border-b px-2 py-2 text-left font-medium">{heading}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => (
            <tr key={job.id} aria-current={job.id === selected ? "true" : undefined} className={job.id === selected ? "bg-muted/50" : undefined}>
              <th scope="row" className={`${cell} text-left font-normal`}>#{job.id}</th>
              <td className={cell}>{directionLabel(job.direction)}</td>
              <td className={cell}>{modeLabel(job.mode)}</td>
              <td className={cell}>{phaseLabel(job.cursor, job.status)}</td>
              <td className={cell}>
                <ul>
                  {countsSummary(job.counts).map(({ phase, text }) => (
                    <li key={phase}>{phase}: {text}</li>
                  ))}
                </ul>
              </td>
              <td className={cell}>
                {statusLabel(job.status)}
                {job.error && <span className="block text-destructive">{job.error}</span>}
              </td>
              <td className={cell}>{when(job.started_at)}</td>
              <td className={cell}>{when(job.finished_at)}</td>
              <td className={cell}>
                <JobActions jobId={job.id} active={job.status === "queued" || job.status === "running"} errorsHref={`${base}?job=${job.id}`} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export type ErrorRow = { id: number; record_type: string; record_id: string | null; message: string };

// One page of a job's per-record errors. Nothing here is personal data: the sync writes record types, ids and its own messages only.
export function ErrorsTable({ errors, jobId, page, hasMore, base }: { errors: ErrorRow[]; jobId: number; page: number; hasMore: boolean; base: string }) {
  const link = (to: number) => `${base}?job=${jobId}&page=${to + 1}`;
  return (
    <section aria-labelledby="errors-heading" className="flex flex-col gap-3">
      <h2 id="errors-heading" className="text-lg font-semibold">Errors of job #{jobId}</h2>
      {errors.length === 0 ? (
        <p>{page > 0 ? "No more errors." : "No errors were recorded for this job."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">Records of job {jobId} that could not be synced</caption>
            <thead>
              <tr>
                {["Record type", "Record", "Message"].map((heading) => (
                  <th key={heading} scope="col" className="border-b px-2 py-2 text-left font-medium">{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {errors.map((e) => (
                <tr key={e.id}>
                  <th scope="row" className={`${cell} text-left font-normal`}>{e.record_type}</th>
                  <td className={`${cell} break-all`}>{e.record_id ?? "—"}</td>
                  <td className={cell}>{e.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(page > 0 || hasMore) && (
        <nav aria-label="Error pages" className="flex items-center gap-4 text-sm">
          {page > 0 && <AppLink href={link(page - 1)} rel="prev">Previous page</AppLink>}
          <span>Page {page + 1}</span>
          {hasMore && <AppLink href={link(page + 1)} rel="next">Next page</AppLink>}
        </nav>
      )}
    </section>
  );
}
