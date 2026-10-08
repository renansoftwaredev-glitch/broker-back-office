// Test-only helpers: service-role access to the local Supabase and its mail catcher. Never import from app code.
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Secret, TOTP } from "otpauth";
import type { Database } from "../../src/lib/database.types";
import { findUserByEmail } from "../../scripts/shared";

const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} (copy .env.example to .env.local and fill it from \`npx supabase status\`)`);
  return value;
};

// These helpers create and delete users, so they only ever talk to a local Supabase.
function localSupabaseUrl() {
  const url = need("NEXT_PUBLIC_SUPABASE_URL");
  const host = new URL(url).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(`Refusing to run e2e helpers against ${host}: they create and delete users. Point .env.local at the local Supabase.`);
  }
  return url;
}

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const adminClient = () => createClient<Database>(localSupabaseUrl(), need("SUPABASE_SERVICE_ROLE_KEY"), options);

export const totp = (secret: string) => new TOTP({ secret: Secret.fromBase32(secret) });
export const randomPassword = () => randomBytes(12).toString("hex");

export async function deleteUserByEmail(email: string) {
  const admin = adminClient();
  const user = await findUserByEmail(admin, email);
  if (user) {
    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) throw error;
  }
}

// Deletes the clients with exactly this name; their contacts, notes and settings go with them (on delete cascade).
export async function deleteClientsNamed(name: string) {
  const { error } = await adminClient().from("clients").delete().eq("name", name);
  if (error) throw error;
}

// Deletes the opportunities with exactly this name, as another team member could while a board is open.
export async function deleteOpportunitiesNamed(name: string) {
  const { error } = await adminClient().from("opportunities").delete().eq("name", name);
  if (error) throw error;
}

// Adds `count` per-record errors to a sync job (the sync worker writes these; no e2e step does).
export async function seedSyncErrors(jobId: number, count: number) {
  const admin = adminClient();
  const { data: job, error } = await admin.from("sync_jobs").select("client_id").eq("id", jobId).single();
  if (error) throw error;
  const rows = Array.from({ length: count }, (_, i) => ({ client_id: job.client_id, job_id: jobId, record_type: "contact", record_id: String(i + 1), message: `Error number ${i + 1}` }));
  const { error: insertError } = await admin.from("sync_errors").insert(rows);
  if (insertError) throw insertError;
}

// Deletes one agency; its members' memberships and all its clients' data go with it (on delete cascade).
export async function deleteAgency(id: number) {
  const { error } = await adminClient().from("agencies").delete().eq("id", id);
  if (error) throw error;
}

// Recreates the user with a fresh random password and makes them an owner of the single agency
// (created only if none exists, so scripts/add-member.ts keeps working against this database).
// `createdAgencyId` is the agency's id when this call created it, so whoever started the run can remove it again.
export async function createMember(email: string): Promise<{ email: string; password: string; createdAgencyId: number | null }> {
  const admin = adminClient();
  await deleteUserByEmail(email);
  const password = randomPassword();
  const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;

  const { data: agencies, error: agencyError } = await admin.from("agencies").select("id").limit(2);
  if (agencyError) throw agencyError;
  if (agencies.length > 1) throw new Error("More than one agency exists; the e2e suite expects a single agency.");
  let agencyId = agencies[0]?.id;
  let createdAgencyId: number | null = null;
  if (agencyId === undefined) {
    const { data: agency, error: insertError } = await admin.from("agencies").insert({ name: "E2E Agency" }).select("id").single();
    if (insertError) throw insertError;
    agencyId = createdAgencyId = agency.id;
  }
  const { error: memberError } = await admin.from("agency_members").insert({ agency_id: agencyId, user_id: created.user.id, role: "owner" });
  if (memberError) throw memberError;
  return { email, password, createdAgencyId };
}

// Signs in with the password and completes TOTP enrollment. Returns the base32 secret.
export async function enrollTotp(email: string, password: string) {
  const user = createClient<Database>(localSupabaseUrl(), need("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), options);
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

// ---- local mail catcher (Mailpit, same API on the Inbucket port)

const mailUrl = () => process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";

export async function clearMail(email: string) {
  await fetch(`${mailUrl()}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`, { method: "DELETE" });
}

// Waits for the newest email to `email` and returns the first link in it that carries a token_hash.
export async function waitForTokenLink(email: string): Promise<string> {
  for (let attempt = 0; attempt < 30; attempt++) {
    const search = await fetch(`${mailUrl()}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}&limit=1`);
    const { messages } = (await search.json()) as { messages?: { ID: string }[] };
    const id = messages?.[0]?.ID;
    if (id) {
      const { HTML } = (await (await fetch(`${mailUrl()}/api/v1/message/${id}`)).json()) as { HTML: string };
      const link = /href="([^"]*token_hash=[^"]*)"/.exec(HTML)?.[1];
      if (link) return link.replaceAll("&amp;", "&");
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No email with a token link arrived for ${email}`);
}
