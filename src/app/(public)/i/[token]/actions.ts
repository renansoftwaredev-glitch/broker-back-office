"use server";

import { isLinkToken } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";

// Records an open of an invoice link (engine Task 34a): the page calls this after it renders in a browser, so a link preview or a crawler
// counts nothing. Anyone holding the link may call it; invoice_view (service role, as the signer link's page) decides everything: never a
// draft, never a client in Deleted, a repeat within 30 minutes writes nothing. Only the error code is logged, never the token.
export async function recordInvoiceView(token: string): Promise<void> {
  if (!isLinkToken(token)) return;
  const { error } = await createAdminSupabase().rpc("invoice_view", { p_token: token, p_record: true });
  if (error) console.error("could not record an invoice view", { code: error.code });
}
