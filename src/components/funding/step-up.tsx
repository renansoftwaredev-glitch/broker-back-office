"use client";

import { type FormEvent, useState } from "react";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { codeErrorMessage, noAnswer } from "@/lib/auth/messages";
import { loadBrowserSupabase, OFFLINE_MESSAGE } from "@/lib/supabase/lazy-browser";

// An authenticator code before a vault item opens, when the sign-in has none (spec §6; C490, EN779: once per sign-in session, no
// 5-minute window). The browser verifies it and stores the new session in the cookies, so the server call that follows carries it.
export function StepUp({ onVerified, onCancel }: { onVerified: () => void; onCancel: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("step-up-code") ?? "").trim();
    setBusy(true);
    setError(null);
    const createBrowserSupabase = await loadBrowserSupabase(); // loaded on submit, not with the page
    if (!createBrowserSupabase) {
      setError(OFFLINE_MESSAGE);
      setBusy(false);
      return;
    }
    const supabase = createBrowserSupabase();
    const { data, error: readError } = await supabase.auth.mfa.listFactors();
    const factor = data?.totp[0]; // verified factors only
    if (!factor) {
      // a read that got no answer is not a missing authenticator (C172)
      setError(noAnswer(readError) ? "Could not check the code right now. Try again." : "Your account has no authenticator app set up. Sign in again.");
      setBusy(false);
      return;
    }
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    if (verifyError) {
      setError(codeErrorMessage(verifyError));
      setBusy(false);
      return;
    }
    onVerified();
  }

  return (
    <form method="post" onSubmit={onSubmit} className="mt-4 flex flex-col gap-4">
      <p className="text-sm">To open it, confirm it is you: open your authenticator app and enter the 6-digit code.</p>
      <TextField
        label="6-digit code"
        id="step-up-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        autoFocus
        errorId={error ? "step-up-error" : undefined}
      />
      <FormError id="step-up-error" message={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Verify
        </Button>
      </div>
    </form>
  );
}
