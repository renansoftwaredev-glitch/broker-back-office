"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { TextAreaField, FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { startApplication, withdrawApplication } from "@/lib/actions/grant-applications";

const DECISION: Readonly<Record<string, string>> = { eligible: "Eligible", ineligible: "Ineligible", needs_verification: "Needs verification" };

// An application's actions (spec §9.4, §4.5; Task 23a): Check eligibility runs the check again on the data as stored now (startApplication
// on the same grant opens this application and checks it, which is also how a first check that did not run is run by hand), and Withdraw
// asks why, in a note (withdrawApplication; the open missing-information task is completed with it). Once the application has ended, the
// same place says how; after a withdrawal the focus moves to those words.
// `closed`: the grant is certainly closed, so it is never checked again (ruling T23-c): no Check eligibility, Withdraw stays.
export function ApplicationActions({ workspaceId, opportunityId, applicationId, checked, ended, closed }: {
  workspaceId: number; opportunityId: number; applicationId: number; checked: boolean; ended: string | null; closed: boolean;
}) {
  const { busy: checking, error: checkError, submit: submitCheck } = useSubmit();
  const { formRef, busy: withdrawing, error: withdrawError, fieldErrors, submit: submitWithdraw } = useSubmit();
  const [done, setDone] = useState("");
  const [asking, setAsking] = useState(false);
  const endedRef = useRef<HTMLParagraphElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const withdrew = useRef(false);
  const refocus = useRef<"note" | "opener" | null>(null);
  useEffect(() => {
    if (ended !== null && withdrew.current) {
      withdrew.current = false;
      endedRef.current?.focus();
    }
    const target = refocus.current;
    refocus.current = null;
    if (target) (target === "note" ? noteRef.current : opener.current)?.focus();
  });

  if (ended !== null) {
    return <p ref={endedRef} tabIndex={-1} className="text-sm font-medium focus:outline-none [overflow-wrap:anywhere]">{ended}</p>;
  }

  async function run() {
    setDone("");
    const data = await submitCheck(() => startApplication({ workspace_id: workspaceId, opportunity_id: opportunityId }));
    if (data) setDone(`Checked again: ${DECISION[data.decision] ?? data.decision}.`);
  }

  async function onWithdraw(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("withdraw-note") ?? "");
    withdrew.current = true;
    if (!(await submitWithdraw(() => withdrawApplication({ application_id: applicationId, note })))) withdrew.current = false;
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {!closed && (
          <Button type="button" variant="outline" focusableWhenDisabled disabled={checking} onClick={() => void run()}>
            {checking ? "Checking…" : checked ? "Check eligibility again" : "Check eligibility"}
          </Button>
        )}
        {!asking && (
          <Button ref={opener} type="button" variant="outline" onClick={() => { setAsking(true); refocus.current = "note"; }}>
            Withdraw
          </Button>
        )}
      </div>
      {closed && <p className="text-sm text-muted-foreground">A closed grant is not checked again, so the decision above stays as it was.</p>}
      <FormError id={`check-${applicationId}-error`} message={checkError} />
      <p role="status" className="text-sm empty:sr-only">{done}</p>
      {asking && (
        <form ref={formRef} onSubmit={(event) => void onWithdraw(event)} aria-label="Withdraw this application" className="flex max-w-xl flex-col gap-3 border-t pt-4">
          <TextAreaField
            ref={noteRef}
            label="Why is the customer withdrawing? (required)"
            id="withdraw-note"
            maxLength={500}
            hint="Kept in the application's history. No ID or card numbers."
            error={fieldErrors.note}
          />
          <FormError id="withdraw-error" message={withdrawError} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" focusableWhenDisabled disabled={withdrawing}>
              {withdrawing ? "Withdrawing…" : "Withdraw the application"}
            </Button>
            <Button type="button" variant="ghost" disabled={withdrawing} onClick={() => { setAsking(false); refocus.current = "opener"; }}>
              Keep it
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

// "Save" on a Find grants row (spec §9.5): starts the customer's application on the grant and runs its check (startApplication), then
// offers the application, with the focus on that link. A grant the customer already has an application on offers it straight away.
// `applications`: the applications' address ("/clients/1/grants/applications"); `applicationId`: the one the customer already has, if any.
export function SaveApplication({ workspaceId, opportunityId, title, applications, applicationId }: {
  workspaceId: number; opportunityId: number; title: string; applications: string; applicationId: number | null;
}) {
  const { busy, error, submit } = useSubmit();
  const [saved, setSaved] = useState<number | null>(null);
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (saved) link.current?.focus();
  }, [saved]);
  const target = saved ?? applicationId;

  if (target !== null) {
    return (
      <Link ref={link} href={`${applications}/${target}`} className="text-sm font-medium underline underline-offset-2" aria-label={`Open the application: ${title}`}>
        Open the application
      </Link>
    );
  }
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <Button
        type="button"
        size="sm"
        focusableWhenDisabled
        disabled={busy}
        aria-label={`Save ${title}`}
        onClick={async () => {
          const data = await submit(() => startApplication({ workspace_id: workspaceId, opportunity_id: opportunityId }));
          if (data) setSaved(data.application_id);
        }}
      >
        {busy ? "Saving…" : "Save"}
      </Button>
      <FormError id={`save-${opportunityId}-error`} message={error} />
    </span>
  );
}
