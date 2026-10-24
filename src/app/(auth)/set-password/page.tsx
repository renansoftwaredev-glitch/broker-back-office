"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormError, TextField } from "@/components/text-field";
import { noAnswer } from "@/lib/auth/messages";
import { createBrowserSupabase } from "@/lib/supabase/browser";

const MIN_LENGTH = 12; // keep equal to minimum_password_length in supabase/config.toml and the hosted project
const CODE_FIRST = "/mfa?step=set-password"; // fixed internal step, not a return address

export default function SetPasswordPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const supabase = createBrowserSupabase();
      const { data, error: userError } = await supabase.auth.getUser(); // asks the Auth server; the proxy only checked the cookie
      // a read that got no answer is not a sign-out (C172): the person stays and reloads
      if (!data.user && noAnswer(userError)) return setError("Could not check your sign-in right now. Reload the page to try again.");
      if (!data.user) return router.replace("/login");
      // An account with an authenticator can only change its password after entering a code.
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal?.currentLevel === "aal1" && aal.nextLevel === "aal2") return router.replace(CODE_FIRST);
      setReady(true);
    })();
  }, [router]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password"));
    setBusy(true);
    setError(null);
    const supabase = createBrowserSupabase();
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError?.code === "insufficient_aal") return router.replace(CODE_FIRST);
    if (updateError) {
      setError(
        updateError.code === "same_password"
          ? "Choose a password you have not used before."
          : updateError.code === "weak_password"
            ? `That password is too weak. Use at least ${MIN_LENGTH} characters.`
            : "Could not save the password right now. Try again.",
      );
      setBusy(false);
      return;
    }
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    router.push(aal?.currentLevel === "aal2" ? "/hq" : aal?.nextLevel === "aal2" ? "/mfa" : "/mfa/enroll");
  }

  return (
    <>
      <h1 className="page-title">Choose a password</h1>
      <p className="text-sm text-muted-foreground">Use at least {MIN_LENGTH} characters. A password manager helps.</p>
      <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
        <TextField
          label="New password"
          id="password"
          type="password"
          autoComplete="new-password"
          minLength={MIN_LENGTH}
          maxLength={72} // longer passwords are rejected by the Auth server
          required
          errorId={error ? "form-error" : undefined}
        />
        <FormError id="form-error" message={error} />
        <Button type="submit" disabled={busy || !ready}>
          Save password
        </Button>
      </form>
    </>
  );
}
