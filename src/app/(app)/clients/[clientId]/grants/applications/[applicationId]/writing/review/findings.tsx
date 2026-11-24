"use client";

import Link from "next/link";
import { type FormEvent, useRef, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { FormError, TextAreaField } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { ConfirmDialog } from "@/components/workflow-list";
import { applySuggestion, requestReview, setFinding } from "@/lib/actions/grant-review";

// The Review page's controls (grant writer Phase 4 Task 18, spec §13.5, §13.6, §18): ask for a review round (after the spend question of
// spec §7.3, and, after rounds with no gain, with that advice in the same question: the explicit yes of §13.5), and resolve a finding:
// Mark fixed (by the section's version saved after the review), Reject or Note (each with a note of 10 or more characters), and "Use this
// wording" (only when the page offers it: a full_drafting round, a section unchanged since). Each is checked again by its server action
// and its SQL writer; a staff member's Reject of a critical finding comes back in GR113's words.

const ASK = "This will use part of this month's AI allowance. Continue?"; // spec §7.3

/** "Ask for a review": the one primary action of the page. `advice`: the no-gain words, shown in the question when they apply. */
export function RequestReview({ clientId, applicationId, advice }: { clientId: number; applicationId: number; advice: string | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, submit } = useSubmit();
  const [said, setSaid] = useState("");
  async function confirm() {
    if ((await submit(() => requestReview(clientId, applicationId))) === null) return;
    dialog.current?.close();
    setSaid("Asked. You are told when the review is done.");
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <Button type="button" onClick={() => dialog.current?.showModal()}>Ask for a review</Button>
      <p role="status" className="text-sm empty:sr-only">{said}</p>
      <ConfirmDialog dialogRef={dialog} title="Ask for a review?" confirmLabel={advice ? "Yes, review again" : "Yes, review it"} busy={busy} error={error}
        onConfirm={() => void confirm()}>
        {advice && <p className="mb-2 text-sm font-medium">{advice}</p>}
        <p className="text-sm">
          A separate reviewer reads the current text against each of the funder&apos;s criteria, or each section against the funder&apos;s instructions
          when no criteria are published, and a compliance check runs. The findings appear on this page, and you are told when it is done.
        </p>
        <p className="mt-2 text-sm">{ASK}</p>
      </ConfirmDialog>
    </div>
  );
}

// Reject (or, for a finding a person must judge, Note) with a note: why, in 10 to 1,000 characters.
function CloseForm({ clientId, findingId, status, label }: { clientId: number; findingId: number; status: "rejected" | "noted"; label: string }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "");
    if ((await submit(() => setFinding(clientId, findingId, status, note, null))) !== null) close();
  }
  return (
    <form ref={formRef} onSubmit={(event) => void onSubmit(event)} aria-label={label} className="flex min-w-0 max-w-xl flex-col gap-3">
      <TextAreaField label="Why" id={`finding-${findingId}-note`} name="note" required minLength={10} maxLength={1000} error={fieldErrors.note ?? null}
        hint={status === "noted" ? "What you decided, in 10 characters or more." : "Why the finding does not apply, in 10 characters or more."} />
      <FormError id={`finding-${findingId}-close-error`} message={error} />
      <div>
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>
          {busy ? "Saving…" : status === "noted" ? "Save the note" : "Reject the finding"}
        </Button>
      </div>
    </form>
  );
}

/** An open finding's actions. `fixHref`: its section, at its sentence (null: the finding names no section); `fixVersionId`: the section's
 *  version saved after the review (null: none yet); `judge`: a finding a person must judge, which takes a note (Note) in place of Reject and
 *  Mark fixed; `wording`: offered only when the page allows it; `hint`: what the page says about these actions, in one line. */
export function FindingActions({ clientId, findingId, fixHref, fixVersionId, judge, wording, label, hint }: {
  clientId: number; findingId: number; fixHref: string | null; fixVersionId: number | null; judge: boolean; wording: boolean; label: string; hint: string | null;
}) {
  const { busy, error, submit } = useSubmit();
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 text-sm">
        {fixHref && <Link href={fixHref} aria-label={`Fix ${label}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Fix</Link>}
        {wording && (
          <Button type="button" variant="outline" size="sm" focusableWhenDisabled disabled={busy} onClick={() => void submit(() => applySuggestion(clientId, findingId))}>
            {busy ? "Using it…" : "Use this wording"}
          </Button>
        )}
        {!judge && fixVersionId !== null && (
          <Button type="button" variant="outline" size="sm" focusableWhenDisabled disabled={busy}
            onClick={() => void submit(() => setFinding(clientId, findingId, "fixed", null, fixVersionId))}>
            Mark fixed
          </Button>
        )}
        <Collapsible flat title={judge ? "Note" : "Reject"} label={`${judge ? "Note" : "Reject"} ${label}`}>
          <CloseForm clientId={clientId} findingId={findingId} status={judge ? "noted" : "rejected"} label={`${judge ? "Note" : "Reject"} ${label}`} />
        </Collapsible>
      </div>
      {hint && <p className="meta max-w-[70ch]">{hint}</p>}
      <FormError id={`finding-${findingId}-error`} message={error} />
    </div>
  );
}
