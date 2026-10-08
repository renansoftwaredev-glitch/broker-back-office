"use client";

import type { AuthError } from "@supabase/supabase-js";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, type MouseEvent, Suspense, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormError, TextField } from "@/components/text-field";
import { createBrowserSupabase } from "@/lib/supabase/browser";

// Plain language only. Never echo the server's text: it can reveal whether an email has an account.
function messageFor(error: AuthError) {
  if (error.status === 429) return "Too many attempts. Wait a minute and try again.";
  if (error.code === "invalid_credentials") return "Email or password is wrong.";
  return "Could not sign in right now. Try again.";
}

function LoginForm() {
  const router = useRouter();
  const linkExpired = useSearchParams().get("link") === "expired"; // set by /auth/confirm only
  const [error, setError] = useState<string | null>(
    linkExpired ? "That link has expired or was already used. Ask for a new one." : null,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    setNotice(null);
    const supabase = createBrowserSupabase();
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: String(form.get("email")).trim(),
      password: String(form.get("password")),
    });
    if (signInError) {
      setError(messageFor(signInError));
      setBusy(false);
      return;
    }
    // The new session is aal1: send the user to the authenticator step they still owe.
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    router.push(data?.nextLevel === "aal2" ? "/mfa" : "/mfa/enroll");
  }

  async function onForgot(event: MouseEvent<HTMLButtonElement>) {
    const email = String(new FormData(event.currentTarget.form!).get("email")).trim();
    setError(null);
    setNotice(null);
    if (!email) {
      setError("Enter your email address above, then choose Forgot password.");
      return;
    }
    setBusy(true);
    // The recovery template links to <Site URL>/auth/confirm itself (supabase/templates/recovery.html), so no redirectTo is sent.
    const { error: resetError } = await createBrowserSupabase().auth.resetPasswordForEmail(email);
    setBusy(false);
    // The same answer whether or not the email has an account.
    if (resetError?.status === 429) setError("Too many attempts. Wait a minute and try again.");
    else setNotice("If that email has an account, we sent a link.");
  }

  const errorId = error ? "form-error" : undefined;
  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <TextField label="Email" id="email" type="email" autoComplete="username" required errorId={errorId} />
      <TextField label="Password" id="password" type="password" autoComplete="current-password" required errorId={errorId} />
      <FormError id="form-error" message={error} />
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      <Button type="submit" disabled={busy}>
        Sign in
      </Button>
      <Button type="button" variant="link" disabled={busy} onClick={onForgot}>
        Forgot password?
      </Button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold">Sign in</h1>
      <Suspense>
        <LoginForm />
      </Suspense>
    </>
  );
}
