"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { AppLink } from "@/components/app-link";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { markDeadlineDone } from "@/lib/actions/rules";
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

// The state deadlines a funding client has not marked done (engine Task 90), on Funding HQ and Agency HQ: each in plain words with its
// official source, and "Mark as done" for owners and admins. The result is said in a status line that stays when the line goes.
export function StateDeadlines({ lines }: { lines: DeadlineLine[] }) {
  const [said, setSaid] = useState("");
  return (
    <section id="deadlines" aria-labelledby="deadlines-heading" className="card flex min-w-0 scroll-mt-6 flex-col gap-3 p-5">
      <h2 id="deadlines-heading" className="section-title">State deadlines</h2>
      <p role="status" className="text-sm">{said}</p>
      {lines.length === 0 ? (
        <p className="meta">Nothing due.</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {lines.map((line) => (
            <li key={`${line.clientId}-${line.state}-${line.kind}`} className="flex flex-col gap-1">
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
              {line.canMark && <DoneButton line={line} onDone={setSaid} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DoneButton({ line, onDone }: { line: DeadlineLine; onDone: (said: string) => void }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const errorId = `deadline-error-${line.clientId}-${line.state}-${line.kind}`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await submit(() => markDeadlineDone({ client_id: line.clientId, state: line.state, kind: line.kind }));
    if (!result) return;
    onDone(result.done ? `Marked done: ${line.text}.` : `Already marked done: ${line.text}.`);
    router.refresh();
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-1">
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        className="w-fit"
        disabled={busy}
        aria-label={`Mark as done: ${line.text}${line.clientName ? `, ${line.clientName}` : ""}`}
        aria-describedby={error ? errorId : undefined}
      >
        Mark as done
      </Button>
      <FormError id={errorId} message={error} />
    </form>
  );
}
