import "server-only";
import { appUrl } from "@/lib/app-url";
import { footedPlain, tellFooterMissing } from "@/lib/funding/footer";
import { businessEmail } from "@/lib/signing/mail";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { partnerPath } from "./auth";

// The partner sign-in email (Task 94a) and the referral emails (Task 94b), plain text, through the program client's own email sender (Resend or Gmail; businessEmail). Not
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
  return sendPlain(m.clientId, m.to, m.program, partnerLinkEmail(m), "partner sign-in email failed");
}

// One plain-text email through the client's own sender, from the program's name. Never throws; a failure is logged by its code only.
async function sendPlain(clientId: number, to: string, program: string, mail: { subject: string; body: string }, what: string): Promise<PartnerMail> {
  try {
    const db = scopedDb(createAdminSupabase(), clientId);
    const { sender, replyTo } = await businessEmail(db);
    if (!sender) return { sent: false, code: "NO_EMAIL_SENDER" };
    // Task F1-1 fix round 1 (EN652, review I2): a funding client's partner email ends with its footer (footedPlain, as the signing emails);
    // with no address it still goes, and the owners and admins are told once it went
    const { data, error } = await db.select("partner_programs", "clients!inner(name, pack_key)").maybeSingle();
    if (error) throw Object.assign(new Error("Could not read the program's business"), { code: error.code });
    const footed = await footedPlain(db, (data as { clients: { name: string; pack_key: string | null } } | null)?.clients, mail.body);
    await sender.send({ clientId, to, subject: mail.subject, body: footed.body, fromName: program, ...(replyTo && { replyTo }) });
    if (footed.warn) await tellFooterMissing(db, clientId, Date.now());
    return { sent: true };
  } catch (error) {
    const code = String((error as { code?: unknown })?.code ?? "SEND_FAILED").slice(0, 64);
    console.error(what, { code });
    return { sent: false, code };
  }
}

// Task 94b (spec §9.2, §9.6). The partner's "Referral received": the business they typed and where to see its status; never whether the
// owner was new or already known. Not stored in messages: a partner is not a contact.
export type ReceivedMail = { clientId: number; to: string; name: string; program: string; code: string; business: string };
export function referralReceivedEmail(m: Omit<ReceivedMail, "clientId" | "to">): { subject: string; body: string } {
  const body = [
    `Hello ${m.name.trim() || "there"},`,
    "",
    `Thank you. We received your referral for ${m.business}.`,
    "",
    `You can see where it stands in your partner portal: ${appUrl(partnerPath(m.code, "/referrals"))}`,
    "",
    m.program,
  ].join("\n");
  return { subject: `We received your referral for ${m.business}`, body };
}
export const sendReferralReceived = (m: ReceivedMail) =>
  sendPlain(m.clientId, m.to, m.program, referralReceivedEmail(m), "partner referral email failed");

// The owner's confirmation (a referral of a new contact, from the form or the partner's link: double opt-in, EN210): who referred them, and a
// link to a page with one button. The send gate let it go (partner_referral_submit). Not stored in messages: it carries a live link (EN14), like the sign-in email.
export type ConfirmMail = { clientId: number; to: string; first: string; program: string; partner: string; business: string; code: string; token: string; source: "form" | "link" };
export function ownerConfirmEmail(m: Omit<ConfirmMail, "clientId" | "to">): { subject: string; body: string } {
  const body = [
    `Hello ${m.first.trim() || "there"},`,
    "",
    m.source === "link"
      ? `You asked ${m.program} about funding for ${m.business}, through a link from ${m.partner}.`
      : `${m.partner} told us you would like to hear from ${m.program} about funding for ${m.business}.`,
    "",
    "To confirm that we may contact you by email and phone, open this page and press the button:",
    "",
    appUrl(partnerPath(m.code, `/confirm/${m.token}`)),
    "",
    "The link works for 14 days. If you did not ask for this, you can ignore this email.",
    "",
    m.program,
  ].join("\n");
  return { subject: m.source === "link" ? `Please confirm you want to hear from ${m.program}` : `Please confirm: ${m.partner} referred you to ${m.program}`, body };
}
export const sendOwnerConfirm = (m: ConfirmMail) => sendPlain(m.clientId, m.to, m.program, ownerConfirmEmail(m), "referral confirmation email failed");
