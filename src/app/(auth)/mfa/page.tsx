"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, Suspense, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { SignOutButton } from "@/components/sign-out-button";
import { FormError, TextField } from "@/components/text-field";
import { codeErrorMessage, noAnswer } from "@/lib/auth/messages";
import { createBrowserSupabase } from "@/lib/supabase/browser";

// The authenticator to check the code against (totp lists verified factors only). `unanswered`: the read got no answer (a dropped connection,
// a busy Auth server), which is not a sign-out.
async function readFactor() {
  const { data, error } = await createBrowserSupabase().auth.mfa.listFactors();
  return { id: data?.totp[0]?.id ?? null, signedIn: !!data, unanswered: !data && noAnswer(error) };
}
const noop = () => () => {};

function CodeForm() {
  const router = useRouter();
  // A fixed internal step, not a free-form return address: recovery needs the code before the password can change.
  const nextPath = useSearchParams().get("step") === "set-password" ? "/set-password" : "/"; // broker P0: the funding desk
  const [factorId, setFactorId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Verify is off until the page runs (C172 review M1): a press before that would post the form as plain HTML, which only renders the
  // page again and loses the code. The server's HTML and hydration say false; the browser then says true.
  const mounted = useSyncExternalStore(noop, () => true, () => false);

  // Only an answer moves the person on: no authenticator yet to /mfa/enroll, not signed in to /login. Without one they stay, and Verify reads
  // again (C172: a read that got no answer sent them back to an empty sign-in form with no word of why).
  const settle = useCallback(
    (read: Awaited<ReturnType<typeof readFactor>>) => {
      if (read.id) setFactorId(read.id);
      else if (read.signedIn) router.replace("/mfa/enroll");
      else if (!read.unanswered) router.replace("/login");
      return read;
    },
    [router],
  );

  useEffect(() => {
    readFactor().then(settle);
  }, [settle]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code")).trim();
    setBusy(true);
    setError(null);
    const read = factorId ? { id: factorId, signedIn: true, unanswered: false } : settle(await readFactor());
    if (!read.id) {
      if (read.unanswered) setError("Could not check the code right now. Try again.");
      setBusy(false);
      return;
    }
    const { error: verifyError } = await createBrowserSupabase().auth.mfa.challengeAndVerify({ factorId: read.id, code });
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
      <Button type="submit" disabled={busy || !mounted}>
        Verify
      </Button>
    </form>
  );
}

export default function MfaPage() {
  return (
    <>
      <h1 className="page-title">Enter your code</h1>
      <p className="text-sm text-muted-foreground">Open your authenticator app and enter the 6-digit code.</p>
      <Suspense>
        <CodeForm />
      </Suspense>
      <SignOutButton />
    </>
  );
}
