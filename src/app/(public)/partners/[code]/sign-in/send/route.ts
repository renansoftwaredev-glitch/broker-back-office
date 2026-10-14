import { after } from "next/server";
import { z } from "zod";
import { callerIp, isProgramCode, sameOrigin } from "@/lib/partners/auth";
import { sendPartnerLink } from "@/lib/partners/mail";
import { appOrigin, forbidden, seeOther, signInPath } from "@/lib/partners/portal";
import { newLinkToken } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { smallBody } from "@/lib/vault/link";

// The sign-in form's post (Task 94a; spec §4). Every address gets the same answer ("Check your email"): an unknown one, a paused
// partner's, one with 3 live links, a real one. Only a real one gets a link, and its email goes after the answer is sent (after()), so the
// timing is the same too. 10 requests per address per 15 minutes (counted in the database). Nothing is logged but a code.
export async function POST(request: Request, { params }: RouteContext<"/partners/[code]/sign-in/send">) {
  const { code } = await params;
  if (!sameOrigin(request, appOrigin())) return forbidden();
  if (!isProgramCode(code)) return new Response("Not found", { status: 404 });
  if (!smallBody(request, 4096)) return seeOther(signInPath(code, "?error=retry"));
  const form = await request.formData().catch(() => null);
  const email = String(form?.get("email") ?? "").trim().toLowerCase();
  if (email.length > 254 || !z.email().safeParse(email).success) return seeOther(signInPath(code, "?error=email"));
  const { token, hash } = newLinkToken();
  const { data, error } = await createAdminSupabase().rpc("partner_sign_in_request", {
    p_code: code,
    p_email: email,
    p_ip: callerIp(request) as string,
    p_token_hash: hash,
  });
  if (error) {
    console.error("partner sign-in request failed", { code: error.code });
    return seeOther(signInPath(code, "?error=retry"));
  }
  const result = data as { result: "sent" | "none" | "limited"; client_id?: number; to?: string; name?: string; program?: string };
  if (result.result === "limited") return seeOther(signInPath(code, "?error=busy"));
  if (result.result === "sent") {
    const mail = { clientId: result.client_id!, to: result.to!, name: result.name!, program: result.program!, code, token, invite: false };
    after(async () => {
      await sendPartnerLink(mail);
    });
  }
  return seeOther(signInPath(code, "?sent=1"));
}
