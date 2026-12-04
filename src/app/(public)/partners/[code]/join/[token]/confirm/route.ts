import { after } from "next/server";
import { isProgramCode, partnerPath, sameOrigin } from "@/lib/partners/auth";
import { appOrigin, forbidden, seeOther } from "@/lib/partners/portal";
import { type ConfirmedRequest, sendPartnerRequestAlert } from "@/lib/partners/signup-server";
import { isLinkToken, tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";

// Broker P1 Task 2 (spec 6.1): the "Confirm my email" button behind the emailed link. The request waits for the broker (the database adds
// the task and the in-app alerts); the owners and admins are emailed after the answer. No session starts here. A dead, used or malformed
// link goes back to the form with the same words.
export async function POST(request: Request, { params }: RouteContext<"/partners/[code]/join/[token]/confirm">) {
  const { code, token } = await params;
  if (!sameOrigin(request, appOrigin())) return forbidden();
  if (!isProgramCode(code)) return new Response("Not found", { status: 404 });
  const join = (query: string) => seeOther(partnerPath(code, `/join${query}`));
  if (!isLinkToken(token)) return join("?error=expired");
  const { data, error } = await createAdminSupabase().rpc("partner_application_confirm", { p_code: code, p_token_hash: tokenHash(token) });
  if (error) {
    console.error("partner signup confirm failed", { code: error.code });
    return join("?error=retry");
  }
  if (!data) return join("?error=expired");
  const confirmed = data as ConfirmedRequest;
  after(async () => {
    await sendPartnerRequestAlert(confirmed);
  });
  return join("?confirmed=1");
}
