"use client";

import { type FormEvent, useState } from "react";
import { FormError } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { saveUnscannedPolicy } from "@/lib/actions/grant-documents";
import type { UnscannedPolicy } from "@/lib/grants/documents";

// The Sources page's rule for files no scanner has checked (spec §7.2, §11; F3), owners and admins only (the page is a 404 for anyone else,
// and grant_settings_save refuses them with GR004). Each choice says what it does; the rule is the agency's, for every client.
const CHOICES: readonly { value: UnscannedPolicy; label: string; hint: string }[] = [
  { value: "ask", label: "Ask first", hint: "A file is read only after someone chooses Read it anyway. Who chose, and when, is recorded. The default." },
  { value: "allow", label: "Read without asking", hint: "Files are read as soon as they are stored. Each still shows Not scanned for malware." },
  { value: "block", label: "Never read", hint: "Files are never read, and Read it anyway is not offered." },
];

export function UnscannedPolicyForm({ clientId, policy }: { clientId: number; policy: UnscannedPolicy }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [done, setDone] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const chosen = String(new FormData(event.currentTarget).get("unscanned_policy") ?? "") as UnscannedPolicy; // checked by the action
    setDone("");
    const saved = await submit(() => saveUnscannedPolicy({ client_id: clientId, policy: chosen }));
    if (saved) setDone(`Saved: ${CHOICES.find((c) => c.value === saved.policy)?.label ?? saved.policy}.`);
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-2xl flex-col gap-3">
      <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby="unscanned-policy-hint">
        <legend className="mb-1 text-sm font-medium">Files not scanned for malware</legend>
        <p id="unscanned-policy-hint" className="text-sm text-muted-foreground">Your agency&apos;s rule, for every client.</p>
        {CHOICES.map((c) => (
          <label key={c.value} className="flex min-h-6 items-start gap-2 text-sm">
            <input type="radio" name="unscanned_policy" value={c.value} defaultChecked={c.value === policy} className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">
              <span className="font-medium">{c.label}</span>
              <span className="block text-muted-foreground">{c.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <FormError id="unscanned-policy-error" message={fieldErrors.policy ?? error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>
          {busy ? "Saving…" : "Save rule"}
        </Button>
        <p role="status" className="meta min-h-5">
          {done}
        </p>
      </div>
    </form>
  );
}
