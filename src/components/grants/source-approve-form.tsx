"use client";

import type { FormEvent } from "react";
import { FormError, TextField } from "@/components/text-field";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { approveSource } from "@/lib/actions/grants";

// "Terms allow this use" (grant spec Phase 3 §20 item 7): the platform owner records the terms page they read and, optionally, what the terms
// or a bought licence allow. Only the platform owner gets this form (the page reads public.is_platform_owner()), and grant_source_approve
// refuses anyone else (GR030). The refreshed page shows the approval date on the source's Terms row instead, and the focus goes there.
export function SourceApproveForm({ clientId, sourceKey, name, termsUrl }: { clientId: number; sourceKey: string; name: string; termsUrl: string | null }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const urlId = `terms-url-${sourceKey}`;
  const noteId = `terms-note-${sourceKey}`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const done = await submit(() =>
      approveSource({ client_id: clientId, key: sourceKey, terms_url: String(form.get(urlId) ?? ""), license_note: String(form.get(noteId) ?? "") }),
    );
    if (done) document.getElementById(`source-${sourceKey}-terms`)?.focus(); // this form is gone with the refresh
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onKeyDown={stopEnterSubmit} noValidate className="flex max-w-2xl flex-col gap-3 border-t pt-3">
      <p className="text-sm">
        Nothing from this source is fetched, shown or used until its terms are approved. Open its terms page and read it; if the terms allow us to
        read, store and show its records, record the page here.
      </p>
      <TextField
        label="Terms page"
        id={urlId}
        type="url"
        inputMode="url"
        autoComplete="off"
        defaultValue={termsUrl ?? ""}
        hint="The address of the page you read, starting with https://"
        error={fieldErrors.terms_url}
      />
      <TextField label="What the terms allow (optional)" id={noteId} maxLength={2000} hint="For a bought license, what it lets us do." error={fieldErrors.license_note} />
      <FormError id={`${urlId}-form-error`} message={error} />
      <div>
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy} aria-label={busy ? undefined : `Terms allow this use: ${name}`}>
          {busy ? "Recording…" : "Terms allow this use"}
        </Button>
      </div>
    </form>
  );
}
