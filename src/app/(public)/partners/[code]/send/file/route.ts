import { after } from "next/server";
import { callerIp, cookieFrom, csrfMatches, isProgramCode, partnerPath, sameOrigin, SESSION_COOKIE } from "@/lib/partners/auth";
import { parseSendFile } from "@/lib/partners/files";
import { sendNewAgentFileAlert, submitAgentFile } from "@/lib/partners/files-server";
import { appOrigin, forbidden, programByCode, seeOther, signInPath } from "@/lib/partners/portal";
import { smallBody } from "@/lib/vault/link";

// Broker P1 Task 5 (spec 6.2): "Send a file". The Origin check and the session's CSRF token; then partner_file_submit as the session's
// agent. A new business lands on its file page (?sent=1) and the owners and admins are emailed after the answer; a known one lands there
// too (its page says the broker is checking). An agent whose agreement is not on file goes back with the reason. Nothing logged but a code.
export async function POST(request: Request, { params }: RouteContext<"/partners/[code]/send/file">) {
  const { code } = await params;
  if (!sameOrigin(request, appOrigin())) return forbidden();
  if (!isProgramCode(code)) return new Response("Not found", { status: 404 });
  const token = cookieFrom(request, SESSION_COOKIE) ?? "";
  const form = smallBody(request, 8192) ? await request.formData().catch(() => null) : null;
  if (!form || !csrfMatches(token, form.get("csrf"))) return forbidden();
  const back = (error: string) => seeOther(partnerPath(code, `/send?error=${error}`));
  const program = await programByCode(code);
  if (!program) return new Response("Not found", { status: 404 });
  const parsed = parseSendFile(form);
  if (!parsed.ok) return back("fields");
  let sent;
  try {
    sent = await submitAgentFile(code, token, program.name, parsed.data, callerIp(request) as string);
  } catch (error) {
    console.error("agent file send failed", { code: String((error as { code?: unknown })?.code ?? "FAILED").slice(0, 64) });
    return back("retry");
  }
  if (sent.result === "refused") return sent.reason === "session" ? seeOther(signInPath(code)) : back(sent.reason);
  if (sent.result === "limited") return back("busy");
  if (sent.result === "ok") {
    const alert = { clientId: sent.client_id, dealId: sent.deal_id, partner: sent.partner, business: parsed.data.business_name, program: sent.program };
    after(async () => {
      await sendNewAgentFileAlert(alert);
    });
  }
  return seeOther(partnerPath(code, `/files/${sent.referral_id}?sent=1`));
}
