"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

// For the pages a half-signed-in user can reach (code entry, authenticator setup).
// The Supabase browser client is loaded on click: the top bar renders this on every app page, and only signing out needs it.
export function SignOutButton() {
  const router = useRouter();
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={async () => {
        const { createBrowserSupabase } = await import("@/lib/supabase/browser");
        await createBrowserSupabase().auth.signOut({ scope: "local" });
        router.push("/login");
      }}
    >
      Sign out
    </Button>
  );
}
