// Usage: npm run add-member -- <email> <owner|admin|staff>
// Adds a team member to the single agency. A new user gets an invite email whose link opens
// <Supabase Site URL>/auth/confirm (supabase/templates/invite.html), where they choose a password (locally Mailpit catches
// it at http://127.0.0.1:54324). Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (environment or .env.local).
// The agency itself is created once by hand (docs/go-live.md).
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
  const db = serviceClient();

  // The demo workspace (npm run demo:seed) is not the team's agency, so it does not count here.
  const { data: agencies, error: agencyError } = await db.from("agencies").select("id").eq("is_demo", false).limit(2);
  if (agencyError) throw agencyError;
  if (agencies.length === 0) throw new Error("No agency exists yet. Create it first (docs/go-live.md, step 'Agency and first owner').");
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
    // The link in the email is built from the Site URL by the invite template, so no redirectTo is sent.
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
