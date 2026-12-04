"use client";

import { Activity, AlertTriangle, ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { markHealthProblemDone } from "@/lib/actions/alerts";
import { formatCount, formatDateTime, plural } from "@/lib/format";
import type { AppErrorRow, HealthProblemRow } from "@/lib/hq/health";

// System health, on Alerts for owners (engine Task 89, EN178; broker P0 final review: Agency HQ, its first home, is gone): what the health check found, each problem with what to do next,
// and behind "Details" the latest errors the app captured (no personal data: where, what kind, a code, how often). Times in UTC: the app's
// own clock, not any client's. Task 92-1 fix round 2 (Ruling EN240): a payment notification that could not be recorded, or a webhook that
// failed the same way again and again, stays until an owner or admin presses Mark done; the status line and the focus (on the summary)
// outlive the refresh that takes the problem away.
const when = (iso: string) => formatDateTime(iso, "UTC");
const BY_HAND = new Set(["payment_unrecorded", "webhook_repeat"]);

export function SystemHealth({ problems, errors, notApp }: { problems: HealthProblemRow[]; errors: AppErrorRow[]; notApp: number }) {
  const [said, setSaid] = useState("");
  const summary = useRef<HTMLElement>(null);
  const errorsLine = errors.length === 0 ? "No app errors in the last 30 days." : `${formatCount(errors.length)} kinds of app error in the last 30 days.`;
  // Task C174 (C173): errors from code the app does not run are kept but not counted as the app's
  const notAppLine = `Not counted: ${plural(notApp, "kind")} of browser error from a browser extension or a script added to the page, not from the app.`;
  const done = (text: string) => {
    setSaid(text);
    summary.current?.focus();
  };
  return (
    <section aria-label="System health" id="health" className="card flex flex-col">
      <details className="group" open={problems.length > 0}>
        <summary ref={summary} className="flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 md:px-5 [&::-webkit-details-marker]:hidden">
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
                  {BY_HAND.has(problem.key.split(":")[0] ?? "") && <MarkDone problem={problem} onDone={done} />}
                </li>
              ))}
            </ul>
          )}
          <p className="meta">
            The checks cover scheduled jobs, provider webhooks and the automation engine. Below are the latest errors the app hit, without any
            personal data. One that keeps coming back needs a fix: send its page, kind and code to whoever maintains the app. Kept 30 days.
          </p>
          {notApp > 0 && <p className="meta">{notAppLine}</p>}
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
      <p role="status" className="px-4 text-sm md:px-5 [&:not(:empty)]:pb-3">
        {said}
      </p>
    </section>
  );
}

function MarkDone({ problem, onDone }: { problem: HealthProblemRow; onDone: (said: string) => void }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const errorId = `health-done-error-${problem.id}`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await submit(() => markHealthProblemDone({ id: problem.id }));
    if (result === null) return;
    onDone(result.done ? `Marked done: ${problem.words}` : `Already done: ${problem.words}`);
    router.refresh();
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-1">
      <Button type="submit" variant="secondary" size="sm" className="w-fit" disabled={busy} aria-label={`Mark done: ${problem.words}`} aria-describedby={error ? errorId : undefined}>
        Mark done
      </Button>
      <FormError id={errorId} message={error} />
    </form>
  );
}
