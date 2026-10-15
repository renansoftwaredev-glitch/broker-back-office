import { Activity, AlertTriangle, ChevronDown } from "lucide-react";
import { formatCount, formatDateTime } from "@/lib/format";
import type { AppErrorRow, HealthProblemRow } from "@/lib/hq/health";

// Agency HQ for owners (engine Task 89, EN178; one line since Task 98-1c): what the health check found, each problem with what to do next,
// and behind "Details" the latest errors the app captured (no personal data: where, what kind, a code, how often). Times in UTC: the app's
// own clock, not any client's.
const when = (iso: string) => formatDateTime(iso, "UTC");

export function HqSystemHealth({ problems, errors }: { problems: HealthProblemRow[]; errors: AppErrorRow[] }) {
  const errorsLine = errors.length === 0 ? "No app errors in the last 30 days." : `${formatCount(errors.length)} kinds of app error in the last 30 days.`;
  return (
    <section aria-label="System health" id="health" className="card flex flex-col">
      <details className="group" open={problems.length > 0}>
        <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 md:px-5 [&::-webkit-details-marker]:hidden">
          {problems.length === 0 ? (
            <Activity aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <AlertTriangle aria-hidden="true" className="size-4 shrink-0 text-destructive" />
          )}
          <span className="min-w-0 flex-1 text-sm">
            <span className="font-semibold">
              {problems.length === 0 ? "System health: all checks passing." : `System health: ${problems.length === 1 ? "1 problem" : `${problems.length} problems`} found.`}
            </span>{" "}
            <span className="text-muted-foreground">{`The checks run every 15 minutes. ${errorsLine}`}</span>
          </span>
          <span className="flex items-center gap-1 text-sm font-medium">
            Details
            <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
          </span>
        </summary>
        <div className="flex flex-col gap-4 border-t px-4 py-4 md:px-5">
          {problems.length > 0 && (
            <ul className="flex flex-col gap-3">
              {problems.map((problem) => (
                <li key={problem.id} className="flex flex-col gap-1 rounded-lg border p-4">
                  <p className="flex items-start gap-2 font-medium">
                    <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    {problem.words}
                  </p>
                  <p>
                    <span className="font-medium">What to do: </span>
                    {problem.todo}
                  </p>
                  <p className="meta">
                    Found {when(problem.opened_at)}; still there at {when(problem.seen_at)}.
                  </p>
                </li>
              ))}
            </ul>
          )}
          <p className="meta">
            The checks cover scheduled jobs, provider webhooks and the automation engine. Below are the latest errors the app hit, without any
            personal data. One that keeps coming back needs a fix: send its page, kind and code to whoever maintains the app. Kept 30 days.
          </p>
          {errors.length > 0 && (
            <div className="overflow-x-auto rounded-lg border">
              <table className="data-table">
                <caption className="sr-only">Errors, newest first</caption>
                <thead>
                  <tr>
                    <th scope="col">Last seen</th>
                    <th scope="col">Page or address</th>
                    <th scope="col">Where</th>
                    <th scope="col">Kind and code</th>
                    <th scope="col" className="num">Times</th>
                  </tr>
                </thead>
                <tbody>
                  {errors.map((error) => (
                    <tr key={error.id}>
                      <td>{when(error.last_at)}</td>
                      <th scope="row" className="font-mono text-xs font-normal break-all">{error.route}</th>
                      <td>{error.source === "browser" ? "In the browser" : "On the server"}</td>
                      <td>
                        {error.name}
                        {error.code && <span className="meta"> ({error.code})</span>}
                      </td>
                      <td className="num">{formatCount(error.count)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
