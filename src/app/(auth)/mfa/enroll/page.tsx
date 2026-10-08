"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/text-field";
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
      const { data: factors } = await supabase.auth.mfa.listFactors();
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
      <h1 className="text-2xl font-semibold">Set up your authenticator</h1>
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
        <Button type="submit" disabled={busy || !enrollment}>
          Verify and finish
        </Button>
      </form>
    </>
  );
}
