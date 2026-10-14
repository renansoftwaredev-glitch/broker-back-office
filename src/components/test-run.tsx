"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { searchContacts } from "@/lib/actions/contacts";
import { runWorkflowTest } from "@/lib/actions/workflows";
import type { TestStep } from "@/lib/automation/test-run";
import type { ContactListRow } from "@/lib/contacts/search";

// The builder's test run (engine Task 14): find a contact by part of a name (search_contacts through a server action, a POST, so the
// words typed never reach an address), choose them, and run the saved draft for them. Every step comes back in plain words, each
// message as it would read; nothing is sent or changed, and the test is kept in the run log, marked Test.

const OFFLINE = "Could not reach the server. Check your connection and try again.";

// `plain`: inside the builder's side panel (Task 95e), which has its own head: no card, and the heading for screen readers only.
// `onResult`: the builder draws the result on the flow too (Task 95j).
export type TestResult = { name: string; steps: TestStep[]; deal?: string | null; run: number };
export function TestRunPanel({
  clientId, workflowId, enqueue, plain = false, onResult,
}: { clientId: number; workflowId: number; enqueue: <R>(task: () => Promise<R>) => Promise<R>; plain?: boolean; onResult?: (result: TestResult) => void }) {
  const [found, setFound] = useState<ContactListRow[] | null>(null);
  const [chosen, setChosen] = useState<ContactListRow | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (result) resultRef.current?.focus();
  }, [result]);

  async function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = String(new FormData(event.currentTarget).get("test-contact") ?? "").trim();
    if (!q) return setError("Type part of a name, an email or a phone number.");
    setBusy(true);
    setError(null);
    const answer = await searchContacts(clientId, q, "", 0).catch(() => ({ ok: false as const, error: OFFLINE }));
    setBusy(false);
    if (!answer.ok) return setError(answer.error);
    setFound(answer.data.contacts);
    setChosen(answer.data.contacts.length === 1 ? answer.data.contacts[0]! : null);
  }

  async function run() {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    // in line with the saves: the test reads the draft once the edit before it is saved
    const answer = await enqueue(() => runWorkflowTest({ id: workflowId, contact_id: chosen.id })).catch(() => ({ ok: false as const, error: OFFLINE }));
    setBusy(false);
    if (!answer.ok) return setError(answer.error);
    const next = { name: chosen.name, steps: answer.data.steps, deal: answer.data.deal, run: answer.data.run };
    setResult(next);
    onResult?.(next);
  }

  return (
    <section aria-labelledby="test-title" className={`flex min-w-0 flex-col gap-3 ${plain ? "" : "card p-5"}`}>
      <h2 id="test-title" className={plain ? "sr-only" : "section-title"}>Test run</h2>
      <p className="meta">
        Walks one contact through the saved draft with their real data and says what each step would do. A test sends nothing and changes
        nothing. It is kept in the run log, marked Test.
      </p>
      <form method="post" aria-label="Find a contact to test with" noValidate onSubmit={find} className="flex flex-wrap items-end gap-3">
        <div className="w-full max-w-sm">
          <TextField id="test-contact" label="Contact" hint="Part of a name, an email or a phone number." autoComplete="off" maxLength={200} />
        </div>
        <Button type="submit" variant="outline" disabled={busy}>
          Find
        </Button>
      </form>
      {/* no role="status" here: the builder's save status is the page's one status */}
      <div aria-live="polite" className="min-w-0">
        {found &&
          (found.length === 0 ? (
            <p>No contact matches.</p>
          ) : (
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">Choose the contact</legend>
              {found.map((contact) => (
                <label key={contact.id} className="flex min-h-6 items-center gap-2 text-sm [overflow-wrap:anywhere]">
                  <input type="radio" name="test-choice" className="size-4 shrink-0" checked={chosen?.id === contact.id} onChange={() => setChosen(contact)} />
                  {contact.name}
                  {(contact.email || contact.phone) && <span className="meta">{contact.email || contact.phone}</span>}
                </label>
              ))}
            </fieldset>
          ))}
      </div>
      <div>
        <Button type="button" disabled={!chosen || busy} onClick={run}>
          Run test
        </Button>
      </div>
      <FormError id="test-run-error" message={error} />
      <div ref={resultRef} tabIndex={-1} aria-labelledby={result ? "test-result-title" : undefined} className="outline-offset-2">
        {result && (
          <div className="flex flex-col gap-3">
            <h3 id="test-result-title" className="font-medium [overflow-wrap:anywhere]">
              Test with {result.name}
            </h3>
            {/* a deal workflow: which deal the test read (Task 73) */}
            {result.deal !== undefined && (
              <p className="[overflow-wrap:anywhere]">
                {result.deal === null ? "This contact has no deal, so conditions on a deal are not met." : `On their most recently updated deal, «${result.deal}».`}
              </p>
            )}
            <ol className="flex list-decimal flex-col gap-3 pl-5">
              {result.steps.map((step, i) => (
                <li key={i} className="[overflow-wrap:anywhere]">
                  <p>{step.text}</p>
                  {step.rendered && (
                    <blockquote className="mt-1 border-l-2 border-border pl-3 text-sm">
                      {step.rendered.subject !== undefined && <p className="font-medium">Subject: {step.rendered.subject}</p>}
                      <p className="whitespace-pre-wrap">{step.rendered.body}</p>
                    </blockquote>
                  )}
                </li>
              ))}
            </ol>
            <p className="font-medium">Nothing was sent or changed.</p>
            <AppLink href={`/clients/${clientId}/workflows/${workflowId}/runs?run=${result.run}#timeline`} className="w-fit text-sm font-medium">
              Open in run log
            </AppLink>
          </div>
        )}
      </div>
    </section>
  );
}
