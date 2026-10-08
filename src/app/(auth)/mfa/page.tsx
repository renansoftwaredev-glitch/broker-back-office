"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/text-field";
import { createBrowserSupabase } from "@/lib/supabase/browser";

export default function MfaPage() {
  const router = useRouter();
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
      setError(
        verifyError.code === "mfa_verification_failed"
          ? "That code is wrong or has expired. Check the code in your app and try again."
          : "Could not check the code right now. Try again.",
      );
      setBusy(false);
      return;
    }
    router.push("/clients");
  }

  return (
    <>
      <h1 className="text-2xl font-semibold">Enter your code</h1>
      <p className="text-sm text-muted-foreground">Open your authenticator app and enter the 6-digit code.</p>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <TextField
          label="6-digit code"
          id="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
        />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy || !factorId}>
          Verify
        </Button>
      </form>
    </>
  );
}
