import { after } from "next/server";
import { callerIp, isProgramCode, partnerPath, sameOrigin } from "@/lib/partners/auth";
import { sendSignupConfirm } from "@/lib/partners/mail";
import { appOrigin, forbidden, seeOther } from "@/lib/partners/portal";
import { parseSignup } from "@/lib/partners/signup";
import { newLinkToken } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { smallBody } from "@/lib/vault/link";

// Broker P1 Task 2 (spec 6.1): the "Become a partner" form's post. Every request gets the same answer ("Check your email"): signup off, a
// filled honeypot, a known email, a limit reached, a real request. Only a real one gets the confirm link, emailed after the answer (after())
// so the timing is the same too. Limits live in the database (partner_application_submit). Nothing is logged but a code.
export async function POST(request: Request, { params }: RouteContext<"/partners/[code]/join/send">) {
  const { code } = await params;
  if (!sameOrigin(request, appOrigin())) return forbidden();
  if (!isProgramCode(code)) return new Response("Not found", { status: 404 });
  const join = (query: string) => seeOther(partnerPath(code, `/join${query}`));
  if (!smallBody(request, 4096)) return join("?error=retry");
  const form = await request.formData().catch(() => null);
  if (!form) return join("?error=retry");
  const parsed = parseSignup(form);
  if (!parsed.ok) return join(parsed.trap ? "?sent=1" : "?error=fields");
  const { token, hash } = newLinkToken();
  const { data, error } = await createAdminSupabase().rpc("partner_application_submit", {
    p_code: code,
    p_name: parsed.data.name,
    p_company: parsed.data.company,
    p_email: parsed.data.email,
    p_phone: parsed.data.phone,
    p_ip: callerIp(request) as string,
    p_token_hash: hash,
  });
  if (error) {
    console.error("partner signup failed", { code: error.code });
    return join("?error=retry");
  }
  const result = data as { result: "sent" | "none" | "limited"; client_id?: number; to?: string; name?: string; program?: string };
  if (result.result === "sent") {
    const mail = { clientId: result.client_id!, to: result.to!, name: result.name!, program: result.program!, code, token };
    after(async () => {
      await sendSignupConfirm(mail);
    });
  }
  return join("?sent=1");
}
