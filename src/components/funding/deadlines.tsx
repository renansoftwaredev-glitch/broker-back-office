"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { markDeadlineDone, setDeadlineSkip } from "@/lib/actions/rules";
import type { ActionResult } from "@/lib/actions/result";
import type { RegistrationKind } from "@/lib/funding/rules";

export type DeadlineLine = {
  clientId: number;
  clientName: string | null; // Agency HQ names the client; Funding HQ is one client's page
  state: string;
  stateName: string;
  kind: RegistrationKind;
  text: string; // "Texas: register your business with the state by Dec 31, 2026"
  pastDue: boolean;
  appliesTo: string | null;
  sourceUrl: string;
  canMark: boolean; // owners and admins of the client
};

// A deadline an owner or admin said does not apply to the client (ruling EN196): "Texas: register your business with the state".
export type SkippedLine = { clientId: number; clientName: string | null; state: string; kind: RegistrationKind; text: string; canMark: boolean };

// The state deadlines a funding client has not marked done (engine Task 90), on Funding HQ and Agency HQ: each in plain words with its
// official source, and for owners and admins "Mark as done" and "Does not apply"; then the ones marked as not applying, each with Undo.
// The page keeps the region mounted while a funding client is in view, so the status line and the focus (moved to the heading after each
// action, as the line itself goes) survive the refresh.
export function StateDeadlines({ lines, skipped }: { lines: DeadlineLine[]; skipped: SkippedLine[] }) {
  const [said, setSaid] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const done = (text: string) => {
    setSaid(text);
    heading.current?.focus();
  };
  const whose = (line: { clientName: string | null }) => (line.clientName ? `, ${line.clientName}` : "");
  const key = (line: { clientId: number; state: string; kind: string }) => `${line.clientId}-${line.state}-${line.kind}`;
  return (
    <section id="deadlines" aria-labelledby="deadlines-heading" className="card flex min-w-0 scroll-mt-6 flex-col gap-3 p-5">
      <h2 id="deadlines-heading" ref={heading} tabIndex={-1} className="section-title">State deadlines</h2>
      <p role="status" className="text-sm">{said}</p>
      {lines.length === 0 ? (
        <p className="meta">Nothing due.</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {lines.map((line) => (
            <li key={key(line)} className="flex flex-col gap-1">
              <p className="font-medium">
                {line.pastDue ? "Past due. " : ""}
                {line.text}
              </p>
              {line.clientName && (
                <p className="meta">
                  For <AppLink href={`/clients/${line.clientId}/funding`}>{line.clientName}</AppLink>
                </p>
              )}
              {line.appliesTo && <p className="meta">{line.appliesTo}</p>}
              <a href={line.sourceUrl} target="_blank" rel="noopener noreferrer" className="w-fit text-sm underline underline-offset-2">
                Official source for {line.stateName} (opens in a new tab)
              </a>
              {line.canMark && (
                <div className="flex flex-wrap gap-2">
                  <ActionButton
                    id={`done-${key(line)}`}
                    label="Mark as done"
                    name={`Mark as done: ${line.text}${whose(line)}`}
                    run={() => markDeadlineDone({ client_id: line.clientId, state: line.state, kind: line.kind })}
                    said={(r) => (r.done ? `Marked done: ${line.text}.` : `Already marked done: ${line.text}.`)}
                    onDone={done}
                  />
                  <ActionButton
                    id={`skip-${key(line)}`}
                    label="Does not apply"
                    name={`Does not apply: ${line.text}${whose(line)}`}
                    run={() => setDeadlineSkip({ client_id: line.clientId, state: line.state, kind: line.kind, skip: true })}
                    said={() => `Marked as not applying${whose(line)}: ${line.text}. Undo is under Not applying.`}
                    onDone={done}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {skipped.length > 0 && (
        <>
          <h3 className="text-sm font-medium">Not applying</h3>
          <ul className="flex flex-col gap-2">
            {skipped.map((line) => (
              <li key={key(line)} className="flex flex-wrap items-center gap-2 text-sm">
                <span>
                  {line.text}
                  {whose(line)}
                </span>
                {line.canMark && (
                  <ActionButton
                    id={`undo-${key(line)}`}
                    label="Undo"
                    name={`Undo: ${line.text}${whose(line)}`}
                    run={() => setDeadlineSkip({ client_id: line.clientId, state: line.state, kind: line.kind, skip: false })}
                    said={() => `Applies again${whose(line)}: ${line.text}.`}
                    onDone={done}
                  />
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function ActionButton<T>({ id, label, name, run, said, onDone }: {
  id: string;
  label: string;
  name: string; // starts with the visible label (WCAG 2.5.3) and names the line
  run: () => Promise<ActionResult<T>>;
  said: (result: T) => string;
  onDone: (said: string) => void;
}) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const errorId = `deadline-error-${id}`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await submit(run);
    if (result === null) return;
    onDone(said(result));
    router.refresh();
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-1">
      <Button type="submit" variant="secondary" size="sm" className="w-fit" disabled={busy} aria-label={name} aria-describedby={error ? errorId : undefined}>
        {label}
      </Button>
      <FormError id={errorId} message={error} />
    </form>
  );
}
