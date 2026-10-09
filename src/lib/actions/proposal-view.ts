"use server";

import { isLinkToken } from "@/lib/proposals/token";
import { createAnonSupabase } from "@/lib/supabase/anon";

// Counts an open of a proposal link (the page calls this after it renders; rendering itself writes nothing). Anyone holding the link
// may call it, so it runs as `anon` and proposal_view decides everything. Only the error code is logged: never the token.
export async function recordProposalView(token: string): Promise<void> {
  if (!isLinkToken(token)) return;
  const { error } = await createAnonSupabase().rpc("proposal_view", { p_token: token, p_record: true });
  if (error) console.error("could not record a proposal view", { code: error.code });
}
