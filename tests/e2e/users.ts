// Test-only helpers: service-role access to the local Supabase. Never import from app code.
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Secret, TOTP } from "otpauth";
import type { Database } from "../../src/lib/database.types";

const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} (copy .env.example to .env.local and fill it from \`npx supabase status\`)`);
  return value;
};
const options = { auth: { autoRefreshToken: false, persistSession: false } };
const adminClient = () => createClient<Database>(need("NEXT_PUBLIC_SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY"), options);

export const totp = (secret: string) => new TOTP({ secret: Secret.fromBase32(secret) });

async function findUser(admin: ReturnType<typeof adminClient>, email: string) {
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email === email);
    if (hit || data.users.length < 1000) return hit;
  }
}

export async function deleteUserByEmail(email: string) {
  const admin = adminClient();
  const user = await findUser(admin, email);
  if (user) {
    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) throw error;
  }
}

// Recreates the user with a fresh random password, and makes them an owner of the first agency (created if none).
export async function createMember(email: string) {
  const admin = adminClient();
  await deleteUserByEmail(email);
  const password = randomBytes(12).toString("hex");
  const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;

  const { data: agencies, error: agencyError } = await admin.from("agencies").select("id").order("id").limit(1);
  if (agencyError) throw agencyError;
  let agencyId = agencies[0]?.id;
  if (agencyId === undefined) {
    const { data: agency, error: insertError } = await admin.from("agencies").insert({ name: "E2E Agency" }).select("id").single();
    if (insertError) throw insertError;
    agencyId = agency.id;
  }
  const { error: memberError } = await admin.from("agency_members").insert({ agency_id: agencyId, user_id: created.user.id, role: "owner" });
  if (memberError) throw memberError;
  return { email, password };
}

// Signs in with the password and completes TOTP enrollment. Returns the base32 secret.
export async function enrollTotp(email: string, password: string) {
  const user = createClient<Database>(need("NEXT_PUBLIC_SUPABASE_URL"), need("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), options);
  const signIn = await user.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  const { data: factor, error } = await user.auth.mfa.enroll({ factorType: "totp" });
  if (error) throw error;
  const { data: challenge, error: challengeError } = await user.auth.mfa.challenge({ factorId: factor.id });
  if (challengeError) throw challengeError;
  const verify = await user.auth.mfa.verify({ factorId: factor.id, challengeId: challenge.id, code: totp(factor.totp.secret).generate() });
  if (verify.error) throw verify.error;
  return factor.totp.secret;
}
