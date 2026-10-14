import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { formatCount, formatDateTime } from "@/lib/format";
import type { AppErrorRow, HealthProblemRow } from "@/lib/hq/health";

// Agency HQ for owners (engine Task 89, EN178): what the health check found, each with what to do next, and the latest errors the app
// captured (no personal data: where, what kind, a code, how often). Times in UTC: the app's own clock, not any client's.
const when = (iso: string) => formatDateTime(iso, "UTC");

export function HqHealth({ problems }: { problems: HealthProblemRow[] }) {
  return (
    <section aria-labelledby="health-heading" id="health" className="flex flex-col gap-3">
      <h2 id="health-heading" className="section-title">
        Health
      </h2>
      {problems.length === 0 ? (
        <p className="meta flex items-center gap-2">
          <CheckCircle2 aria-hidden="true" className="size-4" />
          No problems found. The checks run every 15 minutes: scheduled jobs, provider webhooks and the automation engine.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {problems.map((problem) => (
            <li key={problem.id} className="card flex flex-col gap-1 p-4">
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
    </section>
  );
}

export function HqErrors({ errors }: { errors: AppErrorRow[] }) {
  return (
    <section aria-labelledby="errors-heading" id="errors" className="flex flex-col gap-3">
      <div>
        <h2 id="errors-heading" className="section-title">
          Errors
        </h2>
        <p className="meta">
          The latest errors the app hit, without any personal data. One that keeps coming back needs a fix: send its page, kind and code to whoever
          maintains the app. Kept 30 days.
        </p>
      </div>
      {errors.length === 0 ? (
        <p className="meta">No errors in the last 30 days.</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="data-table">
            <caption className="sr-only">Errors, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Last seen</th>
                <th scope="col">Page or address</th>
                <th scope="col">Where</th>
                <th scope="col">Kind and code</th>
                <th scope="col" className="num">
                  Times
                </th>
              </tr>
            </thead>
            <tbody>
              {errors.map((error) => (
                <tr key={error.id}>
                  <td>{when(error.last_at)}</td>
                  <th scope="row" className="font-mono text-xs font-normal break-all">
                    {error.route}
                  </th>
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
    </section>
  );
}
