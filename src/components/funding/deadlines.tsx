"use client";

import { useRouter } from "next/navigation";
import { createContext, type FormEvent, type ReactNode, useContext, useState } from "react";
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
  renewal: boolean; // renews a registration the client holds: it always applies, so it has no "Does not apply" (C31)
  appliesTo: string | null;
  sourceUrl: string;
  canMark: boolean; // owners and admins of the client
};

// A deadline an owner or admin said does not apply to the client (ruling EN196): "Texas: register your business with the state", and who
// said so, when (C32): "By owner@example.com on Oct 16, 2026".
export type SkippedLine = { clientId: number; clientName: string | null; state: string; kind: RegistrationKind; text: string; by: string; canMark: boolean };

// The state deadlines a funding client has not marked done (engine Task 90) are lines of Funding HQ's "Needs you" (Task 98-3a): each with its
// official source and, for owners and admins, "Mark as done" and "Does not apply"; the ones marked as not applying follow with Undo. After
// each action the line goes, so focus moves to the list's heading and the status line says what happened. The provider stays mounted while
// the page is read again, so the status line and the focus survive the refresh.
const Said = createContext<{ said: string; done: (text: string) => void }>({ said: "", done: () => {} });

export function DeadlineStatus({ headingId, children }: { headingId: string; children: ReactNode }) {
  const [said, setSaid] = useState("");
  const done = (text: string) => {
    setSaid(text);
    document.getElementById(headingId)?.focus();
  };
  return <Said value={{ said, done }}>{children}</Said>;
}

/** The status line of the deadline buttons; always on the page (empty, it takes no room), so a screen reader hears each result. */
export function DeadlineSaid() {
  return (
    <p role="status" className="text-sm empty:-mt-3">
      {useContext(Said).said}
    </p>
  );
}

const key = (line: { clientId: number; state: string; kind: string }) => `${line.clientId}-${line.state}-${line.kind}`;

export function DeadlineButtons({ line }: { line: DeadlineLine }) {
  const { done } = useContext(Said);
  return (
    <div className="flex flex-wrap gap-2">
      <ActionButton
        id={`done-${key(line)}`}
        label="Mark as done"
        name={`Mark as done: ${line.text}`}
        variant="outline"
        run={() => markDeadlineDone({ client_id: line.clientId, state: line.state, kind: line.kind })}
        said={(r) => (r.done ? `Marked done: ${line.text}.` : `Already marked done: ${line.text}.`)}
        onDone={done}
      />
      {!line.renewal && (
        <ActionButton
          id={`skip-${key(line)}`}
          label="Does not apply"
          name={`Does not apply: ${line.text}`}
          variant="ghost"
          run={() => setDeadlineSkip({ client_id: line.clientId, state: line.state, kind: line.kind, skip: true })}
          said={() => `Marked as not applying: ${line.text}. Undo is under Not applying.`}
          onDone={done}
        />
      )}
    </div>
  );
}

export function NotApplying({ skipped }: { skipped: SkippedLine[] }) {
  const { done } = useContext(Said);
  return (
    <section aria-labelledby="not-applying-heading" className="flex flex-col gap-2">
      <h3 id="not-applying-heading" className="text-sm font-medium">Not applying</h3>
      <ul className="flex flex-col gap-2">
        {skipped.map((line) => (
          <li key={key(line)} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="text-muted-foreground">
              {line.text}. {line.by}.
            </span>
            {line.canMark && (
              <ActionButton
                id={`undo-${key(line)}`}
                label="Undo"
                name={`Undo: ${line.text}`}
                variant="ghost"
                run={() => setDeadlineSkip({ client_id: line.clientId, state: line.state, kind: line.kind, skip: false })}
                said={() => `Applies again: ${line.text}.`}
                onDone={done}
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ActionButton<T>({ id, label, name, variant, run, said, onDone }: {
  id: string;
  label: string;
  name: string; // starts with the visible label (WCAG 2.5.3) and names the line
  variant: "outline" | "ghost";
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
      <Button type="submit" variant={variant} size="sm" className="w-fit" disabled={busy} aria-label={name} aria-describedby={error ? errorId : undefined}>
        {label}
      </Button>
      <FormError id={errorId} message={error} />
    </form>
  );
}
