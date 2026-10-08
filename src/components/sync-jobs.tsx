import { Check } from "lucide-react";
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


// The client's recent sync jobs, newest first. `base` is /clients/<id>/settings/sync; `selected` is the job whose errors are listed below.
// It goes in a card that has padding: the table bleeds to the card's edges and scrolls inside the card when the window is narrower than it.
export function JobsTable({ jobs, base, timeZone, selected }: { jobs: JobRow[]; base: string; timeZone: string; selected: number | null }) {
  const when = (iso: string | null) => (iso ? formatDateTime(iso, timeZone) : "—");
  return (
    <div className="-mx-5 overflow-x-auto">
      <table className="data-table">
        <caption className="sr-only">Sync jobs</caption>
        <thead>
          <tr>
            {["Job", "Direction", "Mode", "Phase", "Counts", "Status", "Started", "Finished", "Actions"].map((heading) => (
              <th key={heading} scope="col">{heading}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => (
            <tr key={job.id} aria-current={job.id === selected ? "true" : undefined} className={job.id === selected ? "bg-muted/50" : undefined}>
              <th scope="row" className="tabular-nums">#{job.id}</th>
              <td>{directionLabel(job.direction)}</td>
              <td>{modeLabel(job.mode)}</td>
              <td>{phaseLabel(job.cursor, job.status)}</td>
              <td className="tabular-nums">
                <ul>
                  {countsSummary(job.counts).map(({ phase, text }) => (
                    <li key={phase}>{phase}: {text}</li>
                  ))}
                </ul>
              </td>
              <td>
                {statusLabel(job.status)}
                {job.error && <span className="block text-destructive">{job.error}</span>}
              </td>
              <td className="tabular-nums">{when(job.started_at)}</td>
              <td className="tabular-nums">{when(job.finished_at)}</td>
              <td>
                <JobActions jobId={job.id} active={job.status === "queued" || job.status === "running"} errorsHref={`${base}?job=${job.id}`} />
                {/* the selected row is told by a word and an icon as well as its tint (not in the first cell: that one reads "#<id>") */}
                {job.id === selected && (
                  <span className="mt-1 flex items-center gap-1 text-xs font-medium">
                    <Check aria-hidden="true" className="size-3.5 shrink-0" />
                    Selected
                  </span>
                )}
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
    <section aria-labelledby="errors-heading" className="card flex min-w-0 flex-col gap-3 p-5">
      <h2 id="errors-heading" className="section-title">Errors of job #{jobId}</h2>
      {errors.length === 0 ? (
        <p className="meta">{page > 0 ? "No more errors." : "No errors were recorded for this job."}</p>
      ) : (
        <div className="-mx-5 overflow-x-auto">
          <table className="data-table">
            <caption className="sr-only">Records of job {jobId} that could not be synced</caption>
            <thead>
              <tr>
                {["Record type", "Record", "Message"].map((heading) => (
                  <th key={heading} scope="col">{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {errors.map((e) => (
                <tr key={e.id}>
                  <th scope="row">{e.record_type}</th>
                  <td className="break-all">{e.record_id ?? "—"}</td>
                  <td>{e.message}</td>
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
