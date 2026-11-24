"use client";

import { type FormEvent, useRef } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { FormError, TextAreaField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { ConfirmDialog } from "@/components/workflow-list";
import { moveWritingStage } from "@/lib/actions/grant-writing";

// The Writing page's stage moves (grant writer Phase 4 Task 24, spec §16.1, §17 step 16): send the text to internal review once the review
// passed on it (the guide's action then; the owners and admins are told a release waits), and send it back to drafting with the reason
// (from internal review, to fix a finding or take new research, or from client review when the client asks for changes; the workspace's
// staff are told why). moveWritingStage and grant_writing_stage_move check every guard again; a refusal comes back in its own words.

/** "Send to internal review": the guide's action at step 16 once the review passed on the current text. */
export function SendToReview({ clientId, applicationId }: { clientId: number; applicationId: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, submit } = useSubmit();
  async function confirm() {
    if ((await submit(() => moveWritingStage(clientId, applicationId, "internal_review", ""))) !== null) dialog.current?.close();
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <Button type="button" onClick={() => dialog.current?.showModal()}>Send to internal review</Button>
      <ConfirmDialog dialogRef={dialog} title="Send to internal review?" confirmLabel="Yes, send it" busy={busy} error={error} onConfirm={() => void confirm()}>
        <p className="text-sm">
          The text and the budget stay as they are now, and the owners and admins are told the application is ready for release. To change the
          text after this, send it back to drafting.
        </p>
      </ConfirmDialog>
    </div>
  );
}

function SendBackForm({ clientId, applicationId }: { clientId: number; applicationId: number }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "");
    if ((await submit(() => moveWritingStage(clientId, applicationId, "drafting", note))) !== null) close();
  }
  return (
    <form ref={formRef} onSubmit={(event) => void onSubmit(event)} aria-label="Send back to drafting" className="flex min-w-0 max-w-xl flex-col gap-3">
      <TextAreaField label="Why" id="send-back-note" name="note" required minLength={10} maxLength={500} error={fieldErrors.note ?? null}
        hint="What needs changing, in 10 to 500 characters. Your team is told. Sign-offs given on this text stop counting once it changes." />
      <FormError id="send-back-error" message={error} />
      <div>
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>{busy ? "Sending…" : "Send back to drafting"}</Button>
      </div>
    </form>
  );
}

/** "Send back to drafting", with the reason: closed until opened, so it never reads as the page's next step unless the guide says so. */
export function SendBack({ clientId, applicationId }: { clientId: number; applicationId: number }) {
  return (
    <Collapsible flat title="Send back to drafting">
      <SendBackForm clientId={clientId} applicationId={applicationId} />
    </Collapsible>
  );
}
