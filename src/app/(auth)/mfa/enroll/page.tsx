"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { SignOutButton } from "@/components/sign-out-button";
import { FormError, TextField } from "@/components/text-field";
import { codeErrorMessage, noAnswer } from "@/lib/auth/messages";
import { createBrowserSupabase } from "@/lib/supabase/browser";

type Enrollment = { factorId: string; qrCode: string; secret: string };

export default function EnrollMfaPage() {
  const router = useRouter();
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false); // dev StrictMode runs effects twice; enroll must run once

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      const supabase = createBrowserSupabase();
      const { data: factors, error: readError } = await supabase.auth.mfa.listFactors();
      // a read that got no answer is not a sign-out (C172): the person stays and reloads
      if (!factors && noAnswer(readError)) return setError("Could not start setup right now. Reload the page to try again.");
      if (!factors) return router.replace("/login"); // not signed in
      if (factors.totp.length) return router.replace("/mfa"); // already has a verified factor
      // Drop half-finished enrollments from earlier visits.
      for (const factor of factors.all) {
        if (factor.factor_type === "totp" && factor.status === "unverified") {
          await supabase.auth.mfa.unenroll({ factorId: factor.id });
        }
      }
      const { data, error: enrollError } = await supabase.auth.mfa.enroll({ factorType: "totp" });
      if (enrollError) setError("Could not start setup right now. Reload the page to try again.");
      else setEnrollment({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
    })();
  }, [router]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enrollment) return;
    const code = String(new FormData(event.currentTarget).get("code")).trim();
    setBusy(true);
    setError(null);
    const { error: verifyError } = await createBrowserSupabase().auth.mfa.challengeAndVerify({
      factorId: enrollment.factorId,
      code,
    });
    if (verifyError) {
      setError(codeErrorMessage(verifyError));
      setBusy(false);
      return;
    }
    router.push("/"); // broker P0: the funding desk
  }

  return (
    <>
      <h1 className="page-title">Set up your authenticator</h1>
      <p className="text-sm text-muted-foreground">
        Scan the QR code with an authenticator app, or type the setup key into it. Then enter the 6-digit code the app shows.
      </p>
      {enrollment && (
        <div className="flex flex-col items-start gap-3">
          {/* A data: URL from Supabase, so next/image has nothing to optimize. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={enrollment.qrCode} alt="QR code for your authenticator app" width={192} height={192} />
          <p className="text-sm">
            Setup key:{" "}
            <code data-testid="totp-secret" className="font-mono break-all">
              {enrollment.secret}
            </code>
          </p>
        </div>
      )}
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
        <Button type="submit" disabled={busy || !enrollment}>
          Verify and finish
        </Button>
      </form>
      <SignOutButton />
    </>
  );
}
