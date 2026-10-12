"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { loadBrowserSupabase, OFFLINE_MESSAGE } from "@/lib/supabase/lazy-browser";

// For the pages a half-signed-in user can reach (code entry, authenticator setup).
// The Supabase browser client is loaded on click: the top bar renders this on every app page, and only signing out needs it. If that
// download fails, the button says so and stays usable.
export function SignOutButton() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        aria-describedby={error ? "sign-out-error" : undefined}
        onClick={async () => {
          setError(null);
          const createBrowserSupabase = await loadBrowserSupabase();
          if (!createBrowserSupabase) return setError(OFFLINE_MESSAGE);
          await createBrowserSupabase().auth.signOut({ scope: "local" });
          router.push("/login");
        }}
      >
        Sign out
      </Button>
      <FormError id="sign-out-error" message={error} />
    </>
  );
}
