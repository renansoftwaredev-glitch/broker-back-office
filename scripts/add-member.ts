// Usage: npm run add-member -- <email> <owner|admin|staff> [--clients 3,4]
// Adds a team member to the single agency, through the same invite path as the Team page (inviteToAgency, src/lib/team/users.ts):
// the account first (no email), then the membership with its client assignments (--clients: staff only), then the invite email. A
// new user's email link opens <Supabase Site URL>/auth/confirm (supabase/templates/invite.html), where they choose a password (locally
// Mailpit catches it at http://127.0.0.1:54324). Running the same command again resends the invite to someone who never accepted.
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (environment or .env.local).
// The agency itself is created once by hand (docs/go-live.md).
import { inviteToAgency, ROLES, type Role } from "@/lib/team/users";
import { serviceClient } from "./shared";

const USAGE = "Usage: npm run add-member -- <email> <owner|admin|staff> [--clients 3,4]";

function parseArgs(argv: string[]): { email: string; role: Role; clientIds: number[] } {
  const [rawEmail, role, flag, list, ...extra] = argv;
  const email = rawEmail?.trim().toLowerCase();
  if (!email || !role || extra.length || (flag !== undefined && (flag !== "--clients" || !/^[1-9]\d*(,[1-9]\d*)*$/.test(list ?? "")))) {
    throw new Error(USAGE);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`"${rawEmail}" is not a valid email address`);
  if (!(ROLES as readonly string[]).includes(role)) throw new Error(`Role must be one of: ${ROLES.join(", ")}`);
  return { email, role: role as Role, clientIds: list ? list.split(",").map(Number) : [] };
}

async function main() {
  const { email, role, clientIds } = parseArgs(process.argv.slice(2));
  const db = serviceClient();

  // The demo workspace (npm run demo:seed) is not the team's agency, so it does not count here.
  const { data: agencies, error: agencyError } = await db.from("agencies").select("id").eq("is_demo", false).limit(2);
  if (agencyError) throw agencyError;
  if (agencies.length === 0) throw new Error("No agency exists yet. Create it first (docs/go-live.md, step 'Agency and first owner').");
  if (agencies.length > 1) throw new Error("More than one agency exists; this script supports a single agency only.");
  const agencyId = agencies[0]!.id;

  const { memberId, emailSent, emailError } = await inviteToAgency(db, { agencyId, email, role, clientIds, actor: null });
  const added = memberId === null ? `${email} is already a member` : `Added ${email} as ${role}`;
  if (emailError) throw new Error(`${added}; the invite email failed (${emailError}). Run the same command again to resend.`);
  if (emailSent) return console.log(`${added}; invite email sent`);
  // A confirmed account needs no invite. Added now: done. Already a member: nothing changed, which the exit code says.
  if (memberId === null) throw new Error(`${added} and has already accepted the invite`);
  console.log(`${added}; no invite needed (the account is already set up)`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
