import "server-only";
import { isLinkToken, tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { isProgramCode } from "./auth";
import type { EarningsLine } from "./commissions";

// The partner's earnings (Task 94d; spec §11.3), read through partner_earnings_read: the session's own partner only, amounts and words only
// (never a rate, a fee, a base, a deal value or a payout's reference). `ready`: its payouts can be recorded (the documents are on file).

export type PartnerEarnings = {
  earns: boolean;
  ready: boolean;
  owed_cents: number;
  paid_year_cents: number;
  lines: EarningsLine[];
  payouts: { paid_on: string; total_cents: number; method: string }[];
};

/** A month as YYYY-MM, else null (all months). */
export const statementMonth = (raw: unknown): string | null => (typeof raw === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : null);

export async function partnerEarnings(code: string, sessionToken: string, month: string | null): Promise<PartnerEarnings | null> {
  if (!isProgramCode(code) || !isLinkToken(sessionToken)) return null;
  const { data, error } = await createAdminSupabase().rpc("partner_earnings_read", { p_code: code, p_session_hash: tokenHash(sessionToken), p_month: month as string });
  if (error) throw Object.assign(new Error("Could not read the partner's earnings"), { code: error.code });
  return data as PartnerEarnings | null;
}
