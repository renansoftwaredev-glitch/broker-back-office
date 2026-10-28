// Task R6c-3 (spec "The one gate", "Footer"; Ruling EN424; carries C217, C225): an outreach email made ready for the gate, from the step's
// rendered text. The text must be the lead's approved check that passed (its content hash); the email goes from the lead's mailbox (the
// release gave it one) with the footer rendered for this send: the mailbox's person, company_name, the postal address, the lead's site and
// the day we read it, and a random token of the message's own in the link (on u.<domain> once that alias answered, else the app's own
// address). Checked here with words.ts's one full matcher (EN428 C8): the sending name (OB020) and every word of the footer (C217). The gate
// (private.send_gate, through message_begin) checks all of it again. Nothing here is logged.
import "server-only";
import { createHash } from "node:crypto";
import { DbError } from "@/lib/automation/errors";
import { appUrl } from "@/lib/app-url";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { loadCompanyFacts } from "./company-facts";
import { buildFactSheet, siteReadEver } from "./fact-sheet";
import { newUnsubscribeToken, renderFooter } from "./footer";
import { siteReadOn } from "./structure";
import { bannedWordIn } from "./words";

/** Why an outreach email could not be made ready (a code the run log words). */
export class OutreachSendError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "OutreachSendError";
  }
}

export type OutreachSend = {
  channel: "email";
  purpose: "outreach";
  provider: "gmail";
  subject: string;
  body: string; // the checked text, a blank line, the footer
  check_id: number;
  mailbox_id: number;
  unsubscribe_token: string;
  user_id?: string; // by hand: who pressed Send
};
export type PreparedOutreach = { send: OutreachSend; mailboxId: number; unsubscribeUrl: string };

const one = <T>({ data, error }: { data: unknown; error: { code?: string } | null }, what: string): T | null => {
  if (error) throw new DbError(what, error.code);
  return ((Array.isArray(data) ? data[0] : data) ?? null) as T | null;
};

/**
 * The email for lead `leadId` whose subject and body (as the step rendered them, above the footer) are `text`. Throws OutreachSendError:
 * OUTREACH_NOT_APPROVED (no approved, passed check of that text), OB015 (no mailbox for the lead), OB020 (the sending name, or a word of the
 * footer), OUTREACH_FOOTER (no postal address, site or day to write it with); CompanyFactError OB020 from the company facts.
 */
export async function prepareOutreachSend(db: ScopedDb, input: { leadId: number; subject: string; body: string; now: Date }): Promise<PreparedOutreach> {
  const hash = createHash("sha256").update(`${input.subject}\n\n${input.body}`, "utf8").digest("hex");
  const check = one<{ id: number; company_name: string; sent_by: string | null }>(
    await db.select("outreach_checks", "id, company_name, sent_by").eq("lead_id", input.leadId).eq("kind", "draft").eq("passed", true)
      .not("approved_at", "is", null).eq("content_sha256", hash).order("approved_at", { ascending: false }).limit(1),
    "read the approved email",
  );
  if (!check) throw new OutreachSendError("OUTREACH_NOT_APPROVED");
  const lead = one<{ mailbox_id: number | null }>(await db.select("outbound_leads", "mailbox_id").eq("id", input.leadId), "read the lead");
  if (!lead?.mailbox_id) throw new OutreachSendError("OB015");
  const { footer, token, unsubscribeUrl } = await outreachFooter(db, { leadId: input.leadId, mailboxId: lead.mailbox_id, companyName: check.company_name, now: input.now });
  return {
    send: {
      channel: "email", purpose: "outreach", provider: "gmail", subject: input.subject, body: `${input.body}\n\n${footer}`, check_id: check.id,
      mailbox_id: lead.mailbox_id, unsubscribe_token: token, ...(check.sent_by && { user_id: check.sent_by }),
    },
    mailboxId: lead.mailbox_id,
    unsubscribeUrl,
  };
}

/**
 * The footer of an email of lead `leadId` from mailbox `mailboxId` written under `companyName` (Task R6d-2: an answer's too), with a new
 * token of its own in its link. Throws OutreachSendError OB020 (the sending name, or a word of the footer), OB015 (no such mailbox),
 * OUTREACH_FOOTER (no postal address, site or day to write it with); CompanyFactError OB020 from the company facts.
 */
export async function outreachFooter(
  db: ScopedDb,
  input: { leadId: number; mailboxId: number; companyName: string; now: Date; answer?: boolean },
): Promise<{ footer: string; token: string; unsubscribeUrl: string }> {
  const facts = loadCompanyFacts(input.now); // OB020 for a current sending name with a listed word
  const company = facts.find((f) => f.id === "company_name")?.value ?? null;
  if (!company || company !== input.companyName || bannedWordIn(input.companyName) !== null) throw new OutreachSendError("OB020");
  const [boxRead, settingsRead, sheet] = await Promise.all([
    db.select("sender_mailboxes", "first_name, last_name, sender_domains(domain, links_aligned_at)").eq("id", input.mailboxId),
    db.select("messaging_settings", "postal_address").limit(1),
    buildFactSheet(db, input.leadId, facts, input.now),
  ]);
  const box = one<{ first_name: string; last_name: string; sender_domains: { domain: string; links_aligned_at: string | null } | null }>(boxRead, "read the mailbox");
  const settings = one<{ postal_address: string | null }>(settingsRead, "read the postal address");
  if (!box?.sender_domains) throw new OutreachSendError("OB015");
  const postal = settings?.postal_address?.trim();
  const site = sheet.business.domain;
  // Task R6d-2 fix round 2 (EN482 R1): an answer names the newest day we read the site, whatever its age (the gate's v_read does the same)
  const date = input.answer ? await siteReadEver(db, input.leadId) : siteReadOn(sheet);
  if (!postal || !site || !date) throw new OutreachSendError("OUTREACH_FOOTER");

  const token = newUnsubscribeToken();
  const domain = box.sender_domains;
  const unsubscribeUrl = domain.links_aligned_at ? `https://u.${domain.domain}/u/${token}` : appUrl(`/u/${token}`);
  let footer: string;
  try {
    footer = renderFooter({ person: `${box.first_name} ${box.last_name}`, companyName: input.companyName, postal, site, date, link: unsubscribeUrl });
  } catch {
    throw new OutreachSendError("OUTREACH_FOOTER");
  }
  if (bannedWordIn(footer) !== null) throw new OutreachSendError("OB020"); // carry C217: the footer's words at send (the postal address, the site)
  return { footer, token, unsubscribeUrl };
}
