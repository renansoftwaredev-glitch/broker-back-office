import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Service role: bypasses RLS. Server-only; never import from client code.
// Untyped until Task 2 generates src/lib/database.types.ts; then use SupabaseClient<Database>.
export function createAdminSupabase(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
