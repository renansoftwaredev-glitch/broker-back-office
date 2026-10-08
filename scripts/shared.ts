// Helpers for the admin scripts. Not importing src/lib/supabase/admin.ts: it imports "server-only", which throws outside Next.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

// Service-role client from NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (environment or .env.local).
export function serviceClient(): SupabaseClient<Database> {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // no .env.local: rely on the environment
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  return createClient<Database>(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
}

// True only for an address on this machine: localhost, 127.0.0.1 or [::1], exactly. Hosts that merely start with one of them
// ("localhost.example.com") and anything that is not a URL are not local.
export function isLocalUrl(url: string): boolean {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

// serviceClient() for the scripts that write and delete a lot (the demo seed): it refuses to return a client unless the Supabase URL is local,
// so a .env.local that points at a hosted project can never be written to by mistake. The message names the host only, never a key.
export function localServiceClient(): SupabaseClient<Database> {
  const client = serviceClient();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  if (!isLocalUrl(url)) {
    const host = URL.canParse(url) ? new URL(url).host : "an address that is not a URL";
    throw new Error(`Refusing to run: NEXT_PUBLIC_SUPABASE_URL points at ${host}, not at this machine. This script only runs against a local Supabase (localhost, 127.0.0.1 or [::1]). Nothing was changed.`);
  }
  return client;
}

// ponytail: scans all users page by page (the admin API has no get-by-email); fine for a small team.
export async function findUserByEmail(db: SupabaseClient<Database>, email: string) {
  const wanted = email.toLowerCase();
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === wanted);
    if (hit || data.users.length < 1000) return hit;
  }
}
