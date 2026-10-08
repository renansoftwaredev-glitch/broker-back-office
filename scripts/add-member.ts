// Usage: npm run add-member -- <email> <owner|admin|staff>
// Adds a team member to the single agency. A new user gets an invite email whose link opens
// <SITE_URL>/auth/confirm, where they choose a password (locally Mailpit catches it at http://127.0.0.1:54324).
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY; SITE_URL defaults to http://localhost:3000
// (environment or .env.local).
import { findUserByEmail, serviceClient } from "./shared";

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
  const db = serviceClient(); // also loads .env.local, so read SITE_URL after it
  const siteUrl = (process.env.SITE_URL || "http://localhost:3000").replace(/\/+$/, "");

  const { data: agencies, error: agencyError } = await db.from("agencies").select("id").limit(2);
  if (agencyError) throw agencyError;
  if (agencies.length === 0) throw new Error("No agency exists yet. Create one first.");
  if (agencies.length > 1) throw new Error("More than one agency exists; this script supports a single agency only.");
  const agencyId = agencies[0]!.id;

  const existing = await findUserByEmail(db, email);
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
    const { data, error } = await db.auth.admin.inviteUserByEmail(email, { redirectTo: `${siteUrl}/auth/confirm` });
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
