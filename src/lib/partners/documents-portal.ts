import "server-only";
import { isLinkToken, tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { isProgramCode } from "./auth";

// The partner's documents (Task 94c; spec §10), read through partner_documents_read: the session's own partner only. `tin` is the kind of
// taxpayer ID on file ("ssn" or "ein"), never a digit of it. The ids are for the server (issuing a signing link, sealing the taxpayer ID
// under the vault's context) and are never put in a page.

export type DocumentState = { state: "not_sent" | "to_sign" | "signed" | "closed"; signed_at?: string | null; signer_id?: number; expires_at?: string };
// w9 and tin are null for a partner who earns no commission (EN212): no W-9 is asked for. A document of another person (an earlier
// sign-in email) reads "closed" (review I2).
export type PartnerDocuments = {
  client_id: number;
  contact_id: number | null;
  earns_commission: boolean;
  agreement: DocumentState;
  w9: DocumentState | null;
  tin: "ssn" | "ein" | null;
};

export async function partnerDocuments(code: string, sessionToken: string): Promise<PartnerDocuments | null> {
  if (!isProgramCode(code) || !isLinkToken(sessionToken)) return null;
  const { data, error } = await createAdminSupabase().rpc("partner_documents_read", { p_code: code, p_session_hash: tokenHash(sessionToken) });
  if (error) throw Object.assign(new Error("Could not read the partner's documents"), { code: error.code });
  return data as PartnerDocuments | null;
}

/**
 * Counts a Sign or taxpayer ID post from the portal (Task 92 C43): false after the session's 10th in 15 minutes, null for no live session
 * (the caller then sends the partner to sign in, as for any post).
 */
export async function portalTry(code: string, sessionToken: string): Promise<boolean | null> {
  if (!isProgramCode(code) || !isLinkToken(sessionToken)) return null;
  const { data, error } = await createAdminSupabase().rpc("partner_portal_try", { p_code: code, p_session_hash: tokenHash(sessionToken) });
  if (error) throw Object.assign(new Error("Could not count the portal post"), { code: error.code });
  return data as boolean | null;
}

/** Documents waiting for the partner: to sign, or (the W-9) a taxpayer ID still to give. */
export const documentsToDo = (d: PartnerDocuments): number =>
  (d.agreement.state === "to_sign" ? 1 : 0) + (d.w9 && (d.w9.state === "to_sign" || (d.w9.state !== "not_sent" && d.w9.state !== "closed" && d.tin === null)) ? 1 : 0);
