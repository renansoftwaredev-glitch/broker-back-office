"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, Suspense, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { SignOutButton } from "@/components/sign-out-button";
import { FormError, TextField } from "@/components/text-field";
import { codeErrorMessage } from "@/lib/auth/messages";
import { createBrowserSupabase } from "@/lib/supabase/browser";

function CodeForm() {
  const router = useRouter();
  // A fixed internal step, not a free-form return address: recovery needs the code before the password can change.
  const nextPath = useSearchParams().get("step") === "set-password" ? "/set-password" : "/clients";
  const [factorId, setFactorId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    createBrowserSupabase()
      .auth.mfa.listFactors()
      .then(({ data }) => {
        const factor = data?.totp[0]; // totp lists verified factors only
        if (factor) setFactorId(factor.id);
        else router.replace(data ? "/mfa/enroll" : "/login"); // no data: not signed in
      });
  }, [router]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!factorId) return;
    const code = String(new FormData(event.currentTarget).get("code")).trim();
    setBusy(true);
    setError(null);
    const { error: verifyError } = await createBrowserSupabase().auth.mfa.challengeAndVerify({ factorId, code });
    if (verifyError) {
      setError(codeErrorMessage(verifyError));
      setBusy(false);
      return;
    }
    router.push(nextPath);
  }

  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <TextField
        label="6-digit code"
        id="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        errorId={error ? "form-error" : undefined}
      />
      <FormError id="form-error" message={error} />
      <Button type="submit" disabled={busy || !factorId}>
        Verify
      </Button>
    </form>
  );
}

export default function MfaPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold">Enter your code</h1>
      <p className="text-sm text-muted-foreground">Open your authenticator app and enter the 6-digit code.</p>
      <Suspense>
        <CodeForm />
      </Suspense>
      <SignOutButton />
    </>
  );
}
