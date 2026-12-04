import "server-only";
import { cache } from "react";
import type { FeeAgreement } from "@/lib/funding/fee-agreement";
import { createAdminSupabase } from "@/lib/supabase/admin";

// Broker P0 Task 13: the fee agreement this copy published (public.fee_agreement_current, the service role's only), or null before the
// broker publishes one. A failed read throws: a page or an action that shows or asks for the agreement must not carry on without it.
export const getFeeAgreement = cache(async (): Promise<FeeAgreement | null> => {
  const { data, error } = await createAdminSupabase().rpc("fee_agreement_current");
  if (error) throw Object.assign(new Error(`could not read the fee agreement (${error.code})`), { code: error.code });
  return (data as FeeAgreement | null) ?? null;
});
