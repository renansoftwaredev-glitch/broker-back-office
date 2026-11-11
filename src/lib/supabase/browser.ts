import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { sessionCookie } from "@/lib/supabase/cookie-options";

export function createBrowserSupabase(): SupabaseClient<Database> {
  // NEXT_PUBLIC_* must be referenced statically so Next.js can inline them.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  }
  return createBrowserClient<Database>(url, key, { cookieOptions: sessionCookie(location.protocol === "https:") });
}
