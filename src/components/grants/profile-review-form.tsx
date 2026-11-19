"use client";

import { type FormEvent, useId, useState } from "react";
import { useCloseCollapsible } from "@/components/collapsible";
import { FocusedError } from "@/components/focused-error";
import { FormError, TextAreaField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { approveProfileReview, removeProfileItem, saveProfileReview } from "@/lib/actions/grant-research";

// "Save review" (spec §8.3 step 2): any member ticks that each source listed is the funder's own document and saves the review as it stands
// (the statements removed so far stay removed). `primary`: the page's one primary action in this state. Approve research (an owner or admin,
// once a review is saved and nothing changed since) drafts the grant's eligibility rules as pending for the requirement review. The database
// checks every refusal again (GR004, GR033).
export function ProfileReviewForm({ clientId, profileId, licenceChecked, primary, approve }: {
  clientId: number;
  profileId: number;
  licenceChecked: boolean;
  primary: boolean;
  approve: boolean; // Approve research is this state's primary action
}) {
  const id = useId();
  const { formRef, busy, error, submit } = useSubmit();
  const approval = useSubmit();
  const [done, setDone] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setDone("");
    const ticked = new FormData(event.currentTarget).get("licence") === "on";
    if (await submit(() => saveProfileReview({ client_id: clientId, profile_id: profileId, licence_checked: ticked }))) setDone("Review saved.");
  }

  return (
    <div className="flex flex-col gap-4">
      <form ref={formRef} aria-label="Save the review" onSubmit={(event) => void onSubmit(event)} onKeyDown={stopEnterSubmit} noValidate className="flex max-w-2xl flex-col gap-3">
        <label className="flex min-h-6 items-start gap-2 text-sm">
          <input type="checkbox" name="licence" defaultChecked={licenceChecked} className="mt-0.5 size-4 shrink-0 accent-primary" />
          <span>
            <span className="font-medium">Each source listed is the funder&apos;s own official document</span>
            <span className="block text-muted-foreground">Open each one under Sources read and check it comes from the funder, not from another site.</span>
          </span>
        </label>
        <FocusedError id={`${id}-error`} message={error} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant={primary ? "default" : "outline"} focusableWhenDisabled disabled={busy}>{busy ? "Saving…" : "Save review"}</Button>
          <p role="status" className="text-sm empty:sr-only">{done}</p>
        </div>
      </form>
      {approve && (
        <div className="flex flex-col gap-1.5 border-t pt-4">
          <p className="text-sm text-muted-foreground">Approving drafts this grant&apos;s eligibility rules from the statements kept. Each waits for a decision in the requirement review.</p>
          <Button type="button" className="w-fit" focusableWhenDisabled disabled={approval.busy}
            onClick={() => void approval.submit(() => approveProfileReview({ client_id: clientId, profile_id: profileId }))}>
            {approval.busy ? "Approving…" : "Approve research"}
          </Button>
          <FormError id={`${id}-approve-error`} message={approval.error} />
        </div>
      )}
    </div>
  );
}

// "Remove" one statement with why (any member, spec §8.3 step 2): hidden for this agency only, with anything that rests on it. The page
// refreshes without it, listed under Removed by your agency.
export function RemoveStatement({ clientId, itemId, text }: { clientId: number; itemId: number; text: string }) {
  const id = useId();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const note = String(new FormData(event.currentTarget).get(`${id}-note`) ?? "");
    if (await submit(() => removeProfileItem({ client_id: clientId, item_id: itemId, note }))) close();
  }

  return (
    <form ref={formRef} aria-label={`Remove: ${text.slice(0, 80)}`} onSubmit={(event) => void onSubmit(event)} onKeyDown={stopEnterSubmit} noValidate className="flex max-w-2xl flex-col gap-3">
      <TextAreaField label="Why it is wrong (required)" id={`${id}-note`} maxLength={1000} error={fieldErrors.note}
        hint="Say what the document says instead, so the next reviewer can check it." />
      <FocusedError id={`${id}-error`} message={error} />
      <Button type="submit" variant="outline" size="sm" className="w-fit" focusableWhenDisabled disabled={busy}>{busy ? "Removing…" : "Remove the statement"}</Button>
    </form>
  );
}
