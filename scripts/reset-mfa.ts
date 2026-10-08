// Usage: npm run reset-mfa -- <email>
// Removes all of a user's MFA factors (for a lost authenticator). At their next password sign-in they set up a new one.
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (environment or .env.local).
import { findUserByEmail, serviceClient } from "./shared";

async function main() {
  const [rawEmail, ...extra] = process.argv.slice(2);
  const email = rawEmail?.trim().toLowerCase();
  if (!email || extra.length) throw new Error("Usage: npm run reset-mfa -- <email>");
  const db = serviceClient();

  const user = await findUserByEmail(db, email);
  if (!user) throw new Error(`No user with email ${email}`);
  const { data, error } = await db.auth.admin.mfa.listFactors({ userId: user.id });
  if (error) throw error;
  for (const factor of data.factors) {
    const { error: deleteError } = await db.auth.admin.mfa.deleteFactor({ userId: user.id, id: factor.id });
    if (deleteError) throw deleteError;
  }
  console.log(`Removed ${data.factors.length} MFA factor(s) for ${email}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
