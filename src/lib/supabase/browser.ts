import { createBrowserClient, parseCookieHeader, serializeCookieHeader } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { sessionCookie, weekLong } from "@/lib/supabase/cookie-options";

export function createBrowserSupabase(): SupabaseClient<Database> {
  // NEXT_PUBLIC_* must be referenced statically so Next.js can inline them.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  }
  // the page's own cookies, read and written as the library's default does, with the session's 7 days (fix round 1, I1)
  return createBrowserClient<Database>(url, key, {
    cookieOptions: sessionCookie(location.protocol === "https:"),
    cookies: {
      getAll: () => parseCookieHeader(document.cookie).map(({ name, value }) => ({ name, value: value ?? "" })),
      setAll: (toSet) => {
        for (const { name, value, options } of toSet) document.cookie = serializeCookieHeader(name, value, weekLong(options));
      },
    },
  });
}
