import "server-only";
import { appUrl } from "@/lib/app-url";
import { businessEmail } from "@/lib/signing/mail";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { partnerPath } from "./auth";

// The partner sign-in email (Task 94a), plain text, through the program client's own email sender (Resend or Gmail; businessEmail). Not
// stored in messages: it carries a live sign-in link (EN14). Nothing here logs the address, a name or the link; a failure is logged by code.

export type PartnerMail = { sent: boolean; code?: string };

export type LinkMail = { clientId: number; to: string; name: string; program: string; code: string; token: string; invite: boolean };

export function partnerLinkEmail(m: Omit<LinkMail, "clientId" | "to">): { subject: string; body: string } {
  const link = appUrl(partnerPath(m.code, `/sign-in/${m.token}`));
  const again = appUrl(partnerPath(m.code, "/sign-in"));
  const body = [
    `Hello ${m.name.trim() || "there"},`,
    "",
    m.invite ? `${m.program} added you as a partner. Sign in to your partner portal here:` : `Sign in to the ${m.program} partner portal here:`,
    "",
    link,
    "",
    `The link works once, for 15 minutes. When it has expired, ask for a new one at ${again}`,
    ...(m.invite ? [] : ["", "If you did not ask to sign in, you can ignore this email."]),
    "",
    m.program,
  ].join("\n");
  return { subject: m.invite ? `${m.program} added you as a partner` : `Your sign-in link for ${m.program}`, body };
}

/** Sends one sign-in email. Never throws: no sender connected is NO_EMAIL_SENDER, a refused or failed send its code. */
export async function sendPartnerLink(m: LinkMail): Promise<PartnerMail> {
  try {
    const db = scopedDb(createAdminSupabase(), m.clientId);
    const { sender, replyTo } = await businessEmail(db);
    if (!sender) return { sent: false, code: "NO_EMAIL_SENDER" };
    const { subject, body } = partnerLinkEmail(m);
    await sender.send({ clientId: m.clientId, to: m.to, subject, body, fromName: m.program, ...(replyTo && { replyTo }) });
    return { sent: true };
  } catch (error) {
    const code = String((error as { code?: unknown })?.code ?? "SEND_FAILED").slice(0, 64);
    console.error("partner sign-in email failed", { code });
    return { sent: false, code };
  }
}
