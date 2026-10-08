"use client";

import type { AuthError } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/text-field";
import { createBrowserSupabase } from "@/lib/supabase/browser";

// Plain language only. Never echo the server's text: it can reveal whether an email has an account.
function messageFor(error: AuthError) {
  if (error.status === 429) return "Too many attempts. Wait a minute and try again.";
  if (error.code === "invalid_credentials") return "Email or password is wrong.";
  return "Could not sign in right now. Try again.";
}

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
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

  return (
    <>
      <h1 className="text-2xl font-semibold">Sign in</h1>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <TextField label="Email" id="email" type="email" autoComplete="username" required />
        <TextField label="Password" id="password" type="password" autoComplete="current-password" required />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy}>
          Sign in
        </Button>
      </form>
    </>
  );
}
