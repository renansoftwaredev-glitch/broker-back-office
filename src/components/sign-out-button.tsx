"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { createBrowserSupabase } from "@/lib/supabase/browser";

// For the pages a half-signed-in user can reach (code entry, authenticator setup).
export function SignOutButton() {
  const router = useRouter();
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={async () => {
        await createBrowserSupabase().auth.signOut({ scope: "local" });
        router.push("/login");
      }}
    >
      Sign out
    </Button>
  );
}
