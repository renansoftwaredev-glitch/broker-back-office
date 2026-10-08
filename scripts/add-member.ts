// Usage: npm run add-member -- <email> <owner|admin|staff>
// Adds a team member to the single agency. A new user gets an invite email (locally Mailpit catches it at http://127.0.0.1:54324).
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (read from the environment or .env.local).
// Not importing src/lib/supabase/admin.ts: it imports "server-only", which throws outside Next.
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

const ROLES = ["owner", "admin", "staff"] as const;
type Role = (typeof ROLES)[number];

function parseArgs(argv: string[]): { email: string; role: Role } {
  const [rawEmail, role, ...extra] = argv;
  const email = rawEmail?.trim().toLowerCase();
  if (!email || !role || extra.length) throw new Error("Usage: npm run add-member -- <email> <owner|admin|staff>");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`"${rawEmail}" is not a valid email address`);
  if (!(ROLES as readonly string[]).includes(role)) throw new Error(`Role must be one of: ${ROLES.join(", ")}`);
  return { email, role: role as Role };
}

async function main() {
  const { email, role } = parseArgs(process.argv.slice(2));
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // no .env.local: rely on the environment
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient<Database>(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  const { data: agencies, error: agencyError } = await db.from("agencies").select("id").limit(2);
  if (agencyError) throw agencyError;
  if (agencies.length === 0) throw new Error("No agency exists yet. Create one first.");
  if (agencies.length > 1) throw new Error("More than one agency exists; this script supports a single agency only.");
  const agencyId = agencies[0]!.id;

  // ponytail: scans all users page by page (there is no get-by-email in the admin API); fine for a small team.
  let existing: { id: string } | undefined;
  for (let page = 1; !existing; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    existing = data.users.find((u) => u.email?.toLowerCase() === email);
    if (data.users.length < 1000) break;
  }

  let userId = existing?.id;
  if (userId) {
    const { data: member, error } = await db
      .from("agency_members")
      .select("id")
      .eq("agency_id", agencyId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw error;
    if (member) throw new Error(`${email} is already a member`);
  } else {
    const { data, error } = await db.auth.admin.inviteUserByEmail(email);
    if (error) throw error;
    userId = data.user.id;
  }

  const { error: insertError } = await db.from("agency_members").insert({ agency_id: agencyId, user_id: userId, role });
  if (insertError) throw insertError.code === "23505" ? new Error(`${email} is already a member`) : insertError;
  console.log(`Added ${email} as ${role}${existing ? "" : "; invite email sent"}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
