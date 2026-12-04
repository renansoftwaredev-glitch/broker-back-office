import "server-only";
import { isLinkToken, newLinkToken, tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { isProgramCode } from "./auth";
import { sendOwnerConfirm, sendReferralReceived } from "./mail";
import { CONSENT_VERSION, consentSha, consentTicks, formValues, type PartnerWord, parseReferral, type ReferralState } from "./referral-form";

// The partner portal's referrals, server side (Task 94b; spec ledger design/partner-portal-spec.md §9). Every read and write goes through a
// service-role definer that takes the program code and the session's hash (or the partner's link code) and filters in SQL. The emails go
// after the answer (the caller passes `mail` to after()). Nothing here logs a name, an address, a cookie or a link.

export type SubmitInput = {
  code: string;
  program: string; // the program's name, for the ticks' words (their hash is stored)
  form: FormData;
  ip: string | null;
  userAgent: string | null;
} & ({ sessionToken: string; refCode?: never } | { refCode: string; sessionToken?: never });

export type SubmitOutcome = { ok: true; mail: () => Promise<void> } | { ok: false; state: ReferralState };

const SORRY = "Something went wrong, and the referral was not sent. Please try again.";

/** Checks and stores one referral from the partner's form (sessionToken) or the partner's link (refCode). */
export async function submitReferral(input: SubmitInput): Promise<SubmitOutcome> {
  const source = input.sessionToken !== undefined ? "form" : "link";
  const parsed = parseReferral(input.form, source);
  if (!parsed.ok) return parsed;
  // a refusal from here on keeps the entries too
  const keep = (state: ReferralState): SubmitOutcome => ({ ok: false, state: { ...state, values: formValues(input.form) } });
  if (!isProgramCode(input.code) || (source === "form" ? !isLinkToken(input.sessionToken) : !/^[a-z0-9]{12,32}$/.test(input.refCode ?? ""))) {
    return keep({ error: source === "form" ? "Your session has ended. Sign in again, then send the referral." : NOT_ACTIVE });
  }
  const ticks = consentTicks(input.program, source);
  // the owner's confirmation link, from either source (double opt-in, EN210); the database keeps its hash only for a new contact
  const confirm = newLinkToken();
  const { data: f } = parsed;
  const { data, error } = await createAdminSupabase().rpc("partner_referral_submit", {
    p_code: input.code,
    p_session_hash: (source === "form" ? tokenHash(input.sessionToken!) : null) as unknown as string,
    p_ref_code: (input.refCode ?? null) as unknown as string,
    p_referral: { first_name: f.first_name, last_name: f.last_name, business_name: f.business_name, email: f.email, phone: f.phone, purpose: f.purpose, notes: f.notes },
    p_consent: { version: CONSENT_VERSION, sha256: consentSha(ticks.owner, ticks.consent), ip: input.ip ?? "unknown", user_agent: (input.userAgent ?? "").slice(0, 500) },
    p_confirm_hash: confirm.hash,
  });
  if (error) {
    if (error.code === "CR020") return keep({ error: "Some details need a fix. Look at the fields marked below.", fields: { notes: "Take out the Social Security, card or account number. Never put one in the notes." } });
    console.error("partner referral failed", { code: error.code });
    return keep({ error: SORRY });
  }
  const result = data as {
    result: "ok" | "none" | "limited";
    client_id?: number;
    program?: string;
    partner?: string;
    partner_to?: string | null;
    partner_person?: string | null;
    owner_to?: string | null;
    referral_id?: number;
    owner_first?: string;
  };
  if (result.result === "none") return keep({ error: source === "form" ? "Your session has ended. Sign in again, then send the referral." : NOT_ACTIVE });
  if (result.result === "limited") return keep({ error: "Too many referrals in the last hour. Please try again later." });
  const r = result as Required<typeof result>;
  return {
    ok: true,
    mail: async () => {
      if (r.partner_to) await sendReferralReceived({ clientId: r.client_id, to: r.partner_to, name: r.partner_person ?? "", program: r.program, code: input.code, business: f.business_name });
      if (r.owner_to) {
        const sent = await sendOwnerConfirm({ clientId: r.client_id, to: r.owner_to, first: r.owner_first, program: r.program, partner: r.partner, business: f.business_name, code: input.code, token: confirm.token, source });
        // staff see "Confirmation email not sent" until this is set (review minor 4)
        if (sent.sent) {
          const { error: marked } = await createAdminSupabase().rpc("partner_referral_confirm_sent", { p_referral_id: r.referral_id });
          if (marked) console.error("partner referral confirmation not marked sent", { code: marked.code });
        }
      }
    },
  };
}

const NOT_ACTIVE = "This referral link is not active. Ask the person who sent it to you for a new one.";

export type PartnerReferral = { id: number; date: string; owner: string; business: string; word: PartnerWord }; // id: its file page (broker P1)
export type PartnerReferrals = { refCode: string; total: number; monthSent: number; monthFunded: number; rows: PartnerReferral[] };

/** The signed-in partner's referrals (their own only), newest first; null for a session that does not read. */
export async function partnerReferrals(code: string, sessionToken: string, { search = "", limit = 25, offset = 0 } = {}): Promise<PartnerReferrals | null> {
  if (!isProgramCode(code) || !isLinkToken(sessionToken)) return null;
  const { data, error } = await createAdminSupabase().rpc("partner_referrals_list", {
    p_code: code,
    p_session_hash: tokenHash(sessionToken),
    p_search: search.slice(0, 100),
    p_limit: limit,
    p_offset: offset,
  });
  if (error) throw Object.assign(new Error("Could not read the referrals"), { code: error.code });
  const list = data as { ref_code: string; total: number; month_sent: number; month_funded: number; rows: PartnerReferral[] } | null;
  return list && { refCode: list.ref_code, total: list.total, monthSent: list.month_sent, monthFunded: list.month_funded, rows: list.rows };
}

/** The referral link page: the active partner and the program, or null. */
export async function referralLink(code: string, refCode: string): Promise<{ partner: string; program: string } | null> {
  if (!isProgramCode(code) || !/^[a-z0-9]{12,32}$/.test(refCode)) return null;
  const { data, error } = await createAdminSupabase().rpc("partner_referral_link_read", { p_code: code, p_ref_code: refCode });
  if (error) throw Object.assign(new Error("Could not read the referral link"), { code: error.code });
  return data as { partner: string; program: string } | null;
}

/** The owner's confirmation page: the program, the partner and the business while the link works, else null. */
export async function confirmation(code: string, token: string): Promise<{ program: string; partner: string; business: string } | null> {
  if (!isProgramCode(code) || !isLinkToken(token)) return null;
  const { data, error } = await createAdminSupabase().rpc("partner_referral_confirm_read", { p_code: code, p_token_hash: tokenHash(token) });
  if (error) throw Object.assign(new Error("Could not read the confirmation"), { code: error.code });
  return data as { program: string; partner: string; business: string } | null;
}
