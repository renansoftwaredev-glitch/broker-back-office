"use server";

import { isLinkToken } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";

// Records the first open of an estimate's link (Task 101: estimate.viewed): the page calls this after it has loaded in a browser, so a link
// preview or a scanner that only fetches the page counts nothing (as the invoice page's and the signing link's opens). Anyone holding the
// link may call it; estimate_viewed (service role) decides everything: never a draft or a withdrawn estimate, never a client in Deleted,
// once per estimate. Only the error code is logged, never the token.
export async function recordEstimateView(token: string): Promise<void> {
  if (!isLinkToken(token)) return;
  const { error } = await createAdminSupabase().rpc("estimate_viewed", { p_token: token });
  if (error) console.error("could not record an estimate view", { code: error.code });
}
