import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { cookies, headers } from "next/headers";
import { sessionCookie, weekLong } from "@/lib/supabase/cookie-options";
import { queryFetch, slowForTest } from "@/lib/supabase/debug-queries";

export async function createServerSupabase(): Promise<SupabaseClient<Database>> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  }
  await slowForTest(); // test-only, never in production
  const [cookieStore, request] = await Promise.all([cookies(), headers()]);
  return createServerClient<Database>(url, key, {
    global: { fetch: queryFetch() },
    // Next sets x-forwarded-proto on every request (Vercel: https; a local `next dev` or `next start`: http), read as Next reads it
    cookieOptions: sessionCookie((request.get("x-forwarded-proto") ?? "").includes("https")),
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(toSet) {
        try {
          for (const { name, value, options } of toSet) cookieStore.set(name, value, weekLong(options));
        } catch {
          // Called from a Server Component, where cookies are read-only.
          // The session is refreshed by the proxy instead.
        }
      },
    },
  });
}
